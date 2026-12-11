import { afterEach, expect, it } from 'vitest';
import {
  MerchantEvidenceResponseSchema,
  MerchantEvidenceSummarySchema,
  MerchantExportImportResponseSchema,
} from '../shared/crm/merchantEvidence';
import { openBridge } from '../worker/assistant/bridge';
import { crmApi } from '../worker/crm';
import {
  importProtectedMerchantExport,
  parseDashboardTimestampMs,
  parseExportAmountMinor,
  parseRazorpayPaymentPagesExport,
} from '../worker/crm/merchantExports';
import { ctx, openAuditFixture, type AuditFixture } from './audit-fixture';

let fixture: AuditFixture | undefined;
afterEach(async () => {
  await fixture?.dispose();
  fixture = undefined;
});

it('parses exact minor-unit amounts and explicit-offset dashboard timestamps without floating-point drift', () => {
  expect(parseExportAmountMinor('7,500.00', 'INR')).toBe(750000);
  expect(parseExportAmountMinor('3750.5', 'INR')).toBe(375050);
  expect(parseExportAmountMinor('15000', 'JPY')).toBe(15000);
  expect(parseExportAmountMinor('15000.50', 'JPY')).toBeNull();
  expect(parseExportAmountMinor('19.99', 'USD')).toBe(1999);
  expect(parseDashboardTimestampMs('03/12/2026 20:51:00', 330)).toBe(Date.parse('2026-12-03T15:21:00.000Z'));
  expect(parseDashboardTimestampMs('2026-12-03 20:51:00', 330)).toBe(Date.parse('2026-12-03T15:21:00.000Z'));
});

