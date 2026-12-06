import { useLiveQuery } from 'dexie-react-hooks';
import { accessClientStore } from './accessClient';
import { authStore } from './auth';
import { useStoreSlice } from './store';

/**
 * Stale-while-revalidate cache for local (Dexie) reads that feed chrome which
 * remounts on every app switch (sidebar tree, database lookups).
 *
 * Dexie live queries always resolve a tick after mount, so a freshly mounted
 * component renders its empty default first. For chrome that is a layout shift
 * and, worse, a false empty state ("No pages yet", "database not installed").
 * Remembering the last result lets a remount paint the previous answer at once
 * while the live query revalidates underneath it.
 *
 * Safety: entries are keyed by account id and the whole cache is dropped when
 * the account changes, the session ends or the access check leaves "ready".
 * The cache is presentation only: it never feeds a write, and the live result
 * replaces it as soon as it arrives.
 */
const cache = new Map<string, unknown>();
let owner: string | null | undefined;

export function clearLiveCache() {
  cache.clear();
}

function reconcileOwner() {
  const id = authStore.get().user?.id ?? null;
  if (owner !== undefined && id !== owner) cache.clear();
  owner = id;
}

// Subscriptions are wired on first use, not at import: importing a module that merely
// *contains* the hook (every database consumer) must not require a live auth store.
// Entries are only ever written by the hook, so nothing can precede the wiring.
let wired = false;
let epoch = 0;
function wire() {
  if (wired) return;
  wired = true;
  reconcileOwner();
  authStore.subscribe(reconcileOwner);
  // The access epoch moves on every lock, failure and activation, so any access
  // transition (a revoked space, a changed session) drops what was remembered.
  epoch = accessClientStore.get().epoch;
  accessClientStore.subscribe(() => {
    const s = accessClientStore.get();
    if (s.epoch !== epoch || s.status === 'checking' || s.status === 'error') cache.clear();
    epoch = s.epoch;
  });
}

export interface CachedQuery<T> {
  data: T | undefined;
  /** True once there is an answer to show: live result or last known cache. */
  ready: boolean;
  /** True only when `data` came from the live query for this key. */
  fresh: boolean;
}

export function useCachedLiveQuery<T>(key: string, query: () => Promise<T> | T, deps: readonly unknown[] = []): CachedQuery<T> {
  wire();
  const uid = useStoreSlice(authStore, (s) => s.user?.id ?? '');
  const fullKey = `${uid}\u0000${key}`;
  // Tag every result with its key so a deps change can never surface the
  // previous key's rows for a render.
  const live = useLiveQuery(async () => {
    const value = await query();
    cache.set(fullKey, value);
    return { key: fullKey, value };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullKey, ...deps]);
  if (live && live.key === fullKey) return { data: live.value, ready: true, fresh: true };
  if (uid && cache.has(fullKey)) return { data: cache.get(fullKey) as T, ready: true, fresh: false };
  return { data: undefined, ready: false, fresh: false };
}
