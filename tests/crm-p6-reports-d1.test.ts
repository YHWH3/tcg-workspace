import { afterEach, expect, it } from 'vitest';
import { CrmReportsResponseSchema, type CrmReport } from '../shared/crm/reports';
import { addDays, dateOnlyStartInZone, workspaceToday } from '../shared/dates';
import { crmApi } from '../worker/crm';
import type { Env } from '../worker/auth';
import { withD1Budget } from '../worker/d1budget';
import { ctx, openAuditFixture, type AuditFixture } from './audit-fixture';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const TIME_ZONE = 'Asia/Kolkata';
let fx: AuditFixture | undefined;

afterEach(async () => {
  await fx?.dispose();
  fx = undefined;
});

async function setup() {
  fx = await openAuditFixture(
    [{ id: 'owner', role: 'admin' }, { id: 'finance' }, { id: 'coord' }, { id: 'outsider' }],
    { CRM_ENABLED: '1', WORKSPACE_ENV: 'local-test' },
  );
  const db = fx.db;
  const now = Date.now();
  const today = workspaceToday(now, TIME_ZONE);
  const yesterday = addDays(today, -1)!;
  const tomorrow = addDays(today, 1)!;
  const periodStart = dateOnlyStartInZone(yesterday, TIME_ZONE)!;
  const publicSpace = 'space-core';
  const privateSpace = 'report-private';
  const insertRecord = (id: string, collection: string, data: unknown, seq: number, space = publicSpace) =>
    db.prepare(`INSERT INTO records (id,collection,data,field_ts,seq,updated_at,space_id)
        VALUES (?,?,?,'{}',?,?,?)`).bind(id, collection, JSON.stringify(data), seq, now, space);

  await db.batch([
    db.prepare("UPDATE users SET workspace_role = 'owner' WHERE id = 'owner'"),
    db.prepare("UPDATE workspace_settings SET time_zone = ? WHERE id = 'workspace'").bind(TIME_ZONE),
    db.prepare(`INSERT INTO crm_capability_grants (user_id,capability,scope,granted_by,granted_at) VALUES
      ('finance','crm.access','*','owner',1), ('finance','crm.finance.read','*','owner',1), ('coord','crm.access','*','owner',1)`),
    db.prepare("INSERT INTO spaces (id,name,default_access,created_by,created_at) VALUES (?,'Confidential','private','owner',?)").bind(privateSpace, now),
    db.prepare("INSERT INTO space_members (space_id,user_id,role,access,updated_at) VALUES (?,'owner','admin','allow',?)").bind(privateSpace, now),
    insertRecord('people', 'boards', { templateDbKey: 'people' }, 1),
    insertRecord('hidden-people', 'boards', { templateDbKey: 'people' }, 2, privateSpace),
    insertRecord('events', 'boards', { templateDbKey: 'events' }, 3),
    insertRecord('hidden-events', 'boards', { templateDbKey: 'events' }, 4, privateSpace),
    insertRecord('applications', 'boards', { templateDbKey: 'applications' }, 5),
    insertRecord('activities', 'boards', { templateDbKey: 'activities' }, 6),
    insertRecord('opportunities', 'boards', { templateDbKey: 'opportunities', columns: [{ id: 'proposal', name: 'Proposal' }] }, 7),
    insertRecord('person', 'tasks', { boardId: 'people', title: 'Visible person' }, 8),
    insertRecord('hidden-person', 'tasks', { boardId: 'hidden-people', title: 'Private relationship' }, 9, privateSpace),
    insertRecord('event', 'tasks', { boardId: 'events', title: 'Visible event' }, 10),
    insertRecord('hidden-event', 'tasks', { boardId: 'hidden-events', title: 'Private event' }, 11, privateSpace),
    insertRecord('application', 'tasks', { boardId: 'applications', title: 'Volunteer application', status: 'received',
      createdAt: periodStart + HOUR, p_f_form: 'vol-coordination', p_f_avail_from: tomorrow }, 12),
    insertRecord('related-person', 'links', { fromType: 'record', fromId: 'application', toType: 'record',
      toId: 'person', kind: 'relation', fieldId: 'f_applicant' }, 13),
    insertRecord('follow-up', 'tasks', { boardId: 'activities', title: 'Visible follow-up', p_f_type: 'follow_up', p_f_due: today }, 14),
    insertRecord('past-note', 'tasks', { boardId: 'activities', title: 'Old note', p_f_type: 'note', p_f_due: today }, 15),
    insertRecord('opportunity', 'tasks', { boardId: 'opportunities', title: 'Consulting project', status: 'proposal',
      p_f_pipeline: 'consulting', p_f_amount: 1200 }, 16),
    insertRecord('partnership', 'tasks', { boardId: 'opportunities', title: 'Research partner', status: 'proposal',
      p_f_pipeline: 'partnership', p_f_amount: 4500 }, 17),
    db.prepare(`INSERT INTO crm_conversations (id,channel,subject,person_id,programme_slug,application_id,last_message_at,last_inbound_at,created_at,updated_at)
      VALUES ('conversation','email','Visible thread','person','volunteering-internships','application',?1,?1,?1,?1),
        ('private-conversation','email','Private thread','hidden-person','volunteering-internships',NULL,?1,?1,?1,?1)`).bind(periodStart),
    db.prepare(`INSERT INTO crm_messages (id,conversation_id,direction,status,channel,body_text,created_at,updated_at)
      VALUES ('in','conversation','inbound','received','email','Do not include message bodies',?1,?1),
        ('draft','conversation','outbound','draft','email','An unsent draft',?2,?2),
        ('out','conversation','outbound','sent','email','A confirmed reply',?3,?3)`).bind(periodStart + HOUR, periodStart + HOUR * 2, periodStart + HOUR * 3),
    db.prepare(`INSERT INTO crm_editions (id,event_record_id,programme_slug,title,capacity,session_dates_json,state,created_by,created_at,updated_at)
      VALUES ('edition','event','volunteering-internships','Public workshop',12,?2,'open','owner',?1,?1),
      ('hidden-edition','hidden-event','volunteering-internships','Private workshop',9,?2,'open','owner',?1,?1)`).bind(now, JSON.stringify([today])),
    db.prepare(`INSERT INTO crm_bookings (id,edition_id,booker_person_id,state,seats,created_by,created_at,updated_at)
      VALUES ('booking','edition','person','confirmed',2,'owner',?1,?1), ('private','edition','hidden-person','confirmed',1,'owner',?1,?1),
      ('event-private','hidden-edition','person','confirmed',1,'owner',?1,?1)`).bind(now),
    db.prepare(`INSERT INTO crm_allocations (id,edition_id,booking_id,seats,kind,expires_at,created_at,updated_at)
      VALUES ('confirmed','edition','booking',2,'confirmed',NULL,?1,?1), ('held','edition','booking',1,'hold',?2,?1,?1),
      ('expired','edition','booking',4,'hold',?3,?1,?1), ('private-allocated','edition','private',1,'confirmed',NULL,?1,?1)`).bind(now, now + HOUR, now - HOUR),
    db.prepare(`INSERT INTO crm_participants (id,booking_id,edition_id,person_id,display_name,state,created_by,created_at,updated_at)
      VALUES ('p1','booking','edition','person','Visible person','named','owner',?1,?1),
      ('p2','booking','edition','person','Visible person','named','owner',?1,?1),
      ('p3','private','edition','hidden-person','Private relationship','named','owner',?1,?1),
      ('p4','event-private','hidden-edition','person','Visible person','named','owner',?1,?1)`).bind(now),
    db.prepare(`INSERT INTO crm_membership_schemes (id,slug,name,programme_slug,renewal_notice_days,created_by,created_at,updated_at)
      VALUES ('scheme','roots','Roots','common-roots',15,'owner',?1,?1)`).bind(now),
    db.prepare(`INSERT INTO crm_memberships (id,scheme_id,person_id,state,valid_from,valid_until,created_by,created_at,updated_at)
      VALUES ('member','scheme','person','active',?1,?2,'owner',?1,?1)`).bind(now - DAY, now + DAY * 10),
    db.prepare("UPDATE access_state SET enabled = 1 WHERE id = 1"),
  ]);
  return { db, now, today, yesterday, tomorrow, periodStart };
}

