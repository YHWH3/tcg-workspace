import { afterEach, expect, it } from 'vitest';
import { reconcileBankCreditsWithSettlements } from '../shared/crm/bankReconciliation';
import { readFileSync } from 'node:fs';
import { MerchantEvidenceResponseSchema, MerchantEvidenceSummarySchema } from '../shared/crm/merchantEvidence';
import { crmApi } from '../worker/crm';
import { computeHmacSha256Hex } from '../worker/crm/adapters/types';
import { crmMerchantWebhooksApi } from '../worker/crm/merchantWebhooks';
import { ctx, openAuditFixture, type AuditFixture } from './audit-fixture';

let fixture: AuditFixture | undefined;
afterEach(async () => {
  await fixture?.dispose();
  fixture = undefined;
});

async function sendSignedWebhook(
  env: AuditFixture['env'],
  mode: 'live' | 'test',
  secret: string,
  eventId: string,
  payload: unknown,
) {
  const raw = JSON.stringify(payload);
  const sig = await computeHmacSha256Hex(new TextEncoder().encode(raw), secret);
  return crmMerchantWebhooksApi.request(
    `/${mode}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': sig,
        'X-Razorpay-Event-Id': eventId,
      },
      body: raw,
    },
    env,
    ctx,
  );
}

it('verifies observation-only Razorpay merchant webhooks across all 5 event families with deduplication, out-of-order protection, PII stripping, and Canara Bank reconciliation preview', async () => {
  const activeSecret = 'whsec_live_merchant_obs_0123456789abcdef';
  const prevSecret = 'whsec_prev_merchant_obs_fedcba9876543210';
  const { auth, db, env } = fixture = await openAuditFixture(
    [
      { id: 'owner', role: 'admin' },
      { id: 'fin', role: 'admin' },
    ],
    {
      CRM_ENABLED: 'true',
      WORKSPACE_ENV: 'local-test',
      CRM_MERCHANT_EVIDENCE_MODE: 'live',
      CRM_MERCHANT_EVIDENCE_FROM: '2026-11-26',
      CRM_MERCHANT_WEBHOOK_ACCOUNT_ID: 'acc_U5IAPwIw2cJdKE',
      CRM_MERCHANT_WEBHOOK_SECRET: activeSecret,
      CRM_MERCHANT_WEBHOOK_PREVIOUS_SECRET: prevSecret,
      // Native live payment creation stays strictly OFF!
    },
  );
  await db.prepare(`UPDATE users SET workspace_role = 'owner' WHERE id = 'owner'`).run();
  await db.prepare(`UPDATE users SET workspace_role = 'admin' WHERE id = 'fin'`).run();
  await db.prepare(
    `INSERT INTO crm_capability_grants (user_id, capability, scope, granted_by, granted_at, reason)
     VALUES ('fin', 'crm.access', 'global', 'owner', 1, 'test'),
            ('fin', 'crm.finance.read', 'global', 'owner', 1, 'test')`,
  ).run();

  // 1. Invalid signature -> 401; wrong mode -> 404
  const badSig = await crmMerchantWebhooksApi.request(
    '/live',
    { method: 'POST', headers: { 'X-Razorpay-Signature': '0'.repeat(64) }, body: '{}' },
    env,
    ctx,
  );
  expect(badSig.status).toBe(401);
  const wrongMode = await sendSignedWebhook(env, 'test', activeSecret, 'evt_wrong_mode_1', { entity: 'event' });
  expect(wrongMode.status).toBe(404);

  // 2. Mismatched account_id -> 200 acknowledged without storing observation
  const mismatch = await sendSignedWebhook(env, 'live', activeSecret, 'evt_mismatch_01', {
    entity: 'event',
    account_id: 'acc_OTHERACCOUNT99',
    event: 'payment.captured',
    created_at: 1796325000,
    payload: { payment: { entity: { id: 'pay_Foreign1', amount: 10000, currency: 'INR', status: 'captured', captured: true } } },
  });
  expect(mismatch.status).toBe(200);
  expect(await mismatch.json()).toMatchObject({ accepted: false, error: 'account_mismatch' });
  expect(await db.prepare(`SELECT COUNT(*) c FROM crm_merchant_evidence WHERE id = 'pay_Foreign1'`).first('c')).toBe(0);

  // 3. Payment captured (signed with previous secret for zero-downtime rotation!) + PII stripped
  const capturedPayload = {
    entity: 'event',
    account_id: 'acc_U5IAPwIw2cJdKE',
    event: 'payment.captured',
    created_at: 1796326000,
    payload: {
      payment: {
        entity: {
          id: 'pay_WhCap1',
          amount: 375000,
          currency: 'INR',
          status: 'captured',
          captured: true,
          amount_refunded: 0,
          fee: 7500,
          tax: 1350,
          order_id: 'order_WhCap1',
          email: 'customer-secret@example.invalid',
          contact: '+919888877777',
          vpa: 'secret@upi',
          notes: { medical: 'private' },
          created_at: 1796325900,
        },
      },
    },
  };
  const capturedRes = await sendSignedWebhook(env, 'live', prevSecret, 'evt_pay_cap_01', capturedPayload);
  expect(capturedRes.status).toBe(200);
  expect(await capturedRes.json()).toMatchObject({ ok: true, status: 'applied', observed: 1 });

  // 4. Duplicate X-Razorpay-Event-Id -> deduplicated cleanly
  const dupRes = await sendSignedWebhook(env, 'live', prevSecret, 'evt_pay_cap_01', capturedPayload);
  expect(dupRes.status).toBe(200);
  expect(await dupRes.json()).toMatchObject({ ok: true, duplicate: true });

  // 5. Out-of-order older payment.authorized arriving AFTER payment.captured must NOT downgrade captured state
  const outOfOrder = await sendSignedWebhook(env, 'live', activeSecret, 'evt_pay_auth_old_01', {
    entity: 'event',
    account_id: 'acc_U5IAPwIw2cJdKE',
    event: 'payment.authorized',
    created_at: 1796325950, // earlier than 1796326000
    payload: { payment: { entity: { id: 'pay_WhCap1', amount: 375000, currency: 'INR', status: 'authorized', captured: false, created_at: 1796325900 } } },
  });
  expect(outOfOrder.status).toBe(200);
  const payRow = await db.prepare(`SELECT status, payment_captured FROM crm_merchant_evidence WHERE mode='live' AND kind='payment' AND id='pay_WhCap1'`).first();
  expect(payRow).toEqual({ status: 'captured', payment_captured: 1 });

  // 6. Refund, Settlement (omitting currency -> XXX + UTR), Dispute, and Payment Link Paid (with nested payment + association)
  expect((await sendSignedWebhook(env, 'live', activeSecret, 'evt_rfnd_01', {
    entity: 'event',
    account_id: 'acc_U5IAPwIw2cJdKE',
    event: 'refund.processed',
    created_at: 1796326100,
    payload: {
      refund: { entity: { id: 'rfnd_Wh1', payment_id: 'pay_WhCap1', amount: 50000, currency: 'INR', status: 'processed', created_at: 1796326090 } },
      payment: { entity: { id: 'pay_WhCap1', amount: 375000, currency: 'INR', status: 'captured', captured: true, amount_refunded: 50000, created_at: 1796325900 } },
    },
  })).status).toBe(200);

  expect((await sendSignedWebhook(env, 'live', activeSecret, 'evt_setl_01', {
    entity: 'event',
    account_id: 'acc_U5IAPwIw2cJdKE',
    event: 'settlement.processed',
    created_at: 1796326200,
    payload: {
      settlement: { entity: { id: 'setl_Wh1', amount: 366150, currency: 'INR', status: 'processed', fees: 7500, tax: 1350, utr: 'AXISCN202612040001', created_at: 1796326190 } },
    },
  })).status).toBe(200);

  expect((await sendSignedWebhook(env, 'live', activeSecret, 'evt_disp_01', {
    entity: 'event',
    account_id: 'acc_U5IAPwIw2cJdKE',
    event: 'payment.dispute.created',
    created_at: 1796326300,
    payload: {
      dispute: { entity: { id: 'disp_Wh1', payment_id: 'pay_WhCap1', amount: 375000, currency: 'INR', status: 'open', created_at: 1796326290 } },
    },
  })).status).toBe(200);

  expect((await sendSignedWebhook(env, 'live', activeSecret, 'evt_plink_01', {
    entity: 'event',
    account_id: 'acc_U5IAPwIw2cJdKE',
    event: 'payment_link.paid',
    created_at: 1796326400,
    payload: {
      payment_link: { entity: { id: 'plink_Wh1', status: 'paid', currency: 'INR', amount: 250000, amount_paid: 250000, accept_partial: false, created_at: 1796326350 } },
      payment: { entity: { id: 'pay_WhLink1', amount: 250000, currency: 'INR', status: 'captured', captured: true, created_at: 1796326390 } },
    },
  })).status).toBe(200);

  // Zero ledger entries written by any webhook!
  expect(await db.prepare('SELECT COUNT(*) c FROM crm_ledger_entries').first('c')).toBe(0);

  // Verify owner read + webhookStatus + zero PII leakage!
  const evRes = await crmApi.request('/read/merchant-evidence', { headers: auth('owner') }, env, ctx);
  expect(evRes.status).toBe(200);
  const rawEv = await evRes.text();
  expect(rawEv).not.toMatch(/customer-secret|9888877777|secret@upi|medical/i);
  const parsedEv = MerchantEvidenceResponseSchema.parse(JSON.parse(rawEv));
  expect(parsedEv.webhookStatus).toMatchObject({
    configured: true,
    accountId: 'acc_U5IAPwIw2cJdKE',
    appliedCount: 6,
    duplicateCount: 1,
    mismatchCount: 1,
  });
  expect(parsedEv.webhookStatus?.limitations.length).toBeGreaterThanOrEqual(2);
  expect(parsedEv.rows.find((r) => r.id === 'pay_WhLink1')?.paymentLinkMatches).toEqual(['plink_Wh1']);

  const sumRes = await crmApi.request('/read/merchant-evidence/summary', { headers: auth('owner') }, env, ctx);
  expect(sumRes.status).toBe(200);
  const summary = MerchantEvidenceSummarySchema.parse(await sumRes.json());
  expect(summary.webhookStatus?.configured).toBe(true);

  // 7. Canara Bank statement reconciliation preview: owner-only, exact UTR + amount match, zero ledger writes
  const bankCsv = [
    'Txn Date,Description,Ref No,Credit',
    '04/12/2026,NEFT CR RAZORPAY SOFTWARE PVT LTD AXISCN202612040001,AXISCN202612040001,3661.50',
    '04/12/2026,IMPS CR DIRECT TRANSFER CNRB999988887777,CNRB999988887777,1000.00',
  ].join('\n');

  const nonOwnerBank = await crmApi.request(
    '/read/bank-reconciliation/preview',
    {
      method: 'POST',
      headers: { ...auth('fin'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ beneficiaryAccountLabel: 'Canara Bank Current A/C', currency: 'INR', statementCsv: bankCsv }),
    },
    env,
    ctx,
  );
  expect(nonOwnerBank.status).toBe(403);

  const ownerBank = await crmApi.request(
    '/read/bank-reconciliation/preview',
    {
      method: 'POST',
      headers: { ...auth('owner'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ beneficiaryAccountLabel: 'Canara Bank Current A/C', currency: 'INR', statementCsv: bankCsv }),
    },
    env,
    ctx,
  );
  expect(ownerBank.status).toBe(200);
  const preview = await ownerBank.json() as {
    counts: { exactMatches: number; unmatchedBankCredits: number; mismatches: number; unmatchedProviderSettlements: number };
  };
  expect(preview.counts).toMatchObject({
    exactMatches: 1,
    unmatchedBankCredits: 1,
    mismatches: 0,
    unmatchedProviderSettlements: 0,
  });
  expect(await db.prepare('SELECT COUNT(*) c FROM crm_ledger_entries').first('c')).toBe(0);
});

it('guarantees atomic rollback on mid-batch failure, concurrent duplicate safety, conflicting event ID isolation, and preservation of newer verified financial data', async () => {
  const secret = 'whsec_atomic_test_0123456789abcdef';
  const { db, env } = fixture = await openAuditFixture(
    [{ id: 'owner', role: 'admin' }],
    {
      CRM_ENABLED: 'true',
      WORKSPACE_ENV: 'local-test',
      CRM_MERCHANT_EVIDENCE_MODE: 'live',
      CRM_MERCHANT_EVIDENCE_FROM: '2026-11-26',
      CRM_MERCHANT_WEBHOOK_ACCOUNT_ID: 'acc_U5IAPwIw2cJdKE',
      CRM_MERCHANT_WEBHOOK_SECRET: secret,
    },
  );
  await db.prepare(`UPDATE users SET workspace_role = 'owner' WHERE id = 'owner'`).run();

  // 1. Failure between event receipt and observation persistence:
  // Install a temporary BEFORE INSERT trigger on crm_merchant_evidence that aborts the observation write.
  // Because event receipt and observation writes execute in ONE atomic db.batch(), the event row must NOT persist.
  await db.prepare(
    `CREATE TRIGGER test_fail_obs BEFORE INSERT ON crm_merchant_evidence
     WHEN NEW.id = 'pay_FailOnce1'
     BEGIN SELECT RAISE(ABORT, 'injected_observation_failure'); END`,
  ).run();

  const failPayload = {
    entity: 'event',
    account_id: 'acc_U5IAPwIw2cJdKE',
    event: 'payment.captured',
    created_at: 1796330000,
    payload: {
      payment: {
        entity: { id: 'pay_FailOnce1', amount: 375000, currency: 'INR', status: 'captured', captured: true, fee: 7500, tax: 1350, created_at: 1796329900 },
      },
    },
  };
  const failedAttempt = await sendSignedWebhook(env, 'live', secret, 'evt_fail_retry_01', failPayload);
  expect(failedAttempt.status).toBe(500);

  // Atomic rollback guarantee: neither event nor observation was partially committed!
  expect(await db.prepare(`SELECT COUNT(*) c FROM crm_merchant_webhook_events WHERE event_key = 'evt_fail_retry_01'`).first('c')).toBe(0);
  expect(await db.prepare(`SELECT COUNT(*) c FROM crm_merchant_evidence WHERE id = 'pay_FailOnce1'`).first('c')).toBe(0);

  // Remove injected fault; Razorpay's retry with the exact same X-Razorpay-Event-Id now succeeds cleanly!
  await db.prepare('DROP TRIGGER test_fail_obs').run();
  const recovered = await sendSignedWebhook(env, 'live', secret, 'evt_fail_retry_01', failPayload);
  expect(recovered.status).toBe(200);
  expect(await recovered.json()).toMatchObject({ ok: true, status: 'applied', observed: 1 });
  expect(await db.prepare(`SELECT COUNT(*) c FROM crm_merchant_evidence WHERE id = 'pay_FailOnce1'`).first('c')).toBe(1);

  // 2. Concurrent duplicate deliveries with the same X-Razorpay-Event-Id
  const concPayload = {
    entity: 'event',
    account_id: 'acc_U5IAPwIw2cJdKE',
    event: 'payment.captured',
    created_at: 1796330100,
    payload: {
      payment: {
        entity: { id: 'pay_Conc1', amount: 500000, currency: 'INR', status: 'captured', captured: true, fee: 10000, tax: 1800, created_at: 1796330050 },
      },
    },
  };
  const [r1, r2] = await Promise.all([
    sendSignedWebhook(env, 'live', secret, 'evt_conc_01', concPayload),
    sendSignedWebhook(env, 'live', secret, 'evt_conc_01', concPayload),
  ]);
  expect(r1.status).toBe(200);
  expect(r2.status).toBe(200);
  const bodies = [await r1.json(), await r2.json()] as Record<string, unknown>[];
  expect(bodies.filter((b) => b.status === 'applied')).toHaveLength(1);
  expect(bodies.filter((b) => b.duplicate === true)).toHaveLength(1);
  expect(await db.prepare(`SELECT COUNT(*) c FROM crm_merchant_evidence WHERE id = 'pay_Conc1'`).first('c')).toBe(1);

  // 3. Conflicting payload reusing the same X-Razorpay-Event-Id must NOT alter the original verified observation
  const conflictRes = await sendSignedWebhook(env, 'live', secret, 'evt_conc_01', {
    entity: 'event',
    account_id: 'acc_U5IAPwIw2cJdKE',
    event: 'payment.captured',
    created_at: 1796330999,
    payload: {
      payment: {
        entity: { id: 'pay_Conc1', amount: 100, currency: 'INR', status: 'failed', captured: false, created_at: 1796330050 },
      },
    },
  });
  expect(conflictRes.status).toBe(200);
  expect(await conflictRes.json()).toMatchObject({ ok: false, accepted: false, error: 'conflicting_event_id' });
  expect(await db.prepare(`SELECT amount_minor, status, payment_captured FROM crm_merchant_evidence WHERE id = 'pay_Conc1'`).first()).toEqual({
    amount_minor: 500000,
    status: 'captured',
    payment_captured: 1,
  });
  expect(await db.prepare(`SELECT COUNT(*) c FROM crm_merchant_webhook_conflicts WHERE event_key = 'evt_conc_01'`).first('c')).toBe(1);

  // 4. Out-of-order older event with stale fees/amount must preserve newer verified financial info
  const staleRes = await sendSignedWebhook(env, 'live', secret, 'evt_stale_fees_01', {
    entity: 'event',
    account_id: 'acc_U5IAPwIw2cJdKE',
    event: 'payment.authorized',
    created_at: 1796330060, // earlier than 1796330100
    payload: {
      payment: {
        entity: { id: 'pay_Conc1', amount: 499900, currency: 'INR', status: 'authorized', captured: false, fee: 0, tax: 0, created_at: 1796330050 },
      },
    },
  });
  expect(staleRes.status).toBe(200);
  expect(await db.prepare(`SELECT amount_minor, status, payment_captured, fee_minor, tax_minor FROM crm_merchant_evidence WHERE id = 'pay_Conc1'`).first()).toEqual({
    amount_minor: 500000,
    status: 'captured',
    payment_captured: 1,
    fee_minor: 10000,
    tax_minor: 1800,
  });
});

it('gives capture precedence over a later authorization in either delivery order and preserves costs by fee currency', async () => {
  const secret = 'whsec_lifecycle_test_0123456789abcdef';
  const { db, env, auth } = fixture = await openAuditFixture([{ id: 'owner', role: 'admin' }], {
    CRM_ENABLED: 'true', WORKSPACE_ENV: 'local-test', CRM_MERCHANT_EVIDENCE_MODE: 'live',
    CRM_MERCHANT_EVIDENCE_FROM: '2026-11-26', CRM_MERCHANT_WEBHOOK_ACCOUNT_ID: 'acc_TestMerchant01',
    CRM_MERCHANT_WEBHOOK_SECRET: secret,
  });
  await db.prepare("UPDATE users SET workspace_role='owner' WHERE id='owner'").run();

  for (const [id, sequence] of [
    ['pay_OrderA', ['captured', 'authorized']],
    ['pay_OrderB', ['authorized', 'captured']],
    ['pay_Failed', ['failed']],
  ] as const) {
    for (const status of sequence) {
      const captured = status === 'captured';
      const response = await sendSignedWebhook(env, 'live', secret, `evt_${id}_${status}`, {
        entity: 'event', event: 'payment.' + status, account_id: 'acc_TestMerchant01',
        created_at: captured ? 1796532453 : 1796532454,
        payload: { payment: { entity: { id, status, captured, amount: 3700, currency: 'EUR',
          fee: captured ? 13785 : 0, tax: captured ? 2102 : 0, base_currency: 'INR', created_at: 1796532450 } } },
      });
      expect(response.status).toBe(200);
    }
  }
  const response = await crmApi.request('/read/merchant-evidence/summary', { headers: auth('owner') }, env, ctx);
  const summary = MerchantEvidenceSummarySchema.parse(await response.json());
  expect(summary.byKindAndCurrency).toMatchObject([{
    currency: 'EUR', amountMinor: 7400, capturedCount: 2, capturedMinor: 7400, attemptedMinor: 11100,
    failedMinor: 3700, authorizedMinor: 0, feeMinor: null, taxMinor: null, missingSettlementCount: 2,
  }]);
  expect(summary.feesByCurrency).toMatchObject([{ kind: 'payment', currency: 'INR', feeMinor: 27570, taxMinor: 4204 }]);
  const missing = await crmApi.request('/read/merchant-evidence?review=missing_settlement', { headers: auth('owner') }, env, ctx);
  const data = MerchantEvidenceResponseSchema.parse(await missing.json());
  expect(data.rows).toHaveLength(2);
  for (const row of data.rows) {
    expect(row).toMatchObject({ status: 'captured', paymentCaptured: true, feeMinor: 13785, taxMinor: 2102 });
  }
  expect(data.byKindAndCurrency).toMatchObject([{ count: 2, failedMinor: 0, attemptedMinor: 7400 }]);
  expect(await db.prepare('SELECT COUNT(*) n FROM crm_ledger_entries').first('n')).toBe(0);
});

it('keeps unknown currencies and incomplete settlements out of exact bank matches', () => {
  for (const [currency, status] of [['XXX', 'processed'], ['INR', 'pending']] as const) {
    const result = reconcileBankCreditsWithSettlements('Bank fixture', 'INR', [{
      rowIndex: 1, bookedDate: '2026-12-03', currency: 'INR', creditMinor: 1200, utr: 'TEST12345678', referenceSummary: '',
    }], 0, [{ id: 'setl_One', amountMinor: 1200, currency, utr: 'TEST12345678', status, createdAt: 1 }]);
    expect(result.counts).toMatchObject({ exactMatches: 0, ambiguous: 1 });
  }
});

it('repairs only the pinned capture with both recorded provider events and matching Rebirth data, once', async () => {
  const { db } = fixture = await openAuditFixture([], {});
  const observed = Date.parse('2026-12-06T04:47:34Z');
  const migration = readFileSync('migrations/0065_crm_merchant_capture_repair.sql', 'utf8').replace(/--[^\n]*/g, '').trim();
  await db.batch([
    db.prepare(`INSERT INTO crm_merchant_evidence
      (mode,kind,id,payment_id,status,currency,amount_minor,payment_captured,fee_minor,tax_minor,fee_currency,created_at,observed_at)
      VALUES ('live','payment','pay_Repair','pay_Repair','authorized','EUR',3700,1,0,0,'INR',1,?)`).bind(observed),
    db.prepare(`INSERT INTO crm_ext_payments
      (source_system,environment,payment_ref,external_id,kind,amount_minor,currency,fee_inr_paise,tax_inr_paise)
      VALUES ('rebirth-booking','live','pay_Repair','booking1','online',3700,'EUR',13785,2102)`),
    db.prepare(`INSERT INTO crm_merchant_webhook_events
      (mode,event_key,event_name,account_id,entity_kind,entity_id,event_created_at,received_at,status)
      VALUES ('live','evt_Auth','payment.authorized','acc_Fixture','payment','pay_Repair',?,2,'applied')`).bind(observed),
  ]);
  expect((await db.prepare(migration).run()).meta.changes).toBe(0);
  await db.prepare(`INSERT INTO crm_merchant_webhook_events
    (mode,event_key,event_name,account_id,entity_kind,entity_id,event_created_at,received_at,status)
    VALUES ('live','evt_Capture','payment.captured','acc_Fixture','payment','pay_Repair',?,1,'applied')`).bind(observed - 1000).run();
  expect((await db.prepare(migration).run()).meta.changes).toBe(1);
  expect((await db.prepare(migration).run()).meta.changes).toBe(0);
  expect(await db.prepare('SELECT status,fee_minor,tax_minor,fee_currency FROM crm_merchant_evidence').first())
    .toEqual({ status: 'captured', fee_minor: 13785, tax_minor: 2102, fee_currency: 'INR' });
  expect(await db.prepare('SELECT COUNT(*) n FROM crm_ledger_entries').first('n')).toBe(0);
});
