import { z } from 'zod';
import { CurrencyCodeSchema } from './operations';

/*
 * P5B (crm-p5b-v1) native payment-provider contract: shared constants, DTOs, command inputs and the PURE
 * financial classification used by the Worker. Imported Rebirth records never use these types (A-29).
 */

export const PAYMENT_PROVIDERS = ['razorpay', 'simulated'] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

export const PAYMENT_ACCOUNT_MODES = ['disabled', 'simulated', 'test', 'live'] as const;
export type PaymentAccountMode = (typeof PAYMENT_ACCOUNT_MODES)[number];

export const PAYMENT_LINK_STATES = [
  'creating',
  'issued',
  'partially_paid',
  'paid',
  'cancelling',
  'cancelled',
  'expired',
  'failed',
] as const;
export type PaymentLinkState = (typeof PAYMENT_LINK_STATES)[number];
/** States that can still collect money. At most one per (object, currency): `crm_payment_links_one_open`. */
export const OPEN_PAYMENT_LINK_STATES: readonly PaymentLinkState[] = ['creating', 'issued', 'partially_paid', 'cancelling'];

export const PAYMENT_REVIEW_KINDS = [
  'unmatched_payment',
  'amount_mismatch',
  'currency_mismatch',
  'residency_unverified',
  'late_payment',
  'overpayment',
  'multiple_payments',
  'payment_identity_conflict',
  'conflicting_event',
  'refund_pending',
  'refund_failed',
  'refund_unlinked',
  'refund_terminal_conflict',
  'link_outcome_unknown',
  'link_cancel_conflict',
  'stale_link',
  'settlement_discrepancy',
] as const;
export type PaymentReviewKind = (typeof PAYMENT_REVIEW_KINDS)[number];

export const PAYMENT_REVIEW_LABELS: Record<PaymentReviewKind, string> = {
  unmatched_payment: 'Payment not linked to a booking or membership',
  amount_mismatch: 'Payment amount differs from the link',
  currency_mismatch: 'Payment currency differs from the link',
  residency_unverified: 'International or unverified payment (held, not counted)',
  late_payment: 'Payment arrived after the place or membership closed',
  overpayment: 'More received than is owed',
  multiple_payments: 'More than one payment on a single-payment link',
  payment_identity_conflict: 'Same payment reported with different details',
  conflicting_event: 'Same provider event resent with different content',
  refund_pending: 'Provider refund started, not yet processed',
  refund_failed: 'Provider refund failed',
  refund_unlinked: 'Processed provider refund not yet recorded against an approved refund',
  refund_terminal_conflict: 'Provider refund reported both processed and failed',
  link_outcome_unknown: 'Payment link creation outcome unknown',
  link_cancel_conflict: 'Link could not be closed (a payment may have arrived)',
  stale_link: 'Link still open after the obligation changed',
  settlement_discrepancy: 'Settlement differs from recorded payments',
};

export const PROVIDER_REFUND_STATUSES = ['created', 'pending', 'processed', 'failed'] as const;
export type ProviderRefundStatus = (typeof PROVIDER_REFUND_STATUSES)[number];

/** Manual receipts may not cite a provider payment identifier; provider payments enter the ledger only from evidence. */
export const PROVIDER_PAYMENT_ID_RE = /^pay_[A-Za-z0-9]{6,40}$/;
export const PROVIDER_REFUND_ID_RE = /^rfnd_[A-Za-z0-9]{6,40}$/;
export const PROVIDER_LINK_ID_RE = /^plink_[A-Za-z0-9]{6,40}$/;
export const PROVIDER_ACCOUNT_ID_RE = /^acc_[A-Za-z0-9]{6,40}$/;
export function looksLikeProviderPaymentReference(ref: string): boolean {
  return /\bpay_[A-Za-z0-9]{6,40}\b/.test(ref);
}

/** Maximum link validity accepted by the provider (Razorpay: six months from creation). */
export const MAX_LINK_VALIDITY_MS = 180 * 24 * 60 * 60 * 1000;
/** Shortest link validity worth issuing; shorter holds must be extended by a human first. */
export const MIN_LINK_VALIDITY_MS = 15 * 60 * 1000;

/* ---------- DTOs ---------- */

