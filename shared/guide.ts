/**
 * Guided course progress — pure model shared by the browser mirror and the
 * server-only `guide_progress` table (migration 0064).
 *
 * Progress is per account and stores STEP IDS, never positions, so editing a
 * chapter's content never sends someone to the wrong step. Merging is safe to
 * repeat and to receive out of order (two tabs, two devices, offline mirror):
 *
 *  - Each chapter carries a `run` counter. Restarting a chapter increments it
 *    and clears that chapter's steps; the higher run always wins outright, so
 *    an old completion from another device can never resurrect itself.
 *  - Within the same run, seen steps are a set union, `completed` is sticky,
 *    and otherwise the most recent update decides status and resume point.
 *  - The welcome offer never returns to `new` once answered.
 *
 * Guide progress conveys no authority and holds no workspace content.
 */

export const GUIDE_PROGRESS_VERSION = 1 as const;
export const GUIDE_MAX_BYTES = 48 * 1024;
export const GUIDE_MAX_CHAPTERS = 80;
export const GUIDE_MAX_SEEN = 160;
export const GUIDE_MAX_OFFERS = 80;

export type ChapterStatus = 'not_started' | 'in_progress' | 'skipped' | 'completed';
export type WelcomeState = 'new' | 'later' | 'started' | 'dismissed';

export interface ChapterProgress {
  /** Restart epoch; higher wins outright. */
  run: number;
  /** Step ids viewed during this run. */
  seen: string[];
  status: ChapterStatus;
  /** Step id to resume at. */
  last?: string;
  completedAt?: number;
  /** Times this chapter has ever been completed (survives restarts). */
  completions?: number;
  updatedAt: number;
}

export interface GuideProgress {
  v: typeof GUIDE_PROGRESS_VERSION;
  welcome: WelcomeState;
  /** When `welcome` last changed; `later` snoozes until welcomeAt + snooze. */
  welcomeAt: number;
  /** Chapter ids whose "quick guide for this section" offer was declined. */
  offers: string[];
  chapters: Record<string, ChapterProgress>;
  updatedAt: number;
}

const ID = /^[a-z0-9][a-z0-9-]{0,59}$/;
const STATUSES: readonly ChapterStatus[] = ['not_started', 'in_progress', 'skipped', 'completed'];
const WELCOMES: readonly WelcomeState[] = ['new', 'later', 'started', 'dismissed'];

export function emptyGuideProgress(): GuideProgress {
  return { v: GUIDE_PROGRESS_VERSION, welcome: 'new', welcomeAt: 0, offers: [], chapters: {}, updatedAt: 0 };
}

const time = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), 8.64e15) : 0);
const ids = (a: unknown, max: number): string[] => {
  if (!Array.isArray(a)) return [];
  const out: string[] = [];
  for (const x of a) if (typeof x === 'string' && ID.test(x) && !out.includes(x)) { out.push(x); if (out.length >= max) break; }
  return out;
};

/** Coerce untrusted input into a bounded, well-formed progress object. Unknown keys are dropped. */
export function sanitizeGuideProgress(input: unknown): GuideProgress {
  const out = emptyGuideProgress();
  if (!input || typeof input !== 'object') return out;
  const o = input as Record<string, unknown>;
  out.welcome = WELCOMES.includes(o.welcome as WelcomeState) ? (o.welcome as WelcomeState) : 'new';
  out.welcomeAt = time(o.welcomeAt);
  out.offers = ids(o.offers, GUIDE_MAX_OFFERS);
  out.updatedAt = time(o.updatedAt);
  const chapters = o.chapters && typeof o.chapters === 'object' && !Array.isArray(o.chapters) ? (o.chapters as Record<string, unknown>) : {};
  let n = 0;
  for (const [id, raw] of Object.entries(chapters)) {
    if (!ID.test(id) || !raw || typeof raw !== 'object') continue;
    if (n++ >= GUIDE_MAX_CHAPTERS) break;
    const c = raw as Record<string, unknown>;
    const status = STATUSES.includes(c.status as ChapterStatus) ? (c.status as ChapterStatus) : 'not_started';
    const ch: ChapterProgress = {
      run: Math.min(Number.isSafeInteger(c.run) && (c.run as number) >= 0 ? (c.run as number) : 0, 1_000_000),
      seen: ids(c.seen, GUIDE_MAX_SEEN),
      status,
      updatedAt: time(c.updatedAt),
    };
    if (typeof c.last === 'string' && ID.test(c.last)) ch.last = c.last;
    if (status === 'completed' && time(c.completedAt)) ch.completedAt = time(c.completedAt);
    const completions = Number.isSafeInteger(c.completions) ? Math.min(Math.max(c.completions as number, 0), 10_000) : 0;
    if (completions) ch.completions = completions;
    out.chapters[id] = ch;
  }
  return out;
}