async function read(actor: string, query = '', env = fx!.env) {
  const response = await crmApi.request(`/read/reports${query}`, { headers: fx!.auth(actor) }, withD1Budget(env, 45), ctx);
  return { status: response.status, body: await response.json<unknown>() };
}

function section(payload: unknown, id: CrmReport['id']) {
  return CrmReportsResponseSchema.parse(payload).reports.find((report) => report.id === id)!;
}

it('drills from permission-filtered operational metrics to their exact readable records', async () => {
  const { today, yesterday, tomorrow } = await setup();
  const { status, body } = await read('coord', `?from=${yesterday}&to=${today}`);
  expect(status, JSON.stringify(body)).toBe(200);
  const ids = new Set(CrmReportsResponseSchema.parse(body).reports.map((report) => report.id));
  expect(ids.size).toBe(11);
  expect(JSON.stringify(body)).not.toMatch(/Private (thread|event|workshop|relationship)|body|Old note/);
  for (const report of CrmReportsResponseSchema.parse(body).reports) {
    const records = new Set(report.records.map((row) => row.key));
    for (const group of report.groups) {
      for (const stat of group.metrics) expect(stat.recordKeys.every((key) => records.has(key))).toBe(true);
    }
  }
  const age = section(body, 'enquiry_age');
  expect(age.coverage).toBe('limited');
  expect(age.groups[0]!.metrics.map((row) => row.value)).toEqual([2, 0, 0, 0]);
  expect(section(body, 'first_response')).toMatchObject({ coverage: 'limited', groups: [{
    key: 'volunteering-internships', metrics: [{ key: 'median', value: 2 }, { key: 'slowest', value: 2 }],
  }] });
  expect(section(body, 'follow_ups').groups[0]!.metrics).toMatchObject([{ value: 0 }, { value: 1, recordKeys: ['follow-up'] }]);
  expect(section(body, 'occupancy')).toMatchObject({ coverage: 'limited', groups: [{ key: 'edition', metrics: [
    { key: 'capacity', value: 12 }, { key: 'confirmed', value: 2 }, { key: 'hold', value: 1 },
  ] }] });
  expect(section(body, 'participation').groups).toContainEqual(expect.objectContaining({
    key: 'volunteering-internships', metrics: [expect.objectContaining({ key: 'people', value: 1 })],
  }));
  expect(section(body, 'renewals').groups[0]!.metrics).toMatchObject([{ value: 1, recordKeys: ['member'] }]);
  expect(section((await read('coord', '?renewalDays=5')).body, 'renewals').groups).toEqual([]);
  expect(section(body, 'volunteer_pipeline').records).toMatchObject([{ detail: `From ${tomorrow}` }]);
  expect(section(body, 'volunteer_pipeline').groups[1]!.metrics.find((row) => row.key === 'upcoming')?.value).toBe(1);
  const opportunity = section(body, 'collaboration_pipeline').records;
  expect(opportunity.find((row) => row.key === 'opportunity')?.detail).toContain('estimated value');
  expect(opportunity.find((row) => row.key === 'partnership')?.detail).toBe('Proposal');
  for (const id of ['ledger', 'outstanding', 'payment_exceptions'] as const) {
    expect(section(body, id)).toMatchObject({ coverage: 'restricted', groups: [], records: [] });
  }
  expect((await read('outsider')).status).toBe(403);
  expect((await read('coord', '?from=2026-02-30')).status).toBe(400);
  expect((await read('coord', '?from=2020-01-01&to=2026-12-02')).status).toBe(400);
});

