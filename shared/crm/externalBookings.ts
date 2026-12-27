// P5A: externally managed bookings (contract: docs/integrations/rebirth-bookings.md).
// Pure, shared by the Worker (ingest, reads, reporting) and the client (labels, formatting).
// The source system stays authoritative: nothing here computes a price, allocates a seat or writes money.
import { z } from 'zod';

export const EXT_CONTRACT_VERSIONS = [1, 2] as const;
export const EXT_ENVIRONMENTS = ['live', 'test'] as const;
export type ExtEnvironment = (typeof EXT_ENVIRONMENTS)[number];
export const EXT_MAX_BODY_BYTES = 65_536;
export const EXT_TOKEN_MIN_LENGTH = 32;

/** Registered external booking sources. A new source is a new entry plus its own per-environment secrets. */
export const EXT_SOURCES = {
  'rebirth-booking': {
    label: 'Rebirth',
    longLabel: 'Rebirth booking system',
    /** Worker secret name per environment; the token decides the environment. */
    tokenSecrets: { live: 'EXT_BOOKINGS_REBIRTH_LIVE_TOKEN', test: 'EXT_BOOKINGS_REBIRTH_TEST_TOKEN' },
    /** Consequential actions stay in the source admin (Cloudflare Access). Only Shared Ground rows have a page. */
    adminOrigin: 'https://bookings.thecommonground.living',
    adminBookingPath: (externalId: string) => `/admin/booking/${encodeURIComponent(externalId)}`,
  },
} as const;
export type ExtSourceSystem = keyof typeof EXT_SOURCES;
export const EXT_SOURCE_IDS = Object.keys(EXT_SOURCES) as ExtSourceSystem[];
export const DEFAULT_EXT_SOURCE: ExtSourceSystem = 'rebirth-booking';

export function rebirthBookingPath(environment: ExtEnvironment, externalId: string): string {
  return `/crm/bookings/external?${new URLSearchParams({ environment, booking: externalId })}`;
}

export const RebirthFollowUpsResponseSchema = z.object({
  partial: z.boolean(),
  limited: z.boolean(),
  sources: z.array(z.object({
    environment: z.enum(EXT_ENVIRONMENTS),
    paused: z.boolean(),
    lastAppliedAt: z.number().int().nullable(),
    collectionPaused: z.number().int().nonnegative().nullable(),
    confirmedWithoutPerson: z.number().int().nonnegative().nullable().optional(),
  })),
  items: z.array(z.object({
    environment: z.enum(EXT_ENVIRONMENTS),
    externalId: z.string(),
    label: z.string(),
    followUpOn: z.string(),
    assignedToMe: z.boolean(),
  })),
});
export type RebirthFollowUpsResponse = z.infer<typeof RebirthFollowUpsResponseSchema>;

export function isExtSource(value: unknown): value is ExtSourceSystem {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(EXT_SOURCES, value);
}

export const EXT_BOOKING_KINDS = ['shared_ground', 'hosted_payment_page'] as const;
export type ExtBookingKind = (typeof EXT_BOOKING_KINDS)[number];
export const EXT_BOOKING_STATUSES = ['held', 'confirmed', 'expired', 'cancelled', 'exception'] as const;
export type ExtBookingStatus = (typeof EXT_BOOKING_STATUSES)[number];
export const EXT_ATTENDEE_STATUSES = ['active', 'cancelled', 'transferred'] as const;
export const EXT_RATES = ['low', 'high', 'legacy_fixed'] as const;
/**
 * Rebirth sends an own-tent guest on its ordinary `low` rate with this label (contract §attendees). The label is the
 * only marker: never infer the ticket from an amount or from the rate, which shared-stay guests also have.
 */
export const EXT_OWN_TENT_LABEL = 'Pitch your own tent';
/** Statuses that hold a place at the gathering, as in Registrations and arrivals. */
export function extHoldsPlaces(status: ExtBookingStatus): boolean {
  return status === 'confirmed' || status === 'exception';
}
/** A booking that holds places and has at least one active guest bringing their own tent. */
export function isOwnTentBooking(b: { status: ExtBookingStatus; ownTentGuests: readonly unknown[] }): boolean {
  return extHoldsPlaces(b.status) && b.ownTentGuests.length > 0;
}
/** "Own tent" when every place brings one, otherwise "Own tent · 2 of 3 places". */
export function ownTentSummary(b: { places: number; ownTentGuests: readonly unknown[] }): string {
  const n = b.ownTentGuests.length;
  return n >= b.places ? 'Own tent' : `Own tent · ${n} of ${b.places} places`;
}
export const EXT_MATCH_STATES = ['matched', 'ambiguous', 'unmatched', 'manual', 'manual_unlinked'] as const;
export type ExtMatchState = (typeof EXT_MATCH_STATES)[number];
/**
 * Rebirth review kinds that pause collection while open (website `services/form-relay/src/booking/refunds.js`
 * `HOLD_KINDS`, released main `a388245`). While one is open the source sends no balance link, reminder or overdue
 * flag for the booking, so its balance is an obligation whose collection is paused, never money to chase.
 * `scripts/verify-rebirth-integration.mjs` fails when this mirror and the source list differ.
 * The source also pauses collection while a verified refund notification waits in its inbox; that short state is
 * not sent (contract §4) and shows up with the next revision.
 */
