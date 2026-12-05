import { describe, expect, it } from 'vitest';
import {
  chapterSummary, completeChapter, declineOffer, emptyGuideProgress, markStepSeen, mergeGuideProgress, pauseChapter,
  resetAllProgress, restartChapter, sanitizeGuideProgress, setWelcome, shouldOfferWelcome, WELCOME_SNOOZE_MS, GUIDE_MAX_SEEN,
} from '../shared/guide';

const P = emptyGuideProgress;
const walk = (ids: string[], t0 = 1) => ids.reduce((p, s, i) => markStepSeen(p, 'pages', s, t0 + i), P());

describe('guide progress model', () => {
  it('records seen steps and the resume point by id', () => {
    const p = walk(['a', 'b', 'c']);
    expect(p.chapters.pages).toMatchObject({ seen: ['a', 'b', 'c'], last: 'c', status: 'in_progress' });
    expect(chapterSummary(p.chapters.pages, ['a', 'b', 'c', 'd'])).toEqual({ status: 'in_progress', seen: 3, total: 4, resumeIndex: 2 });
  });

  it('resumes at the first unseen step when the saved step was removed from the chapter', () => {
    const p = walk(['a', 'b', 'gone']);
    expect(chapterSummary(p.chapters.pages, ['a', 'b', 'c']).resumeIndex).toBe(2);
    expect(chapterSummary(p.chapters.pages, ['a', 'b', 'c']).seen).toBe(2);
  });

  it('keeps skipped distinct from completed and leaves the resume point', () => {
    const p = pauseChapter(walk(['a', 'b']), 'pages', 'skip', 10);
    expect(p.chapters.pages).toMatchObject({ status: 'skipped', last: 'b' });
    const exited = pauseChapter(walk(['a']), 'pages', 'exit', 10);
    expect(exited.chapters.pages.status).toBe('in_progress');
    const done = completeChapter(p, 'pages', 11);
    expect(pauseChapter(done, 'pages', 'skip', 12).chapters.pages.status).toBe('completed');
  });

  it('merge is commutative and idempotent', () => {
    const a = walk(['a', 'b'], 1), b = walk(['c'], 5);
    const ab = mergeGuideProgress(a, b), ba = mergeGuideProgress(b, a);
    expect(ab).toEqual(ba);
    expect(mergeGuideProgress(ab, ab)).toEqual(ab);
    expect(ab.chapters.pages.seen.sort()).toEqual(['a', 'b', 'c']);
    expect(ab.chapters.pages.last).toBe('c');
  });

  it('restart wins over an older completion arriving later from another device', () => {
    const laptop = completeChapter(walk(['a', 'b']), 'pages', 20);
    const phone = restartChapter(laptop, 'pages', 30);
    // The laptop's stale completed copy syncs after the restart.
    const merged = mergeGuideProgress(phone, laptop);
    expect(merged.chapters.pages).toMatchObject({ run: 1, seen: [], status: 'not_started' });
    expect(merged.chapters.pages.completions).toBe(1);
    expect(mergeGuideProgress(laptop, phone)).toEqual(merged);
  });

  it('completion is sticky within a run even if an older in-progress copy is newer', () => {
    const done = completeChapter(walk(['a']), 'pages', 5);
    const other = markStepSeen(walk(['a']), 'pages', 'b', 50);
    const m = mergeGuideProgress(done, other);
    expect(m.chapters.pages.status).toBe('completed');
    expect(m.chapters.pages.completedAt).toBe(5);
  });

  it('reset all bumps every chapter run and clears offers', () => {
    let p = markStepSeen(walk(['a']), 'crm-home', 'x', 3);
    p = declineOffer(p, 'crm-money', 4);
    const r = resetAllProgress(p, 9);
    expect(r.offers).toEqual([]);
    expect(r.chapters.pages).toMatchObject({ run: 1, status: 'not_started', seen: [] });
    expect(r.chapters['crm-home'].run).toBe(1);
    expect(mergeGuideProgress(p, r).chapters.pages.run).toBe(1);
  });

  it('welcome never returns to new and snoozes for three days', () => {
    const later = setWelcome(P(), 'later', 1000);
    expect(shouldOfferWelcome(P(), 0)).toBe(true);
    expect(shouldOfferWelcome(later, 1000 + WELCOME_SNOOZE_MS - 1)).toBe(false);
    expect(shouldOfferWelcome(later, 1000 + WELCOME_SNOOZE_MS)).toBe(true);
    expect(mergeGuideProgress(P(), later).welcome).toBe('later');
    const started = setWelcome(P(), 'started', 2000);
    expect(mergeGuideProgress(later, started).welcome).toBe('started');
    expect(mergeGuideProgress(started, later).welcome).toBe('started');
  });

  it('sanitizes untrusted input and bounds sizes', () => {
    const evil = { welcome: 'hacked', offers: ['ok', 'BAD ID', 5], chapters: { 'Bad Id': {}, good: { run: -3, seen: Array.from({ length: 999 }, (_, i) => `s${i}`), status: 'done', last: '../x' } }, extra: 'x' };
    const s = sanitizeGuideProgress(evil);
    expect(s.welcome).toBe('new');
    expect(s.offers).toEqual(['ok']);
    expect(Object.keys(s.chapters)).toEqual(['good']);
    expect(s.chapters.good).toMatchObject({ run: 0, status: 'not_started' });
    expect(s.chapters.good.seen).toHaveLength(GUIDE_MAX_SEEN);
    expect(s.chapters.good.last).toBeUndefined();
    expect(sanitizeGuideProgress(null)).toEqual(P());
    expect('extra' in s).toBe(false);
  });
});
