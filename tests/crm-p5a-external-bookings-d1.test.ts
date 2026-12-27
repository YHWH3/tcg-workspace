// P5A: externally managed bookings (Rebirth) — receiving endpoint, CRM commands and reads on disposable D1.
// Contract: docs/integrations/rebirth-bookings.md. Fictional fixtures only; no provider or network calls.
import { afterEach, describe, expect, it } from 'vitest';
import type { Env } from '../worker/auth';
import { crmApi } from '../worker/crm';
import { extBookingsIngestApi } from '../worker/crm/externalBookings';
import { purgeResolvedRebirthQuarantine } from '../worker/crm/quarantineRetention';
import { runScheduled } from '../worker/reminders';
import { COLLECTIONS } from '../shared/collections';
import { openAuditFixture, ctx, type AuditFixture } from './audit-fixture';

const LIVE_TOKEN = 'live-fixture-token-'.padEnd(48, 'x');
const TEST_TOKEN = 'test-fixture-token-'.padEnd(48, 'y');
const T0 = Date.parse('2026-12-02T10:00:00Z');
let fx: AuditFixture | undefined;

afterEach(async () => {
  await fx?.dispose();
  fx = undefined;
});

describe('O-23 quarantine retention', () => {
  it('purges one bounded batch at 30 days and keeps open cases, recent resolutions and audit evidence', async () => {
    await setup();
    const db = fx!.db;
    const day = 86_400_000;
    const now = Date.now();
    const resolution = now - 30 * day;
    const seed = (id: string, state: string, resolvedAt: number | null, source = 'rebirth-booking') => db.prepare(`
      INSERT INTO crm_ext_quarantine (id, source_system, environment, external_id, revision, payload_hash, reason,
        payload, received_at, state, resolved_at, resolved_by, resolution)
      VALUES (?, ?, 'test', ?, 1, 'body-hash', 'revision_conflict', 'fictional sensitive payload', ?, ?, ?, 'owner1', 'private text')
    `).bind(id, source, id, now - 120 * day, state, resolvedAt);
    await db.batch([
      ...Array.from({ length: 26 }, (_, i) => seed(`case-${String(i).padStart(2, '0')}`, 'resolved', resolution)),
      seed('open-hold', 'open', null), seed('recent', 'resolved', resolution + 1),
      seed('other-source', 'resolved', resolution, 'other-source'),
      db.prepare(`INSERT INTO crm_ext_revisions VALUES ('rebirth-booking','test','case-00',1,'body-hash',2,'quarantined',?)`).bind(resolution),
    ]);
    expect((await purgeResolvedRebirthQuarantine(db, now)).meta.changes).toBe(25);
    const audit = await db.prepare(`SELECT payload,resolution,payload_purged_at,state,payload_hash,revision,reason,resolved_by,resolved_at
      FROM crm_ext_quarantine WHERE id='case-00'`).first();
    expect(audit).toEqual({ payload: null, resolution: null, payload_purged_at: now, state: 'resolved', payload_hash: 'body-hash', revision: 1,
      reason: 'revision_conflict', resolved_by: 'owner1', resolved_at: resolution });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_revisions WHERE external_id='case-00'`)).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_quarantine WHERE payload IS NOT NULL`)).toBe(4);
    expect((await purgeResolvedRebirthQuarantine(db, now)).meta.changes).toBe(1);
    expect((await purgeResolvedRebirthQuarantine(db, now)).meta.changes).toBe(0);

    await runScheduled(fx!.env);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_quarantine WHERE id='recent' AND payload IS NULL`)).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_quarantine WHERE id IN ('open-hold','other-source') AND payload IS NOT NULL`)).toBe(2);
    const reviews = await crm('/read/external-bookings/reviews', 'owner1');
    expect(reviews.json.quarantine).toEqual([expect.objectContaining({ id: 'open-hold', needsEscalation: true })]);
  });

  it('keeps an exact quarantined replay purged after resolution', async () => {
    await setup();
    const db = fx!.db;
    expect((await put(body(3))).status).toBe(200);
    const conflicting = body(3, {}, { overdue: true });
    expect((await put(conflicting)).status).toBe(409);
    const now = Date.now();
    await db.prepare(`UPDATE crm_ext_quarantine SET state='resolved',resolved_at=?,resolved_by='owner1'`).bind(now - 30 * 86_400_000).run();
    expect((await purgeResolvedRebirthQuarantine(db, now)).meta.changes).toBe(1);
    expect((await put(conflicting)).status).toBe(409);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_quarantine WHERE payload IS NULL AND payload_purged_at IS NOT NULL`)).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_quarantine WHERE payload IS NOT NULL`)).toBe(0);
  });
});

