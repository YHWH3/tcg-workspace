import { afterEach, describe, expect, it } from 'vitest';
import { openAuditFixture, ctx, type AuditFixture } from './audit-fixture';
import { guideApi } from '../worker/guide';
import { withD1Budget, d1BudgetRemaining } from '../worker/d1budget';
import { completeChapter, emptyGuideProgress, markStepSeen, restartChapter, setWelcome } from '../shared/guide';

let fx: AuditFixture | undefined;
afterEach(async () => { await fx?.dispose(); fx = undefined; });

async function call(method: 'GET' | 'PUT', body?: unknown, user = 'alice') {
  const env = withD1Budget(fx!.env);
  const res = await guideApi.request('/progress', { method, headers: user ? fx!.auth(user) : {}, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) }, env, ctx);
  expect(45 - d1BudgetRemaining(env.DB)).toBeLessThanOrEqual(12); // auth renewal + up to 3 CAS attempts of 2 calls
  return res;
}

describe('guide progress route', () => {
  it('requires a session and starts empty', async () => {
    fx = await openAuditFixture();
    expect((await call('GET', undefined, '')).status).toBe(401);
    const r = await call('GET');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect((await r.json() as any).progress).toEqual(emptyGuideProgress());
  });

  it('merges writes per account, survives stale tabs and keeps accounts apart', async () => {
    fx = await openAuditFixture();
    const a = markStepSeen(setWelcome(emptyGuideProgress(), 'started', 1), 'pages', 'intro', 2);
    expect((await call('PUT', { progress: a })).status).toBe(200);
    const done = completeChapter(markStepSeen(a, 'pages', 'slash', 3), 'pages', 4);
    await call('PUT', { progress: done });
    // A stale tab still holding the first snapshot writes it again.
    const stale = await (await call('PUT', { progress: a })).json() as any;
    expect(stale.progress.chapters.pages).toMatchObject({ status: 'completed', seen: ['intro', 'slash'] });
    // Restart from a third device wins over the completion.
    const restarted = await (await call('PUT', { progress: restartChapter(done, 'pages', 9) })).json() as any;
    expect(restarted.progress.chapters.pages).toMatchObject({ run: 1, status: 'not_started', completions: 1 });
    // Bob sees nothing of Alice's progress.
    expect((await (await call('GET', undefined, 'bob')).json() as any).progress.chapters).toEqual({});
    expect(await fx.db.prepare('SELECT COUNT(*) n FROM guide_progress').first('n')).toBe(1);
  });

  it('rejects malformed and oversized bodies, sanitizes the rest', async () => {
    fx = await openAuditFixture();
    expect((await call('PUT', '{not json')).status).toBe(400);
    expect((await call('PUT', 'x'.repeat(60_000))).status).toBe(413);
    const r = await (await call('PUT', { progress: { welcome: 'hacked', chapters: { 'BAD ID': {}, ok: { status: 'completed', run: 0, seen: ['a'], completedAt: 5, updatedAt: 5 } } } })).json() as any;
    expect(r.progress.welcome).toBe('new');
    expect(Object.keys(r.progress.chapters)).toEqual(['ok']);
  });

  it('clamps future client times so a wrong clock cannot win or freeze the snooze', async () => {
    fx = await openAuditFixture();
    const far = Date.now() + 365 * 86_400_000;
    // A device a year ahead says "Later" and pauses a chapter.
    const skewed = markStepSeen(setWelcome(emptyGuideProgress(), 'later', far), 'pages', 'intro', far);
    const r = (await (await call('PUT', { progress: skewed })).json() as any).progress;
    const bound = Date.now() + 60_000;
    expect(r.welcomeAt).toBeLessThanOrEqual(bound);
    expect(r.chapters.pages.updatedAt).toBeLessThanOrEqual(bound);
    // A correct device acting a moment later still decides the chapter status.
    const later = Date.now() + 61_000;
    const fixed = (await (await call('PUT', { progress: completeChapter(markStepSeen(emptyGuideProgress(), 'pages', 'intro', later), 'pages', later) })).json() as any).progress;
    expect(fixed.chapters.pages.status).toBe('completed');
    // A row stored before the bound existed is healed on read.
    await fx.db.prepare('UPDATE guide_progress SET state=json_set(state,\'$.welcomeAt\',?)').bind(far).run();
    expect(((await (await call('GET')).json()) as any).progress.welcomeAt).toBeLessThanOrEqual(Date.now() + 60_000);
  });

  it('lets only consistent snapshots win when two writes race', async () => {
    fx = await openAuditFixture();
    const one = markStepSeen(emptyGuideProgress(), 'pages', 'a', 1);
    const two = markStepSeen(emptyGuideProgress(), 'crm-home', 'b', 2);
    const [r1, r2] = await Promise.all([call('PUT', { progress: one }), call('PUT', { progress: two })]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    const final = (await (await call('GET')).json() as any).progress;
    expect(Object.keys(final.chapters).sort()).toEqual(['crm-home', 'pages']);
  });
});
