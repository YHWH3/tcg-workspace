import { afterEach, expect, it } from 'vitest';
import { aiPreviewApi } from '../worker/aiPreviews';
import { crmAccessForTool, openBridge } from '../worker/assistant/bridge';
import { withD1Budget } from '../worker/d1budget';
import { openAuditFixture, type AuditFixture } from './audit-fixture';

let fx: AuditFixture;
afterEach(async () => { await fx?.dispose(); });

async function setup() {
  fx = await openAuditFixture(undefined, { CRM_ENABLED: '1', EXT_BOOKINGS_ENABLED: '1', WORKSPACE_ENV: 'local-test' });
  await fx.db.batch([
    fx.db.prepare(`INSERT INTO crm_capability_grants(user_id,capability,scope,granted_by,granted_at) VALUES
      ('alice','crm.access','*','carol',1), ('alice','crm.finance.read','*','carol',1), ('bob','crm.access','*','carol',1)`),
    fx.db.prepare(`INSERT INTO records(id,collection,data,field_ts,seq,space_id) VALUES
      ('people','boards','{"templateDbKey":"people"}','{}',1,'space-core'),
      ('events','boards','{"templateDbKey":"events"}','{}',2,'space-core'),
      ('activities','boards','{"templateDbKey":"activities"}','{}',3,'space-core'),
      ('guest','tasks','{"title":"Fictional Guest","boardId":"people"}','{}',4,'space-core'),
      ('event','tasks','{"title":"Fictional Workshop","boardId":"events"}','{}',5,'space-core'),
      ('work-item','tasks','{"title":"CALLER_PRIVATE_FOLLOW_UP","boardId":"activities","p_f_owner":"alice","p_f_due":"2020-01-01"}','{}',6,'space-core'),
      ('rebirth-event','tasks','{"title":"Fictional Rebirth","boardId":"events"}','{}',7,'space-core')`),
    fx.db.prepare(`INSERT INTO crm_editions(id,event_record_id,programme_slug,title,state,created_by,created_at,updated_at)
      VALUES('ed','event','common-lab','Fictional Workshop','open','alice',1,1)`),
    fx.db.prepare(`INSERT INTO crm_bookings(id,edition_id,booker_person_id,state,seats,created_by,created_at,updated_at)
      VALUES('bk1','ed','guest','confirmed',1,'alice',1,1), ('bk-absent','ed','missing-person','confirmed',1,'alice',1,1)`),
    fx.db.prepare(`INSERT INTO crm_conversations(id,channel,person_id,programme_slug,subject,state,last_message_at,created_at,updated_at)
      VALUES('thread','email','guest','common-lab','Workshop','open',1,1,1)`),
    fx.db.prepare(`INSERT INTO crm_facts(id,scope,programme_slug,category,title,statement,status,review_by,created_by,created_at,updated_at)
      VALUES('valid','programme:common-lab','common-lab','what_to_bring','Shoes','Bring closed shoes.','verified',NULL,'alice',1,1),
      ('stale','programme:common-lab','common-lab','terrain_notes','Ground','STALE_TEXT','verified',1,'alice',1,2),
      ('other','programme:common-roots','common-roots','pre_arrival','Logistics','OTHER_SCOPE_TEXT','verified',NULL,'alice',1,3),
      ('fee','programme:common-lab','common-lab','price','Cost','FINANCE_TEXT','verified',NULL,'alice',1,4)`),
    fx.db.prepare(`INSERT INTO crm_payment_accounts(id,provider,label,mode,provider_account_id,created_by,created_at,updated_at)
      VALUES('acc1','simulated','PRIVATE_ACCOUNT','simulated','private-provider-1','alice',1,1),
      ('acc2','razorpay','PRIVATE_TEST_ACCOUNT','test','private-provider-2','alice',1,1)`),
    fx.db.prepare(`INSERT INTO crm_provider_payments(id,provider,account_id,provider_payment_id,object_type,object_id,amount_minor,currency,disposition,recorded_at,updated_at)
      VALUES('capture1','simulated','acc1','pay_private_1','booking','bk1',63345,'INR','review',1,1),
      ('capture2','simulated','acc1','pay_private_2','booking','bk-absent',40,'INR','review',2,2),
      ('capture3','simulated','acc1','pay_private_3',NULL,NULL,100,'INR','review',3,3),
      ('capture4','razorpay','acc2','pay_private_4','booking','bk1',500,'INR','ledger',4,4)`),
    fx.db.prepare(`INSERT INTO crm_payment_reviews(id,kind,dedupe_key,account_id,object_type,object_id,opened_at,updated_at)
      VALUES('review1','amount_mismatch','review-case','acc1','booking','bk1',1,1),
      ('review2','unmatched_payment','review-case-2','acc1',NULL,NULL,2,2)`),
    fx.db.prepare(`INSERT INTO crm_ext_event_map(source_system,environment,source_event_id,event_record_id,programme_slug,first_seen_at)
      VALUES('rebirth-booking','live','gathering','rebirth-event','common-lab',1)`),
    fx.db.prepare(`INSERT INTO crm_ext_bookings(source_system,environment,external_id,kind,source_event_id,status,
      currency,exponent,places,lead_name,lead_email,person_id,match_state,contract_version,revision,payload_hash,first_received_at,received_at) VALUES
      ('rebirth-booking','live','external-1','shared_ground','gathering','confirmed','INR',2,1,'HIDDEN_LEAD','hidden@example.org','guest','matched',2,1,'sha',1,1),
      ('rebirth-booking','live','external-2','shared_ground','gathering','confirmed','INR',2,22,'UNMATCHED_LEAD',NULL,NULL,'unmatched',2,1,'sha',1,1),
      ('rebirth-booking','live','external-3','shared_ground','gathering','confirmed','INR',2,99,'WRONG_KIND_LEAD',NULL,'work-item','manual',2,1,'sha',1,1)`),
    fx.db.prepare(`INSERT INTO crm_ext_booking_money(source_system,environment,external_id,currency,exponent,amounts_available,
      agreed_minor,charges_minor,adjustments_minor,captured_minor,refunded_minor,credit_minor,owed_minor,balance_state) VALUES
      ('rebirth-booking','live','external-1','INR',2,1,10000,10000,0,9000,500,600,1200,'tracked')`),
    fx.db.prepare(`INSERT INTO crm_ext_payments(source_system,environment,external_id,payment_ref,kind,currency,amount_minor,captured_at,fee_inr_paise) VALUES
      ('rebirth-booking','live','external-1','pay_rebirth_private','online','INR',9000,1,45)`),
    fx.db.prepare(`INSERT INTO crm_ext_attendees(source_system,environment,external_id,attendee_id,position,name,rate,rate_label,status) VALUES
      ('rebirth-booking','live','external-1','a1',1,'HIDDEN_LEAD','low','Pitch your own tent','active'),
      ('rebirth-booking','live','external-2','a2',1,'UNMATCHED_LEAD','low','Pitch your own tent','active')`),
  ]);
}