async function setup(extra: Partial<Env> = {}) {
  fx = await openAuditFixture(
    [
      { id: 'owner1', role: 'admin' },
      { id: 'fin1', role: 'member' },
      { id: 'coord1', role: 'member' },
      { id: 'plain1', role: 'member' },
    ],
    {
      CRM_ENABLED: '1',
      EXT_BOOKINGS_ENABLED: '1',
      EXT_BOOKINGS_REBIRTH_LIVE_TOKEN: LIVE_TOKEN,
      EXT_BOOKINGS_REBIRTH_TEST_TOKEN: TEST_TOKEN,
      ...extra,
    } as Partial<Env>,
  );
  const now = Date.now();
  const rec = (title: string, boardId: string, deleted = false) =>
    JSON.stringify({ boardId, title, ...(deleted ? { deleted: true } : {}) });
  await fx.db.batch([
    fx.db.prepare(`UPDATE users SET workspace_role = CASE id WHEN 'owner1' THEN 'owner' ELSE 'member' END`),
    fx.db.prepare(
      `INSERT INTO crm_capability_grants (user_id, capability, scope, granted_by, granted_at) VALUES
       ('fin1', 'crm.access', '*', 'owner1', 1), ('fin1', 'crm.finance.read', '*', 'owner1', 1),
       ('coord1', 'crm.access', '*', 'owner1', 1)`,
    ),
    fx.db
      .prepare(
        `INSERT INTO records (id, collection, data, field_ts, seq, updated_at, space_id) VALUES
         ('db_events', 'boards', ?, '{}', 1, ?, 'space-core'),
         ('db_people', 'boards', ?, '{}', 1, ?, 'space-core'),
         ('db_notes', 'boards', ?, '{}', 1, ?, 'space-core'),
         ('task_note', 'tasks', ?, '{}', 1, ?, 'space-core'),
         ('ev_rebirth', 'tasks', ?, '{}', 1, ?, 'space-core'),
         ('ev_native', 'tasks', ?, '{}', 1, ?, 'space-core'),
         ('p_asha', 'tasks', ?, '{}', 1, ?, 'space-core'),
         ('p_twin_a', 'tasks', ?, '{}', 1, ?, 'space-core'),
         ('p_twin_b', 'tasks', ?, '{}', 1, ?, 'space-core'),
         ('p_gone', 'tasks', ?, '{}', 1, ?, 'space-core'),
         ('p_survivor', 'tasks', ?, '{}', 1, ?, 'space-core')`,
      )
      .bind(
        JSON.stringify({ name: 'Events', templateDbKey: 'events' }), now,
        JSON.stringify({ name: 'People', templateDbKey: 'people' }), now,
        JSON.stringify({ name: 'Notes' }), now,
        rec('An ordinary task', 'db_notes'), now,
        rec('Rebirth Gathering 2026–27', 'db_events'), now,
        rec('Native workshop', 'db_events'), now,
        rec('Asha Fictional', 'db_people'), now,
        rec('Twin A', 'db_people'), now,
        rec('Twin B', 'db_people'), now,
        rec('Deleted Person', 'db_people', true), now,
        rec('Survivor Person', 'db_people'), now,
      ),
    fx.db.prepare(
      `INSERT INTO crm_endpoints (id, person_id, kind, value_raw, value_norm, created_by, created_at, updated_at) VALUES
       ('ep1', 'p_asha', 'email', 'Asha@Example.org', 'asha@example.org', 'owner1', 1, 1),
       ('ep2', 'p_twin_a', 'email', 'shared@example.org', 'shared@example.org', 'owner1', 1, 1),
       ('ep3', 'p_gone', 'email', 'gone@example.org', 'gone@example.org', 'owner1', 1, 1)`,
    ),
    fx.db.prepare(
      `INSERT INTO form_people_keys (database_id, field_key, email, record_id) VALUES ('db_people', 'p_email', 'shared@example.org', 'p_twin_b')`,
    ),
  ]);
}

type Over = Record<string, unknown>;
function body(rev: number, over: Over = {}, bookingOver: Over = {}, moneyOver: Over = {}) {
  const booking = {
    external_id: 'RG-GROUP001',
    kind: 'shared_ground',
    event: 'rebirth-2026-27',
    status: 'confirmed',
    overdue: false,
    currency: 'USD',
    exponent: 2,
    plan: 'advance',
    method: 'online',
    catalogue_version: 'rebirth-2026-27.fixture',
    lead: { name: 'Asha Fictional', email: 'ASHA@example.org ' },
    attendees: [
      { id: 'RG-GROUP001-P1', position: 1, name: 'Asha Fictional', rate: 'high', rate_label: 'Solidarity', amount_minor: 20500, status: 'active' },
      { id: 'RG-GROUP001-P2', position: 2, name: 'Guest Two', rate: 'low', rate_label: 'Shared Ground', amount_minor: 9000, status: 'active' },
      { id: 'RG-GROUP001-P3', position: 3, name: null, rate: 'low', rate_label: 'Shared Ground', amount_minor: 4500, status: 'active' },
    ],
    money: {
      total: '$340.00', paid: '$170.00', balance: '$170.00', read_only: true,
      amounts: { agreed_minor: 34000, charges_minor: 34000, adjustments_minor: 0, captured_minor: 17000, refunded_minor: 0, credit_minor: 0, owed_minor: 17000, balance_state: 'tracked' },
      payments: [{ ref: 'pay_GROUPADV1', kind: 'online', amount_minor: 17000, currency: 'USD', captured_at: T0, fee_inr_paise: 30000, tax_inr_paise: 5400, base_inr_paise: 1420000, settlement_id: null, settled_inr_paise: null }],
      refunds: [],
      transfers: [],
      ...moneyOver,
    },
    exceptions: [],
    created_at: T0, confirmed_at: T0 + 1000, cancelled_at: null, hold_expires_at: null, updated_at: T0 + 1000,
    ...bookingOver,
  };
  return {
    v: 2,
    revision: rev,
    source: { system: 'rebirth-booking', environment: 'live' },
    booking,
    event_state: { id: 'rebirth-2026-27', capacity: 50, used: 3, remaining: 47, sales_paused: false, observed_at: T0 + rev },
    ...over,
  };
}

