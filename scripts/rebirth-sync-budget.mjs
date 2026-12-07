#!/usr/bin/env node
// Measures the Rebirth → Workspace schedule on the website's own node:sqlite D1 stand-in. Fictional data; no network:
// the Workspace receiver is an in-process stub (healthy, HTTP 500, unreachable, or a timeout simulated as an immediate
// error; the real per-slot bound is the sender's 8-second request timeout). Reads nothing remote, writes nothing.
// Usage: WEBSITE_REPOSITORY_PATH=../the-common-ground-p5ar node scripts/rebirth-sync-budget.mjs
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

assert.ok(process.env.WEBSITE_REPOSITORY_PATH, 'Set WEBSITE_REPOSITORY_PATH to the isolated website checkout');
const relay = join(resolve(process.env.WEBSITE_REPOSITORY_PATH), 'services/form-relay');
const load = (p) => import(pathToFileURL(join(relay, p)).href);
const { createD1 } = await load('test/d1-stub.mjs');
const { createManual, ensureEvent } = await load('src/booking/store.js');
const {
  bookingSchedule, SCHEDULE_GROUPS, SCHEDULE_INTERVAL_MS,
  WORKSPACE_SYNC_CRON, WORKSPACE_SYNC_INTERVAL_MS, WORKSPACE_SCHEDULE_GROUPS,
} = await load('src/booking/cron.js');
const { default: bookingWorker } = await load('src/hosted-bookings.js');

const T0 = Date.parse('2026-12-02T10:00:00+05:30');
const WS = 'https://workspace.invalid/api/integrations/bookings';
const CEILING = WORKSPACE_SYNC_CRON ? 6 : 41;
const interval = WORKSPACE_SYNC_INTERVAL_MS ?? SCHEDULE_INTERVAL_MS;
const realFetch = globalThis.fetch;
let mode = 'ok';
const received = [];
globalThis.fetch = async (url, init = {}) => {
  if (String(url) !== WS) throw new Error('unexpected fetch ' + url);
  received.push(JSON.parse(init.body));
  if (mode === 'down') throw new Error('connect ECONNREFUSED');
  if (mode === '500') return new Response('fixture failure', { status: 500 });
  if (mode === 'timeout') throw new DOMException('fixture timeout', 'TimeoutError');
  return Response.json({ ok: true, outcome: 'applied' });
};

async function fixture() {
  const env = {
    PATRON_DB: createD1(), GATHERING_PROVIDER_MODE: 'test', RESEND_API_KEY: 'fixture', FROM_EMAIL: 'b@example.com', TO_EMAIL: 't@example.com',
    GATHERING_RECEIPT_ORIGIN: 'https://booking.example', GATHERING_PUBLIC_ORIGIN: 'https://site.example',
    WORKSPACE_SYNC_URL: WS, WORKSPACE_SYNC_TOKEN: 'fixture-token-'.padEnd(40, 'x'), WORKSPACE_SYNC_ENVIRONMENT: 'test',
  };
  await ensureEvent(env.PATRON_DB, T0);
  for (let i = 0; i < 40; i++) {
    await createManual(env, { lead: { name: 'Fictional ' + i, email: `f${i}@example.com` }, currency: 'INR',
      attendees: [{ name: 'Fictional ' + i, rate: 'low', amount: 750000 }], note: 'fixture' }, 'operator@example.com', T0 + i);
  }
  for (let i = 0; i < 12; i++) {
    env.PATRON_DB.sql.exec(`INSERT INTO hosted_bookings (payment_id, event_name, page_id, kind, amount, name, email, participants, captured_at)
      VALUES ('pay_H${i}', 'Rebirth Gathering', 'pl_f', 'full', 750000, 'Legacy ${i}', 'h${i}@example.com', 1, ${T0})`);
  }
  return env;
}
const pending = (e) => e.PATRON_DB.sql.prepare('SELECT COUNT(*) AS n FROM booking_sync_outbox WHERE synced_revision < revision').get().n;
const rows = (e) => e.PATRON_DB.sql.prepare('SELECT COUNT(*) AS n FROM booking_sync_outbox').get().n;
let clock = WORKSPACE_SYNC_CRON ? T0 + SCHEDULE_INTERVAL_MS : T0;
async function slot(env) {
  clock += interval;
  if (!WORKSPACE_SYNC_CRON) return bookingSchedule(env, clock, ['workspace']);
  const work = [];
  await bookingWorker.scheduled({ cron: WORKSPACE_SYNC_CRON, scheduledTime: clock }, env, { waitUntil: task => work.push(task) });
  const [metrics] = await Promise.all(work);
  assert.ok(metrics, 'the Workspace trigger dispatches one bounded invocation');
  return metrics;
}
const combined = (m) => m.d1 + m.network;

