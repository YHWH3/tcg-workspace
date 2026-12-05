import { createStore, useStore } from '../store';
import { completeChapter, markStepSeen, pauseChapter, setWelcome, chapterSummary } from '../../../shared/guide';
import { guideProgressStore, isGuideAdmin, updateGuideProgress } from './progress';
import type { TourChapter, TourStep } from './types';

/**
 * Tour runtime state. Lives in core (module state is fine on the client) so a
 * tour survives the Workspace → CRM → Admin shell switches it navigates
 * through; each shell mounts a TourHost that renders the same active step.
 * Chapter text is code-split: `loadCourse()` imports it on first use.
 */
export interface ActiveTour { chapterId: string; stepId: string; /** set when the reader navigated away themselves */ paused?: boolean }
interface State { active: ActiveTour | null; chapters: TourChapter[] | null; finished: string | null }
export const tourStore = createStore<State>({ active: null, chapters: null, finished: null });

let loading: Promise<TourChapter[]> | null = null;
export function loadCourse(): Promise<TourChapter[]> {
  const have = tourStore.get().chapters;
  if (have) return Promise.resolve(have);
  loading ??= import('./course').then((m) => {
    tourStore.set((s) => ({ ...s, chapters: m.COURSE }));
    return m.COURSE;
  });
  return loading;
}

export function useTour() { return useStore(tourStore); }

/** Chapters this account may take (admin chapters only for owners/admins). */
export function visibleChapters(chapters: TourChapter[]): TourChapter[] {
  const admin = isGuideAdmin();
  return chapters.filter((c) => !c.requires || (c.requires === 'admin' && admin));
}

export function stepsFor(chapter: TourChapter, compact: boolean): TourStep[] {
  return chapter.steps.filter((s) => !s.only || (s.only === 'compact') === compact);
}

const isCompact = () => typeof matchMedia !== 'undefined' && matchMedia('(max-width: 47.99rem)').matches;

export async function startChapter(chapterId: string, mode: 'resume' | 'start' = 'resume'): Promise<void> {
  const chapters = await loadCourse();
  const chapter = chapters.find((c) => c.id === chapterId);
  if (!chapter) return;
  const steps = stepsFor(chapter, isCompact());
  if (!steps.length) return;
  let index = 0;
  if (mode === 'resume') {
    const sum = chapterSummary(guideProgressStore.get().progress.chapters[chapterId], steps.map((s) => s.id));
    index = sum.status === 'completed' ? 0 : sum.resumeIndex;
  }
  updateGuideProgress((p, now) => (p.welcome === 'started' ? p : setWelcome(p, 'started', now)));
  tourStore.set((s) => ({ ...s, finished: null, active: { chapterId, stepId: steps[index].id } }));
}

export function currentChapter(): TourChapter | undefined {
  const s = tourStore.get();
  return s.active ? s.chapters?.find((c) => c.id === s.active!.chapterId) : undefined;
}

export function markSeen(chapterId: string, stepId: string) {
  updateGuideProgress((p, now) => markStepSeen(p, chapterId, stepId, now));
}

export function goToStep(stepId: string) {
  tourStore.set((s) => (s.active ? { ...s, active: { ...s.active, stepId, paused: false } } : s));
}

export function finishChapter() {
  const s = tourStore.get();
  if (!s.active) return;
  const id = s.active.chapterId;
  updateGuideProgress((p, now) => completeChapter(p, id, now));
  tourStore.set((st) => ({ ...st, active: null, finished: id }));
}

/** Leave the tour. `exit` keeps "in progress" with the resume point; `skip` labels the chapter skipped. */
export function leaveTour(how: 'exit' | 'skip') {
  const s = tourStore.get();
  if (!s.active) return;
  const id = s.active.chapterId;
  updateGuideProgress((p, now) => pauseChapter(p, id, how, now));
  tourStore.set((st) => ({ ...st, active: null, finished: null }));
}

export function pauseTour(paused: boolean) {
  tourStore.set((s) => (s.active && !!s.active.paused !== paused ? { ...s, active: { ...s.active, paused } } : s));
}

export function dismissFinished() {
  tourStore.set((s) => ({ ...s, finished: null }));
}

/** The chapter after `id` in course order that this account can see and has not completed. */
export function nextChapterAfter(id: string): TourChapter | undefined {
  const chapters = tourStore.get().chapters;
  if (!chapters) return undefined;
  const list = visibleChapters(chapters);
  const progress = guideProgressStore.get().progress;
  const i = list.findIndex((c) => c.id === id);
  return list.slice(i + 1).find((c) => progress.chapters[c.id]?.status !== 'completed') ?? list.find((c) => c.id !== id && progress.chapters[c.id]?.status !== 'completed');
}