export const CrmPaymentAccountDtoSchema = z.object({
  id: z.string(),
  provider: z.enum(PAYMENT_PROVIDERS),
  label: z.string(),
  mode: z.enum(PAYMENT_ACCOUNT_MODES),
  providerAccountId: z.string(),
  credentialsConfigured: z.boolean(),
  webhookSecretConfigured: z.boolean(),
  allowPartial: z.boolean(),
  /** Whether this account can reach its provider in the current runtime (simulated: local-test; Razorpay: activation binding). */
  transportAvailable: z.boolean(),
  rev: z.number().int().positive(),
  updatedAt: z.number().int(),
}).strict();
export type CrmPaymentAccountDto = z.infer<typeof CrmPaymentAccountDtoSchema>;

export const CrmPaymentLinkDtoSchema = z.object({
  id: z.string(),
  paymentRequestId: z.string(),
  accountId: z.string(),
  provider: z.enum(PAYMENT_PROVIDERS),
  mode: z.enum(PAYMENT_ACCOUNT_MODES),
  objectType: z.enum(['booking', 'membership']),
  objectId: z.string(),
  personId: z.string(),
  amountMinor: z.number().int().positive(),
  currency: CurrencyCodeSchema,
  acceptPartial: z.boolean(),
  state: z.enum(PAYMENT_LINK_STATES),
  /** Received through this link from verified provider payments only (never the provider's cumulative total). */
  receivedMinor: z.number().int().nonnegative(),
  /** Private checkout URL; present only for holders of `crm.finance.record`. Never sent automatically. */
  shortUrl: z.string().nullable(),
  expiresAt: z.number().int(),
  attempts: z.number().int().nonnegative(),
  outcomeUnknown: z.boolean(),
  rev: z.number().int().positive(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
}).strict();
export type CrmPaymentLinkDto = z.infer<typeof CrmPaymentLinkDtoSchema>;

export const CrmProviderPaymentDtoSchema = z.object({
  id: z.string(),
  provider: z.enum(PAYMENT_PROVIDERS),
  mode: z.enum(PAYMENT_ACCOUNT_MODES),
  providerPaymentId: z.string(),
  linkId: z.string().nullable(),
  objectType: z.enum(['booking', 'membership']).nullable(),
  objectId: z.string().nullable(),
  amountMinor: z.number().int().positive(),
  currency: CurrencyCodeSchema,
  method: z.string().nullable(),
  international: z.boolean().nullable(),
  /** Gateway deductions reported by the provider; never netted into the ledger. */
  feeMinor: z.number().int().nullable(),
  taxMinor: z.number().int().nullable(),
  capturedAt: z.number().int().nullable(),
  disposition: z.enum(['ledger', 'review']),
  ledgerEntryId: z.string().nullable(),
  recordedAt: z.number().int(),
}).strict();
export type CrmProviderPaymentDto = z.infer<typeof CrmProviderPaymentDtoSchema>;

export const CrmProviderRefundDtoSchema = z.object({
  id: z.string(),
  provider: z.enum(PAYMENT_PROVIDERS),
  providerRefundId: z.string(),
  providerPaymentId: z.string(),
  objectType: z.enum(['booking', 'membership']).nullable(),
  objectId: z.string().nullable(),
  amountMinor: z.number().int().positive(),
  currency: CurrencyCodeSchema,
  status: z.enum(PROVIDER_REFUND_STATUSES),
  refundRequestId: z.string().nullable(),
  ledgerEntryId: z.string().nullable(),
  updatedAt: z.number().int(),
}).strict();
export type CrmProviderRefundDto = z.infer<typeof CrmProviderRefundDtoSchema>;

export const CrmPaymentReviewDtoSchema = z.object({
  id: z.string(),
  kind: z.enum(PAYMENT_REVIEW_KINDS),
  status: z.enum(['open', 'resolved', 'dismissed']),
  objectType: z.enum(['booking', 'membership']).nullable(),
  objectId: z.string().nullable(),
  linkId: z.string().nullable(),
  providerPaymentId: z.string().nullable(),
  providerRefundId: z.string().nullable(),
  amountMinor: z.number().int().nullable(),
  currency: z.string().nullable(),
  detail: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  openedAt: z.number().int(),
  resolvedBy: z.string().nullable(),
  resolvedAt: z.number().int().nullable(),
  resolutionNote: z.string().nullable(),
  rev: z.number().int().positive(),
}).strict();
export type CrmPaymentReviewDto = z.infer<typeof CrmPaymentReviewDtoSchema>;

export const NativePaymentsCoverageSchema = z.object({
  limit: z.number().int().positive(),
  truncated: z.boolean(),
  withheld: z.number().int().nonnegative(),
}).strict();

export const NativePaymentsResponseSchema = z.object({
  accounts: z.array(CrmPaymentAccountDtoSchema),
  links: z.array(CrmPaymentLinkDtoSchema),
  providerPayments: z.array(CrmProviderPaymentDtoSchema),
  providerRefunds: z.array(CrmProviderRefundDtoSchema),
  reviews: z.array(CrmPaymentReviewDtoSchema),
  coverage: z.object({
    links: NativePaymentsCoverageSchema,
    providerPayments: NativePaymentsCoverageSchema,
    providerRefunds: NativePaymentsCoverageSchema,
    reviews: NativePaymentsCoverageSchema,
  }).strict(),
  /** Events accepted but not yet applied (recovery backlog); aggregate metadata only. */
  pendingEvents: z.number().int().nonnegative(),
  oldestPendingEventAt: z.number().int().nonnegative().nullable().optional(),
  canRecordFinance: z.boolean(),
  canConfigure: z.boolean(),
  /** Bank settlements are not recorded in P5B; reports must say so. */
  settlementsRecorded: z.literal(false),
}).strict();
export type NativePaymentsResponse = z.infer<typeof NativePaymentsResponseSchema>;

/* ---------- Command inputs ---------- */

const SecretBindingName = z.string().trim().regex(/^[A-Z0-9_]{3,64}$/);

export const ConfigurePaymentAccountInputSchema = z.object({
  accountId: z.string().min(1).max(64).optional(),
  provider: z.enum(PAYMENT_PROVIDERS),
  label: z.string().trim().min(2).max(80),
  mode: z.enum(PAYMENT_ACCOUNT_MODES),
  providerAccountId: z.string().trim().min(4).max(64),
  keySecretName: SecretBindingName.nullable().optional(),
  webhookSecretName: SecretBindingName.nullable().optional(),
  previousWebhookSecretName: SecretBindingName.nullable().optional(),
  allowPartial: z.boolean().default(false),
  simulatedBehavior: z
    .enum(['ok', 'reject', 'unavailable', 'timeout_after_create', 'timeout_before_create', 'cancel_refused'])
    .nullable()
    .optional(),
  expectedRev: z.number().int().positive().optional(),
}).strict();
export type ConfigurePaymentAccountInput = z.infer<typeof ConfigurePaymentAccountInputSchema>;

export const CreatePaymentLinkInputSchema = z.object({
  accountId: z.string().min(1).max(64),
  objectType: z.enum(['booking', 'membership']),
  objectId: z.string().min(1).max(64),
  currency: CurrencyCodeSchema,
  /** Defaults to the authoritative outstanding amount; may only be smaller when partial collection is permitted. */
  amountMinor: z.number().int().positive().optional(),
  acceptPartial: z.boolean().default(false),
  firstMinPartialMinor: z.number().int().positive().optional(),
  expiresAt: z.number().int().positive().optional(),
  label: z.string().trim().min(1).max(160).optional(),
}).strict();
export type CreatePaymentLinkInput = z.infer<typeof CreatePaymentLinkInputSchema>;

export const PaymentLinkRefInputSchema = z.object({
  linkId: z.string().min(1).max(40),
  expectedRev: z.number().int().positive().optional(),
}).strict();
export type PaymentLinkRefInput = z.infer<typeof PaymentLinkRefInputSchema>;

export const ResolvePaymentReviewInputSchema = z.object({
  reviewId: z.string().min(1).max(64),
  outcome: z.enum(['resolved', 'dismissed']),
  note: z.string().trim().min(3).max(1000),
  expectedRev: z.number().int().positive().optional(),
}).strict();
export type ResolvePaymentReviewInput = z.infer<typeof ResolvePaymentReviewInputSchema>;

export const ApplyUnmatchedPaymentInputSchema = z.object({
  reviewId: z.string().min(1).max(64),
  objectType: z.enum(['booking', 'membership']),
  objectId: z.string().min(1).max(64),
  note: z.string().trim().min(3).max(1000),
  expectedRev: z.number().int().positive().optional(),
}).strict();
export type ApplyUnmatchedPaymentInput = z.infer<typeof ApplyUnmatchedPaymentInputSchema>;

export const ProcessPaymentsNowInputSchema = z.object({
  maxItems: z.number().int().min(1).max(5).default(3),
}).strict();
export type ProcessPaymentsNowInput = z.infer<typeof ProcessPaymentsNowInputSchema>;

/* ---------- Provider event normalisation (Razorpay-shaped; the simulated provider uses the same shape) ---------- */

export interface NormalizedPaymentFacts {
  id: string;
  amountMinor: number;
  currency: string;
  status: string;
  orderId: string | null;
  method: string | null;
  international: boolean | null;
  feeMinor: number | null;
  taxMinor: number | null;
  createdAt: number | null;
  notesLinkId: string | null;
}
export interface NormalizedLinkFacts {
  id: string;
  referenceId: string | null;
  status: string | null;
  amountMinor: number | null;
  currency: string | null;
  orderId: string | null;
}
export interface NormalizedRefundFacts {
  id: string;
  paymentId: string;
  amountMinor: number;
  currency: string;
  status: string | null;
  notesRefundRequestId: string | null;
}
export interface NormalizedProviderEvent {
  event: string;
  accountId: string;
  createdAt: number | null;
  payment: NormalizedPaymentFacts | null;
  link: NormalizedLinkFacts | null;
  refund: NormalizedRefundFacts | null;
  /** Shape problems found while normalising (bounded identifiers only). */
  invalid: string[];
}

const obj = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown, max = 64): string | null =>
  typeof v === 'string' && v.length > 0 && v.length <= max ? v : null;
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) ? v : null);
const sec = (v: unknown): number | null => {
  const n = int(v);
  return n !== null && n > 0 ? n * 1000 : null;
};

