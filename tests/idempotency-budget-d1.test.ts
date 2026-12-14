import { afterEach, expect, it } from 'vitest';
import { openAuditFixture, type AuditFixture } from './audit-fixture';
import { withD1Budget } from '../worker/d1budget';
import { withIdempotency } from '../worker/idempotency';
import type { Env } from '../worker/auth';

let f: AuditFixture | undefined;
afterEach(async () => f?.dispose());

it('records a finished save even when the request has used its ordinary budget', async () => {
  f = await openAuditFixture();
  const env = withD1Budget(f.env as Env, 45);
  const out = await withIdempotency(env, 'alice', 'create_records', 'spent', {}, async () => {
    for (;;) try { await env.DB.prepare('SELECT 1').first(); } catch { break; }
    return { text: '{"saved":true}', isError: false };
  });
  expect(out.failed).not.toBe(true);
  expect(await f.db.prepare("SELECT status FROM mcp_requests WHERE request_id='spent'").first('status')).toBe('done');
});
