// P5A review closure: linked-record authority for imported Rebirth bookings, in both Workspace permission modes.
// Adversarial: restricted People/Events, unmatched and unmapped imports, wrong record kinds, and authority changes
// injected between a read's first and final checks, or between a command's plan and its commit.
// Fictional fixtures on disposable D1 only.
import { afterEach, describe, expect, it } from 'vitest';
import type { Env } from '../worker/auth';
import { crmApi } from '../worker/crm';
import { extBookingsIngestApi } from '../worker/crm/externalBookings';
import { openAuditFixture, ctx, type AuditFixture } from './audit-fixture';

const LIVE_TOKEN = 'live-fixture-token-'.padEnd(48, 'x');
const T0 = Date.parse('2026-12-02T10:00:00Z');
let fx: AuditFixture | undefined;
afterEach(async () => {
  await fx?.dispose();
  fx = undefined;
});

async function setup(permissions: 'on' | 'off') {
  fx = await openAuditFixture(
    [
      { id: 'owner1', role: 'admin' },
      { id: 'fin1', role: 'member' },
      { id: 'coord1', role: 'member' },
      { id: 'cfg1', role: 'member' },
      { id: 'plain1', role: 'member' },
    ],
    { CRM_ENABLED: '1', EXT_BOOKINGS_ENABLED: '1', EXT_BOOKINGS_REBIRTH_LIVE_TOKEN: LIVE_TOKEN } as Partial<Env>,
  );
  const now = Date.now();
  const rec = (title: string, boardId: string) => JSON.stringify({ boardId, title });
  await fx.db.batch([
    fx.db.prepare(`UPDATE users SET workspace_role = CASE id WHEN 'owner1' THEN 'owner' ELSE 'member' END`),
    fx.db.prepare(
      `INSERT INTO crm_capability_grants (user_id, capability, scope, granted_by, granted_at) VALUES
       ('fin1', 'crm.access', '*', 'owner1', 1), ('fin1', 'crm.finance.read', '*', 'owner1', 1),
       ('coord1', 'crm.access', '*', 'owner1', 1),
       ('cfg1', 'crm.access', '*', 'owner1', 1), ('cfg1', 'crm.configure', '*', 'owner1', 1)`,
    ),
    fx.db.prepare(
      `INSERT INTO spaces (id, name, default_access, created_by, created_at) VALUES
       ('space-restricted', 'Restricted', 'private', 'owner1', ?), ('space-team', 'Team', 'private', 'owner1', ?)`,
    ).bind(now, now),
    fx.db
      .prepare(
        `INSERT INTO records (id, collection, data, field_ts, seq, updated_at, space_id) VALUES
         ('db_events', 'boards', ?, '{}', 1, ?, 'space-core'),
         ('db_people', 'boards', ?, '{}', 1, ?, 'space-core'),
         ('db_people_r', 'boards', ?, '{}', 1, ?, 'space-restricted'),
         ('db_events_r', 'boards', ?, '{}', 1, ?, 'space-restricted'),
         ('db_people_t', 'boards', ?, '{}', 1, ?, 'space-team'),
         ('db_notes', 'boards', ?, '{}', 1, ?, 'space-core'),
         ('ev_rebirth', 'tasks', ?, '{}', 1, ?, 'space-core'),
         ('ev_other', 'tasks', ?, '{}', 1, ?, 'space-core'),
         ('ev_secret', 'tasks', ?, '{}', 1, ?, 'space-restricted'),
         ('p_asha', 'tasks', ?, '{}', 1, ?, 'space-core'),
         ('p_secret', 'tasks', ?, '{}', 1, ?, 'space-restricted'),
         ('p_team', 'tasks', ?, '{}', 1, ?, 'space-team'),
         ('task_note', 'tasks', ?, '{}', 1, ?, 'space-core')`,
      )
      .bind(
        JSON.stringify({ name: 'Events', templateDbKey: 'events' }), now,
        JSON.stringify({ name: 'People', templateDbKey: 'people' }), now,
        JSON.stringify({ name: 'People', templateDbKey: 'people' }), now,
        JSON.stringify({ name: 'Events', templateDbKey: 'events' }), now,
        JSON.stringify({ name: 'People', templateDbKey: 'people' }), now,
        JSON.stringify({ name: 'Notes' }), now,
        rec('Rebirth Gathering', 'db_events'), now,
        rec('Another event', 'db_events'), now,
        rec('Restricted retreat', 'db_events_r'), now,
        rec('Asha Fictional', 'db_people'), now,
        rec('Restricted Person', 'db_people_r'), now,
        rec('Team Person', 'db_people_t'), now,
        rec('Just a task', 'db_notes'), now,
      ),
    fx.db.prepare(
      `INSERT INTO crm_endpoints (id, person_id, kind, value_raw, value_norm, created_by, created_at, updated_at) VALUES
       ('ep1', 'p_asha', 'email', 'asha@example.org', 'asha@example.org', 'owner1', 1, 1),
       ('ep2', 'p_secret', 'email', 'secret@example.org', 'secret@example.org', 'owner1', 1, 1),
       ('ep3', 'p_team', 'email', 'team@example.org', 'team@example.org', 'owner1', 1, 1)`,
    ),
  ]);
  for (const [id, email, event] of [
    ['RG-PUB', 'asha@example.org', 'rebirth'],
    ['RG-SEC', 'secret@example.org', 'rebirth'],
    ['RG-TEAM', 'team@example.org', 'rebirth'],
    ['RG-UNM', 'nobody@example.org', 'rebirth'],
    ['RG-SECEV', 'asha@example.org', 'secret-ev'],
    ['RG-UNMAP', 'asha@example.org', 'unmapped-ev'],
  ] as const) {
    expect((await put(body(id, email, event, 1))).status).toBe(200);
  }
  // The owner (a member of every space) maps the events.
  for (const [sourceEventId, eventRecordId] of [['rebirth', 'ev_rebirth'], ['secret-ev', 'ev_secret']] as const) {
    const r = await crm('/commands/ext_event.map', 'owner1', { source: 'rebirth-booking', environment: 'live', sourceEventId, eventRecordId, expectedRev: await evRev(sourceEventId) });
    expect(r.json, JSON.stringify(r.json)).toMatchObject({ ok: true });
  }
  if (permissions === 'on') {
    await fx.db.batch([
      fx.db.prepare(`UPDATE access_state SET enabled = 1 WHERE id = 1`),
      fx.db
        .prepare(
          `INSERT INTO space_members (space_id, user_id, role, access, updated_at) VALUES
           ('space-restricted', 'owner1', 'admin', 'allow', ?),
           ('space-team', 'owner1', 'admin', 'allow', ?), ('space-team', 'coord1', 'editor', 'allow', ?),
           ('space-team', 'fin1', 'editor', 'allow', ?), ('space-team', 'cfg1', 'editor', 'allow', ?)`,
        )
        .bind(now, now, now, now, now),
    ]);
  }
}

