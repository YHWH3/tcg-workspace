#!/usr/bin/env node
// P5A end-to-end: the real website booking engine and sync adapter (from an isolated website checkout, on the
// website's own node:sqlite D1 stand-in) -> PUT /api/integrations/bookings on the built Workspace Worker under
// `wrangler dev --local` with a disposable D1. Razorpay and Resend are local stubs. Fictional data only; nothing
// remote is touched. Usage:
//   WEBSITE_REPOSITORY_PATH=../the-common-ground-p5a node scripts/verify-rebirth-integration.mjs [--skip-build]
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startFixture, PASSWORD } from './phase4-fixture.mjs';
import { freePort } from './certification/core.mjs';

const root = resolve(import.meta.dirname, '..');
assert.ok(process.env.WEBSITE_REPOSITORY_PATH, 'Set WEBSITE_REPOSITORY_PATH to the isolated website checkout');
const site = resolve(process.env.WEBSITE_REPOSITORY_PATH);
assert.equal(
  readFileSync(join(root, 'docs/integrations/rebirth-bookings.md'), 'utf8'),
  readFileSync(join(site, 'docs/shared-ground/WORKSPACE-CONTRACT.md'), 'utf8'),
  'mirrored booking sync contract',
);
const out = resolve(process.env.REBIRTH_INTEGRATION_ARTIFACT_DIR ?? '.artifacts/rebirth-integration');
mkdirSync(out, { recursive: true });
const relay = join(site, 'services/form-relay');
const load = (p) => import(pathToFileURL(join(relay, p)).href);
const { createD1 } = await load('test/d1-stub.mjs');
const { CATALOGUE, EVENT } = await load('src/booking/pricing.js');
const { createHold, createManual, bookingView } = await load('src/booking/store.js');
const { handleSharedGroundEvent } = await load('src/booking/webhook.js');
const { syncOutbox } = await load('src/booking/sync.js');
const { HOLD_KINDS, handleRefundEvent, approveRequest, requestRetainedFundsDecision, decideRetainedFunds } = await load('src/booking/refunds.js');
// Workspace mirrors the source's collection-hold kinds (shared/crm/externalBookings.ts); a drift here would hide or
// invent paused collections, so the run stops before anything else. Node strips the TypeScript types.
const { REBIRTH_COLLECTION_HOLD_KINDS } = await import(pathToFileURL(join(root, 'shared/crm/externalBookings.ts')).href);
assert.deepEqual([...REBIRTH_COLLECTION_HOLD_KINDS].sort(), [...HOLD_KINDS].sort(), 'collection-hold kinds mirror the source');

const TOKEN = 'fixture-rebirth-test-token-'.padEnd(48, 'q');
const T0 = Date.parse('2026-12-02T10:00:00+05:30');
const results = [];
const test = async (name, fn) => {
  await fn();
  results.push({ test: name, status: 'PASS' });
  console.log('PASS ' + name);
};

// Local stand-ins for Razorpay Payment Links and Resend; Workspace traffic goes to the real fixture Worker.
const realFetch = globalThis.fetch;
const links = new Map();
let seq = 0;
let workspaceUrl = '';
const sent = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (String(url) === workspaceUrl) {
    const response = await realFetch(url, init);
    sent.push({ status: response.status, key: init.headers['Idempotency-Key'], outcome: (await response.clone().json().catch(() => ({}))).outcome });
    return response;
  }
  if (u.hostname === '127.0.0.1') return realFetch(url, init); // fixture readiness, SQL explorer and test reads
  if (u.hostname === 'api.resend.com') return Response.json({ id: 'fixture-email-' + ++seq });
  if (u.hostname !== 'api.razorpay.com') {
    console.error('unexpected fetch ' + url);
    throw new Error('unexpected fetch ' + url);
  }
  const path = u.pathname.replace('/v1', '');
  if (path === '/payment_links' && init.method === 'POST') {
    const body = JSON.parse(init.body);
    const id = 'plink_E' + ++seq;
    const link = { ...body, id, order_id: 'order_E' + seq, short_url: 'https://rzp.io/rzp/' + id, status: 'created', payments: [] };
    links.set(id, link);
    return Response.json(link);
  }
  if (path === '/payment_links' && (init.method ?? 'GET') === 'GET') {
    const ref = u.searchParams.get('reference_id');
    return Response.json({ payment_links: [...links.values()].filter((l) => l.reference_id === ref) });
  }
  const m = /^\/payment_links\/([^/]+)$/.exec(path);
  if (m) return Response.json(links.get(m[1]) ?? {});
  console.error('unhandled provider call ' + (init.method ?? 'GET') + ' ' + path);
  throw new Error('unhandled ' + path);
};
const pay = (linkId) => {
  const link = links.get(linkId);
  link.status = 'paid';
  const payment = { id: 'pay_E' + ++seq, status: 'captured', amount: link.amount, currency: link.currency, order_id: link.order_id,
    method: 'card', international: link.currency !== 'INR', created_at: Math.floor(T0 / 1000), notes: link.notes,
    fee: 2360, tax: 425, base_amount: 1120000, base_currency: 'INR' };
  link.payments.push({ payment_id: payment.id, status: 'captured' });
  return { event: 'payment_link.paid', payload: { payment_link: { entity: { ...link } }, payment: { entity: payment } } };
};