export const REBIRTH_COLLECTION_HOLD_KINDS: readonly string[] = [
  'refund_unreconciled',
  'refund_pending',
  'refund_exceeds_payment',
  'refund_mismatch',
  'refund_history_review',
  'refund_terminal_conflict',
];

export const EXT_ARRIVAL_STATES = ['not_checked', 'expected', 'arrived', 'no_show'] as const;
export type ExtArrivalState = (typeof EXT_ARRIVAL_STATES)[number];

/** Admin link for consequential actions, only where the source has a page (never for legacy hosted rows). */
export function extAdminUrl(source: ExtSourceSystem, kind: ExtBookingKind, externalId: string): string | null {
  if (kind !== 'shared_ground') return null;
  const s = EXT_SOURCES[source];
  return s.adminOrigin + s.adminBookingPath(externalId);
}

// --------------------------------------------------------------------------------------------------------------
// Wire schema. Unknown keys are dropped (never stored); every stored value comes from a parsed, bounded field.

const ExternalIdSchema = z.string().min(1).max(80).regex(/^[A-Za-z0-9:_.-]+$/);
const RefSchema = z.string().min(1).max(120).regex(/^[A-Za-z0-9:_./+-]+$/);
const Currency = z.string().regex(/^[A-Z]{3}$/);
const Minor = z.number().int().safe();
const NonNegMinor = Minor.min(0);
const EpochMs = z.number().int().min(0).max(8.64e15);
const ShortText = (max: number) => z.string().max(max);

const AttendeeSchema = z.object({
  id: z.string().min(1).max(100).regex(/^[A-Za-z0-9:_.-]+$/),
  position: z.number().int().min(0).max(10_000).optional(),
  name: ShortText(160).nullable().optional(),
  rate: z.enum(EXT_RATES),
  rate_label: ShortText(80).nullable().optional(),
  amount_minor: NonNegMinor.nullable().optional(),
  status: z.enum(EXT_ATTENDEE_STATUSES),
});

const AmountsSchema = z.object({
  agreed_minor: NonNegMinor,
  charges_minor: Minor,
  adjustments_minor: Minor,
  captured_minor: NonNegMinor,
  refunded_minor: NonNegMinor,
  credit_minor: NonNegMinor,
  retained_minor: NonNegMinor.nullable().optional(),
  owed_minor: Minor.nullable(),
  balance_state: z.enum(['tracked', 'untracked']),
});

const PaymentSchema = z.object({
  ref: RefSchema,
  kind: z.enum(['online', 'bank_transfer', 'payment_page']),
  amount_minor: NonNegMinor,
  currency: Currency,
  captured_at: EpochMs.nullable().optional(),
  fee_inr_paise: NonNegMinor.nullable().optional(),
  tax_inr_paise: NonNegMinor.nullable().optional(),
  base_inr_paise: NonNegMinor.nullable().optional(),
  settlement_id: z.string().max(80).regex(/^[A-Za-z0-9_-]+$/).nullable().optional(),
  settled_inr_paise: NonNegMinor.nullable().optional(),
});

const RefundSchema = z.object({
  ref: RefSchema,
  payment_ref: RefSchema.nullable().optional(),
  amount_minor: NonNegMinor,
  currency: Currency,
});

const TransferSchema = z.object({
  expected_minor: NonNegMinor.nullable().optional(),
  currency: Currency,
  received_minor: NonNegMinor.nullable().optional(),
  received_currency: Currency.nullable().optional(),
  deductions_minor: NonNegMinor.nullable().optional(),
  verified: z.boolean(),
});

const MoneySchema = z.object({
  total: ShortText(40).optional(),
  paid: ShortText(40).optional(),
  balance: ShortText(40).optional(),
  read_only: z.literal(true).optional(),
  amounts: AmountsSchema.optional(),
  payments: z.array(PaymentSchema).max(100).optional(),
  refunds: z.array(RefundSchema).max(100).optional(),
  transfers: z.array(TransferSchema).max(10).optional(),
});

const BookingSchema = z.object({
  external_id: ExternalIdSchema,
  kind: z.enum(EXT_BOOKING_KINDS).optional(),
  event: z.string().min(1).max(80).regex(/^[A-Za-z0-9:_.-]+$/),
  status: z.enum(EXT_BOOKING_STATUSES),
  overdue: z.boolean().optional(),
  currency: Currency,
  exponent: z.union([z.literal(0), z.literal(2), z.literal(3)]).optional(),
  plan: z.enum(['advance', 'full']).nullable().optional(),
  method: z.enum(['online', 'bank_transfer', 'manual', 'payment_page']).nullable().optional(),
  catalogue_version: ShortText(120).nullable().optional(),
  lead: z.object({ name: ShortText(160).nullable().optional(), email: ShortText(254).nullable().optional() }),
  attendees: z.array(AttendeeSchema).max(500),
  money: MoneySchema,
  exceptions: z
    .array(z.object({ kind: z.string().min(1).max(60).regex(/^[a-z0-9_]+$/), status: z.enum(['open', 'resolved']) }))
    .max(50)
    .optional(),
  created_at: EpochMs.nullable().optional(),
  confirmed_at: EpochMs.nullable().optional(),
  cancelled_at: EpochMs.nullable().optional(),
  hold_expires_at: EpochMs.nullable().optional(),
  updated_at: EpochMs.nullable().optional(),
});