const results = {};
const groups = WORKSPACE_SYNC_CRON ? WORKSPACE_SCHEDULE_GROUPS : SCHEDULE_GROUPS;
const slots = groups.filter(([step]) => step === 'workspace').length;
results.rotation = { cron: WORKSPACE_SYNC_CRON ?? 'legacy', groups: groups.length, deliverySlots: slots,
  scheduledMinutesPerCycle: groups.length * interval / 60000 };

// Healthy receiver: backfill, steady state, then a capacity change and a change without a bump (drift).
{
  mode = 'ok';
  const e = await fixture();
  const backfill = [];
  do backfill.push(await slot(e)); while ((pending(e) > 0 || rows(e) < 53) && backfill.length < 500);
  assert.equal(pending(e), 0, 'backfill drains');
  assert.equal(rows(e), 53, 'all 40 native rows, 12 legacy rows and the event have been discovered');
  const steady = [];
  for (let i = 0; i < 20; i++) steady.push(await slot(e));
  const before = received.length;
  e.PATRON_DB.sql.exec("UPDATE bookings SET overdue_flagged_at = 1 WHERE id = (SELECT id FROM bookings ORDER BY id DESC LIMIT 1)");
  e.PATRON_DB.sql.exec('UPDATE booking_events SET capacity = capacity - 1');
  let eventSlots = null, driftSlots = null;
  for (let j = 1; j <= 500 && (eventSlots === null || driftSlots === null); j++) {
    await slot(e);
    const sent = received.slice(before);
    if (eventSlots === null && sent.some((b) => b.type === 'event')) eventSlots = j;
    if (driftSlots === null && sent.some((b) => b.booking?.overdue)) driftSlots = j;
  }
  assert.ok(eventSlots !== null && driftSlots !== null, 'capacity changes and silent booking drift both reach the receiver');
  for (const m of [...backfill, ...steady]) assert.ok(combined(m) <= CEILING, 'within the combined ceiling');
  results.healthy = {
    outboxRows: rows(e), backfillSlots: backfill.length, backfillPeak: Math.max(...backfill.map(combined)),
    backfillDeferred: backfill.filter((m) => m.deferred).length, backfillFailed: backfill.filter((m) => m.failed).length,
    steadySlots: steady.length, steadyPeak: Math.max(...steady.map(combined)), steadyDeferred: steady.filter((m) => m.deferred).length,
    slotsUntilCapacityChange: eventSlots, slotsUntilDriftChange: driftSlots,
  };
}

// Failing receivers: the revision stays pending and every slot stays small.
for (const failing of ['500', 'down', 'timeout']) {
  mode = failing;
  const e = await fixture();
  const runs = [];
  for (let i = 0; i < 80; i++) runs.push(await slot(e));
  for (const m of runs) assert.ok(combined(m) <= CEILING);
  assert.ok(pending(e) > 0 && runs.some(m => m.failed), 'receiver outage leaves durable work and a reported failure');
  const health = e.PATRON_DB.sql.prepare("SELECT last_success_at, consecutive_failures FROM booking_schedule_health WHERE step = 'workspace'").get();
  results['receiver_' + failing] = { slots: runs.length, stillPending: pending(e), peak: Math.max(...runs.map(combined)),
    maxNetwork: Math.max(...runs.map((m) => m.network)), failedSlots: runs.filter((m) => m.failed).length, health };
}

globalThis.fetch = realFetch;
console.log(JSON.stringify(results, null, 2));
