import { expect, it } from 'vitest';
import { normalizeMerchantPaymentLinkPage } from '../worker/crm/merchantMetadata';

const bounds = { windowStart: 1_800_000_000, windowEnd: 1_800_000_009, pageSize: 2 };
const observedAt = 1_800_000_050_000;
const partial = {
  id: 'plink_abc123',
  status: 'partially_paid',
  currency: 'USD',
  amount: 5000,
  amount_paid: 1500,
  accept_partial: true,
  first_min_partial_amount: 1000,
  created_at: bounds.windowStart,
  updated_at: bounds.windowEnd + 10,
  expire_by: bounds.windowEnd + 1000,
  upi_link: false,
  reference_id: 'cpl_1234567890abcdef12345678',
  order_id: 'order_partial123',
  customer: { email: 'private@example.invalid', contact: '+910000000000' },
  notes: { comment: 'private fixture notes' },
  short_url: 'https://rzp.io/i/private',
  description: 'private fixture description',
  payments: [
    { payment_id: 'pay_partial2', plink_id: 'plink_abc123', amount: 500, status: 'captured' },
    { payment_id: 'pay_partial1', amount: 1000, status: 'captured', email: 'private@example.invalid' },
    { payment_id: 'pay_partial1', amount: 1000, status: 'captured' },
  ],
};

it('keeps original minor units and exact nested payment IDs without retaining personal fields', () => {
  const unpaid = {
    ...partial, id: 'plink_unpaid', status: 'created', currency: 'INR', amount: 6000, amount_paid: 0,
    accept_partial: false, first_min_partial_amount: 0, created_at: bounds.windowEnd,
    updated_at: null, expire_by: 0, upi_link: true, reference_id: 'private@example.invalid', order_id: '', payments: null,
  };
  const page = normalizeMerchantPaymentLinkPage({ payment_links: [partial, unpaid] }, bounds, observedAt);
  expect(page).toEqual({ more: true, rows: [{
    id: 'plink_abc123', status: 'partially_paid', currency: 'USD', amountMinor: 5000, amountPaidMinor: 1500,
    acceptPartial: true, firstMinPartialMinor: 1000, orderId: 'order_partial123', upi: false,
    nativeReference: 'cpl_1234567890abcdef12345678', paymentIds: ['pay_partial1', 'pay_partial2'],
    createdAt: 1_800_000_000_000, updatedAt: 1_800_000_019_000, expiresAt: 1_800_001_009_000, observedAt,
  }, {
    id: 'plink_unpaid', status: 'created', currency: 'INR', amountMinor: 6000, amountPaidMinor: 0,
    acceptPartial: false, firstMinPartialMinor: null, orderId: null, upi: true,
    nativeReference: null, paymentIds: [], createdAt: 1_800_000_009_000, updatedAt: null, expiresAt: null, observedAt,
  }] });
});

it('does not infer a payment ID when provider link evidence lacks one', () => {
  const page = normalizeMerchantPaymentLinkPage({ payment_links: [{
    ...partial, status: 'paid', amount_paid: 5000, payments: [], payment_id: 'pay_unproven',
  }] }, bounds, observedAt);
  expect(page).toMatchObject({ more: false, rows: [{ amountPaidMinor: 5000, paymentIds: [] }] });
  expect(normalizeMerchantPaymentLinkPage({ payment_links: [] }, bounds, observedAt)).toEqual({ more: false, rows: [] });
});

it('refuses oversized, duplicate, malformed, and out-of-window records before advancing the page', () => {
  const invalid = [
    { items: [partial] },
    { payment_links: [partial, { ...partial, id: 'plink_second' }, { ...partial, id: 'plink_third' }] },
    { payment_links: [partial, partial] },
    { payment_links: [{ ...partial, id: 'order_wrong' }] },
    { payment_links: [{ ...partial, created_at: bounds.windowStart - 1 }] },
    { payment_links: [{ ...partial, created_at: bounds.windowEnd + 1 }] },
    { payment_links: [{ ...partial, currency: 'usd' }] },
    { payment_links: [{ ...partial, amount: Number.MAX_SAFE_INTEGER + 1 }] },
    { payment_links: [{ ...partial, amount_paid: -1 }] },
    { payment_links: [{ ...partial, accept_partial: 'true' }] },
    { payment_links: [{ ...partial, payments: [{ payment_id: 'pay_conflict', plink_id: 'plink_different' }] }] },
    { payment_links: [{ ...partial, payments: [{ payment_id: 'plink_wrong' }] }] },
  ];
  for (const input of invalid) expect(normalizeMerchantPaymentLinkPage(input, bounds, observedAt)).toBeNull();
});
