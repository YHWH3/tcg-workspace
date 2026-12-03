import { afterEach, expect, it, vi } from 'vitest';
import { normalizeSettlementAssociationPage, runMerchantSourceSweep } from '../worker/crm/merchantSources';
import { openAuditFixture, type AuditFixture } from './audit-fixture';

const now = Date.parse('2026-12-03T16:00:00Z');
const dayOf = (days: number) => now + days * 86400_000;
let fixture: AuditFixture | undefined;
afterEach(async () => {
  vi.unstubAllGlobals();
  await fixture?.dispose();
});

const settlement = { type: 'payment', entity_id: 'pay_Exact1', settled: true, settlement_id: 'setl_Exact1' };
const recon = (items: unknown[]) => ({ entity: 'collection', count: items.length, items });

it('only records settled references and refuses contradictory exact payment identities', () => {
  const observed = normalizeSettlementAssociationPage(recon([
    settlement,
    { ...settlement, entity_id: 'pay_Unsettled', settled: false },
    { type: 'refund', entity_id: 'rfnd_Exact1', payment_id: 'pay_Exact1', settlement_id: 'setl_Exact2', settled: true },
    { ...settlement, type: 'adjustment' },
  ]), now);
  expect(observed?.rows).toEqual([
    { kind: 'payment', id: 'pay_Exact1', paymentId: 'pay_Exact1', settlementId: 'setl_Exact1', observedAt: now },
    { kind: 'refund', id: 'rfnd_Exact1', paymentId: 'pay_Exact1', settlementId: 'setl_Exact2', observedAt: now },
  ]);
  expect(normalizeSettlementAssociationPage(recon([{ ...settlement, payment_id: 'pay_Different' }]), now)).toBeNull();
});

it('runs one bounded provider request per job and preserves exact metadata through overlapping scans', async () => {
  const { env, db } = fixture = await openAuditFixture([], {
    WORKSPACE_ENV: 'local-test', CRM_MERCHANT_EVIDENCE_MODE: 'test', CRM_MERCHANT_EVIDENCE_FROM: '2026-12-02',
    CRM_MERCHANT_EVIDENCE_KEYS: 'rzp_test_fixture:FixtureSecret',
  });
  let showLinkPayment = true;
  const fetch = vi.fn(async (url: URL, init: RequestInit) => {
    expect(url.origin).toBe('https://api.razorpay.com');
    expect(init.method).toBe('GET');
    expect(url.searchParams.get('count')).toBe('10');
    if (url.pathname === '/v1/payment_links') {
      const created = dayOf(-1) / 1000;
      return Response.json({ payment_links: created >= Number(url.searchParams.get('from')) &&
        created <= Number(url.searchParams.get('to')) ? [{
          id: 'plink_Exact1', status: 'partially_paid', currency: 'USD', amount: 100, amount_paid: 50,
          accept_partial: true, created_at: created,
          payments: showLinkPayment ? [{ payment_id: 'pay_Exact1' }] : null,
          customer: { email: 'private@example.invalid' },
        }] : [] });
    }
    expect(url.pathname).toBe('/v1/settlements/recon/combined');
    expect(url.searchParams.get('year')).toBe('2026');
    expect(url.searchParams.get('month')).toBe('12');
    return Response.json(recon(url.searchParams.get('day') === '02' ? [settlement] : []));
  });
  vi.stubGlobal('fetch', fetch);
  for (let slot = 0; slot < 5; slot++) {
    await runMerchantSourceSweep(env, now + slot * 180_000, now + slot * 180_000);
  }
  expect(fetch).toHaveBeenCalledTimes(5);
  expect(await db.prepare('SELECT COUNT(*) FROM crm_merchant_settlement_associations').first('COUNT(*)')).toBe(1);
  expect(await db.prepare('SELECT payment_id FROM crm_merchant_payment_link_associations').first('payment_id')).toBe('pay_Exact1');
  expect(await db.prepare('SELECT amount_paid_minor FROM crm_merchant_payment_links').first('amount_paid_minor')).toBe(50);
  expect(await db.prepare("SELECT last_queue_delay_ms FROM crm_merchant_source_progress WHERE kind='settlement_recon' AND lane='history'")
    .first('last_queue_delay_ms')).toBeGreaterThan(0);
  showLinkPayment = false;
  await runMerchantSourceSweep(env, now + 6 * 3600_000, now + 6 * 3600_000);
  expect(await db.prepare('SELECT COUNT(*) FROM crm_merchant_payment_link_associations').first('COUNT(*)')).toBe(1);
  expect(await db.prepare('SELECT COUNT(*) FROM crm_ledger_entries').first('COUNT(*)')).toBe(0);
  expect(await db.prepare('SELECT COUNT(*) FROM crm_merchant_evidence').first('COUNT(*)')).toBe(0);
});