const EventStateSchema = z.object({
  id: z.string().min(1).max(80).regex(/^[A-Za-z0-9:_.-]+$/),
  capacity: z.number().int().min(0).max(100_000),
  used: z.number().int().min(0).max(100_000),
  remaining: z.number().int().min(0).max(100_000),
  sales_paused: z.boolean(),
  observed_at: EpochMs,
});

export const ExtSyncBodyV1Schema = z.object({
  v: z.literal(1).optional(),
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  booking: BookingSchema,
});

export const ExtSyncBodyV2Schema = z.object({
  v: z.literal(2),
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  source: z.object({ system: z.string().min(1).max(60), environment: z.enum(EXT_ENVIRONMENTS) }),
  booking: BookingSchema.extend({ kind: z.enum(EXT_BOOKING_KINDS), exponent: z.union([z.literal(0), z.literal(2), z.literal(3)]) }),
  event_state: EventStateSchema.optional(),
});

/**
 * Contract v2, event message: an event-level change (capacity, places used, sales paused) sent on its own, so it
 * reaches Workspace even when no booking changes or none exist. `Idempotency-Key: event:{event_state.id}:{revision}`.
 */
export const ExtEventBodySchema = z.object({
  v: z.literal(2),
  type: z.literal('event'),
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  source: z.object({ system: z.string().min(1).max(60), environment: z.enum(EXT_ENVIRONMENTS) }),
  event_state: EventStateSchema,
});
export type ExtEventBody = z.infer<typeof ExtEventBodySchema>;

export function parseExtEventBody(json: unknown): { ok: true; body: ExtEventBody } | { ok: false; issues: { path: string; code: string }[] } {
  const res = ExtEventBodySchema.safeParse(json);
  if (!res.success) return { ok: false, issues: res.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), code: i.code })) };
  return { ok: true, body: res.data };
}

export type ExtSyncBodyV1 = z.infer<typeof ExtSyncBodyV1Schema>;
export type ExtSyncBodyV2 = z.infer<typeof ExtSyncBodyV2Schema>;
export type ExtBookingWire = z.infer<typeof BookingSchema>;
export type ExtEventState = z.infer<typeof EventStateSchema>;

export type ParsedSyncBody =
  | { ok: true; version: 1 | 2; body: ExtSyncBodyV1 | ExtSyncBodyV2 }
  | { ok: false; issues: { path: string; code: string }[] };

/** Validates v1 or v2. Errors carry paths and codes only, never submitted values. */
export function parseExtSyncBody(json: unknown): ParsedSyncBody {
  const v = json && typeof json === 'object' ? (json as { v?: unknown }).v : undefined;
  const res = v === 2 ? ExtSyncBodyV2Schema.safeParse(json) : v === undefined || v === 1 ? ExtSyncBodyV1Schema.safeParse(json) : null;
  if (!res) return { ok: false, issues: [{ path: 'v', code: 'unsupported_version' }] };
  if (!res.success) {
    return { ok: false, issues: res.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), code: i.code })) };
  }
  const body = res.data;
  // Cross-field rules the schema cannot express.
  const issues: { path: string; code: string }[] = [];
  const ids = new Set<string>();
  body.booking.attendees.forEach((a, i) => {
    if (ids.has(a.id)) issues.push({ path: `booking.attendees.${i}.id`, code: 'duplicate' });
    ids.add(a.id);
  });
  const refs = new Set<string>();
  (body.booking.money.payments ?? []).forEach((p, i) => {
    if (refs.has(p.ref)) issues.push({ path: `booking.money.payments.${i}.ref`, code: 'duplicate' });
    refs.add(p.ref);
  });
  const refundRefs = new Set<string>();
  (body.booking.money.refunds ?? []).forEach((r, i) => {
    if (refundRefs.has(r.ref)) issues.push({ path: `booking.money.refunds.${i}.ref`, code: 'duplicate' });
    refundRefs.add(r.ref);
  });
  if (body.booking.external_id.startsWith('hosted:') !== ((body.booking.kind ?? 'shared_ground') === 'hosted_payment_page')) {
    issues.push({ path: 'booking.kind', code: 'kind_mismatch' });
  }
  if ('event_state' in body && body.event_state && body.event_state.id !== body.booking.event) {
    issues.push({ path: 'event_state.id', code: 'event_mismatch' });
  }
  if (issues.length) return { ok: false, issues };
  return { ok: true, version: v === 2 ? 2 : 1, body };
}

// --------------------------------------------------------------------------------------------------------------
// Commands (session-authenticated CRM commands; the integration token can never call them).

const ExtKey = {
  source: z.string().refine(isExtSource, 'unknown source'),
  environment: z.enum(EXT_ENVIRONMENTS),
  externalId: ExternalIdSchema,
};

export const ExtCoordinateInputSchema = z
  .object({
    ...ExtKey,
    expectedRev: z.number().int().min(0),
    assigneeId: z.string().min(1).max(80).nullable().optional(),
    arrival: z.enum(EXT_ARRIVAL_STATES).optional(),
    followUpOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    teamNote: z.string().max(500).nullable().optional(),
  })
  .strict();