it('separates native ledger evidence, per-currency obligations, settlements, and payment exceptions', async () => {
  const { db, now, today, yesterday, periodStart } = await setup();
  const request = (id: string, object: string, person: string, currency: string, amount: number, state = 'issued') =>
    db.prepare(`INSERT INTO crm_payment_requests (id,object_type,object_id,person_id,programme_slug,currency,amount_minor,state,created_by,created_at,updated_at)
      VALUES (?,'booking',?,?,'volunteering-internships',?,?,?,'owner',?8,?8)`).bind(id, object, person, currency, amount, state, now, now);
  const entry = (id: string, kind: string, amount: number, currency: string, object: string, person: string, ref: string | null,
    evidence: string, loggedAt = now) =>
    db.prepare(`INSERT INTO crm_ledger_entries (id,kind,amount_minor,currency,object_type,object_id,payment_request_id,person_id,programme_slug,
      evidence_kind,evidence_ref,idempotency_key,recorded_by,recorded_at)
      VALUES (?1,?2,?3,?4,'booking',?5,?6,?7,'volunteering-internships',?8,'DO-NOT-EXPOSE-BANK-REFERENCE',?1,'owner',?9)`)
      .bind(id, kind, amount, currency, object, ref, person, evidence, loggedAt);
  await db.batch([
    request('req-inr', 'booking', 'person', 'INR', 14000, 'part_paid'),
    request('req-extra', 'booking', 'person', 'INR', 4000, 'part_paid'),
    request('req-future-draft', 'booking', 'person', 'INR', 20000, 'draft'),
    request('req-usd', 'booking', 'person', 'USD', 1000),
    request('req-hidden-person', 'private', 'hidden-person', 'INR', 90000),
    request('req-hidden-event', 'event-private', 'person', 'INR', 90000),
    entry('manual', 'receipt', 10000, 'INR', 'booking', 'person', 'req-inr', 'bank_reference'),
    entry('provider', 'receipt', 5000, 'INR', 'booking', 'person', null, 'provider_event'),
    entry('refund', 'refund', -3000, 'INR', 'booking', 'person', null, 'refund_reference'),
    entry('reversal', 'reversal', -1000, 'INR', 'booking', 'person', 'req-inr', 'reversal_reason'),
    entry('receipt-in-earlier-period', 'receipt', 400, 'USD', 'booking', 'person', 'req-usd', 'bank_reference', periodStart - 1),
    entry('receipt-hidden-person', 'receipt', 90000, 'INR', 'private', 'hidden-person', null, 'bank_reference'),
    entry('receipt-hidden-event', 'receipt', 90000, 'INR', 'event-private', 'person', null, 'bank_reference'),
    db.prepare(`INSERT INTO crm_payment_accounts (id,provider,label,mode,provider_account_id,created_by,created_at,updated_at)
      VALUES ('account','simulated','Local test','disabled','local','owner',?1,?1)`).bind(now),
    db.prepare(`INSERT INTO crm_provider_payments (id,provider,account_id,provider_payment_id,object_type,object_id,
      amount_minor,currency,fee_minor,tax_minor,disposition,ledger_entry_id,recorded_at,updated_at)
      VALUES ('p','simulated','account','test-pay','booking','booking',5000,'INR',120,30,'ledger','provider',?1,?1)`).bind(now),
    db.prepare(`INSERT INTO crm_payment_reviews (id,kind,dedupe_key,status,object_type,object_id,detail_json,opened_at,updated_at)
      VALUES ('visible-review','amount_mismatch','visible','open','booking','booking','{}',?1,?1),
      ('hidden-review','amount_mismatch','hidden','open','booking','private','{}',?1,?1)`).bind(now),
  ]);
  const { body, status } = await read('finance', `?from=${yesterday}&to=${today}`);
  expect(status, JSON.stringify(body)).toBe(200);
  expect(JSON.stringify(body)).not.toMatch(/hidden|DO-NOT-EXPOSE|receipt-in-earlier-period/);
  const ledger = section(body, 'ledger');
  expect(ledger.coverage).toBe('limited');
  expect(ledger.groups[0]!.metrics).toMatchObject([
    { key: 'receipts', value: 15000, currency: 'INR' }, { key: 'manual', value: 10000 },
    { key: 'captures_simulated', value: 5000 }, { key: 'refunds', value: 3000 },
    { key: 'corrections', value: -1000 }, { key: 'net', value: 11000 },
    { key: 'fees', value: 120 }, { key: 'tax', value: 30 },
  ]);
  expect(ledger.groups[1]!.metrics).toMatchObject([{ key: 'credits', value: null }, { key: 'settlements', value: null }]);
  const outstanding = section(body, 'outstanding');
  expect(outstanding.coverage).toBe('limited');
  expect(outstanding.groups.map((group) => group.metrics.map((row) => row.value))).toEqual([
    [18000, 11000, 7000, 2], [1000, 400, 600, 1],
  ]);
  expect(section(body, 'payment_exceptions')).toMatchObject({
    coverage: 'limited', groups: [{ metrics: [{ key: 'amount_mismatch', value: 1, recordKeys: ['provider:visible-review'] }] }],
  });
});