let worker;
try {
  worker = await startFixture({
    port: await freePort(),
    build: !process.argv.includes('--skip-build'),
    artifactDirectory: join(out, 'workspace'),
    vars: { CRM_ENABLED: '1', EXT_BOOKINGS_ENABLED: '1', EXT_BOOKINGS_REBIRTH_TEST_TOKEN: TOKEN },
  });
  workspaceUrl = worker.base + '/api/integrations/bookings';
  const signup = await realFetch(worker.base + '/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'owner', name: 'Fixture Owner', password: PASSWORD }) });
  const owner = await signup.json();
  assert.ok(owner.token, 'fixture owner signup');
  const auth = { Authorization: 'Bearer ' + owner.token, 'Content-Type': 'application/json' };
  const read = async (path) => (await realFetch(worker.base + '/api/crm' + path, { headers: auth })).json();
  const command = async (name, input) => (await realFetch(worker.base + '/api/crm/commands/' + name, {
    method: 'POST', headers: auth, body: JSON.stringify({ requestId: 'e2e-' + name.replace(/\W/g, '') + '-' + ++seq, input }) })).json();
  const sql = async (q) => (await worker.sql(q))[0].results;
  const recordsBefore = (await sql(`SELECT COUNT(*) AS n FROM records`))[0].n;

  const env = {
    PATRON_DB: createD1(), GATHERING_PROVIDER_MODE: 'test', GATHERING_HOSTED_WEBHOOK_SECRET: 'fixture-only',
    GATHERING_RAZORPAY_ACCOUNT_ID: 'acc_fixture', GATHERING_RAZORPAY_KEY_ID: 'rzp_test_fixture', GATHERING_RAZORPAY_KEY_SECRET: 'fixture',
    GATHERING_RECEIPT_ORIGIN: 'https://booking.example', GATHERING_PUBLIC_ORIGIN: 'https://site.example',
    RESEND_API_KEY: 'fixture', FROM_EMAIL: 'bookings@example.com', TO_EMAIL: 'team@example.com', GATHERING_TEST_EMAIL: 'inbox@example.com',
    WORKSPACE_SYNC_URL: workspaceUrl, WORKSPACE_SYNC_TOKEN: TOKEN, WORKSPACE_SYNC_ENVIRONMENT: 'test',
  };
  const sender = env.PATRON_DB.sql;
  let clock = T0;
  const sync = async (rounds = 3) => { for (let i = 0; i < rounds; i++) await syncOutbox(env, (clock += 301_000)); };

  let group;
  await test('new Shared Ground mixed-rate group, a manual family booking and legacy hosted bookings import once', async () => {
    group = await createHold(env, {
      version: CATALOGUE.version, currency: 'USD', plan: 'advance', terms: true,
      lead: { name: 'Lena Fictional', email: 'lena@example.com', phone: '+1 202 555 0100' },
      attendees: [
        { name: 'Lena Fictional', rate: 'high' }, { name: 'Jo Fictional', rate: 'low' },
        { name: 'Guest', rate: 'own_tent' }, { name: 'Kid', rate: 'own_tent', age: 'child' },
      ],
    }, { now: T0 });
    const v = await bookingView(env.PATRON_DB, group.id);
    await handleSharedGroundEvent(env, pay(v.requests[0].provider_link_id), T0 + 1000);
    await createManual(env, { lead: { name: 'Family Fictional', email: 'family@example.com' }, currency: 'INR',
      attendees: [{ name: 'Parent', rate: 'low', amount: 750000 }, { name: 'Child', rate: 'low', amount: 0 }], note: 'family' }, 'op@example.com', T0);
    sender.exec(`INSERT INTO hosted_bookings (payment_id, event_name, page_id, kind, amount, name, email, participants, captured_at)
      VALUES ('pay_HOSTADV', 'Rebirth Gathering', 'pl_a', 'advance', 375000, 'Lena Fictional', 'lena@example.com', 1, ${T0}),
             ('pay_HOSTFULL', 'Rebirth Gathering', 'pl_f', 'full', 750000, 'Ravi Fictional', 'ravi@example.com', 1, ${T0});
      INSERT INTO booking_refunds (refund_id, payment_id, amount, processed_at) VALUES ('rfnd_HOST1', 'pay_HOSTFULL', 750000, ${T0 + 5});`);
    await sync();
    const list = await read('/read/external-bookings?source=rebirth-booking&environment=test');
    assert.equal(list.bookings.length, 4);
    const byId = Object.fromEntries(list.bookings.map((b) => [b.externalId, b]));
    assert.equal(byId[group.id].status, 'confirmed');
    assert.equal(byId[group.id].places, 4);
    const detail = await read(`/read/external-booking/rebirth-booking/test/${group.id}`);
    assert.deepEqual(detail.attendees.map((a) => [a.rate, a.rateLabel, a.amountMinor]), [
      ['high', 'Participation Fee', 18500], ['low', 'Accessible rate', 8100],
      ['low', 'Pitch your own tent', 6400], ['low', 'Pitch your own tent', 3200],
    ]);
    const { agreedMinor, capturedMinor, owedMinor } = detail.booking.money;
    assert.deepEqual([agreedMinor, capturedMinor, owedMinor], [36200, 18100, 18100]);
    assert.equal(byId[group.id].money.amountsAvailable, true);
    assert.equal(byId['hosted:pay_HOSTADV'].money.balanceState, 'untracked');
    // Released rule (website a388245): a refund alone never releases a legacy place; owed becomes untracked.
    assert.equal(byId['hosted:pay_HOSTFULL'].status, 'confirmed');
    assert.equal(byId['hosted:pay_HOSTFULL'].money.balanceState, 'untracked');
    assert.ok(!byId['hosted:pay_HOSTFULL'].indicators.includes('refund_with_balance'));
    assert.ok(byId['hosted:pay_HOSTADV'].indicators.includes('possible_duplicate_coverage'));
    assert.equal(byId['hosted:pay_HOSTADV'].adminUrl, null);
    assert.equal((await sql(`SELECT COUNT(*) AS n FROM crm_ext_payments`))[0].n, 3);
    assert.equal((await sql(`SELECT COUNT(*) AS n FROM records`))[0].n, recordsBefore, 'no Workspace records created');
    for (const t of ['crm_bookings', 'crm_allocations', 'crm_ledger_entries']) assert.equal((await sql(`SELECT COUNT(*) AS n FROM ${t}`))[0].n, 0, t);
  });

  await test('a recorded legacy attendance disposition (not the refund) cancels the Payment Page booking', async () => {
    sender.exec(`INSERT INTO booking_legacy_dispositions (payment_id, actor, reason, cancelled_at) VALUES ('pay_HOSTFULL', 'leader@example.com', 'fixture', ${T0 + 9})`);
    await sync(); // no bump from a direct insert: the drift pass notices
    const b = (await read('/read/external-booking/rebirth-booking/test/hosted:pay_HOSTFULL')).booking;
    assert.equal(b.status, 'cancelled');
    assert.ok(!b.indicators.includes('identity_review'));
    assert.equal(b.money.refundedMinor, 750000);
  });

  await test('balance payment advances the source revision and reaches Workspace', async () => {
    const v = await bookingView(env.PATRON_DB, group.id);
    const advance = sender.prepare('SELECT revision, payload FROM booking_sync_outbox WHERE booking_id = ?').get(group.id);
    const balance = v.requests.find((r) => r.kind === 'balance');
    const capture = pay(balance.provider_link_id);
    await handleSharedGroundEvent(env, capture, T0 + 2000);
    await handleSharedGroundEvent(env, capture, T0 + 2001);
    await sync();
    // A delayed retry of the advance must not reopen the paid balance.
    const replay = await realFetch(workspaceUrl, {
      method: 'PUT', headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json',
        'Idempotency-Key': `${group.id}:${advance.revision}` },
      body: advance.payload, signal: AbortSignal.timeout(8000),
    });
    assert.equal((await replay.json()).outcome, 'duplicate');
    const detail = await read(`/read/external-booking/rebirth-booking/test/${group.id}`);
    assert.equal(detail.booking.money.capturedMinor, 36200);
    assert.equal(detail.booking.money.owedMinor, 0);
    assert.equal(detail.payments.length, 2);
    assert.ok(detail.payments.every((p) => p.settledInrPaise === null));
  });

  await test('report groups money per currency and never sums currencies', async () => {
    const r = await read('/read/external-bookings/report?source=rebirth-booking&environment=test&event=rebirth-2026-27');
    assert.deepEqual(r.report.byCurrency.map((c) => c.currency), ['INR', 'USD']);
    const inr = r.report.byCurrency.find((c) => c.currency === 'INR');
    assert.equal(inr.owedUntrackedBookings, 1);
    assert.equal(r.report.settlements.available, false);
    assert.equal(r.report.coverage.hosted_payment_page, 2);
  });

  await test('an unexplained Dashboard refund pauses collection in Rebirth and shows as paused, not chased, in Workspace', async () => {
    const payment = sender.prepare('SELECT * FROM booking_payments WHERE booking_id = ? ORDER BY recorded_at, payment_id LIMIT 1').get(group.id);
    const refund = { id: 'rfnd_DASHE2E1', payment_id: payment.payment_id, currency: payment.currency, amount: 1000, status: 'processed' };
    await handleRefundEvent(env, 'refund.processed', refund, payment, (clock += 1000));
    await handleRefundEvent(env, 'refund.processed', refund, payment, (clock += 1000));
    const open = sender.prepare(`SELECT kind FROM booking_reconciliation WHERE booking_id = ? AND status = 'open'`).all(group.id).map((r) => r.kind);
    assert.ok(open.some((k) => HOLD_KINDS.includes(k)), 'source opened a collection hold: ' + open.join(','));
    await sync();
    const b = (await read(`/read/external-booking/rebirth-booking/test/${group.id}`)).booking;
    assert.equal(b.money.refundedMinor, 1000);
    assert.equal(b.money.owedMinor, 1000);
    assert.ok(b.indicators.includes('collection_paused'), b.indicators.join(','));
    assert.ok(!b.indicators.includes('refund_with_balance'));
    const r = await read('/read/external-bookings/report?source=rebirth-booking&environment=test&event=rebirth-2026-27');
    const usd = r.report.byCurrency.find((c) => c.currency === 'USD');
    assert.equal(usd.collectionPausedBookings, 1);
    assert.equal(usd.owedCollectionPausedMinor, Math.max(0, b.money.owedMinor));
  });

  await test('lost acknowledgement: resending a frozen revision is a duplicate, applied once', async () => {
    const before = (await sql(`SELECT COUNT(*) AS n FROM crm_ext_revisions WHERE external_id = '${group.id}'`))[0].n;
    sender.prepare('UPDATE booking_sync_outbox SET synced_revision = 0 WHERE booking_id = ?').run(group.id);
    sent.length = 0;
    await sync(1);
    assert.deepEqual(sent.map((s) => [s.status, s.outcome]), [[200, 'duplicate']]);
    const after = (await sql(`SELECT COUNT(*) AS n FROM crm_ext_revisions WHERE external_id = '${group.id}'`))[0].n;
    assert.equal(after, before, 'replay wrote no new revision');
    const row = sender.prepare('SELECT revision, synced_revision FROM booking_sync_outbox WHERE booking_id = ?').get(group.id);
    assert.equal(row.synced_revision, row.revision);
  });

  await test('kill switch: paused Workspace keeps the update in the sender outbox; resume delivers it', async () => {
    const status = (await read('/read/external-bookings?source=rebirth-booking&environment=test')).sources.find((s) => s.environment === 'test');
    const paused = await command('ext_source.set_state', { source: 'rebirth-booking', environment: 'test', state: 'paused', reason: 'e2e rehearsal', expectedRev: status.rev });
    assert.equal(paused.ok, true, JSON.stringify(paused));
    sender.prepare('UPDATE bookings SET overdue_flagged_at = ? WHERE id = ?').run(T0, group.id);
    sent.length = 0;
    await sync();
    assert.ok(sent.some((s) => s.status === 503));
    const row = sender.prepare('SELECT revision, synced_revision FROM booking_sync_outbox WHERE booking_id = ?').get(group.id);
    assert.ok(row.synced_revision < row.revision, 'update retained in the sender outbox');
    await command('ext_source.set_state', { source: 'rebirth-booking', environment: 'test', state: 'active', reason: 'resume', expectedRev: status.rev + 1 });
    await sync();
    const detail = await read(`/read/external-booking/rebirth-booking/test/${group.id}`);
    assert.equal(detail.booking.overdue, true);
  });

  await test('a capacity change and a sales pause with no booking change reach Workspace as an event message', async () => {
    const before = (await read('/read/external-bookings?source=rebirth-booking&environment=test')).events.find((e) => e.sourceEventId === EVENT.id);
    sender.prepare('UPDATE booking_events SET capacity = capacity + 7, sales_paused = 1 WHERE id = ?').run(EVENT.id);
    sent.length = 0;
    await sync();
    const after = (await read('/read/external-bookings?source=rebirth-booking&environment=test')).events.find((e) => e.sourceEventId === EVENT.id);
    assert.equal(after.capacity, before.capacity + 7);
    assert.equal(after.salesPaused, true);
    assert.ok(sent.every((s) => s.status === 200), JSON.stringify(sent));
    sender.prepare('UPDATE booking_events SET capacity = capacity - 7, sales_paused = 0 WHERE id = ?').run(EVENT.id);
    await sync();
  });

  await test('the integration token is not a session and cannot read CRM or Workspace data', async () => {
    for (const path of ['/api/crm/read/external-bookings', '/api/sync/pull', '/api/me']) {
      const res = await realFetch(worker.base + path, { headers: { Authorization: 'Bearer ' + TOKEN } });
      assert.ok([401, 403, 404, 405].includes(res.status), path + ' ' + res.status);
      assert.notEqual(res.status, 200);
    }
    const live = await realFetch(workspaceUrl, { method: 'PUT', headers: { Authorization: 'Bearer ' + owner.token, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(live.status, 401);
  });

  await test('approved retained funds reconcile in the original currency without a cash or CRM ledger effect', async () => {
    const now = clock += 1000;
    const booking = await createHold(env, {
      version: CATALOGUE.version, currency: 'INR', plan: 'full', terms: true,
      lead: { name: 'Retained Funds Fixture', email: 'demo-retained@example.org', phone: '+91 90000 00001' },
      attendees: [{ name: 'Retained Funds Fixture', rate: 'own_tent' }],
    }, { now });
    const before = await bookingView(env.PATRON_DB, booking.id);
    await handleSharedGroundEvent(env, pay(before.requests[0].provider_link_id), now + 1);
    sender.prepare(`INSERT INTO booking_refund_requests
      (id, booking_id, kind, amount_minor, currency, reason, status, requested_by, created_at)
      VALUES ('fixture-cancel', ?, 'cancel', 0, 'INR', 'Synthetic cancellation', 'requested', 'maker@example.org', ?)`).run(booking.id, now + 2);
    const cancellation = sender.prepare(`SELECT * FROM booking_refund_requests WHERE id = 'fixture-cancel'`).get();
    await approveRequest(env, cancellation, { actor: 'reviewer@example.org', now: now + 3 });
    await requestRetainedFundsDecision(env.PATRON_DB, booking.id, {
      kind: 'retain', amount: 590000, reason: 'Synthetic approved cancellation terms', actor: 'maker@example.org', now: now + 4,
    });
    const retention = sender.prepare(`SELECT id FROM booking_retained_funds_decisions WHERE booking_id = ? AND status = 'requested'`).get(booking.id);
    await decideRetainedFunds(env.PATRON_DB, retention.id, { approve: true, actor: 'reviewer@example.org', now: now + 5 });
    await sync(5);
    const detail = (await read(`/read/external-booking/rebirth-booking/test/${booking.id}`)).booking;
    assert.equal(detail.status, 'cancelled');
    assert.equal(detail.money.retainedMinor, 590000);
    assert.equal(detail.money.capturedMinor, 590000);
    assert.equal(detail.money.refundedMinor, 0);
    assert.equal(detail.money.owedMinor, 0);
    const { report, completeness } = await read(`/read/external-bookings/report?environment=test&event=${EVENT.id}`);
    assert.deepEqual(report.retainedByCurrency, [{ currency: 'INR', retainedMinor: { minor: 590000, counted: 1, missing: 1 } }]);
    assert.ok(completeness.reasons.includes('retained_unavailable'), 'the cancelled legacy booking has no retained-funds figure');
    assert.equal((await sql('SELECT COUNT(*) n FROM crm_ledger_entries'))[0].n, 0);
  });

  await test('own-tent full payments keep the source currency, scale and participant label without creating native records', async () => {
    for (const [currency, entry] of Object.entries(CATALOGUE.currencies)) {
      const { id } = await createHold(env, {
        version: CATALOGUE.version, currency, plan: 'full', terms: true,
        lead: { name: 'Tent Fixture', email: `tent-${currency}@example.org`, phone: '+1 202 555 0110' },
        attendees: [{ rate: 'own_tent' }],
      }, { now: ++clock });
      const view = await bookingView(env.PATRON_DB, id);
      const capture = pay(view.requests[0].provider_link_id);
      await handleSharedGroundEvent(env, capture, ++clock);
      await handleSharedGroundEvent(env, capture, ++clock);
      await sync(1);
      const { booking, payments, attendees } = await read(`/read/external-booking/rebirth-booking/test/${id}`);
      const amount = entry.rates.own_tent.amount_minor;
      assert.equal(booking.status, 'confirmed', currency);
      assert.deepEqual([booking.money.currency, booking.money.exponent, booking.money.owedMinor], [currency, entry.exponent, 0]);
      assert.deepEqual(payments.map((p) => [p.currency, p.amountMinor]), [[currency, amount]]);
      assert.deepEqual(attendees.map((a) => [a.rate, a.rateLabel, a.amountMinor]), [['low', 'Pitch your own tent', amount]]);
    }
    const { report } = await read(`/read/external-bookings/report?environment=test&event=${EVENT.id}`);
    assert.deepEqual(report.byCurrency.map((c) => c.currency).sort(), Object.keys(CATALOGUE.currencies).sort());
    assert.equal(sender.prepare('SELECT COUNT(*) n FROM booking_sync_outbox WHERE revision > synced_revision').get().n, 0);
    assert.equal((await sql('SELECT COUNT(*) n FROM crm_ext_quarantine'))[0].n, 0);
    for (const table of ['crm_bookings', 'crm_allocations', 'crm_ledger_entries', 'crm_payment_requests']) {
      assert.equal((await sql(`SELECT COUNT(*) n FROM ${table}`))[0].n, 0, table);
    }
    assert.equal((await sql('SELECT COUNT(*) n FROM records'))[0].n, recordsBefore);
  });

  writeFileSync(join(out, 'report.json'), JSON.stringify({ when: new Date().toISOString(), website: site, results }, null, 2));
  console.log(`\n${results.length}/${results.length} end-to-end checks passed. Report: ${join(out, 'report.json')}`);
} catch (error) {
  writeFileSync(join(out, 'report.json'), JSON.stringify({ when: new Date().toISOString(), results, failure: String(error?.stack ?? error) }, null, 2));
  console.error(error);
  process.exitCode = 1;
} finally {
  globalThis.fetch = realFetch;
  await worker?.stop?.();
}