const bridgeFor = (userId: string, connector?: { id: string; version: number }) => openBridge(
  withD1Budget({ ...fx.env, CONNECTOR: connector }, 45), fx.ctx,
  { userId, userRole: userId === 'alice' ? 'admin' : 'member', origin: 'https://crm.test', provider: 'simulated', model: 'simulated' },
);

it('returns only mode-isolated finance counts and counts of the caller’s My Work through the shared tools', async () => {
  await setup();
  const finance = await bridgeFor('alice');
  try {
    const names = (await finance.listTools()).map(tool => tool.name);
    expect(names).toContain('crm_native_payments_summary');
    expect(names).toContain('crm_external_bookings_report');
    expect(names).not.toContain('payment_link.create');
    expect(names).not.toContain('refund.issue');
    const result = await finance.call('crm_native_payments_summary', {});
    expect(result.ok).toBe(true);
    expect(result.json).toMatchObject({ mode: 'simulated', paymentDispositions: { review: 1 }, openReviewKinds: { amount_mismatch: 1 } });
    expect(result.text).not.toMatch(/PRIVATE|pay_private|63345|unmatched_payment|settled|withheld/);
    expect(result.sourceIds).toEqual(expect.arrayContaining(['guest', 'event']));
    const testMode = await finance.call('crm_native_payments_summary', { mode: 'test' });
    expect(testMode.json).toMatchObject({ mode: 'test', paymentDispositions: { ledger: 1 }, openReviewKinds: {} });
    const myWork = await finance.call('crm_operational_summary', {});
    expect(myWork.json).toMatchObject({ dueFollowUps: 1 });
    expect(myWork.text).not.toMatch(/CALLER_PRIVATE|Rebirth/);
    expect(myWork.sourceIds).toContain('work-item');
  } finally { await finance.close(); }
  const coordinator = await bridgeFor('bob');
  try {
    expect((await coordinator.listTools()).some(tool => tool.name === 'crm_native_payments_summary')).toBe(false);
    expect((await coordinator.call('crm_native_payments_summary', {})).json).toMatchObject({ error: 'crm_forbidden' });
    expect((await coordinator.call('crm_operational_summary', {})).json).toMatchObject({ dueFollowUps: 0 });
  } finally { await coordinator.close(); }
});