function mergeChapter(a: ChapterProgress | undefined, b: ChapterProgress | undefined): ChapterProgress | undefined {
  if (!a) return b && { ...b, seen: [...b.seen] };
  if (!b) return { ...a, seen: [...a.seen] };
  const completions = Math.max(a.completions ?? 0, b.completions ?? 0) || undefined;
  if (a.run !== b.run) {
    const w = a.run > b.run ? a : b;
    return { ...w, seen: [...w.seen], ...(completions ? { completions } : {}) };
  }
  const newer = b.updatedAt > a.updatedAt ? b : a;
  const seen = [...a.seen];
  for (const s of b.seen) if (!seen.includes(s) && seen.length < GUIDE_MAX_SEEN) seen.push(s);
  seen.sort();
  const out: ChapterProgress = { run: a.run, seen, status: newer.status, updatedAt: Math.max(a.updatedAt, b.updatedAt) };
  if (newer.last) out.last = newer.last;
  if (a.status === 'completed' || b.status === 'completed') {
    out.status = 'completed';
    const at = [a, b].filter((x) => x.status === 'completed' && x.completedAt).map((x) => x.completedAt as number);
    if (at.length) out.completedAt = Math.min(...at);
  }
  if (completions) out.completions = completions;
  return out;
}

/** Commutative, idempotent merge of two progress snapshots. */
export function mergeGuideProgress(x: GuideProgress, y: GuideProgress): GuideProgress {
  const a = sanitizeGuideProgress(x), b = sanitizeGuideProgress(y);
  const out = emptyGuideProgress();
  // Welcome: answered beats new; otherwise the later answer wins (ties: stable order).
  if (a.welcome === 'new' && b.welcome === 'new') out.welcomeAt = Math.max(a.welcomeAt, b.welcomeAt);
  else {
    const cand = [a, b].filter((p) => p.welcome !== 'new').sort((p, q) => q.welcomeAt - p.welcomeAt || WELCOMES.indexOf(q.welcome) - WELCOMES.indexOf(p.welcome))[0];
    out.welcome = cand.welcome;
    out.welcomeAt = cand.welcomeAt;
  }
  out.offers = ids([...a.offers, ...b.offers], GUIDE_MAX_OFFERS);
  const keys = [...new Set([...Object.keys(a.chapters), ...Object.keys(b.chapters)])].sort().slice(0, GUIDE_MAX_CHAPTERS);
  for (const k of keys) {
    const m = mergeChapter(a.chapters[k], b.chapters[k]);
    if (m) out.chapters[k] = m;
  }
  out.updatedAt = Math.max(a.updatedAt, b.updatedAt);
  return out;
}

/**
 * Bound client-supplied times (AGENTS.md: client timestamps are untrusted).
 * A device with a wrong clock must not win every later merge within a run,
 * and a future `welcomeAt` would make a "Later" snooze never expire. The
 * server clamps to `now + MAX_FUTURE_SKEW_MS` before merging.
 */
export function clampGuideTimes(p: GuideProgress, ceiling: number): GuideProgress {
  const c = (n: number) => Math.min(n, ceiling);
  const chapters: Record<string, ChapterProgress> = {};
  for (const [id, ch] of Object.entries(p.chapters)) {
    chapters[id] = { ...ch, seen: [...ch.seen], updatedAt: c(ch.updatedAt), ...(ch.completedAt !== undefined ? { completedAt: c(ch.completedAt) } : {}) };
  }
  return { ...p, offers: [...p.offers], welcomeAt: c(p.welcomeAt), updatedAt: c(p.updatedAt), chapters };
}

