import { afterEach, expect, it } from 'vitest';
import { adminCenterApi } from '../worker/adminCenter';
import { applyChanges } from '../worker/sync';
import { openAuditFixture, ctx, type AuditFixture } from './audit-fixture';
import type { AdminIntegrationDto } from '../shared/adminCenter';

/**
 * Admin Center must report website intake as broken when forms cannot be filed,
 * not merely when the flag is off. Regression for 4–6 Dec 2026: the People
 * database the grant pointed at was archived, every forward got 503, and the
 * Integrations page still said "connected".
 */
let fx: AuditFixture | undefined;
afterEach(async () => { await fx?.dispose(); fx = undefined; });

// Disposable fixture value: not a deployed secret.
const SECRET = 'test-only-website-ingest-key';

async function open(env: Record<string, string>) {
  fx = await openAuditFixture([{ id: 'owner1', role: 'admin' }], env);
  await fx.db.prepare("UPDATE users SET workspace_role='owner' WHERE id='owner1'").run();
}
async function website(): Promise<AdminIntegrationDto> {
  const res = await adminCenterApi.request('/integrations', { headers: fx!.auth('owner1') }, fx!.env, ctx);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { integrations: AdminIntegrationDto[] };
  return body.integrations.find((i) => i.id === 'website')!;
}
const grant = (people = 'board-website-people') =>
  fx!.db.prepare("INSERT OR REPLACE INTO website_ingest_grant(id,sponsor_id,space_id,inbox_id,people_id,updated_at) VALUES(1,'owner1','space-core','board-website-inbox',?,?)").bind(people, Date.now()).run();

it('is disabled when intake is switched off or has no secret', async () => {
  await open({ WEBSITE_INGEST_ENABLED: 'true' });
  await grant();
  expect(await website()).toMatchObject({ status: 'disabled', lastError: null });
});

it('reports an error while there is no usable grant, then connected once granted', async () => {
  await open({ WEBSITE_INGEST_ENABLED: 'true', WEBSITE_INGEST_SECRET: SECRET });
  const none = await website();
  expect(none.status).toBe('error');
  expect(none.lastError).toMatch(/cannot be filed/);
  await grant();
  expect(await website()).toMatchObject({ status: 'connected', lastError: null });
});

it('reports an error when the People database the grant points at is archived, and recovers after repointing', async () => {
  await open({ WEBSITE_INGEST_ENABLED: 'true', WEBSITE_INGEST_SECRET: SECRET });
  await grant();
  await applyChanges(fx!.env, 'owner1', [
    { id: 'board-website-people', collection: 'boards', patch: { name: 'People', spaceId: 'space-core', archived: true }, ts: 0 },
    { id: 'board-team-people', collection: 'boards', patch: { name: 'People', spaceId: 'space-core' }, ts: 0 },
  ], { serverTs: true });
  const broken = await website();
  expect(broken.status).toBe('error');
  expect(broken.lastError).toMatch(/archived, deleted or not editable/);
  await grant('board-team-people');
  expect((await website()).status).toBe('connected');
});

it('shows the last accepted delivery as activity (the old query named a missing column)', async () => {
  await open({ WEBSITE_INGEST_ENABLED: 'true', WEBSITE_INGEST_SECRET: SECRET });
  await grant();
  await fx!.db.batch([
    fx!.db.prepare("INSERT INTO website_ingest(event_id,body_hash,event,state,created_at,updated_at) VALUES('e1','h','form.submitted','accepted',1000,2000)"),
    fx!.db.prepare("INSERT INTO website_ingest(event_id,body_hash,event,state,created_at,updated_at) VALUES('e2','h','form.submitted','pending',3000,4000)"),
  ]);
  expect((await website()).lastActivityAt).toBe(2000);
});
