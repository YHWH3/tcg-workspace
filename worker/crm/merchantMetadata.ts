import { z } from 'zod';

const linkId = z.string().regex(/^plink_[a-zA-Z0-9]{1,64}$/);
const paymentId = z.string().regex(/^pay_[a-zA-Z0-9]{1,64}$/);
const orderId = z.string().regex(/^order_[a-zA-Z0-9]{1,64}$/);
const seconds = z.number().int().nonnegative().max(9_999_999_999);
const minor = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const nativeReference = /^cpl_[0-9a-f]{24}$/;

const PaymentLinkItemSchema = z.object({
  id: linkId,
  status: z.string().regex(/^[a-z_]{1,40}$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  amount: minor,
  amount_paid: minor,
  accept_partial: z.boolean(),
  first_min_partial_amount: minor.nullish(),
  created_at: seconds,
  updated_at: seconds.nullish(),
  expire_by: seconds.nullish(),
  upi_link: z.boolean().nullish(),
  order_id: z.union([orderId, z.literal('')]).nullish(),
  reference_id: z.string().nullish(),
  payments: z.array(z.object({
    payment_id: paymentId,
    plink_id: linkId.nullish(),
  })).nullish(),
});

const PaymentLinkPageSchema = z.object({
  payment_links: z.array(PaymentLinkItemSchema).max(100),
});

export interface MerchantPaymentLinkMetadata {
  id: string;
  createdAt: number;
  updatedAt: number | null;
  expiresAt: number | null;
  observedAt: number;
  status: string;
  currency: string;
  amountMinor: number;
  amountPaidMinor: number;
  acceptPartial: boolean;
  firstMinPartialMinor: number | null;
  upi: boolean | null;
  nativeReference: string | null;
  orderId: string | null;
  paymentIds: string[];
}

/** Razorpay's payment_links list is bounded by inclusive creation timestamps in seconds. */
export function normalizeMerchantPaymentLinkPage(
  input: unknown,
  bounds: { windowStart: number; windowEnd: number; pageSize: number },
  observedAt: number,
): { rows: MerchantPaymentLinkMetadata[]; more: boolean } | null {
  const result = PaymentLinkPageSchema.safeParse(input);
  if (!result.success || result.data.payment_links.length > bounds.pageSize) return null;

  const ids = new Set<string>();
  const rows: MerchantPaymentLinkMetadata[] = [];
  for (const link of result.data.payment_links) {
    if (ids.has(link.id) || link.created_at < bounds.windowStart || link.created_at > bounds.windowEnd) return null;
    ids.add(link.id);

    const payments = new Set<string>();
    for (const payment of link.payments ?? []) {
      if (payment.plink_id && payment.plink_id !== link.id) return null;
      payments.add(payment.payment_id);
    }
    rows.push({
      id: link.id,
      createdAt: link.created_at * 1000,
      updatedAt: link.updated_at ? link.updated_at * 1000 : null,
      expiresAt: link.expire_by ? link.expire_by * 1000 : null,
      observedAt,
      status: link.status,
      currency: link.currency,
      amountMinor: link.amount,
      amountPaidMinor: link.amount_paid,
      acceptPartial: link.accept_partial,
      firstMinPartialMinor: link.first_min_partial_amount || null,
      upi: link.upi_link ?? null,
      nativeReference: link.reference_id && nativeReference.test(link.reference_id) ? link.reference_id : null,
      orderId: link.order_id || null,
      paymentIds: [...payments].sort(),
    });
  }
  return { rows, more: rows.length === bounds.pageSize };
}

/** Normalizes a single `GET /v1/payment_links/:id` detail response for bounded older-link refresh. */
export function normalizeMerchantPaymentLinkDetail(
  input: unknown,
  expectedId: string,
  observedAt: number,
): MerchantPaymentLinkMetadata | null {
  const result = PaymentLinkItemSchema.safeParse(input);
  if (!result.success || result.data.id !== expectedId) return null;
  const link = result.data;
  const payments = new Set<string>();
  for (const payment of link.payments ?? []) {
    if (payment.plink_id && payment.plink_id !== link.id) return null;
    payments.add(payment.payment_id);
  }
  return {
    id: link.id,
    createdAt: link.created_at * 1000,
    updatedAt: link.updated_at ? link.updated_at * 1000 : null,
    expiresAt: link.expire_by ? link.expire_by * 1000 : null,
    observedAt,
    status: link.status,
    currency: link.currency,
    amountMinor: link.amount,
    amountPaidMinor: link.amount_paid,
    acceptPartial: link.accept_partial,
    firstMinPartialMinor: link.first_min_partial_amount || null,
    upi: link.upi_link ?? null,
    nativeReference: link.reference_id && nativeReference.test(link.reference_id) ? link.reference_id : null,
    orderId: link.order_id || null,
    paymentIds: [...payments].sort(),
  };
}
