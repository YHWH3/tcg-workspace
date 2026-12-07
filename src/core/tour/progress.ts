import { api } from '../api';
import { authStore } from '../auth';
import { createStore, useStore } from '../store';
import { emptyGuideProgress, mergeGuideProgress, sameGuideProgress, sanitizeGuideProgress, type GuideProgress } from '../../../shared/guide';

/**
 * Account-scoped guided course progress. The local mirror (localStorage,
 * keyed by account id) makes the tour work offline and resume instantly; the
 * server (`/api/guide/progress`, server-only table) is the cross-device truth.
 * Every change is written locally first, then pushed (debounced, retried on
 * reconnect/visibility). Merges are forward-only (shared/guide.ts).
 */
interface State { userId: string | null; progress: GuideProgress; loaded: boolean }
export const guideProgressStore = createStore<State>({ userId: null, progress: emptyGuideProgress(), loaded: false });

const key = (userId: string) => `tcg-guide:v1:${userId}`;
function readLocal(userId: string): GuideProgress {
  try { const raw = localStorage.getItem(key(userId)); return raw ? sanitizeGuideProgress(JSON.parse(raw)) : emptyGuideProgress(); } catch { return emptyGuideProgress(); }
}
function writeLocal(userId: string, p: GuideProgress) {
  try { localStorage.setItem(key(userId), JSON.stringify(p)); } catch { /* storage full or blocked: the in-memory copy still works */ }
}

let pushTimer: ReturnType<typeof setTimeout> | undefined;
let dirty = false;
let inflight = false;

async function pull(userId: string) {
  try {
    const r = await api<{ progress: unknown }>('/api/guide/progress');
    const s = guideProgressStore.get();
    if (s.userId !== userId) return;
    const server = sanitizeGuideProgress(r.progress);
    const merged = mergeGuideProgress(s.progress, server);
    guideProgressStore.set({ ...s, progress: merged, loaded: true });
    writeLocal(userId, merged);
    if (!sameGuideProgress(merged, server)) { dirty = true; schedulePush(0); }
  } catch {
    const s = guideProgressStore.get();
    if (s.userId === userId) guideProgressStore.set({ ...s, loaded: true });
  }
}

async function push() {
  const s = guideProgressStore.get();
  if (!s.userId || !dirty || inflight) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  inflight = true;
  dirty = false;
  const userId = s.userId;
  try {
    const r = await api<{ progress: unknown }>('/api/guide/progress', { method: 'PUT', body: { progress: s.progress } });
    const now = guideProgressStore.get();
    if (now.userId === userId) {
      const merged = mergeGuideProgress(now.progress, sanitizeGuideProgress(r.progress));
      guideProgressStore.set({ ...now, progress: merged });
      writeLocal(userId, merged);
    }
  } catch {
    dirty = true; // retried on the next change, reconnect or visibility
  } finally {
    inflight = false;
    if (dirty) schedulePush(15_000);
  }
}

function schedulePush(ms = 800) {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void push(), ms);
}

/** Bind progress to the signed-in account (call from shells). Idempotent. */
export function bindGuideAccount(userId: string | null | undefined) {
  const s = guideProgressStore.get();
  if ((userId ?? null) === s.userId) return;
  clearTimeout(pushTimer);
  dirty = false;
  if (!userId) { guideProgressStore.set({ userId: null, progress: emptyGuideProgress(), loaded: false }); return; }
  guideProgressStore.set({ userId, progress: readLocal(userId), loaded: false });
  void pull(userId);
}

export function updateGuideProgress(f: (p: GuideProgress, now: number) => GuideProgress) {
  const s = guideProgressStore.get();
  if (!s.userId) return;
  const next = f(s.progress, Date.now());
  if (next === s.progress) return;
  guideProgressStore.set({ ...s, progress: next });
  writeLocal(s.userId, next);
  dirty = true;
  schedulePush();
}

export function useGuideProgress(): GuideProgress {
  return useStore(guideProgressStore).progress;
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { if (dirty) schedulePush(0); });
  document.addEventListener('visibilitychange', () => {
    const s = guideProgressStore.get();
    if (document.visibilityState === 'visible' && s.userId) void pull(s.userId);
    else if (dirty) void push();
  });
  // Another tab of the same account changed the mirror: merge it in.
  window.addEventListener('storage', (e) => {
    const s = guideProgressStore.get();
    if (!s.userId || e.key !== key(s.userId) || !e.newValue) return;
    try { guideProgressStore.set({ ...s, progress: mergeGuideProgress(s.progress, sanitizeGuideProgress(JSON.parse(e.newValue))) }); } catch { /* ignore */ }
  });
  authStore.subscribe(() => { const u = authStore.get(); if (u.status !== 'loading') bindGuideAccount(u.status === 'authed' ? u.user?.id : null); });
}

export function isGuideAdmin(): boolean {
  const u = authStore.get().user;
  return !!u && (u.workspaceRole === 'owner' || u.workspaceRole === 'admin' || u.role === 'admin');
}