/**
 * Normalises a parsed, signature-verified event body into bounded facts. Never returns raw payload fields beyond
 * these identifiers and amounts; customer contact details are discarded here.
 */
export function normalizeProviderEvent(body: unknown): NormalizedProviderEvent | null {
  const root = obj(body);
  if (!root || root.entity !== 'event') return null;
  const event = str(root.event, 80);
  const accountId = str(root.account_id, 64);
  if (!event || !accountId) return null;
  const payload = obj(root.payload) ?? {};
  const invalid: string[] = [];

  let payment: NormalizedPaymentFacts | null = null;
  const pe = obj(obj(payload.payment)?.entity);
  if (pe) {
    const id = str(pe.id);
    const amount = int(pe.amount);
    const currency = str(pe.currency, 3);
    if (!id || !PROVIDER_PAYMENT_ID_RE.test(id) || amount === null || amount <= 0 || !currency || !/^[A-Z]{3}$/.test(currency)) {
      invalid.push('payment');
    } else {
      const notes = obj(pe.notes);
      payment = {
        id,
        amountMinor: amount,
        currency,
        status: str(pe.status, 32) ?? 'unknown',
        orderId: str(pe.order_id),
        method: str(pe.method, 32),
        international: typeof pe.international === 'boolean' ? pe.international : null,
        feeMinor: int(pe.fee),
        taxMinor: int(pe.tax),
        createdAt: sec(pe.created_at),
        notesLinkId: str(notes?.crm_link, 40),
      };
    }
  }

  let link: NormalizedLinkFacts | null = null;
  const le = obj(obj(payload.payment_link)?.entity);
  if (le) {
    const id = str(le.id);
    if (!id || !PROVIDER_LINK_ID_RE.test(id)) invalid.push('payment_link');
    else {
      link = {
        id,
        referenceId: str(le.reference_id, 40),
        status: str(le.status, 32),
        amountMinor: int(le.amount),
        currency: str(le.currency, 3),
        orderId: str(le.order_id),
      };
    }
  }

  let refund: NormalizedRefundFacts | null = null;
  const re = obj(obj(payload.refund)?.entity);
  if (re) {
    const id = str(re.id);
    const paymentId = str(re.payment_id);
    const amount = int(re.amount);
    const currency = str(re.currency, 3);
    if (
      !id || !PROVIDER_REFUND_ID_RE.test(id) || !paymentId || !PROVIDER_PAYMENT_ID_RE.test(paymentId) ||
      amount === null || amount <= 0 || !currency || !/^[A-Z]{3}$/.test(currency)
    ) {
      invalid.push('refund');
    } else {
      const notes = obj(re.notes);
      refund = {
        id,
        paymentId,
        amountMinor: amount,
        currency,
        status: str(re.status, 32),
        notesRefundRequestId: str(notes?.crm_refund_request, 64),
      };
    }
  }

  return { event, accountId, createdAt: sec(root.created_at), payment, link, refund, invalid };
}