it('imports protected Razorpay exports with strict PII stripping, exact Payment Page attribution, and zero ledger writes', async () => {
  const { auth, db, env } = fixture = await openAuditFixture(
    [{ id: 'owner', role: 'admin' }],
    {
      CRM_ENABLED: 'true',
      WORKSPACE_ENV: 'local-test',
      CRM_MERCHANT_EVIDENCE_MODE: 'live',
      CRM_MERCHANT_EVIDENCE_FROM: '2026-11-26',
    },
  );
  await db.prepare(`UPDATE users SET workspace_role = 'owner' WHERE id = 'owner'`).run();

  const paymentsCsv = [
    'id,amount,currency,status,order_id,invoice_id,international,method,amount_refunded,amount_transferred,refund_status,captured,description,card_id,card,bank,wallet,vpa,email,contact,notes,fee,tax,error_code,error_description,created_at',
    'pay_LivePage1,7500.00,INR,captured,order_LivePage1,,0,upi,0,0,,1,Gathering,card_secret,4111,,,,secret@example.invalid,+919999999999,"{""private"":true}",150.00,27.00,,,01/12/2026 14:30:00',
    'pay_LiveFailed1,3750.00,INR,failed,order_LiveFail1,,0,card,0,0,,0,Advance,,,,,upi@bank,other@example.invalid,+918888888888,,0,0,BAD_REQUEST,Declined,02/12/2026 11:00:00',
  ].join('\n');

  const paymentPagesCsv = [
    'payment page id,payment page title,payment date,order_id,item name,item amount,item quantity,item payment amount,total payment amount,currency,payment status,payment id,dietary restrictions,emergency phone',
    'pl_GatherFull,"Pay in Full",01/12/2026 14:30:00,order_LivePage1,"Full Pass",7500.00,1,7500.00,7500.00,INR,captured,pay_LivePage1,"Peanut allergy - private","+917777777777"',
    'pl_GatherAdv,"Pay the Advance",02/12/2026 10:00:00,order_NoPayYet,"Advance Seat",3750.00,1,3750.00,3750.00,INR,attempted,,"Private note","+916666666666"',
  ].join('\n');

  const paymentLinksCsv = [
    'id,receipt,customer_id,status,expire_by,created_at,cancelled_at,expired_at,paid_at,sms_status,email_status,terms,partial_payment,amount,amount_paid,amount_due,currency,description,notes,user_id,customer_name,customer_email,customer_contact',
    'plink_Live1,,,paid,,01/12/2026 09:00:00,,,01/12/2026 09:15:00,,,,0,5000.00,5000.00,0.00,INR,Private Link,{},,Private Name,link@example.invalid,+915555555555',
  ].join('\n');

  const observedAt = Date.parse('2026-12-03T16:30:00Z');
  const parsedPages = await parseRazorpayPaymentPagesExport(paymentPagesCsv, observedAt);
  expect(parsedPages.attributed).toHaveLength(1);
  expect(parsedPages.unresolvedWithoutPaymentId).toBe(1);
  expect(parsedPages.distinctPageIds).toEqual(['pl_GatherAdv', 'pl_GatherFull']);

  const first = await importProtectedMerchantExport(db, 'live', {
    paymentsCsv,
    paymentPagesCsv,
    paymentLinksCsv,
    timeZoneOffsetMinutes: 330,
    observedAt,
  });
  expect(first).toMatchObject({
    paymentsImported: 2,
    paymentsSkipped: 0,
    paymentPagesAttributed: 1,
    paymentPagesUnresolved: 1,
    paymentPageCount: 2,
    paymentLinksImported: 1,
    paymentLinksHasPaymentIdColumn: false,
  });

  // Idempotent re-import produces exact same row counts and zero ledger entries
  await importProtectedMerchantExport(db, 'live', {
    paymentsCsv,
    paymentPagesCsv,
    paymentLinksCsv,
    timeZoneOffsetMinutes: 330,
    observedAt: observedAt + 1000,
  });
  expect(await db.prepare('SELECT COUNT(*) c FROM crm_merchant_evidence').first('c')).toBe(2);
  expect(await db.prepare('SELECT COUNT(*) c FROM crm_merchant_payment_page_associations').first('c')).toBe(1);
  expect(await db.prepare('SELECT COUNT(*) c FROM crm_merchant_payment_links').first('c')).toBe(1);
  expect(await db.prepare('SELECT COUNT(*) c FROM crm_ledger_entries').first('c')).toBe(0);

  // Verify zero PII leaked into stored tables or owner read response!
  const res = await crmApi.request('/read/merchant-evidence', { headers: auth('owner') }, env, ctx);
  expect(res.status).toBe(200);
  const rawBody = await res.text();
  expect(rawBody).not.toMatch(/secret@example|9999999999|Peanut allergy|7777777777|Private Name|link@example/i);

  const parsed = MerchantEvidenceResponseSchema.parse(JSON.parse(rawBody));
  const attributedRow = parsed.rows.find((r) => r.id === 'pay_LivePage1');
  expect(attributedRow?.paymentPageMatches).toEqual([
    { pageId: 'pl_GatherFull', pageTitle: 'Pay in Full', itemName: 'Full Pass' },
  ]);
  const failedRow = parsed.rows.find((r) => r.id === 'pay_LiveFailed1');
  expect(failedRow?.paymentPageMatches).toEqual([]);
});