async function put(payload: unknown, opts: { token?: string | null; idem?: string; type?: string; raw?: string } = {}) {
  const text = opts.raw ?? JSON.stringify(payload);
  const p = payload as { revision?: number; booking?: { external_id?: string } };
  const headers: Record<string, string> = { 'Content-Type': opts.type ?? 'application/json' };
  const token = opts.token === undefined ? LIVE_TOKEN : opts.token;
  if (token) headers.Authorization = `Bearer ${token}`;
  headers['Idempotency-Key'] = opts.idem ?? `${p?.booking?.external_id}:${p?.revision}`;
  const res = await extBookingsIngestApi.request('/', { method: 'PUT', headers, body: text }, fx!.env, ctx);
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

async function crm(path: string, actor: string, cmd?: Record<string, unknown>) {
  const res = await crmApi.request(
    path,
    {
      method: cmd ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${fx!.token(actor)}`, ...(cmd ? { 'Content-Type': 'application/json' } : {}) },
      ...(cmd ? { body: JSON.stringify({ requestId: `req-${Math.random().toString(36).slice(2, 12)}`, input: cmd }) } : {}),
    },
    fx!.env,
    ctx,
  );
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

const count = async (sql: string) => ((await fx!.db.prepare(sql).first<{ n: number }>())?.n ?? 0);

describe('P5A external bookings: secure, idempotent receiving endpoint', () => {
  it('preserves retained funds as separate source evidence and withholds a stale figure until the sender confirms it', async () => {
    await setup();
    const reportPath = '/read/external-bookings/report?event=rebirth-2026-27';
    const detailPath = '/read/external-booking/rebirth-booking/live/RG-GROUP001';
    const initial = body(1, {}, { status: 'cancelled', cancelled_at: T0 });
    expect(await put(initial)).toMatchObject({ status: 200 });
    const retained = {
      ...initial.booking.money.amounts,
      charges_minor: 0, adjustments_minor: 0, refunded_minor: 0, credit_minor: 0,
      captured_minor: 14750, retained_minor: 14750, owed_minor: 0,
    };
    expect(await put(body(2, {}, { status: 'cancelled', cancelled_at: T0 }, { amounts: retained }))).toMatchObject({ status: 200 });
    const detail = await crm(detailPath, 'fin1');
    expect(detail.json.booking.money).toMatchObject({ owedMinor: 0, retainedMinor: 14750, creditMinor: 0 });
    const report = await crm(reportPath, 'fin1');
    expect(report.json.report.retainedByCurrency).toEqual([{ currency: 'USD', retainedMinor: { minor: 14750, counted: 1, missing: 0 } }]);
    expect((await crm(reportPath, 'coord1')).json.report.retainedByCurrency).toEqual([]);
    expect((await crm(detailPath, 'coord1')).json.booking.money).toBeUndefined();
    expect(await put(body(3, {}, { status: 'cancelled', cancelled_at: T0 }))).toMatchObject({ status: 200 });
    expect((await crm(detailPath, 'fin1')).json.booking.money.retainedMinor).toBeNull();
    expect((await crm(reportPath, 'fin1')).json.completeness.reasons).toContain('retained_unavailable');
    expect(await fx!.db.prepare('SELECT retained_minor, retained_revision FROM crm_ext_booking_money').first()).toEqual({ retained_minor: 14750, retained_revision: 2 });
    expect(await count('SELECT count(*) n FROM crm_ledger_entries')).toBe(0);
  });

  it('is disabled by default, needs a configured per-environment token and validates strictly', async () => {
    await setup({ EXT_BOOKINGS_ENABLED: undefined });
    expect((await put(body(1))).status).toBe(404);
    fx!.env.EXT_BOOKINGS_ENABLED = '1';
    fx!.env.EXT_BOOKINGS_REBIRTH_LIVE_TOKEN = undefined;
    fx!.env.EXT_BOOKINGS_REBIRTH_TEST_TOKEN = 'too-short';
    expect((await put(body(1))).json.error).toBe('not_configured');
    fx!.env.EXT_BOOKINGS_REBIRTH_LIVE_TOKEN = LIVE_TOKEN;
    fx!.env.EXT_BOOKINGS_REBIRTH_TEST_TOKEN = TEST_TOKEN;

    expect((await put(body(1), { token: null })).status).toBe(401);
    expect((await put(body(1), { token: 'wrong-'.padEnd(48, 'z') })).status).toBe(401);
    // A workspace session token is not an integration credential.
    expect((await put(body(1), { token: fx!.token('owner1') })).status).toBe(401);
    expect((await put(body(1), { type: 'text/plain' })).status).toBe(415);
    expect((await put(body(1), { raw: 'x'.repeat(70_000) })).status).toBe(413);
    expect((await put(body(1), { raw: '{not json' })).status).toBe(400);
    expect((await put(body(1), { idem: 'RG-GROUP001:9' })).json.issues[0].path).toBe('Idempotency-Key');
    // The test token cannot write live data, and a body cannot claim another source.
    expect((await put(body(1), { token: TEST_TOKEN })).json.error).toBe('environment_mismatch');
    expect((await put(body(1, { source: { system: 'other', environment: 'live' } }))).json.error).toBe('source_mismatch');

    const bad = await put(body(1, {}, { lead: { name: 'Leaky <script>', email: 'x@example.org' }, status: 'paid' }));
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.json)).not.toContain('Leaky');
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_bookings`)).toBe(0);

    // The integration credential is not a session anywhere else.
    const res = await crmApi.request('/read/external-bookings', { headers: { Authorization: `Bearer ${LIVE_TOKEN}` } }, fx!.env, ctx);
    expect(res.status).toBe(401);
  });

  it('imports a mixed-rate group, matches the lead exactly, and replays, conflicts and reorders safely', async () => {
    await setup();
    const recordsBefore = await count(`SELECT COUNT(*) AS n FROM records`);
    const first = await put(body(2));
    expect(first).toMatchObject({ status: 200, json: { ok: true, outcome: 'applied', revision: 2 } });

    const b = await fx!.db.prepare(`SELECT * FROM crm_ext_bookings WHERE external_id = 'RG-GROUP001'`).first<any>();
    expect(b).toMatchObject({ places: 3, person_id: 'p_asha', match_state: 'matched', lead_email: 'asha@example.org', currency: 'USD', revision: 2 });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_attendees`)).toBe(3);
    expect(await fx!.db.prepare(`SELECT * FROM crm_ext_booking_money`).first<any>()).toMatchObject({ agreed_minor: 34000, captured_minor: 17000, owed_minor: 17000, amounts_available: 1 });
    expect(await fx!.db.prepare(`SELECT capacity, remaining FROM crm_ext_event_map`).first<any>()).toEqual({ capacity: 50, remaining: 47 });

    // Same bytes again (lost acknowledgement): harmless duplicate.
    expect((await put(body(2))).json.outcome).toBe('duplicate');
    // Same revision, different body: 409, quarantined, nothing overwritten.
    const conflict = await put(body(2, {}, { status: 'cancelled' }));
    expect(conflict).toMatchObject({ status: 409, json: { error: 'revision_conflict' } });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_quarantine WHERE reason = 'revision_conflict'`)).toBe(1);
    expect((await fx!.db.prepare(`SELECT status FROM crm_ext_bookings`).first<any>()).status).toBe('confirmed');

    // Balance paid in revision 4, then a delayed revision 3 arrives: newer state is kept.
    const balance = await put(body(4, {}, {}, {
      amounts: { agreed_minor: 34000, charges_minor: 34000, adjustments_minor: 0, captured_minor: 34000, refunded_minor: 0, credit_minor: 0, owed_minor: 0, balance_state: 'tracked' },
      payments: [
        { ref: 'pay_GROUPADV1', kind: 'online', amount_minor: 17000, currency: 'USD', captured_at: T0 },
        { ref: 'pay_GROUPBAL1', kind: 'online', amount_minor: 17000, currency: 'USD', captured_at: T0 + 5000, fee_inr_paise: null },
      ],
    }));
    expect(balance.json.outcome).toBe('applied');
    const older = await put(body(3, {}, { status: 'exception' }));
    expect(older.json).toMatchObject({ outcome: 'ignored_older', storedRevision: 4 });
    expect(await fx!.db.prepare(`SELECT b.status, m.owed_minor FROM crm_ext_bookings b JOIN crm_ext_booking_money m USING (source_system, environment, external_id)`).first<any>()).toEqual({ status: 'confirmed', owed_minor: 0 });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_payments`)).toBe(2);
    // The event snapshot keeps the newest observation regardless of delivery order.
    expect((await fx!.db.prepare(`SELECT observed_at FROM crm_ext_event_map`).first<any>()).observed_at).toBe(T0 + 4);

    // Revision log is append-only.
    await expect(fx!.db.prepare(`DELETE FROM crm_ext_revisions`).run()).rejects.toThrow(/append-only/);
    // Nothing became a Workspace record, a native booking, a seat allocation or a CRM ledger entry.
    expect(await count(`SELECT COUNT(*) AS n FROM records`)).toBe(recordsBefore);
    for (const t of ['crm_bookings', 'crm_allocations', 'crm_ledger_entries', 'crm_payment_requests']) {
      expect(await count(`SELECT COUNT(*) AS n FROM ${t}`)).toBe(0);
    }
    for (const t of ['crm_ext_bookings', 'crm_ext_booking_money', 'crm_ext_payments', 'crm_ext_quarantine']) {
      expect(COLLECTIONS as readonly string[]).not.toContain(t);
    }
  });

  it('keeps identity conservative: ambiguous and unmatched go to review, deleted people never match', async () => {
    await setup();
    await put(body(1, {}, { external_id: 'RG-SHARED01', lead: { name: 'Twin', email: 'shared@example.org' }, attendees: [{ id: 'RG-SHARED01-P1', name: 'Twin', rate: 'low', status: 'active' }] }, { payments: [] }));
    await put(body(1, {}, { external_id: 'RG-GONE0001', lead: { name: 'Asha Fictional', email: 'gone@example.org' }, attendees: [{ id: 'RG-GONE0001-P1', name: 'Asha Fictional', rate: 'low', status: 'active' }] }, { payments: [] }));
    const rows = (await fx!.db.prepare(`SELECT external_id, person_id, match_state FROM crm_ext_bookings ORDER BY external_id`).all<any>()).results;
    expect(rows).toEqual([
      { external_id: 'RG-GONE0001', person_id: null, match_state: 'unmatched' },
      { external_id: 'RG-SHARED01', person_id: null, match_state: 'ambiguous' },
    ]);
    const reviews = await crm('/read/external-bookings/reviews', 'coord1');
    expect(reviews.json.identity.map((r: any) => r.externalId).sort()).toEqual(['RG-GONE0001', 'RG-SHARED01']);
    // A person links manually; later revisions keep it while the lead email is unchanged.
    const link = await crm('/commands/ext_booking.link_person', 'coord1', { source: 'rebirth-booking', environment: 'live', externalId: 'RG-SHARED01', personId: 'p_twin_b', expectedRevision: 1 });
    expect(link.json.ok).toBe(true);
    await put(body(2, {}, { external_id: 'RG-SHARED01', lead: { name: 'Twin', email: 'shared@example.org' }, attendees: [{ id: 'RG-SHARED01-P1', name: 'Twin', rate: 'low', status: 'cancelled' }] }, { payments: [] }));
    expect(await fx!.db.prepare(`SELECT person_id, match_state FROM crm_ext_bookings WHERE external_id = 'RG-SHARED01'`).first<any>()).toEqual({ person_id: 'p_twin_b', match_state: 'manual' });
    // A stale link attempt (revision moved on) is refused.
    expect((await crm('/commands/ext_booking.link_person', 'coord1', { source: 'rebirth-booking', environment: 'live', externalId: 'RG-SHARED01', personId: null, expectedRevision: 1 })).json.error).toBe('stale');
  });

  it('resolves merged people through aliases at read time and lists a person’s bookings', async () => {
    await setup();
    await put(body(1));
    await fx!.db.prepare(`INSERT INTO crm_person_aliases (alias_id, survivor_id, merge_id, effective_at, created_by, created_at) VALUES ('p_asha', 'p_survivor', 'm1', 1, 'owner1', 1)`).run();
    const list = await crm('/read/external-bookings?person=p_survivor', 'coord1');
    expect(list.json.bookings).toHaveLength(1);
    expect(list.json.bookings[0]).toMatchObject({ personId: 'p_survivor', personTitle: 'Survivor Person' });
    await fx!.db.prepare(`DELETE FROM crm_person_aliases`).run();
    expect((await crm('/read/external-bookings?person=p_asha', 'coord1')).json.bookings).toHaveLength(1);
  });

  it('imports legacy hosted bookings, refunds and credits, flags duplicate coverage and payment reference collisions', async () => {
    await setup();
    await put(body(1));
    const hosted = await put({
      v: 2, revision: 1, source: { system: 'rebirth-booking', environment: 'live' },
      booking: {
        external_id: 'hosted:pay_LEGACY01', kind: 'hosted_payment_page', event: 'rebirth-2026-27', status: 'confirmed', overdue: false,
        currency: 'INR', exponent: 2, plan: 'advance', method: 'payment_page', lead: { name: 'Asha Fictional', email: 'asha@example.org' },
        attendees: [{ id: 'hosted:pay_LEGACY01-P1', position: 1, name: 'Asha Fictional', rate: 'legacy_fixed', rate_label: 'Original page', status: 'active' }],
        money: {
          amounts: { agreed_minor: 750000, charges_minor: 750000, adjustments_minor: 0, captured_minor: 375000, refunded_minor: 0, credit_minor: 0, owed_minor: null, balance_state: 'untracked' },
          payments: [{ ref: 'pay_LEGACY01', kind: 'payment_page', amount_minor: 375000, currency: 'INR', captured_at: T0 }],
          refunds: [], transfers: [],
        },
        created_at: T0,
      },
    });
    expect(hosted.json.outcome).toBe('applied');
    const fin = await crm('/read/external-bookings', 'fin1');
    const h = fin.json.bookings.find((x: any) => x.kind === 'hosted_payment_page');
    expect(h.adminUrl).toBeNull();
    expect(h.indicators).toEqual(expect.arrayContaining(['balance_untracked', 'possible_duplicate_coverage']));
    expect(h.money).toMatchObject({ owedMinor: null, balanceState: 'untracked' });
    const sg = fin.json.bookings.find((x: any) => x.kind === 'shared_ground');
    expect(sg.adminUrl).toBe('https://bookings.thecommonground.living/admin/booking/RG-GROUP001');

    // A refund with the source still showing a balance is an exception, never "outstanding" silently.
    await put(body(2, {}, {}, {
      amounts: { agreed_minor: 34000, charges_minor: 34000, adjustments_minor: -4500, captured_minor: 17000, refunded_minor: 5000, credit_minor: 9000, owed_minor: 17500, balance_state: 'tracked' },
      refunds: [{ ref: 'rfnd_FIXTURE1', payment_ref: 'pay_GROUPADV1', amount_minor: 5000, currency: 'USD' }],
    }));
    const after = (await crm('/read/external-bookings', 'fin1')).json.bookings.find((x: any) => x.kind === 'shared_ground');
    expect(after.indicators).toContain('refund_with_balance');
    expect(after.money).toMatchObject({ refundedMinor: 5000, creditMinor: 9000 });

    // Another booking claiming an already imported payment is held, not applied.
    const clash = await put(body(1, {}, { external_id: 'RG-CLASH001', attendees: [{ id: 'RG-CLASH001-P1', name: 'X', rate: 'low', status: 'active' }] }, {
      payments: [{ ref: 'pay_LEGACY01', kind: 'online', amount_minor: 375000, currency: 'INR' }],
    }));
    expect(clash.json.outcome).toBe('quarantined');
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_bookings WHERE external_id = 'RG-CLASH001'`)).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_payments WHERE payment_ref = 'pay_LEGACY01'`)).toBe(1);
  });

  it('tracks own-tent guests by ticket label only: mixed, cancelled, unlabelled, same-price and expired bookings', async () => {
    await setup();
    const guest = (ref: string, n: number, over: Over) => ({ id: `${ref}-P${n}`, position: n, name: `Guest ${n}`, rate: 'low', rate_label: 'Pitch your own tent', amount_minor: 590000, status: 'active', ...over });
    const send = async (ref: string, attendees: unknown[], over: Over = {}, rev = 1) =>
      expect((await put(body(rev, {}, { external_id: ref, lead: { name: ref, email: `${ref.toLowerCase()}@example.org` }, attendees, ...over }, { payments: [] }))).status).toBe(200);
    await send('RG-MIXED001', [
      guest('RG-MIXED001', 1, { rate_label: 'Participation Fee' }), // shared stay at the same price
      guest('RG-MIXED001', 2, {}),
      guest('RG-MIXED001', 3, { name: null }),
      guest('RG-MIXED001', 4, { status: 'cancelled' }),
      guest('RG-MIXED001', 5, { rate_label: null }),
    ]);
    await send('RG-EXPIRED1', [guest('RG-EXPIRED1', 1, {})], { status: 'expired' });
    const list = await crm('/read/external-bookings', 'coord1');
    const own = (ref: string) => list.json.bookings.find((b: any) => b.externalId === ref);
    expect(own('RG-MIXED001')).toMatchObject({ places: 4, ownTentGuests: ['Guest 2', null] });
    const report = async () => (await crm('/read/external-bookings/report?event=rebirth-2026-27', 'coord1')).json.report.ownTent;
    expect(await report()).toMatchObject({ bookingsByStatus: { confirmed: 1, expired: 1 }, placesByStatus: { confirmed: 2, expired: 1 } });
    // A later revision that moves a guest to a shared stay is followed.
    await send('RG-MIXED001', [guest('RG-MIXED001', 1, { rate_label: 'Participation Fee' }), guest('RG-MIXED001', 2, {})], {}, 2);
    expect(await report()).toMatchObject({ placesByStatus: { confirmed: 1 } });
  });

  it('reports per currency without mixed-currency arithmetic and keeps money away from non-finance users', async () => {
    await setup();
    await put(body(1));
    await put(body(1, {}, {
      external_id: 'RG-INRSOLO1', currency: 'INR', lead: { name: 'Solo', email: 'solo@example.org' },
      attendees: [{ id: 'RG-INRSOLO1-P1', name: 'Solo', rate: 'low', amount_minor: 750000, status: 'active' }],
    }, {
      amounts: { agreed_minor: 750000, charges_minor: 750000, adjustments_minor: 0, captured_minor: 750000, refunded_minor: 0, credit_minor: 0, owed_minor: 0, balance_state: 'tracked' },
      payments: [{ ref: 'pay_INRSOLO1', kind: 'online', amount_minor: 750000, currency: 'INR', captured_at: T0, fee_inr_paise: 17700, tax_inr_paise: 3186, base_inr_paise: 750000 }],
    }));
    const rep = await crm('/read/external-bookings/report?event=rebirth-2026-27', 'fin1');
    expect(rep.status).toBe(200);
    const r = rep.json.report;
    expect(r.byCurrency.map((c: any) => [c.currency, c.agreedMinor, c.capturedMinor, c.owedTrackedMinor])).toEqual([
      ['INR', 750000, 750000, 0],
      ['USD', 34000, 17000, 17000],
    ]);
    expect(r.providerInr.baseInrPaise).toEqual({ minor: 2170000, counted: 2, missing: 0 });
    expect(r.settlements).toEqual({ available: false, settledInrPaise: { minor: 0, counted: 0, missing: 2 } });
    expect(r.placesByStatus.confirmed).toBe(4);
    expect(rep.json.event).toMatchObject({ capacity: 50, remaining: 47 });

    const plain = await crm('/read/external-bookings/report?event=rebirth-2026-27', 'coord1');
    expect(plain.json.finance).toBe(false);
    expect(plain.json.report.byCurrency).toEqual([]);
    const list = await crm('/read/external-bookings', 'coord1');
    const text = JSON.stringify(list.json);
    expect(text).not.toMatch(/agreedMinor|capturedMinor|pay_|amountMinor|"money"/);
    const detail = await crm('/read/external-booking/rebirth-booking/live/RG-GROUP001', 'coord1');
    expect(detail.status).toBe(200);
    expect(detail.json.payments).toBeUndefined();
    expect(detail.json.attendees[0].amountMinor).toBeUndefined();
    expect((await crm('/read/external-booking/rebirth-booking/live/RG-GROUP001', 'fin1')).json.payments).toHaveLength(1);
    // No CRM access at all: refused.
    expect((await crm('/read/external-bookings', 'plain1')).status).toBe(403);
    // Quarantined bodies (names, amounts) are finance-only.
    await put(body(1, {}, { status: 'cancelled' }));
    expect((await crm('/read/external-bookings/reviews', 'coord1')).json.quarantine[0].payload).toBeUndefined();
    expect((await crm('/read/external-bookings/reviews', 'fin1')).json.quarantine[0].payload).toContain('RG-GROUP001');
  });

  it('kill switch pauses ingest without losing the update; status flag only while enabled', async () => {
    await setup();
    const st = await crm('/status', 'coord1');
    expect(st.json.externalBookings).toEqual({ enabled: true });
    expect((await crm('/commands/ext_source.set_state', 'coord1', { source: 'rebirth-booking', environment: 'live', state: 'paused', reason: 'x', expectedRev: 0 })).json.error).toBe('forbidden');
    expect((await crm('/commands/ext_source.set_state', 'owner1', { source: 'rebirth-booking', environment: 'live', state: 'paused', reason: 'rehearsal', expectedRev: 0 })).json.ok).toBe(true);
    const paused = await put(body(1));
    expect(paused).toMatchObject({ status: 503, json: { error: 'integration_paused' } });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_bookings`)).toBe(0);
    await crm('/commands/ext_source.set_state', 'owner1', { source: 'rebirth-booking', environment: 'live', state: 'active', reason: 'resume', expectedRev: 1 });
    expect((await put(body(1))).json.outcome).toBe('applied');

    fx!.env.EXT_BOOKINGS_ENABLED = '0';
    expect((await crm('/status', 'coord1')).json.externalBookings).toBeUndefined();
    expect((await crm('/read/external-bookings', 'coord1')).status).toBe(404);
  });

  it('interrupted writes leave nothing behind and the retry applies once (CRM temporarily unavailable)', async () => {
    await setup();
    const realDb = fx!.env.DB;
    let failWrites = true;
    fx!.env.DB = new Proxy(realDb, {
      get(target, prop) {
        if (prop === 'batch') {
          return async (stmts: D1PreparedStatement[]) => {
            if (failWrites && stmts.length > 8) throw new Error('D1 unavailable (fixture)');
            return target.batch(stmts);
          };
        }
        const v = (target as any)[prop];
        return typeof v === 'function' ? v.bind(target) : v;
      },
    }) as D1Database;
    const down = await put(body(1));
    expect(down).toMatchObject({ status: 503, json: { error: 'busy' } });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_revisions`)).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_bookings`)).toBe(0);
    failWrites = false;
    expect((await put(body(1))).json.outcome).toBe('applied');
    expect((await put(body(1))).json.outcome).toBe('duplicate');
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ext_attendees`)).toBe(3);
  });

  it('team coordination is editable with revisions; event mapping keeps one seat authority per Event', async () => {
    await setup();
    await put(body(1));
    const base = { source: 'rebirth-booking', environment: 'live', externalId: 'RG-GROUP001' };
    const c1 = await crm('/commands/ext_booking.coordinate', 'coord1', { ...base, expectedRev: 0, assigneeId: 'coord1', arrival: 'expected', followUpOn: '2026-12-20', teamNote: 'Pick up from station' });
    expect(c1.json).toMatchObject({ ok: true, result: { rev: 1 } });
    expect((await crm('/commands/ext_booking.coordinate', 'coord1', { ...base, expectedRev: 0, arrival: 'arrived' })).json.error).toBe('stale');
    expect((await crm('/commands/ext_booking.coordinate', 'coord1', { ...base, expectedRev: 1, assigneeId: 'nobody' })).json.error).toBe('invalid_input');
    // Coordination cannot touch authoritative fields.
    expect((await crm('/commands/ext_booking.coordinate', 'coord1', { ...base, expectedRev: 1, status: 'cancelled' })).json.error).toBe('invalid_input');
    await put(body(2, {}, { status: 'exception' }));
    const row = (await crm('/read/external-booking/rebirth-booking/live/RG-GROUP001', 'coord1')).json.booking;
    expect(row).toMatchObject({ status: 'exception', coordination: { arrival: 'expected', assigneeId: 'coord1', rev: 1 } });
    expect(row.indicators).toContain('unmapped_event');

    // Map the source event to the canonical Event (configure capability required).
    expect((await crm('/commands/ext_event.map', 'coord1', { source: 'rebirth-booking', environment: 'live', sourceEventId: 'rebirth-2026-27', eventRecordId: 'ev_rebirth', expectedRev: 1 })).json.error).toBe('forbidden');
    expect((await crm('/commands/ext_event.map', 'owner1', { source: 'rebirth-booking', environment: 'live', sourceEventId: 'rebirth-2026-27', eventRecordId: 'ev_rebirth', expectedRev: 1 })).json.ok).toBe(true);
    // A CRM edition on the externally managed Event is refused.
    const ed = await crm('/commands/edition.upsert', 'owner1', { eventRecordId: 'ev_rebirth', programmeSlug: 'tribal-habitat-workshop', title: 'Rebirth as edition', state: 'draft' });
    expect(ed.json).toMatchObject({ ok: false, error: 'invalid_input', detail: { reason: 'event_managed_externally' } });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_editions WHERE event_record_id = 'ev_rebirth'`)).toBe(0);
    // And an Event that has a CRM edition cannot be mapped to an external source.
    await fx!.db.prepare(
      `INSERT INTO crm_editions (id, event_record_id, programme_slug, title, created_by, created_at, updated_at)
       VALUES ('ed1', 'ev_native', 'tribal-habitat-workshop', 'Native workshop', 'owner1', 1, 1)`,
    ).run();
    const remap = await crm('/commands/ext_event.map', 'owner1', { source: 'rebirth-booking', environment: 'live', sourceEventId: 'rebirth-2026-27', eventRecordId: 'ev_native', expectedRev: 2 });
    expect(remap.json.detail?.reason).toBe('event_has_crm_edition');
    const list = await crm('/read/external-bookings', 'coord1');
    expect(list.json.events[0]).toMatchObject({ eventRecordId: 'ev_rebirth', eventTitle: 'Rebirth Gathering 2026–27' });
    expect(list.json.bookings[0].indicators).not.toContain('unmapped_event');
  });

  it('accepts a v1 body with money marked unavailable (display strings never parsed)', async () => {
    await setup();
    const v1 = { revision: 1, booking: { ...body(1).booking, kind: undefined, exponent: undefined, money: { total: '$340.00', paid: '$170.00', balance: '$170.00', read_only: true } } };
    expect((await put(v1)).json.outcome).toBe('applied');
    const m = await fx!.db.prepare(`SELECT amounts_available, agreed_minor, balance_state FROM crm_ext_booking_money`).first<any>();
    expect(m).toEqual({ amounts_available: 0, agreed_minor: null, balance_state: 'unavailable' });
    const dto = (await crm('/read/external-bookings', 'fin1')).json.bookings[0];
    expect(dto.indicators).toContain('money_unavailable');
    expect(dto.money.display.total).toBe('$340.00');
  });
});