it('marks a capped report partial and withholds an incomplete allocation group', async () => {
  const { db, now } = await setup();
  await db.batch([
    db.prepare(`INSERT INTO records (id,collection,data,field_ts,seq,updated_at,space_id)
      SELECT 'activity' || key, 'tasks', json_object('boardId','activities','title','Sample follow-up',
      'p_f_type','follow_up','p_f_due','2000-01-01'),'{}',100+key,?1,'space-core'
      FROM json_each(?2)`).bind(now, JSON.stringify(Array.from({ length: 130 }, (_, i) => i))),
    db.prepare(`INSERT INTO crm_payment_requests (id,object_type,object_id,person_id,currency,amount_minor,state,created_by,created_at,updated_at)
      SELECT 'request-' || key, 'booking','booking','person','INR',100,'issued','owner',?1,?1
      FROM json_each(?2)`).bind(now, JSON.stringify(Array.from({ length: 130 }, (_, i) => i))),
  ]);
  const { body, status } = await read('finance');
  expect(status, JSON.stringify(body)).toBe(200);
  expect(section(body, 'follow_ups')).toMatchObject({ coverage: 'partial', groups: [{ metrics: [{ value: 120 }, { value: 0 }] }] });
  expect(section(body, 'outstanding')).toMatchObject({ coverage: 'partial', groups: [], records: [] });
});