it('enforces owner-only protected CSV import for all 7 Razorpay report types and owner-only MCP summary', async () => {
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
    },
  );
  await db.prepare(`UPDATE users SET workspace_role = 'owner' WHERE id = 'owner'`).run();
  await db.prepare(`UPDATE users SET workspace_role = 'admin' WHERE id = 'fin'`).run();
  await db.prepare(
    `INSERT INTO crm_capability_grants (user_id, capability, scope, granted_by, granted_at, reason)
     VALUES ('fin', 'crm.access', 'global', 'owner', 1, 'test'),
            ('fin', 'crm.finance.read', 'global', 'owner', 1, 'test')`,
  ).run();

  const importBody = {
    paymentsCsv: [
      'id,amount,currency,status,order_id,captured,amount_refunded,fee,tax,email,contact,created_at',
      'pay_LiveAll1,3750.00,INR,captured,order_All1,1,0,75.00,13.50,hidden@example.invalid,+919111111111,02/12/2026 09:32:00',
    ].join('\n'),
    refundsCsv: [
      'id,payment_id,amount,currency,status,created_at',
      'rfnd_LiveAll1,pay_LiveAll1,500.00,INR,processed,03/12/2026 10:00:00',
    ].join('\n'),
    settlementsCsv: [
      'id,amount,currency,status,fees,tax,utr,created_at',
      'setl_LiveAll1,3661.50,INR,processed,75.00,13.50,UTR123456789,03/12/2026 12:00:00',
    ].join('\n'),
    settlementReconCsv: [
      'entity_id,settlement_id,payment_id',
      'pay_LiveAll1,setl_LiveAll1,pay_LiveAll1',
      'rfnd_LiveAll1,setl_LiveAll1,pay_LiveAll1',
    ].join('\n'),
    disputesCsv: [
      'id,payment_id,amount,currency,status,created_at',
      'disp_LiveAll1,pay_LiveAll1,3750.00,INR,open,03/12/2026 13:00:00',
    ].join('\n'),
    timeZoneOffsetMinutes: 330,
  };

  // Non-owner finance holder is refused on import and summary!
  const nonOwnerImport = await crmApi.request(
    '/merchant-evidence/import',
    { method: 'POST', headers: { ...auth('fin'), 'Content-Type': 'application/json' }, body: JSON.stringify(importBody) },
    env,
    ctx,
  );
  expect(nonOwnerImport.status).toBe(403);
  const nonOwnerSummary = await crmApi.request('/read/merchant-evidence/summary', { headers: auth('fin') }, env, ctx);
  expect(nonOwnerSummary.status).toBe(403);

  // Owner import succeeds with strict PII stripping, coverage checkpoints, and zero ledger writes
  const ownerImport = await crmApi.request(
    '/merchant-evidence/import',
    { method: 'POST', headers: { ...auth('owner'), 'Content-Type': 'application/json' }, body: JSON.stringify(importBody) },
    env,
    ctx,
  );
  expect(ownerImport.status).toBe(200);
  const importRes = MerchantExportImportResponseSchema.parse(await ownerImport.json());
  expect(importRes).toMatchObject({
    mode: 'live',
    paymentsImported: 1,
    refundsImported: 1,
    settlementsImported: 1,
    settlementReconImported: 2,
    disputesImported: 1,
  });
  expect(await db.prepare('SELECT COUNT(*) c FROM crm_ledger_entries').first('c')).toBe(0);

  // Owner HTTP summary returns original-currency totals + coverage checkpoints
  const ownerSummaryRes = await crmApi.request('/read/merchant-evidence/summary', { headers: auth('owner') }, env, ctx);
  expect(ownerSummaryRes.status).toBe(200);
  const summary = MerchantEvidenceSummarySchema.parse(await ownerSummaryRes.json());
  expect(summary.mode).toBe('live');
  expect(summary.settlementAssociations).toBe(2);
  expect(summary.byKindAndCurrency.find((r) => r.kind === 'payment' && r.currency === 'INR')).toMatchObject({
    count: 1,
    capturedCount: 1,
    amountMinor: 375000,
    feeMinor: 7500,
    taxMinor: 1350,
  });
  expect(summary.streams.find((s) => s.kind === 'payment')?.lastSuccessAt).not.toBeNull();

  // MCP/Assistant bridge: owner sees and calls crm_merchant_evidence_summary; non-owner finance admin does not
  const finBridge = await openBridge(env, ctx, { userId: 'fin', userRole: 'admin', origin: 'https://example.test', provider: 'simulated', model: 'test' });
  try {
    expect((await finBridge.listTools()).some((t) => t.name === 'crm_merchant_evidence_summary')).toBe(false);
    expect((await finBridge.call('crm_merchant_evidence_summary', {})).json).toMatchObject({ error: 'crm_forbidden' });
  } finally {
    await finBridge.close();
  }

  const ownerBridge = await openBridge(env, ctx, { userId: 'owner', userRole: 'admin', origin: 'https://example.test', provider: 'simulated', model: 'test' });
  try {
    expect((await ownerBridge.listTools()).some((t) => t.name === 'crm_merchant_evidence_summary')).toBe(true);
    const mcpOut = await ownerBridge.call('crm_merchant_evidence_summary', {});
    expect(mcpOut.ok).toBe(true);
    expect(mcpOut.text).not.toMatch(/hidden@example|9111111111/i);
    expect(mcpOut.json).toMatchObject({ mode: 'live', settlementAssociations: 2 });
  } finally {
    await ownerBridge.close();
  }
});