it('reports only canonically linked Rebirth data with caller-specific finance and counts-only relationship summaries', async () => {
  await setup();
  const finance = await bridgeFor('alice');
  try {
    const report = await finance.call('crm_external_bookings_report', { event: 'gathering' });
    expect(report.ok).toBe(true);
    expect(report.json).toMatchObject({ finance: true, environment: 'live', eventRecordId: 'rebirth-event',
      bookingsByStatus: { confirmed: 1 }, placesByStatus: { confirmed: 1 }, completeness: { state: 'partial' },
      ownTent: { bookingsByStatus: { confirmed: 1 }, placesByStatus: { confirmed: 1 } }, // the withheld booking's tent is not counted
      money: {
        obligationsByCurrency: [{ currency: 'INR', agreedMinor: 10000, capturedMinor: 9000, refundedMinor: 500, creditMinor: 600, owedTrackedMinor: 1200 }],
        cashMovementsByCurrency: [{ currency: 'INR', onlineCapturedMinor: 9000 }],
        providerReportedInr: { feeInrPaise: { minor: 45 } }, recordedSettlements: { available: false },
      },
    });
    expect(report.text).not.toMatch(/HIDDEN_LEAD|UNMATCHED_LEAD|WRONG_KIND_LEAD|hidden@example|external-[123]|pay_rebirth_private|checkout/i);
    expect(crmAccessForTool('crm_external_bookings_report', report.json)).toBe('crm.finance.read');
    expect(report.sourceIds).toEqual(expect.arrayContaining(['guest', 'rebirth-event']));
    expect(report.sourceIds).not.toContain('work-item');
    const profile = await finance.call('crm_person_profile', { personId: 'guest' });
    expect(profile.json?.rebirthBookings).toEqual([{ environment: 'live', bookingsByStatus: { confirmed: 1 }, placesByStatus: { confirmed: 1 },
      arrivals: { not_checked: 1 }, newerUpdateHeld: false, partial: false }]);
    expect(profile.text).not.toMatch(/HIDDEN_LEAD|hidden@example|external-1|9000|INR/);
  } finally { await finance.close(); }
  await fx.db.prepare(`UPDATE crm_ext_bookings SET currency='USD',revision=2 WHERE external_id='external-1'`).run();
  await fx.db.prepare(`UPDATE crm_ext_booking_money SET amounts_revision=1 WHERE external_id='external-1'`).run();
  const revised = await bridgeFor('alice');
  try {
    const earlierCurrency = await revised.call('crm_external_bookings_report', { event: 'gathering' });
    expect(earlierCurrency.json).toMatchObject({
      completeness: { reasons: expect.arrayContaining(['amounts_stale']) },
      money: { obligationsByCurrency: [{ currency: 'INR', agreedMinor: 10000 }] },
    });
    await fx.db.prepare(`INSERT INTO crm_ext_payments(source_system,environment,external_id,payment_ref,kind,currency,amount_minor)
      VALUES('rebirth-booking','live','external-1','pay_large','online','INR',?)`).bind(Number.MAX_SAFE_INTEGER).run();
    const tooLarge = await revised.call('crm_external_bookings_report', { event: 'gathering' });
    expect(tooLarge.ok, tooLarge.text).toBe(true);
    expect(tooLarge.json?.completeness).toMatchObject({ state: 'partial', reasons: expect.arrayContaining(['amount_overflow']) });
    expect(tooLarge.json).not.toHaveProperty('money');
  } finally { await revised.close(); }
  const coordinator = await bridgeFor('bob');
  try {
    const report = await coordinator.call('crm_external_bookings_report', { event: 'gathering' });
    expect(report.json).toMatchObject({ finance: false, bookingsByStatus: { confirmed: 1 } });
    expect(report.json).not.toHaveProperty('money');
    expect(crmAccessForTool('crm_external_bookings_report', report.json)).toBe('crm.access');
    expect(report.text).not.toMatch(/9000|settlement|pay_rebirth_private|transfer/);
  } finally { await coordinator.close(); }
});

it('retains connector scope even with Workspace permissions disabled', async () => {
  await setup();
  await fx.db.prepare(`INSERT INTO ai_connections(id,user_id,client_id,spaces_json,version,created_at,expires_at)
    VALUES('no-space','alice','fixture','[]',1,?,?)`).bind(Date.now(), Date.now() + 60_000).run();
  const connector = await bridgeFor('alice', { id: 'no-space', version: 1 });
  try {
    expect((await connector.call('crm_native_payments_summary', {})).json).toMatchObject({ paymentDispositions: {}, openReviewKinds: {} });
    expect((await connector.call('crm_operational_summary', {})).json).toMatchObject({ dueFollowUps: 0 });
    expect((await connector.call('crm_external_bookings_report', { event: 'gathering' })).json).toMatchObject({ error: 'not_found' });
    expect((await connector.call('crm_draft_message', { conversationId: 'thread', purpose: 'pre_arrival', bookingId: 'bk1' })).json)
      .toMatchObject({ error: 'not_found' });
  } finally { await connector.close(); }
});