function body(id: string, email: string, event: string, rev: number) {
  return {
    v: 2,
    revision: rev,
    source: { system: 'rebirth-booking', environment: 'live' },
    booking: {
      external_id: id, kind: 'shared_ground', event, status: 'confirmed', overdue: false, currency: 'INR', exponent: 2,
      plan: 'full', method: 'online', catalogue_version: 'fixture', lead: { name: 'Lead ' + id, email },
      attendees: [{ id: id + '-P1', position: 1, name: 'Lead ' + id, rate: 'low', rate_label: 'Shared Ground', amount_minor: 750000, status: 'active' }],
      money: {
        total: '₹7,500', paid: '₹7,500', balance: '₹0', read_only: true,
        amounts: { agreed_minor: 750000, charges_minor: 750000, adjustments_minor: 0, captured_minor: 750000, refunded_minor: 0, credit_minor: 0, owed_minor: 0, balance_state: 'tracked' },
        payments: [{ ref: 'pay_' + id.replace(/-/g, ''), kind: 'online', amount_minor: 750000, currency: 'INR', captured_at: T0, fee_inr_paise: 17700, tax_inr_paise: 3186, base_inr_paise: 750000, settlement_id: null, settled_inr_paise: null }],
        refunds: [], transfers: [],
      },
      exceptions: [], created_at: T0, confirmed_at: T0, cancelled_at: null, hold_expires_at: null, updated_at: T0,
    },
    event_state: { id: event, capacity: 50, used: 6, remaining: 44, sales_paused: false, observed_at: T0 },
  };
}

async function put(payload: ReturnType<typeof body>) {
  const res = await extBookingsIngestApi.request('/', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${LIVE_TOKEN}`, 'Idempotency-Key': `${payload.booking.external_id}:${payload.revision}` },
    body: JSON.stringify(payload),
  }, fx!.env, ctx);
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

async function crm(path: string, actor: string, cmd?: Record<string, unknown>, opts: { env?: Env; requestId?: string } = {}) {
  const res = await crmApi.request(
    path,
    {
      method: cmd ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${fx!.token(actor)}`, ...(cmd ? { 'Content-Type': 'application/json' } : {}) },
      ...(cmd ? { body: JSON.stringify({ requestId: opts.requestId ?? `req-${Math.random().toString(36).slice(2, 12)}`, input: cmd }) } : {}),
    },
    opts.env ?? fx!.env,
    ctx,
  );
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

