import { afterEach, expect, it, vi } from 'vitest';
import { MerchantEvidenceResponseSchema } from '../shared/crm/merchantEvidence';
import { crmApi } from '../worker/crm';
import { runMerchantEvidenceSweep } from '../worker/crm/merchantEvidence';
import { withD1Budget } from '../worker/d1budget';
import { ctx, openAuditFixture, type AuditFixture } from './audit-fixture';

const FIXED = Date.parse('2026-12-03T10:00:00Z');
const CREATED = FIXED / 1000 - 300;
const PAYMENT = {
  id: 'pay_fixture', amount: 200, currency: 'USD', status: 'captured',
  captured: true, amount_refunded: 75, fee: 50, tax: 10, base_currency: 'INR', base_amount: 17000, created_at: CREATED,
  email: 'private@example.invalid', contact: '+910000000000', notes: { private: 'yes' },
};
const START = '2026-12-03';
let fixture: AuditFixture | undefined;

afterEach(async () => {
  vi.unstubAllGlobals();
  await fixture?.dispose();
  fixture = undefined;
});

async function setup() {
  fixture = await openAuditFixture([{ id: 'owner', role: 'admin' }, { id: 'finance' }], {
    CRM_ENABLED: '1', WORKSPACE_ENV: 'local-test',
    CRM_MERCHANT_EVIDENCE_MODE: 'test', CRM_MERCHANT_EVIDENCE_FROM: START,
    CRM_MERCHANT_EVIDENCE_KEYS: 'rzp_test_fixture:FixtureSecret',
  });
  const { db } = fixture;
  await db.batch([
    db.prepare("UPDATE users SET workspace_role = 'owner' WHERE id = 'owner'"),
    db.prepare(`INSERT INTO crm_capability_grants (user_id, capability, scope, granted_by, granted_at) VALUES
      ('finance','crm.access','*','owner',1), ('finance','crm.finance.read','*','owner',1)`),
  ]);
  return fixture;
}