describe('P5A-R: corrected Rebirth semantics and review coverage on the receiver', () => {
  it('an unexplained refund pauses collection: finance sees the pause and the split total, others only a review', async () => {
    await setup();
    // A refund issued in the Razorpay Dashboard without an approved request: recorded as evidence, the balance rises,
    // and Rebirth opens refund_unreconciled, which pauses links, reminders and overdue flags.
    expect((await put(body(1, {}, { exceptions: [{ kind: 'refund_unreconciled', status: 'open' }] }, {
      amounts: { agreed_minor: 34000, charges_minor: 34000, adjustments_minor: 0, captured_minor: 17000, refunded_minor: 17000, credit_minor: 0, owed_minor: 34000, balance_state: 'tracked' },
      refunds: [{ ref: 'rfnd_DASH1', payment_ref: 'pay_GROUPADV1', amount_minor: 17000, currency: 'USD' }],
    }))).status).toBe(200);
    // The source event is not linked to a Workspace Event in this fixture (unmapped_event is expected).
    const own = (b: { indicators: string[] }) => b.indicators.filter((i) => i !== 'unmapped_event');
    const fin = (await crm('/read/external-bookings', 'fin1')).json.bookings[0];
    expect(own(fin)).toEqual(['collection_paused']);
    const coord = (await crm('/read/external-bookings', 'coord1')).json.bookings[0];
    expect(own(coord)).toEqual(['source_exception']);
    const rep = (await crm('/read/external-bookings/report?event=rebirth-2026-27', 'fin1')).json.report;
    expect(rep.byCurrency[0]).toMatchObject({ currency: 'USD', owedTrackedMinor: 34000, owedCollectionPausedMinor: 34000, collectionPausedBookings: 1 });
    expect(rep.exceptions.collection_paused).toBe(1);
    const plainRep = (await crm('/read/external-bookings/report?event=rebirth-2026-27', 'coord1')).json.report;
    expect(plainRep.exceptions.collection_paused).toBe(0);
    expect(plainRep.exceptions.source_exception).toBe(1);

    // A leader records the intent ("reduce", place kept): the hold resolves and the remaining balance is collectible.
    expect((await put(body(2, {}, { exceptions: [{ kind: 'refund_unreconciled', status: 'resolved' }] }, {
      amounts: { agreed_minor: 34000, charges_minor: 34000, adjustments_minor: -17000, captured_minor: 17000, refunded_minor: 17000, credit_minor: 0, owed_minor: 17000, balance_state: 'tracked' },
      refunds: [{ ref: 'rfnd_DASH1', payment_ref: 'pay_GROUPADV1', amount_minor: 17000, currency: 'USD' }],
    }))).status).toBe(200);
    expect(own((await crm('/read/external-bookings', 'fin1')).json.bookings[0])).toEqual(['refund_with_balance']);
    const after = (await crm('/read/external-bookings/report?event=rebirth-2026-27', 'fin1')).json.report.byCurrency[0];
    expect([after.owedTrackedMinor, after.owedCollectionPausedMinor, after.collectionPausedBookings]).toEqual([17000, 0, 0]);
  });

  it('review lists say when they are truncated, and how many items are withheld, without revealing them', async () => {
    await setup();
    const rows = Array.from({ length: 51 }, (_, i) => `('rebirth-booking', 'live', 'ev-unmapped-${String(i).padStart(2, '0')}', NULL, ${i + 1})`);
    await fx!.db.prepare(`INSERT INTO crm_ext_event_map (source_system, environment, source_event_id, event_record_id, first_seen_at) VALUES ${rows.join(', ')}`).run();
    const r = (await crm('/read/external-bookings/reviews', 'coord1')).json;
    expect(r.unmappedEvents).toHaveLength(50);
    expect(r.coverage.unmappedEvents).toEqual({ limit: 50, truncated: true, withheld: 0 });
    expect(r.coverage.identity).toEqual({ limit: 200, truncated: false, withheld: 0 });
    expect(r.coverage.quarantine).toEqual({ limit: 100, truncated: false, withheld: 0 });
  });
});