it('rejects an approved Rebirth pre-arrival draft after a source revision moves', async () => {
  await setup();
  const bridge = await bridgeFor('alice');
  try {
    const propose = () => bridge.call('crm_draft_message', {
      conversationId: 'thread', purpose: 'pre_arrival', rebirthBooking: { environment: 'live', externalId: 'external-1' },
    });
    let proposed = await propose();
    expect(proposed.json).toMatchObject({ status: 'pending', humanApprovalRequired: true, citedFactIds: ['valid'] });
    expect(proposed.sourceIds).toEqual(expect.arrayContaining(['guest', 'rebirth-event']));
    const submit = (action: string, extra: Record<string, unknown> = {}) => aiPreviewApi.request(
      `https://crm.test/${proposed.json?.previewId}/${action}`, {
        method: 'POST', headers: fx.auth('alice'), body: JSON.stringify({ argsHash: proposed.json?.argsHash, ...extra }),
      }, withD1Budget(fx.env, 45), fx.ctx,
    );
    expect((await submit('decision', { decision: 'approve' })).status).toBe(200);
    await fx.db.prepare(`UPDATE crm_ext_bookings SET revision=2,status='cancelled' WHERE external_id='external-1'`).run();
    expect((await submit('execute')).status).toBe(409);
    expect(await fx.db.prepare(`SELECT COUNT(*) AS n FROM crm_messages`).first<number>('n')).toBe(0);
    await fx.db.prepare(`UPDATE crm_ext_bookings SET revision=3,status='confirmed' WHERE external_id='external-1'`).run();
    proposed = await propose();
    expect((await submit('decision', { decision: 'approve' })).status).toBe(200);
    expect((await submit('execute')).status).toBe(200);
    expect(await fx.db.prepare(`SELECT COUNT(*) AS n FROM crm_messages WHERE status='draft'`).first<number>('n')).toBe(1);
    expect(await fx.db.prepare(`SELECT COUNT(*) AS n FROM crm_outbox`).first<number>('n')).toBe(0);
  } finally { await bridge.close(); }
});

it('keeps the pre-arrival draft grounded in current native sources until human-approved save', async () => {
  await setup();
  const proposal = async (bookingId: string) => {
    const bridge = await bridgeFor('alice');
    try { return (await bridge.call('crm_draft_message', { conversationId: 'thread', purpose: 'pre_arrival', bookingId, guidance: 'INJECT_UNVERIFIED_CLAIM' })).json!; }
    finally { await bridge.close(); }
  };
  const previewApi = (id: string, path = '', payload?: unknown) => aiPreviewApi.request(`https://crm.test/${id}${path}`, {
    method: payload ? 'POST' : 'GET', headers: fx.auth('alice'), body: payload ? JSON.stringify(payload) : undefined,
  }, withD1Budget(fx.env, 45), fx.ctx);
  const count = (table: 'crm_messages' | 'crm_outbox') => fx.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>('n');
  expect(await proposal('rebirth-import-id')).toMatchObject({ error: 'not_found' });
  const draft = await proposal('bk1');
  expect(draft).toMatchObject({ status: 'pending', humanApprovalRequired: true, citedFactIds: ['valid'] });
  const id = String(draft.previewId);
  const argsHash = draft.argsHash;
  expect(await count('crm_messages')).toBe(0);
  const detail = await (await previewApi(id)).text();
  expect(detail).toContain('Bring closed shoes.');
  expect(detail).toContain('Edition-specific arrival time and meeting point');
  expect(detail).not.toMatch(/STALE_TEXT|OTHER_SCOPE_TEXT|FINANCE_TEXT|INJECT_UNVERIFIED_CLAIM/);
  expect((await previewApi(id, '/execute', { argsHash })).status).toBe(403);
  expect((await previewApi(id, '/decision', { decision: 'approve', argsHash })).status).toBe(200);
  await fx.db.prepare(`UPDATE crm_facts SET rev=2 WHERE id='valid'`).run();
  expect((await previewApi(id, '/execute', { argsHash })).status).toBe(409);
  expect(await count('crm_messages')).toBe(0);
  const refreshed = await proposal('bk1');
  const nextId = String(refreshed.previewId);
  expect((await previewApi(nextId, '/decision', { decision: 'approve', argsHash: refreshed.argsHash })).status).toBe(200);
  expect((await previewApi(nextId, '/execute', { argsHash: refreshed.argsHash })).status).toBe(200);
  expect(await count('crm_messages')).toBe(1);
  expect(await count('crm_outbox')).toBe(0);
});
