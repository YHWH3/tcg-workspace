import { afterEach, expect, it } from 'vitest';
import { MerchantEvidenceResponseSchema } from '../shared/crm/merchantEvidence';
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