export type ExtCoordinateInput = z.infer<typeof ExtCoordinateInputSchema>;

export const ExtLinkPersonInputSchema = z
  .object({ ...ExtKey, personId: z.string().min(1).max(80).nullable(), expectedRevision: z.number().int().min(1) })
  .strict();
export type ExtLinkPersonInput = z.infer<typeof ExtLinkPersonInputSchema>;

export const ExtEventMapInputSchema = z
  .object({
    source: ExtKey.source,
    environment: ExtKey.environment,
    sourceEventId: z.string().min(1).max(80),
    eventRecordId: z.string().min(1).max(80).nullable(),
    programmeSlug: z.string().min(1).max(60).nullable().optional(),
    expectedRev: z.number().int().min(0),
  })
  .strict();
export type ExtEventMapInput = z.infer<typeof ExtEventMapInputSchema>;

export const ExtSourceStateInputSchema = z
  .object({
    source: ExtKey.source,
    environment: ExtKey.environment,
    state: z.enum(['active', 'paused']),
    reason: z.string().min(1).max(300),
    expectedRev: z.number().int().min(0),
  })
  .strict();
export type ExtSourceStateInput = z.infer<typeof ExtSourceStateInputSchema>;

export const ExtQuarantineResolveInputSchema = z
  .object({ quarantineId: z.string().min(1).max(80), resolution: z.string().min(1).max(300) })
  .strict();
export type ExtQuarantineResolveInput = z.infer<typeof ExtQuarantineResolveInputSchema>;

// --------------------------------------------------------------------------------------------------------------
// Read DTOs.

export interface ExtMoneyDto {
  currency: string;
  exponent: number;
  amountsAvailable: boolean;
  agreedMinor: number | null;
  chargesMinor: number | null;
  adjustmentsMinor: number | null;
  capturedMinor: number | null;
  refundedMinor: number | null;
  creditMinor: number | null;
  retainedMinor: number | null;
  owedMinor: number | null;
  balanceState: 'tracked' | 'untracked' | 'unavailable';
  display: { total?: string; paid?: string; balance?: string } | null;
}

export interface ExtPaymentDto {
  ref: string;
  kind: string;
  amountMinor: number;
  currency: string;
  capturedAt: number | null;
  feeInrPaise: number | null;
  taxInrPaise: number | null;
  baseInrPaise: number | null;
  settlementId: string | null;
  settledInrPaise: number | null;
}

export interface ExtAttendeeDto {
  id: string;
  position: number;
  name: string | null;
  rate: string;
  rateLabel: string | null;
  status: string;
  /** Present only with crm.finance.read. */
  amountMinor?: number | null;
}

export interface ExtCoordinationDto {
  assigneeId: string | null;
  arrival: ExtArrivalState;
  followUpOn: string | null;
  teamNote: string | null;
  rev: number;
  updatedBy: string | null;
  updatedAt: number | null;
}

export type ExtIndicator =
  | 'source_exception'
  | 'collection_paused'
  | 'overdue'
  | 'refund_with_balance'
  | 'balance_untracked'
  | 'identity_review'
  | 'unmapped_event'
  | 'quarantined_update'
  | 'transfer_other_currency'
  | 'unverified_transfer'
  | 'possible_duplicate_coverage'
  | 'money_unavailable'
  | 'money_stale'
  | 'payment_not_in_latest';

export interface ExtBookingDto {
  source: ExtSourceSystem;
  environment: ExtEnvironment;
  externalId: string;
  kind: ExtBookingKind;
  sourceEventId: string;
  eventRecordId: string | null;
  status: ExtBookingStatus;
  overdue: boolean;
  currency: string;
  plan: string | null;
  method: string | null;
  places: number;
  /** One entry per active guest with an own-tent ticket: their name, or null when not given. */
  ownTentGuests: (string | null)[];
  leadName: string | null;
  leadEmail: string | null;
  personId: string | null;
  personTitle: string | null;
  matchState: ExtMatchState;
  revision: number;
  contractVersion: number;
  srcCreatedAt: number | null;
  srcConfirmedAt: number | null;
  srcCancelledAt: number | null;
  srcHoldExpiresAt: number | null;
  receivedAt: number;
  sourceExceptions: { kind: string; status: 'open' | 'resolved' }[];
  indicators: ExtIndicator[];
  adminUrl: string | null;
  coordination: ExtCoordinationDto;
  /** Present only with crm.finance.read. */
  money?: ExtMoneyDto;
}

export interface ExtSourceStatusDto {
  source: ExtSourceSystem;
  environment: ExtEnvironment;
  state: 'active' | 'paused';
  rev: number;
  reason: string | null;
  lastReceivedAt: number | null;
  lastAppliedAt: number | null;
  lastOutcome: string | null;
  configured: boolean;
}

export interface ExtEventDto {
  source: ExtSourceSystem;
  environment: ExtEnvironment;
  sourceEventId: string;
  eventRecordId: string | null;
  eventTitle: string | null;
  programmeSlug: string | null;
  rev: number;
  capacity: number | null;
  used: number | null;
  remaining: number | null;
  salesPaused: boolean | null;
  observedAt: number | null;
}

// --------------------------------------------------------------------------------------------------------------
// Pure derivations.