it('withholds financial figures when their object or finance capability changes during the read', async () => {
  const { db, now } = await setup();
  await db.prepare(`INSERT INTO crm_payment_requests (
    id,object_type,object_id,person_id,currency,amount_minor,state,created_by,created_at,updated_at)
    VALUES ('racing-request','booking','booking','person','INR',9500,'issued','owner',?1,?1)`).bind(now).run();
  const before = await read('finance');
  expect(section(before.body, 'outstanding').groups[0]?.metrics[0]?.value).toBe(9500);

  const during = (beforeRecheck: () => Promise<unknown>): Env => ({
    ...fx!.env,
    DB: new Proxy(db, {
      get(target, key) {
        if (key === 'prepare') {
          return (sql: string) => {
            const statement = target.prepare(sql);
            if (!sql.includes('SELECT row.stamp FROM candidates row')) return statement;
            return new Proxy(statement, {
              get(prepared, method) {
                if (method !== 'bind') return Reflect.get(prepared, method);
                return (...values: Parameters<D1PreparedStatement['bind']>) => {
                  const bound = prepared.bind(...values);
                  return new Proxy(bound, {
                    get(query, action) {
                      if (action === 'all') return async () => {
                        await beforeRecheck();
                        return query.all();
                      };
                      return Reflect.get(query, action);
                    },
                  });
                };
              },
            });
          };
        }
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }),
  });
  const afterMove = await read('finance', '', during(() => db.prepare(
    "UPDATE crm_bookings SET booker_person_id = 'hidden-person', rev = rev + 1 WHERE id = 'booking'",
  ).run()));
  expect(afterMove.status).toBe(200);
  expect(section(afterMove.body, 'outstanding')).toMatchObject({ coverage: 'limited', groups: [], records: [] });
  await db.prepare("UPDATE crm_bookings SET booker_person_id = 'person', rev = rev + 1 WHERE id = 'booking'").run();

  const afterRevoke = await read('finance', '', during(() => db.prepare(
    "DELETE FROM crm_capability_grants WHERE user_id = 'finance' AND capability = 'crm.finance.read'",
  ).run()));
  expect(afterRevoke.status).toBe(200);
  expect(section(afterRevoke.body, 'outstanding')).toMatchObject({ coverage: 'restricted', groups: [], records: [] });
});