function mockRazorpay() {
  const fetch = vi.fn(async (url: URL, options: RequestInit) => {
    expect(url.origin).toBe('https://api.razorpay.com');
    expect(options.method).toBe('GET');
    expect(options.redirect).toBe('manual');
    const kind = url.pathname.split('/').at(-1);
    if (kind === 'disputes') return Response.json({ entity: 'collection', has_more: false });
    const rows = kind === 'payments' ? [PAYMENT]
      : kind === 'refunds' ? [{ id: 'rfnd_fixture', payment_id: PAYMENT.id,
        amount: 75, status: 'processed', created_at: CREATED + 1 }]
        : [{ id: 'setl_fixture', amount: 17000, fees: 50, tax: 10, currency: 'INR',
          status: 'processed', utr: '', created_at: CREATED + 2 }];
    const from = Number(url.searchParams.get('from'));
    const to = Number(url.searchParams.get('to'));
    const items = rows.filter(row => row.created_at >= from && row.created_at <= to);
    return Response.json({ entity: 'collection', count: items.length, items });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

it('deduplicates repeated windows, records unset currency by exact payment only, and never writes the ledger', async () => {
  const fx = await setup();
  const fetch = mockRazorpay();
  const env = withD1Budget(fx.env, 45);
  for (let slot = 0; slot < 8; slot++) {
    await runMerchantEvidenceSweep(env, FIXED + slot * 15 * 60_000);
  }
  expect(fetch).toHaveBeenCalledTimes(8);
  expect(await fx.db.prepare('SELECT COUNT(*) count FROM crm_ledger_entries').first('count')).toBe(0);
  expect(await fx.db.prepare('SELECT COUNT(*) count FROM crm_merchant_evidence').first('count')).toBe(3);
  const denied = await crmApi.request('/read/merchant-evidence', { headers: fx.auth('finance') }, fx.env, ctx);
  expect(denied.status).toBe(403);
  const disabled = await crmApi.request('/read/merchant-evidence', { headers: fx.auth('owner') },
    { ...fx.env, CRM_MERCHANT_EVIDENCE_MODE: undefined }, ctx);
  expect(disabled.status).toBe(404);
  const response = await crmApi.request('/read/merchant-evidence', { headers: fx.auth('owner') }, fx.env, ctx);
  expect(response.status).toBe(200);
  const raw = await response.text();
  expect(raw).not.toMatch(/private@example|910000|notes/);
  const { rows, streams } = MerchantEvidenceResponseSchema.parse(JSON.parse(raw));
  expect(rows.find(row => row.kind === 'payment')).toMatchObject({
    source: 'unmatched', currency: 'USD', amountMinor: 200, feeCurrency: 'INR', baseAmountMinor: 17000,
    paymentCaptured: true, paymentRefundedMinor: 75,
  });
  expect(rows.find(row => row.kind === 'refund')).toMatchObject({ paymentId: PAYMENT.id, currency: 'USD' });
  expect(rows.find(row => row.kind === 'settlement')).toMatchObject({ reference: null, feeMinor: 50 });
  expect(streams.every(stream => stream.completeThrough !== null)).toBe(true);
});

it('never advances a bad provider page or calls the provider with credentials from another mode', async () => {
  const fx = await setup();
  const fetch = vi.fn(async () => Response.json({ entity: 'collection', count: 1, items: [{
    ...PAYMENT, id: 'disp_wrong_window', created_at: 1,
  }] }));
  vi.stubGlobal('fetch', fetch);
  await runMerchantEvidenceSweep({ ...fx.env, CRM_MERCHANT_EVIDENCE_MODE: 'live' }, FIXED);
  expect(fetch).not.toHaveBeenCalled();
  expect(await fx.db.prepare(`SELECT last_error FROM crm_merchant_evidence_progress
    WHERE mode='live' AND kind='dispute' AND lane='history'`).first('last_error')).toBe('credentials_unavailable');
  await runMerchantEvidenceSweep(fx.env, FIXED);
  expect(fetch).toHaveBeenCalledOnce();
  expect(await fx.db.prepare(`SELECT complete_through FROM crm_merchant_evidence_progress
    WHERE mode='test' AND kind='dispute' AND lane='history'`).first('complete_through')).toBeNull();
  expect(await fx.db.prepare('SELECT COUNT(*) count FROM crm_merchant_evidence').first('count')).toBe(0);
});

it('uses provider identity and mode for source matching and exposes collisions for review', async () => {
  const { db, auth, env } = await setup();
  await db.batch([
    db.prepare(`INSERT INTO crm_merchant_evidence
      (mode, kind, id, payment_id, currency, amount_minor, created_at, observed_at)
      VALUES ('test','payment','pay_dual','pay_dual','INR',100,1,2),
      ('test','payment','pay_other_mode','pay_other_mode','INR',100,1,2),
      ('test','payment','pay_patron','pay_patron','INR',100,1,2),
      ('live','payment','pay_invisible','pay_invisible','INR',100,1,2)`),
    db.prepare(`INSERT INTO crm_payment_accounts (id,provider,label,mode,provider_account_id,created_by,created_at,updated_at)
      VALUES ('test-account','razorpay','fixture','test','acc_id','owner',1,1)`),
    db.prepare(`INSERT INTO crm_provider_payments
      (id,provider,account_id,provider_payment_id,amount_minor,currency,disposition,recorded_at,updated_at)
      VALUES ('n1','razorpay','test-account','pay_dual',100,'INR','review',1,1)`),
    db.prepare(`INSERT INTO crm_ext_payments
      (source_system,environment,payment_ref,external_id,kind,amount_minor,currency)
      VALUES ('rebirth-booking','test','pay_dual','ex1','online',100,'INR'),
      ('rebirth-booking','live','pay_other_mode','ex2','online',100,'INR')`),
    db.prepare(`INSERT INTO website_ingest (event_id, body_hash, event, state, created_at)
      VALUES ('patron-event','fixture-body','patron.paid','accepted',1)`),
    db.prepare(`INSERT INTO crm_patron_payment_identities
      VALUES ('test','pay_patron','patron-record','patron-event','patron.paid',1),
      ('live','pay_other_mode','patron-record','patron-event','patron.paid',1)`),
    db.prepare(`INSERT INTO crm_merchant_settlement_associations
      VALUES ('test','payment','pay_patron','setl_test','pay_patron',2),
      ('live','payment','pay_patron','setl_invisible','pay_patron',2)`),
    db.prepare(`INSERT INTO crm_merchant_payment_link_associations
      VALUES ('test','pay_patron','plink_test'),('live','pay_patron','plink_invisible')`),
  ]);
  const response = await crmApi.request('/read/merchant-evidence?source=conflict', { headers: auth('owner') }, env, ctx);
  expect(MerchantEvidenceResponseSchema.parse(await response.json()).rows.map(row => row.id)).toEqual(['pay_dual']);
  const unmatched = await crmApi.request('/read/merchant-evidence?source=unmatched', { headers: auth('owner') }, env, ctx);
  expect(MerchantEvidenceResponseSchema.parse(await unmatched.json()).rows.map(row => row.id)).toEqual(['pay_other_mode']);
  const patron = await crmApi.request('/read/merchant-evidence?source=patron', { headers: auth('owner') }, env, ctx);
  expect(MerchantEvidenceResponseSchema.parse(await patron.json()).rows).toMatchObject([{
    id: 'pay_patron', settlementMatches: ['setl_test'], paymentLinkMatches: ['plink_test'],
  }]);
});


it('splits an overfull historical window and reports changed start or credential instead of mixing observations', async () => {
  const { auth, db, env } = await setup();
  mockRazorpay();
  await runMerchantEvidenceSweep(env, FIXED);
  const start = Date.parse(START) / 1000;
  const end = FIXED / 1000 - 120;
  await db.prepare(`UPDATE crm_merchant_evidence_progress SET next_run_at = ?
    WHERE mode = 'test'`).bind(FIXED + 86_400_000).run();
  await db.prepare(`UPDATE crm_merchant_evidence_progress SET
    next_run_at = 0, window_start = ?, window_end = ?, cycle_end = ?, page_offset = 1000
    WHERE mode = 'test' AND lane = 'history' AND kind = 'payment'`).bind(start, end, end).run();
  const fetch = vi.fn(async () => Response.json({ entity: 'collection', count: 20,
    items: Array.from({ length: 20 }, (_, i) => ({ ...PAYMENT, id: `pay_dense${i}` })),
  }));
  vi.stubGlobal('fetch', fetch);
  await runMerchantEvidenceSweep(env, FIXED + 900_000);
  expect(await db.prepare(`SELECT window_end, page_offset, complete_through FROM crm_merchant_evidence_progress
    WHERE mode='test' AND kind='payment' AND lane='history'`).first()).toEqual({
    window_end: Math.floor((start + end) / 2), page_offset: 0, complete_through: null,
  });
  const wrongStart = await crmApi.request('/read/merchant-evidence', { headers: auth('owner') },
    { ...env, CRM_MERCHANT_EVIDENCE_FROM: '2026-12-01' }, ctx);
  expect(MerchantEvidenceResponseSchema.parse(await wrongStart.json()).streams.map(row => row.lastError))
    .toEqual(Array(4).fill('history_configuration_changed'));
  await runMerchantEvidenceSweep({ ...env, CRM_MERCHANT_EVIDENCE_KEYS: 'rzp_test_different:DifferentSecret' },
    FIXED + 2 * 900_000);
  expect(fetch).toHaveBeenCalledOnce();
  expect(await db.prepare(`SELECT last_error FROM crm_merchant_evidence_progress
    WHERE mode='test' AND kind='payment' AND lane='history'`).first('last_error')).toBe('credential_identity_changed');
  expect(await db.prepare('SELECT COUNT(*) count FROM crm_merchant_evidence').first('count')).toBe(0);
});

it('refreshes a known old pending provider identity outside the recent discovery window', async () => {
  const { db, env } = await setup();
  mockRazorpay();
  await runMerchantEvidenceSweep(env, FIXED);
  const old = Date.parse('2026-11-01T01:00:00Z');
  await db.prepare(`INSERT INTO crm_merchant_evidence
    (mode, kind, id, payment_id, status, currency, amount_minor, created_at, observed_at)
    VALUES ('test','refund','rfnd_old','pay_old','pending','INR',100,?,?)`).bind(old, old).run();
  const fetch = vi.fn(async (url: URL) => {
    expect(url.pathname).toBe('/v1/refunds/rfnd_old');
    return Response.json({ id: 'rfnd_old', payment_id: 'pay_old', status: 'processed',
      amount: 100, currency: 'INR', created_at: old / 1000 });
  });
  vi.stubGlobal('fetch', fetch);
  await runMerchantEvidenceSweep(env, FIXED + 3_600_000);
  expect(fetch).toHaveBeenCalledOnce();
  expect(await db.prepare("SELECT status FROM crm_merchant_evidence WHERE id = 'rfnd_old'").first('status')).toBe('processed');
  expect(await db.prepare('SELECT COUNT(*) count FROM crm_ledger_entries').first('count')).toBe(0);
});


it('refuses redirects before issuing another request or advancing coverage', async () => {
  const { db, env } = await setup();
  const fetch = vi.fn(async () => Response.redirect('https://example.invalid/', 302));
  vi.stubGlobal('fetch', fetch);
  await runMerchantEvidenceSweep(env, FIXED);
  expect(fetch).toHaveBeenCalledOnce();
  expect(await db.prepare(`SELECT last_error FROM crm_merchant_evidence_progress WHERE last_error IS NOT NULL`)
    .first('last_error')).toBe('provider_redirect_rejected');
  expect(await db.prepare('SELECT COUNT(*) count FROM crm_merchant_evidence').first('count')).toBe(0);
});