export interface IndicatorInput {
  kind: ExtBookingKind;
  status: ExtBookingStatus;
  overdue: boolean;
  matchState: ExtMatchState;
  eventMapped: boolean;
  quarantinedRevision: number | null;
  sourceExceptions: { kind: string; status: string }[];
  money: {
    amountsAvailable: boolean;
    refundedMinor: number | null;
    owedMinor: number | null;
    balanceState: string;
    /** Amounts were kept from an earlier revision because a later one arrived without them. */
    stale?: boolean;
    /** Payments or refunds recorded earlier are missing from the latest revision (kept, not deleted). */
    missingRefs?: boolean;
  } | null;
  transfers: { currency: string; received_currency: string | null; verified: number | boolean }[];
  duplicateCoverage: boolean;
}

/** Derived exception indicators. Never a financial figure; each maps to a review action. */
export function deriveIndicators(b: IndicatorInput): ExtIndicator[] {
  const out: ExtIndicator[] = [];
  const open = b.sourceExceptions.filter((e) => e.status === 'open');
  const paused = open.some((e) => REBIRTH_COLLECTION_HOLD_KINDS.includes(e.kind));
  // Unknown open kinds stay a generic review; collection holds get their own, more specific indicator.
  if (b.status === 'exception' || open.some((e) => !REBIRTH_COLLECTION_HOLD_KINDS.includes(e.kind))) out.push('source_exception');
  if (paused) out.push('collection_paused');
  if (b.overdue) out.push('overdue');
  if (b.money) {
    if (!b.money.amountsAvailable) out.push('money_unavailable');
    if (b.money.amountsAvailable && b.money.stale) out.push('money_stale');
    if (b.money.missingRefs) out.push('payment_not_in_latest');
    // Since the corrected release a refund that keeps the place ("reduce") legitimately leaves a balance, and an
    // unexplained one pauses collection (above). Shown for awareness, not as a defect.
    if (!paused && b.status === 'confirmed' && (b.money.refundedMinor ?? 0) > 0 && (b.money.owedMinor ?? 0) > 0) out.push('refund_with_balance');
    if (b.money.balanceState === 'untracked' && b.status === 'confirmed') out.push('balance_untracked');
  }
  // Match the identity queue in readExternalReviews. Closed bookings can still have financial issues.
  if (b.status !== 'expired' && b.status !== 'cancelled' && (b.matchState === 'ambiguous' || b.matchState === 'unmatched')) {
    out.push('identity_review');
  }
  if (!b.eventMapped) out.push('unmapped_event');
  if (b.quarantinedRevision !== null) out.push('quarantined_update');
  if (b.transfers.some((t) => t.received_currency && t.received_currency !== t.currency)) out.push('transfer_other_currency');
  if (b.transfers.some((t) => !t.verified) && b.status === 'held') out.push('unverified_transfer');
  if (b.duplicateCoverage) out.push('possible_duplicate_coverage');
  return out;
}

export const EXT_INDICATOR_LABELS: Record<ExtIndicator, string> = {
  source_exception: 'Needs review in Rebirth',
  collection_paused: 'Collection paused in Rebirth (refund needs a decision)',
  overdue: 'Balance overdue',
  refund_with_balance: 'Partly refunded; a balance is still owed',
  balance_untracked: 'Balance not tracked by the source',
  identity_review: 'Person not linked',
  unmapped_event: 'Event not linked',
  quarantined_update: 'Newer update held for review',
  transfer_other_currency: 'Bank transfer in another currency',
  unverified_transfer: 'Bank transfer not yet verified',
  possible_duplicate_coverage: 'Same email has an original-page booking too',
  money_unavailable: 'Amounts not sent by the source',
  money_stale: 'Amounts are from an earlier source update',
  payment_not_in_latest: 'A recorded payment or refund is missing from the latest source update',
};

export interface ReportBookingInput {
  kind: ExtBookingKind;
  status: ExtBookingStatus;
  places: number;
  /** Active places with an own-tent ticket (part of `places`). */
  ownTentPlaces?: number;
  money: {
    currency: string;
    amountsAvailable: boolean;
    agreedMinor: number | null;
    capturedMinor: number | null;
    refundedMinor: number | null;
    creditMinor: number | null;
    retainedMinor?: number | null;
    owedMinor: number | null;
    balanceState: string;
  } | null;
  payments: {
    /** online | payment_page (Razorpay) | bank_transfer (verified bank receipt, received plus absorbed deductions) */
    kind?: string;
    currency: string;
    amountMinor: number;
    feeInrPaise: number | null;
    taxInrPaise: number | null;
    baseInrPaise: number | null;
    settledInrPaise: number | null;
  }[];
  transfers: { currency: string; receivedCurrency: string | null; receivedMinor: number | null; deductionsMinor?: number | null; verified: boolean }[];
  indicators: ExtIndicator[];
}

/** A sum that knows whether every contributing value was present. */
export interface PartialSum {
  minor: number;
  counted: number;
  missing: number;
}

export interface CurrencyReport {
  currency: string;
  bookings: number;
  agreedMinor: number;
  capturedMinor: number;
  refundedMinor: number;
  creditMinor: number;
  /** Only bookings whose balance the source tracks; untracked/unavailable are counted, never guessed. */
  owedTrackedMinor: number;
  /** The part of owedTrackedMinor whose collection the source has paused (open refund review): owed, not chased. */
  owedCollectionPausedMinor: number;
  collectionPausedBookings: number;
  owedUntrackedBookings: number;
  amountsUnavailableBookings: number;
}