/**
 * An env whose D1 runs `hook` once, right after the first statement whose SQL contains `fragment` has executed
 * (inside a batch, or through first/all/run). Everything else is the real binding.
 */
function hookedEnv(fragment: string, hook: () => Promise<unknown>): Env {
  const db = fx!.db;
  let armed = true;
  const fire = async () => {
    if (armed) {
      armed = false;
      await hook();
    }
  };
  // Wrapper statements keep the real (cross-boundary) statement and are unwrapped before the real batch runs.
  type Wrapped = { __real: D1PreparedStatement };
  const wrap = (real: D1PreparedStatement): D1PreparedStatement =>
    ({
      __real: real,
      bind: (...a: unknown[]) => wrap(real.bind(...a)),
      first: async (...a: unknown[]) => {
        const out = await (real.first as (...x: unknown[]) => Promise<unknown>)(...a);
        await fire();
        return out;
      },
      all: async () => {
        const out = await real.all();
        await fire();
        return out;
      },
      run: async () => {
        const out = await real.run();
        await fire();
        return out;
      },
      raw: (...a: unknown[]) => (real.raw as (...x: unknown[]) => unknown)(...a),
    }) as unknown as D1PreparedStatement;
  const proxy = new Proxy(db, {
    get(target, prop) {
      if (prop === 'prepare') return (sql: string) => (sql.includes(fragment) ? wrap(target.prepare(sql)) : target.prepare(sql));
      if (prop === 'batch') {
        return async (stmts: D1PreparedStatement[]) => {
          const hit = stmts.some((s) => (s as unknown as Wrapped).__real);
          const out = await target.batch(stmts.map((s) => (s as unknown as Wrapped).__real ?? s));
          if (hit) await fire();
          return out;
        };
      }
      const v = Reflect.get(target, prop);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  return { ...fx!.env, DB: proxy };
}

const evRev = async (sourceEventId: string) =>
  (await fx!.db.prepare(`SELECT rev FROM crm_ext_event_map WHERE source_event_id = ?`).bind(sourceEventId).first<{ rev: number }>())?.rev ?? 0;
const ids = (r: { json: Record<string, any> }) => (r.json.bookings as { externalId: string }[]).map((b) => b.externalId).sort();
const BOOKING_SELECT_FRAGMENT = 'FROM crm_ext_bookings b';

describe('P5A authorization: permissions ON (records restricted by Space membership)', () => {
  it('counts only visible confirmed leads needing a person on Home', async () => {
    await setup('on');
    await fx!.db.prepare(`UPDATE crm_ext_bookings SET person_id = NULL, match_state = 'unmatched'
      WHERE external_id IN ('RG-SECEV', 'RG-TEAM')`).run();
    const coordinator = await crm('/read/rebirth-follow-ups', 'coord1');
    expect(coordinator.json.sources).toMatchObject([{ confirmedWithoutPerson: 0 }]);
    const before = await crm('/read/rebirth-follow-ups', 'cfg1');
    expect(before.json.sources).toMatchObject([{ environment: 'live', confirmedWithoutPerson: 2 }]);
    expect(before.json.limited).toBe(true);
    await fx!.db.prepare(`UPDATE crm_ext_bookings SET match_state = 'manual_unlinked'
      WHERE external_id = 'RG-TEAM'`).run();
    const after = await crm('/read/rebirth-follow-ups', 'cfg1');
    expect(after.json.sources).toMatchObject([{ confirmedWithoutPerson: 1 }]);
  });

  it('shows only mapped readable Rebirth milestones and independently gates My Work and finance summaries', async () => {
    await setup('on');
    await fx!.db.batch([
      fx!.db.prepare(`UPDATE crm_ext_bookings SET exceptions_json = '[{"kind":"refund_pending","status":"open"}]'
        WHERE external_id IN ('RG-PUB', 'RG-SEC', 'RG-SECEV')`),
      fx!.db.prepare(`INSERT INTO crm_ext_coordination
        (source_system, environment, external_id, assignee_id, arrival, follow_up_on, rev, updated_by, updated_at)
        VALUES ('rebirth-booking', 'live', 'RG-PUB', NULL, 'arrived', '2026-11-01', 1, 'owner1', ?),
               ('rebirth-booking', 'live', 'RG-SEC', NULL, 'expected', '2026-11-01', 1, 'owner1', ?),
               ('rebirth-booking', 'live', 'RG-TEAM', 'fin1', 'expected', '2026-11-01', 1, 'owner1', ?)`)
        .bind(T0, T0, T0),
    ]);
    const first = await crm('/read/timeline?subject=p_asha&limit=1', 'coord1');
    expect(first.status).toBe(200);
    expect(first.json.partial).toBe(true);
    expect(first.json.items).toMatchObject([{ kind: 'rebirth_booking', rebirthBooking: { externalId: 'RG-PUB', environment: 'live' } }]);
    const next = await crm(`/read/timeline?subject=p_asha&cursor=${encodeURIComponent(first.json.next)}`, 'coord1');
    expect(next.json.items.map((item: { id: string }) => item.id)).toHaveLength(2);
    expect(JSON.stringify({ first, next })).not.toMatch(/RG-SECEV|RG-UNMAP|Restricted retreat|refund_pending|750000/);
    expect((await crm('/read/timeline?subject=p_secret', 'coord1')).status).toBe(404);

    const coord = await crm('/read/rebirth-follow-ups', 'coord1');
    expect(coord.json.items).toMatchObject([{ externalId: 'RG-PUB', assignedToMe: false }]);
    expect(coord.json.sources).toMatchObject([{ collectionPaused: null }]);
    expect(coord.json.limited).toBe(true);
    const finance = await crm('/read/rebirth-follow-ups', 'fin1');
    expect(finance.json.items.map((item: { externalId: string }) => item.externalId).sort()).toEqual(['RG-PUB', 'RG-TEAM']);
    expect(finance.json.sources).toMatchObject([{ collectionPaused: 1 }]);
    const revoked = hookedEnv('WITH recent AS MATERIALIZED', () => fx!.db.prepare(`DELETE FROM crm_capability_grants
      WHERE user_id = 'fin1' AND capability = 'crm.finance.read'`).run());
    const after = await crm('/read/rebirth-follow-ups', 'fin1', undefined, { env: revoked });
    expect(after.json.sources).toMatchObject([{ collectionPaused: null }]);
    expect(after.json.items).toEqual(finance.json.items);
  });

  it('withholds an imported row if it is relinked after the timeline or report samples it', async () => {
    await setup('on');
    const relink = () => fx!.db.prepare(`UPDATE crm_ext_bookings SET person_id = 'p_secret' WHERE external_id = 'RG-PUB'`).run();
    const timeline = await crm('/read/timeline?subject=p_asha', 'coord1', undefined, { env: hookedEnv('MAX(COALESCE(b.src_created_at', relink) });
    expect(timeline.status).toBe(200);
    expect(timeline.json.items).toEqual([]);
    expect(timeline.json.partial).toBe(true);
    await fx!.db.prepare(`UPDATE crm_ext_bookings SET person_id = 'p_asha' WHERE external_id = 'RG-PUB'`).run();
    const report = await crm('/read/external-bookings/report?event=rebirth', 'fin1', undefined, { env: hookedEnv(BOOKING_SELECT_FRAGMENT, relink) });
    expect(report).toMatchObject({ status: 404, json: { error: 'not_found' } });
  });

  it('withholds the whole booking, its attendees, money, reviews and report contribution unless every linked record is readable now', async () => {
    await setup('on');
    // coord1: CRM access, member of space-team only.
    const list = await crm('/read/external-bookings?event=rebirth', 'coord1');
    expect(list.status).toBe(200);
    expect(ids(list)).toEqual(['RG-PUB', 'RG-TEAM']);
    expect(list.json.withheld).toBe(2); // RG-SEC (restricted Person) and RG-UNM (no Person: reviewers only)
    expect(list.json.finance).toBe(false);
    expect(list.json.bookings[0].money).toBeUndefined();
    const all = await crm('/read/external-bookings', 'coord1');
    expect(ids(all)).toEqual(['RG-PUB', 'RG-TEAM']); // RG-SECEV (restricted Event) and RG-UNMAP (unmapped) withheld
    expect((all.json.events as { sourceEventId: string }[]).map((e) => e.sourceEventId)).toEqual(['rebirth']);
    for (const id of ['RG-SEC', 'RG-UNM', 'RG-SECEV', 'RG-UNMAP']) {
      expect((await crm(`/read/external-booking/rebirth-booking/live/${id}`, 'coord1')).status).toBe(404);
    }
    expect((await crm('/read/external-bookings?person=p_secret', 'coord1')).json.bookings).toEqual([]);
    expect((await crm('/read/external-bookings/report?event=secret-ev', 'coord1')).status).toBe(404);
    expect((await crm('/read/external-bookings/report?event=unmapped-ev', 'coord1')).status).toBe(404);
    const report = await crm('/read/external-bookings/report?event=rebirth', 'coord1');
    expect(report.json.report.bookingsByStatus.confirmed).toBe(2);
    expect(report.json.completeness).toMatchObject({ state: 'partial', withheldBookings: 2 });
    expect(report.json.completeness.reasons).toContain('restricted_bookings_withheld');
    expect(report.json.maxRevision).toBeNull(); // restore floor is for configure holders only
    const reviews = await crm('/read/external-bookings/reviews', 'coord1');
    expect(reviews.json.identity).toEqual([]);
    expect(reviews.json.unmappedEvents).toEqual([]);
    // Counts only: the reader learns that review items exist, never what they are.
    expect(reviews.json.coverage.identity).toMatchObject({ truncated: false });
    expect(reviews.json.coverage.identity.withheld + reviews.json.coverage.unmappedEvents.withheld).toBeGreaterThan(0);
    expect(JSON.stringify(reviews.json)).not.toMatch(/RG-UNM|RG-SEC|unmapped-ev|secret-ev/);

    // cfg1 (crm.configure, reviewer): sees unmatched and unmapped imports, never the restricted Person or Event.
    const cfgAll = await crm('/read/external-bookings', 'cfg1');
    expect(ids(cfgAll)).toEqual(['RG-PUB', 'RG-TEAM', 'RG-UNM', 'RG-UNMAP']);
    expect((await crm('/read/external-booking/rebirth-booking/live/RG-SEC', 'cfg1')).status).toBe(404);
    expect((await crm('/read/external-bookings/reviews', 'cfg1')).json.identity.map((i: any) => i.externalId)).toEqual(['RG-UNM']);
    expect((await crm('/read/external-bookings/report?event=rebirth', 'cfg1')).json.maxRevision).toBe(1);

    // The owner reads everything, including money.
    const own = await crm('/read/external-bookings', 'owner1');
    expect(ids(own)).toHaveLength(6);
    expect(own.json.bookings[0].money).toBeDefined();
  });

  it('commands require current authority over every linked record and the canonical record kind; replays are re-authorised', async () => {
    await setup('on');
    const key = { source: 'rebirth-booking', environment: 'live' };
    expect((await crm('/commands/ext_booking.coordinate', 'coord1', { ...key, externalId: 'RG-SEC', expectedRev: 0, arrival: 'arrived' })).json.error).toBe('not_found');
    expect((await crm('/commands/ext_booking.coordinate', 'coord1', { ...key, externalId: 'RG-UNM', expectedRev: 0, arrival: 'arrived' })).json.error).toBe('not_found');
    // Linking: only readable records on a People database.
    expect((await crm('/commands/ext_booking.link_person', 'cfg1', { ...key, externalId: 'RG-UNM', personId: 'task_note', expectedRevision: 1 })).json.error).toBe('not_found');
    expect((await crm('/commands/ext_booking.link_person', 'cfg1', { ...key, externalId: 'RG-UNM', personId: 'p_secret', expectedRevision: 1 })).json.error).toBe('not_found');
    expect((await crm('/commands/ext_booking.link_person', 'cfg1', { ...key, externalId: 'RG-UNM', personId: 'ev_rebirth', expectedRevision: 1 })).json.error).toBe('not_found');
    // Unlinking a booking whose Person the caller cannot read is refused (it would expose the booking).
    expect((await crm('/commands/ext_booking.link_person', 'cfg1', { ...key, externalId: 'RG-SEC', personId: null, expectedRevision: 1 })).json.error).toBe('not_found');
    // Event mapping: only readable records on an Events database; a restricted current mapping cannot be taken over.
    const map = async (sourceEventId: string, eventRecordId: string | null) =>
      crm('/commands/ext_event.map', 'cfg1', { ...key, sourceEventId, eventRecordId, expectedRev: await evRev(sourceEventId) });
    expect((await map('unmapped-ev', 'task_note')).json).toMatchObject({ ok: false, error: 'not_found' });
    expect((await map('unmapped-ev', 'p_asha')).json).toMatchObject({ ok: false, error: 'not_found' });
    expect((await map('secret-ev', 'ev_other')).json).toMatchObject({ ok: false, error: 'not_found' });
    expect((await map('unmapped-ev', 'ev_other')).json.ok).toBe(true);

    // Assignee must be an active CRM account who can see the booking.
    const coord = (assigneeId: string, expectedRev: number, requestId?: string, env?: Env) =>
      crm('/commands/ext_booking.coordinate', 'coord1', { ...key, externalId: 'RG-TEAM', expectedRev, assigneeId }, { requestId, env });
    expect((await coord('plain1', 0)).json).toMatchObject({ ok: false, error: 'invalid_input' }); // no CRM access
    expect((await coord('owner1', 0)).json.ok).toBe(true);
    // Replay after losing the linked Person's Space: the stored result is not returned.
    expect((await coord('fin1', 1, 'replay-team')).json.ok).toBe(true);
    await fx!.db.prepare(`DELETE FROM space_members WHERE space_id = 'space-team' AND user_id = 'coord1'`).run();
    expect((await coord('fin1', 1, 'replay-team')).json).toMatchObject({ ok: false, error: 'forbidden' });
    expect((await crm('/read/external-booking/rebirth-booking/live/RG-TEAM', 'coord1')).status).toBe(404);
  });

  it('fences the linked Person revision and the assignee at commit', async () => {
    await setup('on');
    const key = { source: 'rebirth-booking', environment: 'live', externalId: 'RG-TEAM' };
    // The Person record changes between plan and commit: the write is refused, nothing is stored.
    const bump = hookedEnv('FROM crm_ext_coordination WHERE', () => fx!.db.prepare(`UPDATE records SET seq = seq + 1 WHERE id = 'p_team'`).run());
    const r1 = await crm('/commands/ext_booking.coordinate', 'coord1', { ...key, expectedRev: 0, arrival: 'arrived' }, { env: bump });
    expect(r1.json.ok).toBe(false);
    expect(await fx!.db.prepare(`SELECT COUNT(*) AS n FROM crm_ext_coordination`).first<{ n: number }>()).toEqual({ n: 0 });
    // The assignee loses CRM access between plan and commit: refused.
    const revoke = hookedEnv('FROM crm_ext_coordination WHERE', () => fx!.db.prepare(`DELETE FROM crm_capability_grants WHERE user_id = 'fin1'`).run());
    const r2 = await crm('/commands/ext_booking.coordinate', 'coord1', { ...key, expectedRev: 0, assigneeId: 'fin1' }, { env: revoke });
    expect(r2.json.ok).toBe(false);
    expect(await fx!.db.prepare(`SELECT COUNT(*) AS n FROM crm_ext_coordination`).first<{ n: number }>()).toEqual({ n: 0 });
  });
});

describe('P5A authorization: permissions OFF (A-19: every synced record readable)', () => {
  it('every CRM account sees every import; money and held bodies stay finance-only; record kinds are still enforced', async () => {
    await setup('off');
    const list = await crm('/read/external-bookings', 'coord1');
    expect(ids(list)).toHaveLength(6);
    expect(list.json.withheld).toBe(0);
    expect(list.json.bookings.every((b: any) => b.money === undefined)).toBe(true);
    expect((await crm('/read/external-booking/rebirth-booking/live/RG-SEC', 'coord1')).json.payments).toBeUndefined();
    const fin = await crm('/read/external-booking/rebirth-booking/live/RG-SEC', 'fin1');
    expect(fin.json.payments).toHaveLength(1);
    expect((await crm('/read/external-bookings/report?event=rebirth', 'coord1')).json.report.byCurrency).toEqual([]);
    expect((await crm('/read/external-bookings/reviews', 'coord1')).json.identity.map((i: any) => i.externalId)).toEqual(['RG-UNM']);
    const key = { source: 'rebirth-booking', environment: 'live' };
    expect((await crm('/commands/ext_booking.link_person', 'coord1', { ...key, externalId: 'RG-UNM', personId: 'task_note', expectedRevision: 1 })).json.error).toBe('not_found');
    expect((await crm('/commands/ext_event.map', 'cfg1', { ...key, sourceEventId: 'unmapped-ev', eventRecordId: 'task_note', expectedRev: await evRev('unmapped-ev') })).json.error).toBe('not_found');
    expect((await crm('/commands/ext_booking.link_person', 'coord1', { ...key, externalId: 'RG-UNM', personId: 'p_asha', expectedRevision: 1 })).json.ok).toBe(true);
  });
});

describe.each(['on', 'off'] as const)('P5A authorization: authority changes during a read (permissions %s)', (mode) => {
  const paths = ['/read/external-bookings', '/read/external-booking/rebirth-booking/live/RG-TEAM', '/read/external-bookings/report?event=rebirth'];

  it('finance revoked mid-read: no amounts, payments or money indicators are returned', async () => {
    await setup(mode);
    for (const path of paths) {
      await fx!.db.prepare(`INSERT OR IGNORE INTO crm_capability_grants (user_id, capability, scope, granted_by, granted_at) VALUES ('fin1', 'crm.finance.read', '*', 'owner1', 1)`).run();
      const env = hookedEnv(BOOKING_SELECT_FRAGMENT, () => fx!.db.prepare(`DELETE FROM crm_capability_grants WHERE user_id = 'fin1' AND capability = 'crm.finance.read'`).run());
      const r = await crm(path, 'fin1', undefined, { env });
      expect(r.status).toBe(200);
      expect(r.json.finance).toBe(false);
      const text = JSON.stringify(r.json);
      expect(text).not.toContain('"money"');
      expect(text).not.toContain('pay_');
      expect(text).not.toContain('750000');
    }
  });

  it.each([
    ['account disabled', `UPDATE users SET disabled_at = 1 WHERE id = 'fin1'`],
    ['session revoked', `DELETE FROM sessions WHERE user_id = 'fin1'`],
    ['CRM access revoked', `DELETE FROM crm_capability_grants WHERE user_id = 'fin1'`],
  ])('%s mid-read: nothing is returned', async (_label, sql) => {
    await setup(mode);
    for (const path of paths) {
      const env = hookedEnv(BOOKING_SELECT_FRAGMENT, () => fx!.db.prepare(sql).run());
      const r = await crm(path, 'fin1', undefined, { env });
      expect(r.status).not.toBe(200);
      expect(JSON.stringify(r.json)).not.toContain('RG-');
      // restore for the next path
      await fx!.db.batch([
        fx!.db.prepare(`UPDATE users SET disabled_at = NULL WHERE id = 'fin1'`),
        fx!.db.prepare(`INSERT OR IGNORE INTO crm_capability_grants (user_id, capability, scope, granted_by, granted_at) VALUES ('fin1', 'crm.access', '*', 'owner1', 1), ('fin1', 'crm.finance.read', '*', 'owner1', 1)`),
      ]);
      if (sql.startsWith('DELETE FROM sessions')) return; // the fixture token is gone; one path is enough
    }
  });

  it('record access removed mid-read: the read fails closed (permissions on) or is unaffected (off)', async () => {
    await setup(mode);
    const env = hookedEnv(BOOKING_SELECT_FRAGMENT, () => fx!.db.prepare(`DELETE FROM space_members WHERE space_id = 'space-team' AND user_id = 'fin1'`).run());
    const r = await crm('/read/external-booking/rebirth-booking/live/RG-TEAM', 'fin1', undefined, { env });
    if (mode === 'on') {
      expect(r.status).toBe(404);
      expect(JSON.stringify(r.json)).not.toContain('Team Person');
    } else {
      expect(r.status).toBe(200);
    }
  });
});

describe('P5A: a quarantine review never marks held financial information current', () => {
  it('keeps the "newer update held" marker until the source applies a revision at least as new', async () => {
    await setup('off');
    // Revision 2 claims a payment reference another booking holds: held for review, money stays at revision 1.
    const clash = body('RG-PUB', 'asha@example.org', 'rebirth', 2);
    clash.booking.money.payments[0]!.ref = 'pay_RGSEC';
    clash.booking.money.amounts.captured_minor = 1500000;
    expect((await put(clash)).json.outcome).toBe('quarantined');
    const q = await fx!.db.prepare(`SELECT id FROM crm_ext_quarantine WHERE external_id = 'RG-PUB'`).first<{ id: string }>();
    expect((await crm('/commands/ext_quarantine.resolve', 'cfg1', { quarantineId: q!.id, resolution: 'looked at it' })).json.ok).toBe(true);
    const detail = await crm('/read/external-booking/rebirth-booking/live/RG-PUB', 'owner1');
    expect(detail.json.booking.indicators).toContain('quarantined_update');
    expect(detail.json.booking.money.capturedMinor).toBe(750000);
    expect((await crm('/read/external-bookings/report?event=rebirth', 'owner1')).json.completeness.reasons).toContain('newer_update_held');
    expect((await put(body('RG-PUB', 'asha@example.org', 'rebirth', 3))).json.outcome).toBe('applied');
    expect((await crm('/read/external-booking/rebirth-booking/live/RG-PUB', 'owner1')).json.booking.indicators).not.toContain('quarantined_update');
  });
});

describe('P5A sync integrity (receiver)', () => {
  const eventBody = (revision: number, observedAt: number, over: Record<string, unknown> = {}) => ({
    v: 2, type: 'event', revision, source: { system: 'rebirth-booking', environment: 'live' },
    event_state: { id: 'fresh-event', capacity: 40, used: 0, remaining: 40, sales_paused: false, observed_at: observedAt, ...over },
  });
  const putEvent = async (payload: Record<string, any>, idem?: string, token = LIVE_TOKEN) => {
    const res = await extBookingsIngestApi.request('/', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': idem ?? `event:${payload.event_state.id}:${payload.revision}` },
      body: JSON.stringify(payload),
    }, fx!.env, ctx);
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
  const snap = () => fx!.db.prepare(`SELECT capacity, remaining, sales_paused, source_event_revision FROM crm_ext_event_map WHERE source_event_id = 'fresh-event'`).first<any>();

  it('applies event-level changes with no booking at all; older, repeated, paused and mismatched messages are handled', async () => {
    await setup('off');
    expect((await putEvent(eventBody(1, T0 + 10))).json.outcome).toBe('applied');
    expect(await snap()).toEqual({ capacity: 40, remaining: 40, sales_paused: 0, source_event_revision: 1 });
    expect((await putEvent(eventBody(2, T0 + 20, { capacity: 60, remaining: 60, sales_paused: true }))).json.outcome).toBe('applied');
    expect((await putEvent(eventBody(2, T0 + 20, { capacity: 60, remaining: 60, sales_paused: true }))).json.outcome).toBe('ignored_older');
    expect((await putEvent(eventBody(1, T0 + 10))).json.outcome).toBe('ignored_older');
    expect(await snap()).toEqual({ capacity: 60, remaining: 60, sales_paused: 1, source_event_revision: 2 });
    expect((await putEvent(eventBody(3, T0 + 30), 'event:fresh-event:9')).status).toBe(400);
    expect((await putEvent({ ...eventBody(3, T0 + 30), source: { system: 'rebirth-booking', environment: 'test' } })).json.error).toBe('environment_mismatch');
    await fx!.db.prepare(`INSERT INTO crm_ext_sources (source_system, environment, state, rev) VALUES ('rebirth-booking', 'live', 'paused', 1)
      ON CONFLICT(source_system, environment) DO UPDATE SET state = 'paused'`).run();
    expect((await putEvent(eventBody(3, T0 + 30))).status).toBe(503);
    expect((await snap()).capacity).toBe(60);
  });

  it('refuses every request when one secret is configured for both live and test', async () => {
    await setup('off');
    fx!.env.EXT_BOOKINGS_REBIRTH_TEST_TOKEN = LIVE_TOKEN;
    const r = await put(body('RG-AMBIG', 'asha@example.org', 'rebirth', 1));
    expect(r).toMatchObject({ status: 503, json: { error: 'not_configured' } });
  });

  it('an update without amounts never discards amounts, payments, refunds or transfers received earlier', async () => {
    await setup('off');
    const v1 = { revision: 2, booking: { ...body('RG-PUB', 'asha@example.org', 'rebirth', 2).booking, money: { total: '₹7,500', paid: '₹7,500', balance: '₹0', read_only: true } } };
    const res = await extBookingsIngestApi.request('/', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${LIVE_TOKEN}`, 'Idempotency-Key': 'RG-PUB:2' },
      body: JSON.stringify(v1),
    }, fx!.env, ctx);
    expect(((await res.json()) as any).outcome).toBe('applied');
    const d = await crm('/read/external-booking/rebirth-booking/live/RG-PUB', 'owner1');
    expect(d.json.booking.money).toMatchObject({ amountsAvailable: true, capturedMinor: 750000 });
    expect(d.json.booking.indicators).toContain('money_stale');
    expect(d.json.payments).toHaveLength(1);
    expect((await crm('/read/external-bookings/report?event=rebirth', 'owner1')).json.completeness.reasons).toContain('amounts_stale');
  });

  it('keeps a payment missing from a later update (including after a source restore with a revision floor); ownership never moves', async () => {
    await setup('off');
    const two = body('RG-PUB', 'asha@example.org', 'rebirth', 2);
    two.booking.money.payments.push({ ...two.booking.money.payments[0]!, ref: 'pay_RGPUBBAL' });
    expect((await put(two)).json.outcome).toBe('applied');
    // The source is restored from a backup taken before the second payment; it resends with a revision floor.
    const restored = body('RG-PUB', 'asha@example.org', 'rebirth', 101);
    expect((await put(restored)).json.outcome).toBe('applied');
    const d = await crm('/read/external-booking/rebirth-booking/live/RG-PUB', 'owner1');
    expect(d.json.payments.map((p: any) => p.ref).sort()).toEqual(['pay_RGPUB', 'pay_RGPUBBAL']);
    expect(d.json.booking.indicators).toContain('payment_not_in_latest');
    // Another booking claiming that payment is held for review, never applied.
    const thief = body('RG-UNM', 'nobody@example.org', 'rebirth', 2);
    thief.booking.money.payments[0]!.ref = 'pay_RGPUBBAL';
    expect((await put(thief)).json.outcome).toBe('quarantined');
    expect(await fx!.db.prepare(`SELECT external_id FROM crm_ext_payments WHERE payment_ref = 'pay_RGPUBBAL'`).first()).toEqual({ external_id: 'RG-PUB' });
  });
});
