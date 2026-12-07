import { Hono } from 'hono';
import { requireAuth, type AuthUser, type Env } from './auth';
import { MAX_FUTURE_SKEW_MS } from '../shared/clock';
import { GUIDE_MAX_BYTES, clampGuideTimes, emptyGuideProgress, mergeGuideProgress, sanitizeGuideProgress, type GuideProgress } from '../shared/guide';

/**
 * Guided course progress: `GET/PUT /api/guide/progress` (session auth).
 * Server-only table `guide_progress`; the client keeps an account-keyed local
 * mirror and sends its whole snapshot. The server merges (shared/guide.ts),
 * stores with a version compare-and-set, and returns the merged truth, so
 * retries, stale tabs and out-of-order writes are all safe. At most 2 binding
 * calls per attempt, 3 attempts.
 */
export const guideApi = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>();
guideApi.use('*', requireAuth);

type Row = { state: string; version: number };
const read = (db: D1Database, userId: string) => db.prepare('SELECT state,version FROM guide_progress WHERE user_id=?').bind(userId).first<Row>();
// Stored rows are clamped on read too, so a value written before the bound heals on its next write.
const parse = (row: Row | null, ceiling: number): GuideProgress => {
  if (!row) return emptyGuideProgress();
  try { return clampGuideTimes(sanitizeGuideProgress(JSON.parse(row.state)), ceiling); } catch { return emptyGuideProgress(); }
};
const ceiling = () => Date.now() + MAX_FUTURE_SKEW_MS;

guideApi.get('/progress', async (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json({ progress: parse(await read(c.env.DB, c.get('user').id), ceiling()) });
});

guideApi.put('/progress', async (c) => {
  c.header('Cache-Control', 'no-store');
  const text = await c.req.text();
  if (text.length > GUIDE_MAX_BYTES + 4096) return c.json({ error: 'guide_progress_too_large' }, 413);
  let body: unknown;
  try { body = JSON.parse(text); } catch { return c.json({ error: 'invalid_guide_progress' }, 400); }
  const incoming = clampGuideTimes(sanitizeGuideProgress((body as { progress?: unknown } | null)?.progress), ceiling());
  const db = c.env.DB, userId = c.get('user').id;
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await read(db, userId);
    const merged = mergeGuideProgress(parse(row, ceiling()), incoming);
    const state = JSON.stringify(merged);
    if (state.length > GUIDE_MAX_BYTES) return c.json({ error: 'guide_progress_too_large' }, 413);
    const now = Date.now();
    const res = row
      ? await db.prepare('UPDATE guide_progress SET state=?,version=version+1,updated_at=? WHERE user_id=? AND version=?').bind(state, now, userId, row.version).run()
      : await db.prepare('INSERT INTO guide_progress(user_id,state,version,updated_at) SELECT ?,?,1,? WHERE EXISTS(SELECT 1 FROM users WHERE id=?) ON CONFLICT(user_id) DO NOTHING').bind(userId, state, now, userId).run();
    if ((res.meta?.changes ?? 0) === 1) return c.json({ progress: merged });
  }
  return c.json({ error: 'guide_progress_busy' }, 503);
});