/**
 * Money that moved, per original currency, across bookings of every status (a cancelled and refunded booking still
 * received and returned money). Gross figures as the source recorded them, before provider fees and bank settlement.
 */
export interface CashReport {
  currency: string;
  /** Captured by Razorpay (Payment Links and the original Payment Pages). */
  onlineCapturedMinor: number;
  onlinePayments: number;
  /** Verified bank receipts as the source records them: amount received plus intermediary deductions TCG absorbed. */
  bankRecordedMinor: number;
  bankReceipts: number;
  /** The absorbed deductions inside bankRecordedMinor, where the source recorded them. */
  bankDeductionsMinor: PartialSum;
  refundedMinor: number;
  /** Transfer credit for a future event: money kept, not returned, not new cash. */
  creditMinor: number;
  /** Bookings in this currency whose amounts the source did not send (v1 bodies): their money is not in these sums. */
  amountsUnavailableBookings: number;
}

export interface ExtEventReport {
  bookingsByStatus: Record<ExtBookingStatus, number>;
  placesByStatus: Record<ExtBookingStatus, number>;
  /** Own-tent tickets only: bookings with at least one, and the places they cover (part of placesByStatus). */
  ownTent: { bookingsByStatus: Record<ExtBookingStatus, number>; placesByStatus: Record<ExtBookingStatus, number> };
  coverage: { shared_ground: number; hosted_payment_page: number };
  byCurrency: CurrencyReport[];
  cashByCurrency: CashReport[];
  retainedByCurrency: { currency: string; retainedMinor: PartialSum }[];
  /** Razorpay's own INR conversion of captured online payments (not bank settlement, not revenue). Bank receipts excluded. */
  providerInr: {
    baseInrPaise: PartialSum;
    feeInrPaise: PartialSum;
    taxInrPaise: PartialSum;
    byPaymentCurrency: { currency: string; payments: number; baseInrPaise: PartialSum }[];
  };
  /** Bank settlement as recorded by the source. `available` is false when no payment carries a settled amount. */
  settlements: { available: boolean; settledInrPaise: PartialSum };
  transfersOtherCurrency: { currency: string; receivedMinor: number; count: number }[];
  exceptions: Record<ExtIndicator, number>;
}

function addPartial(s: PartialSum, v: number | null | undefined) {
  if (typeof v === 'number' && Number.isSafeInteger(v)) {
    s.minor += v;
    s.counted += 1;
  } else {
    s.missing += 1;
  }
}

const zeroStatus = (): Record<ExtBookingStatus, number> => ({ held: 0, confirmed: 0, expired: 0, cancelled: 0, exception: 0 });

/**
 * Event report from imported rows. Amounts are grouped by their own currency and never summed across currencies;
 * missing source figures stay visible as counts of incomplete rows instead of being treated as zero.
 */