/** Stable comparison used to decide whether a server write is needed. */
export function sameGuideProgress(a: GuideProgress, b: GuideProgress): boolean {
  return JSON.stringify(sanitizeGuideProgress(a)) === JSON.stringify(sanitizeGuideProgress(b));
}

/* ---------- transitions (pure; the caller supplies `now`) ---------- */

function touch(p: GuideProgress, id: string, now: number, f: (c: ChapterProgress) => ChapterProgress): GuideProgress {
  const prev = p.chapters[id] ?? { run: 0, seen: [], status: 'not_started' as ChapterStatus, updatedAt: 0 };
  return { ...p, chapters: { ...p.chapters, [id]: { ...f({ ...prev, seen: [...prev.seen] }), updatedAt: now } }, updatedAt: now };
}

export function markStepSeen(p: GuideProgress, chapterId: string, stepId: string, now: number): GuideProgress {
  return touch(p, chapterId, now, (c) => ({
    ...c,
    seen: c.seen.includes(stepId) || c.seen.length >= GUIDE_MAX_SEEN ? c.seen : [...c.seen, stepId],
    status: c.status === 'completed' ? 'completed' : 'in_progress',
    last: stepId,
  }));
}

/** Leaving mid-chapter keeps the resume point; `skip` labels it as skipped in the tracker. */
export function pauseChapter(p: GuideProgress, chapterId: string, how: 'exit' | 'skip', now: number): GuideProgress {
  return touch(p, chapterId, now, (c) => (c.status === 'completed' ? c : { ...c, status: how === 'skip' ? 'skipped' : 'in_progress' }));
}

export function completeChapter(p: GuideProgress, chapterId: string, now: number): GuideProgress {
  return touch(p, chapterId, now, (c) => ({
    ...c,
    status: 'completed',
    completedAt: c.status === 'completed' && c.completedAt ? c.completedAt : now,
    completions: (c.completions ?? 0) + (c.status === 'completed' ? 0 : 1),
  }));
}

export function restartChapter(p: GuideProgress, chapterId: string, now: number): GuideProgress {
  return touch(p, chapterId, now, (c) => ({ run: c.run + 1, seen: [], status: 'not_started', ...(c.completions ? { completions: c.completions } : {}), updatedAt: now }));
}

export function resetAllProgress(p: GuideProgress, now: number): GuideProgress {
  let out: GuideProgress = { ...p, offers: [], updatedAt: now };
  for (const id of Object.keys(p.chapters)) out = restartChapter(out, id, now);
  return out;
}

export function setWelcome(p: GuideProgress, welcome: Exclude<WelcomeState, 'new'>, now: number): GuideProgress {
  return { ...p, welcome, welcomeAt: now, updatedAt: now };
}

export function declineOffer(p: GuideProgress, chapterId: string, now: number): GuideProgress {
  return p.offers.includes(chapterId) ? p : { ...p, offers: ids([...p.offers, chapterId], GUIDE_MAX_OFFERS), updatedAt: now };
}

/** How long "Later" snoozes the welcome offer. */
export const WELCOME_SNOOZE_MS = 3 * 24 * 3600 * 1000;

export function shouldOfferWelcome(p: GuideProgress, now: number): boolean {
  if (p.welcome === 'new') return true;
  return p.welcome === 'later' && now - p.welcomeAt >= WELCOME_SNOOZE_MS;
}

/** Tracker summary for one chapter, computed against the CURRENT step list. */
export function chapterSummary(c: ChapterProgress | undefined, stepIds: readonly string[]): { status: ChapterStatus; seen: number; total: number; resumeIndex: number } {
  const total = stepIds.length;
  if (!c) return { status: 'not_started', seen: 0, total, resumeIndex: 0 };
  const seen = stepIds.filter((s) => c.seen.includes(s)).length;
  let resumeIndex = c.last ? stepIds.indexOf(c.last) : -1;
  if (resumeIndex < 0) {
    // The saved step no longer exists: resume at the first step not yet seen.
    resumeIndex = stepIds.findIndex((s) => !c.seen.includes(s));
    if (resumeIndex < 0) resumeIndex = 0;
  }
  return { status: c.status, seen: c.status === 'completed' ? total : seen, total, resumeIndex };
}
