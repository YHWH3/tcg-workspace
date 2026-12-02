import { describe, expect, it } from 'vitest';
import {
  classifyCapture,
  linkStateAfterCapture,
  looksLikeProviderPaymentReference,
  mergeProviderRefundStatus,
  normalizeProviderEvent,
  outstandingForLink,
  providerRefundStatusFromEvent,
} from '../shared/crm/payments';
import { parseRazorpayCredentials } from '../worker/crm/adapters/paymentTransport';
import { verifyProviderSignature } from '../worker/crm/paymentWebhooks';
import { createHmac } from 'node:crypto';

const open = { phase: 'open' as const, dueMinor: 100000, netPaidMinor: 0 };
const link = { currency: 'INR', amountMinor: 100000, acceptPartial: false };
const domestic = { amountMinor: 100000, currency: 'INR', international: false };

describe('P5B capture classification (pure)', () => {
  it('records a matching domestic capture with no review', () => {
    expect(classifyCapture({ link, object: open, payment: domestic, priorLinkCaptures: 0 })).toEqual({ disposition: 'ledger', reviews: [] });
  });
  it('never puts unmatched, currency-mismatched or non-domestic money in the ledger', () => {
    expect(classifyCapture({ link: null, object: null, payment: domestic, priorLinkCaptures: 0 }).disposition).toBe('review');
    expect(classifyCapture({ link, object: open, payment: { ...domestic, currency: 'USD' }, priorLinkCaptures: 0 })).toEqual({ disposition: 'review', reviews: ['currency_mismatch'] });
    // INR alone never proves eligibility (O-14 / C-03): unknown residency is held.
    expect(classifyCapture({ link, object: open, payment: { ...domestic, international: null }, priorLinkCaptures: 0 }).reviews).toEqual(['residency_unverified']);
    expect(classifyCapture({ link, object: open, payment: { ...domestic, international: true }, priorLinkCaptures: 0 }).disposition).toBe('review');
  });
  it('records real money for unusual cases with explicit review items', () => {
    expect(classifyCapture({ link, object: { ...open, phase: 'expired_hold' }, payment: domestic, priorLinkCaptures: 0 }).reviews).toEqual(['late_payment']);
    expect(classifyCapture({ link, object: { ...open, phase: 'closed' }, payment: domestic, priorLinkCaptures: 0 }).reviews).toEqual(['late_payment']);
    expect(classifyCapture({ link, object: open, payment: { ...domestic, amountMinor: 90000 }, priorLinkCaptures: 0 }).reviews).toEqual(['amount_mismatch']);
    expect(classifyCapture({ link, object: { ...open, netPaidMinor: 100000 }, payment: domestic, priorLinkCaptures: 1 })).toEqual({
      disposition: 'ledger', reviews: ['multiple_payments', 'overpayment'],
    });
    expect(classifyCapture({ link: { ...link, acceptPartial: true }, object: open, payment: { ...domestic, amountMinor: 40000 }, priorLinkCaptures: 1 }).reviews).toEqual([]);
  });
  it('derives link state and outstanding amounts from verified money only', () => {
    expect(linkStateAfterCapture(100000, 40000)).toBe('partially_paid');
    expect(linkStateAfterCapture(100000, 100000)).toBe('paid');
    expect(outstandingForLink(100000, 130000)).toBe(0);
    expect(outstandingForLink(100000, 40000)).toBe(60000);
  });
});

describe('P5B provider refund status merge (pure)', () => {
  it('is monotonic and flags processed/failed conflicts', () => {
    expect(mergeProviderRefundStatus(null, 'created')).toEqual({ status: 'created', conflict: false, changed: true });
    expect(mergeProviderRefundStatus('processed', 'created')).toEqual({ status: 'processed', conflict: false, changed: false });
    expect(mergeProviderRefundStatus('failed', 'processed')).toEqual({ status: 'failed', conflict: true, changed: false });
    expect(mergeProviderRefundStatus('pending', 'processed').status).toBe('processed');
    expect(providerRefundStatusFromEvent('refund.created', 'pending')).toBe('pending');
    expect(providerRefundStatusFromEvent('refund.processed', null)).toBe('processed');
    expect(providerRefundStatusFromEvent('payment.failed', null)).toBeNull();
  });
});

describe('P5B event normalisation and signatures', () => {
  const event = {
    entity: 'event', account_id: 'acc_fixture0001', event: 'payment_link.paid', created_at: 1764660001,
    payload: {
      payment_link: { entity: { id: 'plink_Fixture0001', reference_id: 'cpl_abc', status: 'paid', amount: 100, currency: 'INR' } },
      payment: { entity: { id: 'pay_Fixture00001', amount: 100, currency: 'INR', status: 'captured', international: false, email: 'x@example.com', contact: '+910000000000', notes: { crm_link: 'cpl_abc' } } },
    },
  };
  it('keeps bounded identifiers and amounts and drops contact details', () => {
    const n = normalizeProviderEvent(event)!;
    expect(n.payment).toMatchObject({ id: 'pay_Fixture00001', amountMinor: 100, international: false, notesLinkId: 'cpl_abc' });
    expect(n.link).toMatchObject({ id: 'plink_Fixture0001', referenceId: 'cpl_abc' });
    expect(JSON.stringify(n)).not.toMatch(/example\.com|\+91/);
    expect(normalizeProviderEvent({ ...event, entity: 'payment' })).toBeNull();
    const bad = normalizeProviderEvent({ ...event, payload: { payment: { entity: { id: 'nope', amount: -1, currency: 'INR' } } } })!;
    expect(bad.invalid).toEqual(['payment']);
  });
  it('verifies the hex HMAC over the exact raw bytes, accepting the previous secret during rotation', async () => {
    const raw = new TextEncoder().encode(JSON.stringify(event));
    const sig = createHmac('sha256', 'old-secret').update(raw).digest('hex');
    expect(await verifyProviderSignature(raw, sig, ['new-secret', 'old-secret'])).toBe(true);
    expect(await verifyProviderSignature(raw, sig, ['new-secret'])).toBe(false);
    expect(await verifyProviderSignature(raw, `sha256=${sig}`, ['old-secret'])).toBe(false);
    const altered = new TextEncoder().encode(JSON.stringify(event) + ' ');
    expect(await verifyProviderSignature(altered, sig, ['old-secret'])).toBe(false);
  });
  it('detects provider payment references and mode-matched credentials', () => {
    expect(looksLikeProviderPaymentReference('UTR pay_ABCdef123456')).toBe(true);
    expect(looksLikeProviderPaymentReference('UTR-123')).toBe(false);
    expect(parseRazorpayCredentials('rzp_test_abc:secret123', 'test')).toEqual({ keyId: 'rzp_test_abc', keySecret: 'secret123' });
    expect(parseRazorpayCredentials('rzp_test_abc:secret123', 'live')).toBeNull();
    expect(parseRazorpayCredentials('rzp_live_abc', 'live')).toBeNull();
  });
});