export function buildExtEventReport(rows: readonly ReportBookingInput[]): ExtEventReport {
  const bookingsByStatus = zeroStatus();
  const placesByStatus = zeroStatus();
  const ownTent = { bookingsByStatus: zeroStatus(), placesByStatus: zeroStatus() };
  const coverage = { shared_ground: 0, hosted_payment_page: 0 };
  const byCurrency = new Map<string, CurrencyReport>();
  const retainedByCurrency = new Map<string, { currency: string; retainedMinor: PartialSum }>();
  const base: PartialSum = { minor: 0, counted: 0, missing: 0 };
  const fee: PartialSum = { minor: 0, counted: 0, missing: 0 };
  const tax: PartialSum = { minor: 0, counted: 0, missing: 0 };
  const settled: PartialSum = { minor: 0, counted: 0, missing: 0 };
  const byPayCur = new Map<string, { currency: string; payments: number; baseInrPaise: PartialSum }>();
  const otherCur = new Map<string, { currency: string; receivedMinor: number; count: number }>();
  const cash = new Map<string, CashReport>();
  const cashFor = (currency: string): CashReport => {
    let c = cash.get(currency);
    if (!c) {
      c = {
        currency,
        onlineCapturedMinor: 0,
        onlinePayments: 0,
        bankRecordedMinor: 0,
        bankReceipts: 0,
        bankDeductionsMinor: { minor: 0, counted: 0, missing: 0 },
        refundedMinor: 0,
        creditMinor: 0,
        amountsUnavailableBookings: 0,
      };
      cash.set(currency, c);
    }
    return c;
  };
  const exceptions = Object.fromEntries(Object.keys(EXT_INDICATOR_LABELS).map((k) => [k, 0])) as Record<ExtIndicator, number>;

  for (const r of rows) {
    bookingsByStatus[r.status] += 1;
    placesByStatus[r.status] += r.places;
    if (r.ownTentPlaces) {
      ownTent.bookingsByStatus[r.status] += 1;
      ownTent.placesByStatus[r.status] += r.ownTentPlaces;
    }
    coverage[r.kind] += 1;
    for (const i of r.indicators) exceptions[i] += 1;
    // Money counts only for bookings that hold or held places: confirmed and exception (as the source's own report).
    const counts = r.status === 'confirmed' || r.status === 'exception';
    if (r.money && counts) {
      const cur = byCurrency.get(r.money.currency) ?? {
        currency: r.money.currency,
        bookings: 0,
        agreedMinor: 0,
        capturedMinor: 0,
        refundedMinor: 0,
        creditMinor: 0,
        owedTrackedMinor: 0,
        owedCollectionPausedMinor: 0,
        collectionPausedBookings: 0,
        owedUntrackedBookings: 0,
        amountsUnavailableBookings: 0,
      };
      cur.bookings += 1;
      if (!r.money.amountsAvailable) {
        cur.amountsUnavailableBookings += 1;
      } else {
        cur.agreedMinor += r.money.agreedMinor ?? 0;
        cur.capturedMinor += r.money.capturedMinor ?? 0;
        cur.refundedMinor += r.money.refundedMinor ?? 0;
        cur.creditMinor += r.money.creditMinor ?? 0;
        if (r.money.balanceState === 'tracked' && typeof r.money.owedMinor === 'number') {
          cur.owedTrackedMinor += Math.max(0, r.money.owedMinor);
          if (r.indicators.includes('collection_paused')) {
            cur.owedCollectionPausedMinor += Math.max(0, r.money.owedMinor);
            cur.collectionPausedBookings += 1;
          }
        } else {
          cur.owedUntrackedBookings += 1;
        }
      }
      byCurrency.set(r.money.currency, cur);
    }
    if (r.money) {
      const c = cashFor(r.money.currency);
      if (!r.money.amountsAvailable) c.amountsUnavailableBookings += 1;
      else {
        c.refundedMinor += r.money.refundedMinor ?? 0;
        c.creditMinor += r.money.creditMinor ?? 0;
      }
      if (r.status === 'cancelled' || (r.money.retainedMinor ?? 0) > 0) {
        const currency = r.money.currency;
        const retained = retainedByCurrency.get(currency) ?? { currency, retainedMinor: { minor: 0, counted: 0, missing: 0 } };
        addPartial(retained.retainedMinor, r.money.retainedMinor);
        retainedByCurrency.set(currency, retained);
      }
    }
    for (const p of r.payments) {
      if (p.kind === 'bank_transfer') {
        const c = cashFor(p.currency);
        c.bankRecordedMinor += p.amountMinor;
        c.bankReceipts += 1;
        continue; // not a Razorpay payment: no provider conversion, fee or settlement to count as missing
      }
      const c = cashFor(p.currency);
      c.onlineCapturedMinor += p.amountMinor;
      c.onlinePayments += 1;
      addPartial(base, p.baseInrPaise);
      addPartial(fee, p.feeInrPaise);
      addPartial(tax, p.taxInrPaise);
      addPartial(settled, p.settledInrPaise);
      const pc = byPayCur.get(p.currency) ?? { currency: p.currency, payments: 0, baseInrPaise: { minor: 0, counted: 0, missing: 0 } };
      pc.payments += 1;
      addPartial(pc.baseInrPaise, p.baseInrPaise);
      byPayCur.set(p.currency, pc);
    }
    for (const t of r.transfers) {
      if (t.verified && (!t.receivedCurrency || t.receivedCurrency === t.currency)) addPartial(cashFor(t.currency).bankDeductionsMinor, t.deductionsMinor);
      if (t.verified && t.receivedCurrency && t.receivedCurrency !== r.money?.currency && typeof t.receivedMinor === 'number') {
        const o = otherCur.get(t.receivedCurrency) ?? { currency: t.receivedCurrency, receivedMinor: 0, count: 0 };
        o.receivedMinor += t.receivedMinor;
        o.count += 1;
        otherCur.set(t.receivedCurrency, o);
      }
    }
  }
  const sortCur = <T extends { currency: string }>(a: T, b: T) => a.currency.localeCompare(b.currency);
  return {
    bookingsByStatus,
    placesByStatus,
    ownTent,
    coverage,
    byCurrency: [...byCurrency.values()].sort(sortCur),
    cashByCurrency: [...cash.values()].sort(sortCur),
    retainedByCurrency: [...retainedByCurrency.values()].sort(sortCur),
    providerInr: { baseInrPaise: base, feeInrPaise: fee, taxInrPaise: tax, byPaymentCurrency: [...byPayCur.values()].sort(sortCur) },
    settlements: { available: settled.counted > 0, settledInrPaise: settled },
    transfersOtherCurrency: [...otherCur.values()].sort(sortCur),
    exceptions,
  };
}

/** Display for a source amount using the exponent the source declared (never Intl's guess). */
export function formatExtMinor(amountMinor: number, currency: string, exponent: number): string {
  const major = amountMinor / 10 ** exponent;
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      minimumFractionDigits: exponent,
      maximumFractionDigits: exponent,
    }).format(major);
  } catch {
    return `${currency} ${major.toFixed(exponent)}`;
  }
}

export const EXT_STATUS_LABELS: Record<ExtBookingStatus, string> = {
  held: 'Held (awaiting payment)',
  confirmed: 'Confirmed',
  expired: 'Expired',
  cancelled: 'Cancelled',
  exception: 'Exception',
};

export const EXT_ARRIVAL_LABELS: Record<ExtArrivalState, string> = {
  not_checked: 'Not checked',
  expected: 'Expected',
  arrived: 'Arrived',
  no_show: 'Did not arrive',
};