/* ---------- Pure financial classification ---------- */

export type CaptureObjectPhase = 'open' | 'expired_hold' | 'closed';

export interface CaptureClassificationInput {
  link: { currency: string; amountMinor: number; acceptPartial: boolean } | null;
  object: { phase: CaptureObjectPhase; dueMinor: number; netPaidMinor: number } | null;
  payment: { amountMinor: number; currency: string; international: boolean | null };
  priorLinkCaptures: number;
}

export interface CaptureClassification {
  /** `ledger`: the verified capture enters the append-only ledger once. `review`: held for a person, no ledger effect. */
  disposition: 'ledger' | 'review';
  reviews: PaymentReviewKind[];
}

/**
 * Decides what a verified captured payment may do. Money that demonstrably arrived for a known domestic obligation is
 * recorded (with review items for anything unusual). Unknown obligations, currency mismatches and international or
 * unverified residency are held for review WITHOUT a ledger effect (O-14 / C-03: INR alone proves nothing).
 */
export function classifyCapture(input: CaptureClassificationInput): CaptureClassification {
  const { link, object, payment } = input;
  if (!link || !object) return { disposition: 'review', reviews: ['unmatched_payment'] };
  if (payment.currency !== link.currency) return { disposition: 'review', reviews: ['currency_mismatch'] };
  if (payment.international !== false) return { disposition: 'review', reviews: ['residency_unverified'] };
  const reviews: PaymentReviewKind[] = [];
  if (object.phase !== 'open') reviews.push('late_payment');
  if (!link.acceptPartial && payment.amountMinor !== link.amountMinor) reviews.push('amount_mismatch');
  if (!link.acceptPartial && input.priorLinkCaptures > 0) reviews.push('multiple_payments');
  if (object.dueMinor > 0 && object.netPaidMinor + payment.amountMinor > object.dueMinor) reviews.push('overpayment');
  return { disposition: 'ledger', reviews };
}