it('resolves missing currency before scaling and cannot regress financial evidence by re-uploading older files', async () => {
  const { db } = fixture = await openAuditFixture([], {});
  const opts = { historyStartSec: 1796000000, timeZoneOffsetMinutes: 330 };
  const paymentsHeader = 'id,amount,currency,status,amount_refunded,captured,fee,tax,created_at\n';
  const first = await importProtectedMerchantExport(db, 'live', {
    ...opts, observedAt: 1796350000000,
    paymentsCsv: paymentsHeader + 'pay_One,100,JPY,captured,50,1,,,1796310000',
    refundsCsv: 'id,payment_id,amount,status,created_at\nrfnd_One,pay_One,50,processed,1796311000',
  });
  expect(first).toMatchObject({ paymentsImported: 1, refundsImported: 1 });
  await importProtectedMerchantExport(db, 'live', {
    ...opts, observedAt: 1796450000000,
    paymentsCsv: paymentsHeader + 'pay_One,100,JPY,authorized,0,0,,,1796310000',
    disputesCsv: 'id,payment_id,amount,status,created_at\ndisp_One,pay_One,60,open,1796311000',
  });
  expect(await db.prepare(`SELECT status, amount_minor, payment_captured, payment_refunded_minor, observed_at
    FROM crm_merchant_evidence WHERE id = 'pay_One'`).first()).toEqual({
    status: 'captured', amount_minor: 100, payment_captured: 1, payment_refunded_minor: 50, observed_at: 1796350000000,
  });
  expect(await db.prepare("SELECT currency, amount_minor FROM crm_merchant_evidence WHERE id='rfnd_One'").first())
    .toEqual({ currency: 'JPY', amount_minor: 50 });
  expect(await db.prepare("SELECT currency, amount_minor FROM crm_merchant_evidence WHERE id='disp_One'").first())
    .toEqual({ currency: 'JPY', amount_minor: 60 });
  const skipped = await importProtectedMerchantExport(db, 'live', {
    ...opts, observedAt: 1796550000000,
    refundsCsv: 'id,payment_id,amount,status,created_at\nrfnd_Unknown,pay_Unknown,50,processed,1796311000',
  });
  expect(skipped).toMatchObject({ refundsImported: 0, refundsSkipped: 1 });
  expect(await db.prepare(`SELECT complete_through, last_success_at, last_error FROM crm_merchant_evidence_progress
    WHERE mode='live' AND kind='refund' AND lane='history'`).first()).toEqual({
    complete_through: null, last_success_at: 1796350000000, last_error: 'export_rows_skipped',
  });
  expect(parseExportAmountMinor('1.20', 'KWD')).toBe(1200);
  expect(parseExportAmountMinor('1.23', 'XXX')).toBeNull();
  expect(parseExportAmountMinor('7.00', 'ZZZ')).toBeNull();
  expect(await db.prepare('SELECT COUNT(*) n FROM crm_ledger_entries').first('n')).toBe(0);
});