// --------------------------------------------------------------------------------------------------------------
// Read responses (worker/crm/externalBookings.ts).

export interface ExtBookingsListResponse {
  enabled: boolean;
  finance: boolean;
  canConfigure: boolean;
  sources: ExtSourceStatusDto[];
  events: ExtEventDto[];
  bookings: ExtBookingDto[];
  truncated: boolean;
  /** Bookings not shown because the reader may not see their linked People or Events (permissions on). */
  withheld: number;
}

export interface ExtBookingDetailResponse {
  finance: boolean;
  booking: ExtBookingDto;
  attendees: ExtAttendeeDto[];
  payments?: ExtPaymentDto[];
  refunds?: { ref: string; paymentRef: string | null; amountMinor: number; currency: string }[];
  transfers?: {
    position: number;
    expectedMinor: number | null;
    currency: string;
    receivedMinor: number | null;
    receivedCurrency: string | null;
    deductionsMinor: number | null;
    verified: boolean;
  }[];
  quarantine: { id: string; revision: number; reason: string; state: string; receivedAt: number }[];
}

/**
 * How far a report can be relied on. `complete` only when every booking the source sent for the event is included
 * with its amounts; otherwise `partial` with machine-readable reasons. Freshness is reported, never assumed.
 */
export interface ExtReportCompleteness {
  state: 'complete' | 'partial';
  reasons: (
    | 'bookings_over_limit'
    | 'payments_over_limit'
    | 'transfers_over_limit'
    | 'restricted_bookings_withheld'
    | 'amounts_unavailable'
    | 'amounts_stale'
    | 'amount_overflow'
    | 'currency_scale_conflict'
    | 'balance_untracked'
    | 'retained_unavailable'
    | 'newer_update_held'
  )[];
  /** Bookings left out because the reader may not see them (permissions on). Counts only, nothing else. */
  withheldBookings: number;
  /** Bookings whose latest source update is held for review: their figures are older than the source's. */
  heldBookings: number;
}

/** Plain explanation for each reason a report is partial (CRM report and the Workspace Event panel). */
export const EXT_COMPLETENESS_LABELS: Record<ExtReportCompleteness['reasons'][number], string> = {
  bookings_over_limit: 'More bookings than one report can include; totals cover the first 2,000.',
  payments_over_limit: 'More payments than one report can include; payment totals are incomplete.',
  transfers_over_limit: 'More bank transfers than one report can include; transfer totals are incomplete.',
  restricted_bookings_withheld: 'Some bookings are left out because you cannot open their person or event.',
  amounts_unavailable: 'Some bookings arrived without amounts; their money is not in these totals.',
  amounts_stale: 'Some amounts are from an earlier source update, or a recorded payment is missing from the latest one; check them in Rebirth.',
  amount_overflow: 'The available amount totals exceed the supported range. Review individual bookings in Rebirth.',
  currency_scale_conflict: 'Some amounts use conflicting minor-unit scales for the same currency. Review the source bookings in Rebirth.',
  balance_untracked: 'Some balances are not tracked by the source (original Payment Page advances); outstanding excludes them.',
  retained_unavailable: 'Some cancelled bookings have no current retained-funds figure from Rebirth.',
  newer_update_held: 'A newer update for some bookings is held for review; their figures may be out of date.',
};

export interface ExtReportFreshness {
  sourceState: 'active' | 'paused' | 'unknown';
  lastReceivedAt: number | null;
  lastAppliedAt: number | null;
  /** When the source observed the capacity snapshot shown (travels with booking updates). */
  eventObservedAt: number | null;
  /** Settlement figures are not recorded by the source today; always reported, never inferred. */
  settlementsRecorded: boolean;
}

export interface ExtEventReportResponse {
  currencyExponents: Record<string, number>;
  finance: boolean;
  source: ExtSourceSystem;
  environment: ExtEnvironment;
  event: ExtEventDto | null;
  report: ExtEventReport;
  completeness: ExtReportCompleteness;
  freshness: ExtReportFreshness;
  arrivals: { arrived: number; expected: number; noShow: number; notChecked: number; places: number };
  lastReceivedAt: number | null;
  /** Highest stored revision for this source and environment (restore floor). Only for `crm.configure` holders. */
  maxRevision: number | null;
}

/** How much of one review list the reader is shown: `truncated` when the source list is longer than one read. */
export interface ExtReviewListCoverage {
  limit: number;
  truncated: boolean;
  /** Items left out because the reader may not see their linked Person or Event. Counts only. */
  withheld: number;
}

export interface ExtReviewsResponse {
  identity: { source: string; environment: string; externalId: string; leadName: string | null; leadEmail: string | null; matchState: ExtMatchState; revision: number }[];
  unmappedEvents: { source: string; environment: string; sourceEventId: string; rev: number }[];
  quarantine: { id: string; source: string; environment: string; externalId: string; revision: number; reason: string; receivedAt: number; needsEscalation?: boolean; payload?: string | null }[];
  /** Additive (P5A-R). Older Workers omit it; clients then treat every list as possibly incomplete. */
  coverage?: { identity: ExtReviewListCoverage; unmappedEvents: ExtReviewListCoverage; quarantine: ExtReviewListCoverage };
}