/** Link state from verified captures through it (never from the provider's cumulative `amount_paid`). */
export function linkStateAfterCapture(linkAmountMinor: number, receivedMinor: number): PaymentLinkState {
  return receivedMinor >= linkAmountMinor ? 'paid' : 'partially_paid';
}

/** Outstanding amount a new link may collect: authoritative due minus net paid, never negative. */
export function outstandingForLink(dueMinor: number, netPaidMinor: number): number {
  return Math.max(0, dueMinor - netPaidMinor);
}

const REFUND_RANK: Record<ProviderRefundStatus, number> = { created: 0, pending: 1, processed: 2, failed: 2 };

/** Monotonic provider refund status merge; processed vs failed is a terminal conflict for review. */
export function mergeProviderRefundStatus(
  current: ProviderRefundStatus | null,
  incoming: ProviderRefundStatus,
): { status: ProviderRefundStatus; conflict: boolean; changed: boolean } {
  if (!current) return { status: incoming, conflict: false, changed: true };
  if (current === incoming) return { status: current, conflict: false, changed: false };
  if (REFUND_RANK[current] === 2 && REFUND_RANK[incoming] === 2) return { status: current, conflict: true, changed: false };
  if (REFUND_RANK[incoming] > REFUND_RANK[current]) return { status: incoming, conflict: false, changed: true };
  return { status: current, conflict: false, changed: false };
}

export function providerRefundStatusFromEvent(event: string, status: string | null): ProviderRefundStatus | null {
  if (event === 'refund.processed' || status === 'processed') return 'processed';
  if (event === 'refund.failed' || status === 'failed') return 'failed';
  if (event === 'refund.created') return status === 'pending' ? 'pending' : 'created';
  return null;
}
