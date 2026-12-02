import {
  OPEN_PAYMENT_LINK_STATES,
  classifyCapture,
  linkStateAfterCapture,
  mergeProviderRefundStatus,
  providerRefundStatusFromEvent,
  type CaptureObjectPhase,
  type NormalizedProviderEvent,
  type PaymentLinkState,
  type PaymentReviewKind,
  type ProviderRefundStatus,
} from '../../shared/crm/payments';
import type { Env } from '../auth';
import { hasD1Budget } from '../d1budget';
import { createPaymentTransport, type PaymentAccountRow, type ProviderLink } from './adapters/paymentTransport';
import { effectiveBookingState } from './bookings';
import {
  buildReceiptLedgerEffects,
  changesOneFence,
  computeObjectFinancialSnapshot,
  resolveFinancialTargetForService,
  type LedgerEntryRow,
  type TargetObjectContext,
} from './money';

/*
 * P5B native payment service (crm-p5b-v1 §4–§7). No function here is reachable by an unauthenticated caller except
 * through the signature-verified webhook route. Provider effects commit only to server-only CRM tables, which
 * supply current payment status to the Person overview and other finance reads.
 */

export const LINK_LEASE_MS = 60_000;
/** Prefix of every CRM-issued link reference (provider `reference_id`, max 40 characters). */
export const NATIVE_LINK_PREFIX = 'cpl_';
const EVENT_LEASE_MS = 60_000;
/** A capture without local linkage is re-tried this many times (with backoff) before it becomes an unmatched review. */
export const CAPTURE_LINKAGE_DEFERRALS = 4;
const MAX_EVENT_ATTEMPTS_BEFORE_REVIEW = 12;
/** A creation intent with no provider attempt after this long is surfaced as a stale link for a person. */
export const ABANDONED_INTENT_MS = 15 * 60_000;

export function backoffMs(attempts: number): number {
  return Math.min(60, 2 ** Math.max(0, attempts)) * 60_000;
}

export interface PaymentLinkRow {
  id: string;
  payment_request_id: string;
  owns_request: number;
  account_id: string;
  object_type: 'booking' | 'membership';
  object_id: string;
  person_id: string;
  amount_minor: number;
  currency: string;
  accept_partial: number;
  first_min_partial_minor: number | null;
  state: PaymentLinkState;
  provider_link_id: string | null;
  provider_order_id: string | null;
  short_url: string | null;
  expires_at: number;
  attempts: number;
  next_check_at: number | null;
  lease_until: number | null;
  last_error_class: string | null;
  replaces_link_id: string | null;
  rev: number;
  created_by: string;
  created_at: number;
  updated_at: number;
  closed_at: number | null;
}

export interface ProviderPaymentRow {
  id: string;
  provider: string;
  account_id: string;
  provider_payment_id: string;
  link_id: string | null;
  object_type: 'booking' | 'membership' | null;
  object_id: string | null;
  amount_minor: number;
  currency: string;
  method: string | null;
  international: number | null;
  fee_minor: number | null;
  tax_minor: number | null;
  captured_at: number | null;
  disposition: 'ledger' | 'review';
  ledger_entry_id: string | null;
  first_event_id: string | null;
  recorded_at: number;
  updated_at: number;
  rev: number;
}

export interface ProviderRefundRow {
  id: string;
  provider: string;
  account_id: string;
  provider_refund_id: string;
  provider_payment_id: string;
  object_type: 'booking' | 'membership' | null;
  object_id: string | null;
  amount_minor: number;
  currency: string;
  status: ProviderRefundStatus;
  refund_request_id: string | null;
  ledger_entry_id: string | null;
  first_seen_at: number;
  updated_at: number;
  rev: number;
}

export interface PaymentEventRow {
  id: string;
  account_id: string;
  event_key: string;
  body_sha256: string;
  event_type: string;
  provider_created_at: number | null;
  facts_json: string;
  state: 'received' | 'applied' | 'ignored' | 'review';
  outcome: string | null;
  attempts: number;
  next_attempt_at: number | null;
  lease_until: number | null;
  received_at: number;
  processed_at: number | null;
}

export const newId = (prefix: string, len = 20): string =>
  `${prefix}${crypto.randomUUID().replace(/-/g, '').slice(0, len)}`;

/* ---------- Review queue ---------- */

export interface ReviewSpec {
  kind: PaymentReviewKind;
  dedupeKey: string;
  accountId?: string | null;
  objectType?: 'booking' | 'membership' | null;
  objectId?: string | null;
  linkId?: string | null;
  providerPaymentId?: string | null;
  providerRefundId?: string | null;
  amountMinor?: number | null;
  currency?: string | null;
  detail?: Record<string, string | number | boolean | null>;
}

/** Opens (idempotently) one review item; an already open or closed item with the same key is left as it is. */
export function openReviewStmt(db: D1Database, spec: ReviewSpec, now: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT OR IGNORE INTO crm_payment_reviews
         (id, kind, dedupe_key, status, account_id, object_type, object_id, link_id, provider_payment_id, provider_refund_id,
          amount_minor, currency, detail_json, opened_at, rev, updated_at)
       VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    )
    .bind(
      newId('prv_'),
      spec.kind,
      spec.dedupeKey.slice(0, 200),
      spec.accountId ?? null,
      spec.objectType ?? null,
      spec.objectId ?? null,
      spec.linkId ?? null,
      spec.providerPaymentId ?? null,
      spec.providerRefundId ?? null,
      spec.amountMinor ?? null,
      spec.currency ?? null,
      JSON.stringify(spec.detail ?? {}),
      now,
      now,
    );
}

/** System resolution when later evidence settles an item (e.g. a lookup found the link, a refund was processed). */
function resolveReviewsStmt(db: D1Database, dedupeKeys: string[], note: string, now: number): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE crm_payment_reviews
       SET status = 'resolved', resolved_by = 'system', resolved_at = ?, resolution_note = ?, rev = rev + 1, updated_at = ?
       WHERE status = 'open' AND dedupe_key IN (SELECT value FROM json_each(?))`,
    )
    .bind(now, note, now, JSON.stringify(dedupeKeys));
}

/* ---------- Account and link loading ---------- */

export async function loadAccount(db: D1Database, accountId: string): Promise<PaymentAccountRow | null> {
  return (await db.prepare(`SELECT * FROM crm_payment_accounts WHERE id = ?`).bind(accountId).first<PaymentAccountRow>()) ?? null;
}

export async function loadLink(db: D1Database, linkId: string): Promise<PaymentLinkRow | null> {
  return (await db.prepare(`SELECT * FROM crm_payment_links WHERE id = ?`).bind(linkId).first<PaymentLinkRow>()) ?? null;
}

/** Closes the link's payment request when nothing was received through the link (otherwise allocation keeps it). */
function closeRequestIfUnpaidStmt(
  db: D1Database,
  link: Pick<PaymentLinkRow, 'id' | 'payment_request_id' | 'owns_request'>,
  state: 'cancelled' | 'expired',
  now: number,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE crm_payment_requests SET state = ?, rev = rev + 1, updated_at = ?
       WHERE id = ? AND state IN ('draft', 'issued') AND ? = 1
         AND NOT EXISTS (SELECT 1 FROM crm_provider_payments WHERE link_id = ? AND disposition = 'ledger')`,
    )
    .bind(state, now, link.payment_request_id, link.owns_request, link.id);
}

/** Claims the link for one provider operation: exact-revision lease, attempt counter recorded BEFORE any I/O. */
async function claimLink(db: D1Database, link: PaymentLinkRow, state: PaymentLinkState, now: number): Promise<PaymentLinkRow | null> {
  if (link.state !== state) return null;
  if (link.lease_until !== null && link.lease_until > now) return null;
  const res = await db
    .prepare(
      `UPDATE crm_payment_links
       SET attempts = attempts + 1, lease_until = ?, next_check_at = ?, rev = rev + 1, updated_at = ?
       WHERE id = ? AND rev = ? AND state = ? AND (lease_until IS NULL OR lease_until <= ?)`,
    )
    .bind(now + LINK_LEASE_MS, now + backoffMs(link.attempts), now, link.id, link.rev, state, now)
    .run();
  if (!res.meta.changes) return null;
  return { ...link, attempts: link.attempts + 1, rev: link.rev + 1, lease_until: now + LINK_LEASE_MS };
}

async function releaseLink(db: D1Database, link: PaymentLinkRow, errorClass: string | null, now: number): Promise<void> {
  await db
    .prepare(
      `UPDATE crm_payment_links SET lease_until = NULL, last_error_class = ?, rev = rev + 1, updated_at = ?
       WHERE id = ? AND rev = ?`,
    )
    .bind(errorClass, now, link.id, link.rev)
    .run();
}

function validProviderLink(link: PaymentLinkRow, p: ProviderLink): boolean {
  return p.referenceId === link.id && p.amountMinor === link.amount_minor && p.currency === link.currency;
}

export type LinkExecutionOutcome =
  | 'issued'
  | 'failed'
  | 'outcome_unknown'
  | 'not_found_at_provider'
  | 'cancelled'
  | 'cancel_conflict'
  | 'busy'
  | 'not_applicable';

/**
 * Creates (or, after an earlier attempt, first looks up by reference) the provider link for a committed intent.
 * `allowCreate=false` (scheduled recovery) only reconciles: it never issues a new provider request for creation.
 */
export async function executeLinkCreate(
  env: Env,
  linkId: string,
  now: number,
  opts: { allowCreate: boolean; fetchImpl?: typeof fetch },
): Promise<LinkExecutionOutcome> {
  const db = env.DB;
  const current = await loadLink(db, linkId);
  if (!current || current.state !== 'creating') return 'not_applicable';
  if (!opts.allowCreate && current.attempts === 0) return 'not_applicable';
  const account = await loadAccount(db, current.account_id);
  if (!account) return 'not_applicable';
  const link = await claimLink(db, current, 'creating', now);
  if (!link) return 'busy';
  const transport = createPaymentTransport(env, account, opts.fetchImpl);
  const unknownKey = `link_outcome_unknown:${link.id}`;
  const unknown = async (detail: string): Promise<LinkExecutionOutcome> => {
    await db.batch([
      db
        .prepare(`UPDATE crm_payment_links SET lease_until = NULL, last_error_class = 'unknown', rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?`)
        .bind(now, link.id, link.rev),
      openReviewStmt(
        db,
        {
          kind: 'link_outcome_unknown',
          dedupeKey: unknownKey,
          accountId: account.id,
          objectType: link.object_type,
          objectId: link.object_id,
          linkId: link.id,
          amountMinor: link.amount_minor,
          currency: link.currency,
          detail: { reason: detail.slice(0, 80) },
        },
        now,
      ),
    ]);
    return 'outcome_unknown';
  };

  let provider: ProviderLink | null = null;
  let confirmedAbsent = link.attempts === 1; // first attempt: nothing can exist yet
  if (link.attempts > 1) {
    const found = await transport.findLinksByReference(link.id, { amountMinor: link.amount_minor, currency: link.currency });
    if (!found.ok) {
      if (found.errorClass === 'disabled') {
        await releaseLink(db, link, 'disabled', now);
        return 'outcome_unknown';
      }
      return unknown(`lookup_${found.errorClass}`);
    }
    if (found.value.length > 1) return unknown('multiple_links_for_reference');
    if (found.value.length === 1) provider = found.value[0]!;
    else confirmedAbsent = true;
  }

  if (!provider) {
    if (!opts.allowCreate) {
      await releaseLink(db, link, 'not_found_at_provider', now);
      await db.batch([
        openReviewStmt(
          db,
          {
            kind: 'link_outcome_unknown',
            dedupeKey: unknownKey,
            accountId: account.id,
            objectType: link.object_type,
            objectId: link.object_id,
            linkId: link.id,
            amountMinor: link.amount_minor,
            currency: link.currency,
            detail: { reason: 'not_found_at_provider_retry_or_cancel' },
          },
          now,
        ),
      ]);
      return 'not_found_at_provider';
    }
    const res = await transport.createLink({
      referenceId: link.id,
      amountMinor: link.amount_minor,
      currency: link.currency,
      acceptPartial: link.accept_partial === 1,
      firstMinPartialMinor: link.first_min_partial_minor,
      expiresAt: link.expires_at,
      description: `${link.object_type === 'booking' ? 'Booking' : 'Membership'} ${link.object_id}`,
      notes: { crm_link: link.id, crm_object: `${link.object_type}:${link.object_id}` },
    });
    if (!res.ok) {
      if (res.definite && confirmedAbsent) {
        // Nothing exists at the provider and the provider refused: the intent is closed.
        await db.batch([
          db
            .prepare(
              `UPDATE crm_payment_links SET state = 'failed', lease_until = NULL, last_error_class = ?, closed_at = ?, rev = rev + 1, updated_at = ?
               WHERE id = ? AND rev = ? AND state = 'creating'`,
            )
            .bind(res.errorClass, now, now, link.id, link.rev),
          closeRequestIfUnpaidStmt(db, link, 'cancelled', now),
          resolveReviewsStmt(db, [unknownKey], 'Provider refused creation; no link exists', now),
        ]);
        return 'failed';
      }
      return unknown(`create_${res.errorClass}`);
    }
    provider = res.value;
  }

  if (!validProviderLink(link, provider)) return unknown('provider_link_mismatch');
  // A cancellation requested meanwhile keeps the link `cancelling`; the provider identifiers are stored either way.
  await db.batch([
    db
      .prepare(
        `UPDATE crm_payment_links
         SET state = CASE WHEN state = 'creating' THEN 'issued' ELSE state END,
             provider_link_id = ?, provider_order_id = ?, short_url = ?, lease_until = NULL, next_check_at = NULL,
             last_error_class = NULL, rev = rev + 1, updated_at = ?
         WHERE id = ? AND rev = ? AND state IN ('creating', 'cancelling')`,
      )
      .bind(provider.id, provider.orderId, provider.shortUrl, now, link.id, link.rev),
    changesOneFence(db),
    resolveReviewsStmt(db, [unknownKey], 'Provider link confirmed', now),
  ]).catch(() => null);
  // A concurrent capture or closure changed the row: nothing was resolved; the lease expires and recovery re-reads.
  const after = await loadLink(db, link.id);
  return after && after.provider_link_id === provider.id ? 'issued' : 'busy';
}

/** Completes an authorised cancellation. A refusal (a payment may have won the race) keeps the link `cancelling`. */
export async function executeLinkCancel(
  env: Env,
  linkId: string,
  now: number,
  opts: { fetchImpl?: typeof fetch } = {},
): Promise<LinkExecutionOutcome> {
  const db = env.DB;
  const current = await loadLink(db, linkId);
  if (!current || current.state !== 'cancelling') return 'not_applicable';
  const account = await loadAccount(db, current.account_id);
  if (!account) return 'not_applicable';
  const link = await claimLink(db, current, 'cancelling', now);
  if (!link) return 'busy';
  const transport = createPaymentTransport(env, account, opts.fetchImpl);
  const conflictKey = `link_cancel_conflict:${link.id}`;
  const conflict = async (kind: 'link_cancel_conflict' | 'link_outcome_unknown', detail: string): Promise<LinkExecutionOutcome> => {
    await db.batch([
      db
        .prepare(`UPDATE crm_payment_links SET lease_until = NULL, last_error_class = ?, rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?`)
        .bind(kind, now, link.id, link.rev),
      openReviewStmt(
        db,
        {
          kind,
          dedupeKey: kind === 'link_cancel_conflict' ? conflictKey : `link_outcome_unknown:${link.id}`,
          accountId: account.id,
          objectType: link.object_type,
          objectId: link.object_id,
          linkId: link.id,
          amountMinor: link.amount_minor,
          currency: link.currency,
          detail: { reason: detail.slice(0, 80) },
        },
        now,
      ),
    ]);
    return kind === 'link_cancel_conflict' ? 'cancel_conflict' : 'outcome_unknown';
  };

  let providerId = link.provider_link_id;
  if (!providerId) {
    // An earlier creation attempt may have reached the provider: look it up by reference before closing.
    // (An intent that never reached the provider is cancelled directly by `payment_link.cancel`.)
    const found = await transport.findLinksByReference(link.id, { amountMinor: link.amount_minor, currency: link.currency });
    if (!found.ok) return conflict('link_outcome_unknown', `lookup_${found.errorClass}`);
    if (found.value.length > 1) return conflict('link_outcome_unknown', 'multiple_links_for_reference');
    if (found.value.length === 1) {
      if (!validProviderLink(link, found.value[0]!)) return conflict('link_outcome_unknown', 'provider_link_mismatch');
      providerId = found.value[0]!.id;
    }
  }

  // The provider's own status decides how the link settles: a refused or "already closed" cancellation is followed by
  // a read-only lookup, so a link that was paid or expired meanwhile never stays `cancelling` forever.
  let finalState: 'cancelled' | 'expired' | 'paid' = 'cancelled';
  if (providerId) {
    const res = await transport.cancelLink(providerId);
    let status: string | null = res.ok ? res.value.status : null;
    if (status !== 'cancelled') {
      const found = await transport.findLinksByReference(link.id, { amountMinor: link.amount_minor, currency: link.currency });
      const match = found.ok ? found.value.find((p) => p.id === providerId) : undefined;
      status = match?.status ?? status;
    }
    if (status === 'cancelled' || status === 'expired') {
      finalState = status;
    } else if (status === 'paid') {
      const received = await db
        .prepare(`SELECT COALESCE(SUM(amount_minor), 0) AS r FROM crm_provider_payments WHERE link_id = ? AND disposition = 'ledger'`)
        .bind(link.id)
        .first<{ r: number }>();
      // Paid at the provider: settle as paid once verified captures cover it; until then the capture event settles it.
      if (Number(received?.r ?? 0) < link.amount_minor) return conflict('link_cancel_conflict', 'provider_reports_paid_awaiting_capture');
      finalState = 'paid';
    } else if (!res.ok) {
      return conflict(res.definite ? 'link_cancel_conflict' : 'link_outcome_unknown', `cancel_${res.errorClass}`);
    } else {
      return conflict('link_cancel_conflict', `provider_status_${status ?? 'unknown'}`);
    }
  }

  const closed = await db
    .batch([
      db
        .prepare(
          `UPDATE crm_payment_links
           SET state = ?, provider_link_id = COALESCE(provider_link_id, ?), lease_until = NULL, next_check_at = NULL,
               closed_at = ?, rev = rev + 1, updated_at = ?
           WHERE id = ? AND rev = ? AND state = 'cancelling'`,
        )
        .bind(finalState, providerId, now, now, link.id, link.rev),
      changesOneFence(db),
      ...(finalState === 'paid' ? [] : [closeRequestIfUnpaidStmt(db, link, finalState, now)]),
      resolveReviewsStmt(db, [conflictKey, `link_outcome_unknown:${link.id}`, `stale_link:${link.id}`], `Link ${finalState} at the provider`, now),
    ])
    .then(() => true)
    .catch(() => false);
  return closed ? 'cancelled' : 'busy';
}

/* ---------- Verified provider events ---------- */

export type EventApplyOutcome =
  | { state: 'applied' | 'ignored' | 'review'; outcome: string }
  | { state: 'defer'; outcome: string };

function bookingPhase(target: TargetObjectContext, now: number): CaptureObjectPhase {
  if (target.booking) {
    const eff = effectiveBookingState(target.booking, now);
    if (eff === 'expired') return 'expired_hold';
    return eff === 'held' || eff === 'awaiting_payment' || eff === 'confirmed' ? 'open' : 'closed';
  }
  const st = target.membership?.state;
  return st === 'cancelled' || st === 'declined' ? 'closed' : 'open';
}

async function findLinkForCapture(
  db: D1Database,
  account: PaymentAccountRow,
  facts: NormalizedProviderEvent,
): Promise<{ link: PaymentLinkRow | null; identityConflict: string | null }> {
  const p = facts.payment!;
  const candidates: { sql: string; arg: string }[] = [];
  if (facts.link?.referenceId) candidates.push({ sql: 'id = ?', arg: facts.link.referenceId });
  if (facts.link?.id) candidates.push({ sql: 'provider_link_id = ?', arg: facts.link.id });
  if (p.notesLinkId) candidates.push({ sql: 'id = ?', arg: p.notesLinkId });
  if (p.orderId) candidates.push({ sql: 'provider_order_id = ?', arg: p.orderId });
  for (const c of candidates) {
    const link = await db.prepare(`SELECT * FROM crm_payment_links WHERE ${c.sql}`).bind(c.arg).first<PaymentLinkRow>();
    if (!link) continue;
    if (link.account_id !== account.id) return { link: null, identityConflict: 'link_belongs_to_other_account' };
    if (facts.link?.id && link.provider_link_id && link.provider_link_id !== facts.link.id) {
      return { link: null, identityConflict: 'provider_link_id_differs' };
    }
    if (facts.link?.referenceId && facts.link.referenceId !== link.id) {
      return { link: null, identityConflict: 'reference_differs' };
    }
    return { link, identityConflict: null };
  }
  return { link: null, identityConflict: null };
}

/**
 * Applies a verified captured payment. Exactly once: the provider payment identity (UNIQUE) and the ledger idempotency
 * key `provider:<provider>:<payment id>` are written in the same batch as every financial effect, under the object's
 * snapshot fence. A concurrent manual receipt or capture aborts the batch and the event is retried later.
 */
async function applyCapture(
  env: Env,
  account: PaymentAccountRow,
  event: PaymentEventRow,
  facts: NormalizedProviderEvent,
  now: number,
): Promise<EventApplyOutcome> {
  const db = env.DB;
  const p = facts.payment!;
  if (p.status !== 'captured') return { state: 'ignored', outcome: `payment_${p.status}` };
  // A bare capture with no correlation key cannot gain linkage on retry. The separate link event,
  // which contains the necessary evidence, can record the payment when it arrives.
  if (!facts.link && !p.notesLinkId && !p.orderId) return { state: 'ignored', outcome: 'payment_not_native' };

  const existing = await db
    .prepare(`SELECT * FROM crm_provider_payments WHERE provider = ? AND provider_payment_id = ?`)
    .bind(account.provider, p.id)
    .first<ProviderPaymentRow>();
  if (existing) {
    if (existing.amount_minor !== p.amountMinor || existing.currency !== p.currency || existing.account_id !== account.id) {
      await db.batch([
        markEventStmt(db, event, 'review', 'payment_identity_conflict', now),
        changesOneFence(db),
        openReviewStmt(
          db,
          {
            kind: 'payment_identity_conflict',
            dedupeKey: `payment_identity_conflict:${p.id}:${event.id}`,
            accountId: account.id,
            objectType: existing.object_type,
            objectId: existing.object_id,
            providerPaymentId: p.id,
            amountMinor: p.amountMinor,
            currency: p.currency,
            detail: { recordedAmount: existing.amount_minor, recordedCurrency: existing.currency },
          },
          now,
        ),
      ]);
      return { state: 'review', outcome: 'payment_identity_conflict' };
    }
    // A payment held as unmatched (its linkage arrived late) is upgraded once native link evidence appears.
    const upgradable = existing.disposition === 'review' && existing.link_id === null && existing.ledger_entry_id === null;
    if (!upgradable || !(facts.link?.referenceId || p.notesLinkId)) return { state: 'applied', outcome: 'duplicate_payment' };
  }
  const upgrade = existing ?? null;

  // Links this CRM issued carry the `cpl_` reference prefix (in the link and in the payment notes). Payments without
  // that marker belong to another system on the same provider account and are left to it (A-29 Rebirth/Patron
  // isolation; account reuse is unapproved, O-11). They never become CRM reviews or ledger entries.
  const nativeMarked =
    (facts.link?.referenceId ?? '').startsWith(NATIVE_LINK_PREFIX) || (p.notesLinkId ?? '').startsWith(NATIVE_LINK_PREFIX);
  if (facts.link && !nativeMarked) return { state: 'ignored', outcome: 'link_not_native' };
  const { link, identityConflict } = await findLinkForCapture(db, account, facts);
  const target = link ? await resolveFinancialTargetForService(env, link.object_type, link.object_id) : null;

  if (!link || !target) {
    if (upgrade) return { state: 'applied', outcome: 'duplicate_payment' };
    // Evidence can arrive before local linkage (e.g. `payment.captured` before `payment_link.paid`): defer first.
    if (!identityConflict && !facts.link && event.attempts <= CAPTURE_LINKAGE_DEFERRALS) {
      return { state: 'defer', outcome: 'awaiting_linkage' };
    }
    if (!identityConflict && !nativeMarked) return { state: 'ignored', outcome: 'payment_not_native' };
    const kind: PaymentReviewKind = identityConflict ? 'payment_identity_conflict' : 'unmatched_payment';
    await db.batch([
      markEventStmt(db, event, 'review', kind, now),
      changesOneFence(db),
      db
        .prepare(
          `INSERT INTO crm_provider_payments
             (id, provider, account_id, provider_payment_id, link_id, object_type, object_id, amount_minor, currency, method,
              international, fee_minor, tax_minor, captured_at, disposition, ledger_entry_id, first_event_id, recorded_at, updated_at, rev)
           VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, 'review', NULL, ?, ?, ?, 1)`,
        )
        .bind(
          newId('ppm_'), account.provider, account.id, p.id, p.amountMinor, p.currency, p.method,
          p.international === null ? null : p.international ? 1 : 0, p.feeMinor, p.taxMinor, p.createdAt, event.id, now, now,
        ),
      openReviewStmt(
        db,
        {
          kind,
          dedupeKey: `${kind}:${p.id}`,
          accountId: account.id,
          providerPaymentId: p.id,
          amountMinor: p.amountMinor,
          currency: p.currency,
          detail: { reason: identityConflict ?? (link ? 'linked_object_unavailable' : 'no_matching_link'), international: p.international },
        },
        now,
      ),
    ]);
    return { state: 'review', outcome: kind };
  }

  const [snap, prior] = await Promise.all([
    computeObjectFinancialSnapshot(db, target, link.currency),
    db
      .prepare(
        `SELECT COUNT(*) AS n, COALESCE(SUM(amount_minor), 0) AS received
         FROM crm_provider_payments WHERE link_id = ? AND disposition = 'ledger'`,
      )
      .bind(link.id)
      .first<{ n: number; received: number }>(),
  ]);
  const cls = classifyCapture({
    link: { currency: link.currency, amountMinor: link.amount_minor, acceptPartial: link.accept_partial === 1 },
    object: { phase: bookingPhase(target, now), dueMinor: snap.dueMinor, netPaidMinor: snap.netPaidMinor },
    payment: { amountMinor: p.amountMinor, currency: p.currency, international: p.international },
    priorLinkCaptures: Number(prior?.n ?? 0),
  });

  const ppId = newId('ppm_');
  const stmts: D1PreparedStatement[] = [];
  let ledgerEntryId: string | null = null;
  const fences: D1PreparedStatement[] = [];
  if (cls.disposition === 'ledger') {
    ledgerEntryId = newId('le_');
    const entryRow: LedgerEntryRow = {
      id: ledgerEntryId,
      kind: 'receipt',
      amount_minor: p.amountMinor,
      currency: p.currency,
      object_type: link.object_type,
      object_id: link.object_id,
      payment_request_id: link.payment_request_id,
      person_id: target.personId,
      programme_slug: target.programmeSlug,
      evidence_kind: 'provider_event',
      evidence_ref: p.id,
      evidence_note: `${account.provider} link ${link.id}`,
      contributor_residency: 'domestic',
      reverses_entry_id: null,
      refund_request_id: null,
      idempotency_key: `provider:${account.provider}:${p.id}`,
      recorded_by: `provider:${account.provider}`,
      recorded_at: now,
    };
    const effects = buildReceiptLedgerEffects({ db, target, snap, entryRow, now });
    fences.push(...effects.fences);
    stmts.push(...effects.rows);
  }
  const ppRowId = upgrade?.id ?? ppId;
  if (upgrade) {
    stmts.unshift(
      db
        .prepare(
          `UPDATE crm_provider_payments SET link_id = ?, object_type = ?, object_id = ?, disposition = ?, rev = rev + 1, updated_at = ?
           WHERE id = ? AND rev = ? AND ledger_entry_id IS NULL AND link_id IS NULL`,
        )
        .bind(link.id, link.object_type, link.object_id, cls.disposition, now, upgrade.id, upgrade.rev),
      changesOneFence(db),
      resolveReviewsStmt(db, [`unmatched_payment:${p.id}`], 'Payment linked by later provider evidence', now),
    );
  } else stmts.unshift(
    db
      .prepare(
        `INSERT INTO crm_provider_payments
           (id, provider, account_id, provider_payment_id, link_id, object_type, object_id, amount_minor, currency, method,
            international, fee_minor, tax_minor, captured_at, disposition, ledger_entry_id, first_event_id, recorded_at, updated_at, rev)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 1)`,
      )
      .bind(
        ppId, account.provider, account.id, p.id, link.id, link.object_type, link.object_id, p.amountMinor, p.currency, p.method,
        p.international === null ? null : p.international ? 1 : 0, p.feeMinor, p.taxMinor, p.createdAt, cls.disposition, event.id, now, now,
      ),
  );
  if (ledgerEntryId) {
    // Link the ledger entry after it exists (FK), within the same batch.
    stmts.push(db.prepare(`UPDATE crm_provider_payments SET ledger_entry_id = ? WHERE id = ?`).bind(ledgerEntryId, ppRowId));
  }
  const receivedAfter = Number(prior?.received ?? 0) + (cls.disposition === 'ledger' ? p.amountMinor : 0);
  let nextLinkState: PaymentLinkState = link.state;
  if (cls.disposition === 'ledger') {
    const covered = linkStateAfterCapture(link.amount_minor, receivedAfter);
    if (link.state === 'issued' || link.state === 'partially_paid' || link.state === 'creating') nextLinkState = covered;
    // A cancellation that lost the race to a full payment settles as paid (nothing left to collect or cancel).
    else if (link.state === 'cancelling' && covered === 'paid') nextLinkState = 'paid';
  }
  stmts.push(
    db
      .prepare(
        `UPDATE crm_payment_links
         SET state = ?, provider_link_id = COALESCE(provider_link_id, ?), rev = rev + 1, updated_at = ?,
             closed_at = CASE WHEN ? = 'paid' THEN ? ELSE closed_at END
         WHERE id = ? AND rev = ?`,
      )
      .bind(nextLinkState, facts.link?.id ?? null, now, nextLinkState, now, link.id, link.rev),
    changesOneFence(db),
  );
  for (const kind of cls.reviews) {
    stmts.push(
      openReviewStmt(
        db,
        {
          kind,
          dedupeKey: `${kind}:${p.id}`,
          accountId: account.id,
          objectType: link.object_type,
          objectId: link.object_id,
          linkId: link.id,
          providerPaymentId: p.id,
          amountMinor: p.amountMinor,
          currency: p.currency,
          detail: {
            dueMinor: snap.dueMinor,
            netPaidBeforeMinor: snap.netPaidMinor,
            linkAmountMinor: link.amount_minor,
            international: p.international,
            ledger: cls.disposition === 'ledger',
          },
        },
        now,
      ),
    );
  }
  const outcome = cls.disposition === 'ledger' ? (cls.reviews.length ? 'recorded_with_review' : 'recorded') : cls.reviews[0]!;
  if (link.state === 'creating') {
    stmts.push(resolveReviewsStmt(db, [`link_outcome_unknown:${link.id}`], 'Provider payment proves the link exists', now));
  }
  if (link.state === 'cancelling' && nextLinkState === 'paid') {
    stmts.push(resolveReviewsStmt(db, [`link_cancel_conflict:${link.id}`], 'The link was paid in full before it could be cancelled', now));
  }
  await db.batch([
    markEventStmt(db, event, cls.disposition === 'ledger' ? 'applied' : 'review', outcome, now),
    changesOneFence(db),
    ...fences,
    ...stmts,
  ]);
  return { state: cls.disposition === 'ledger' ? 'applied' : 'review', outcome };
}

function markEventStmt(
  db: D1Database,
  event: PaymentEventRow,
  state: 'applied' | 'ignored' | 'review',
  outcome: string,
  now: number,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE crm_payment_events SET state = ?, outcome = ?, processed_at = ?, lease_until = NULL, next_attempt_at = NULL
       WHERE id = ? AND state = 'received' AND attempts = ?`,
    )
    .bind(state, outcome.slice(0, 80), now, event.id, event.attempts);
}

async function applyLinkClosure(
  env: Env,
  account: PaymentAccountRow,
  event: PaymentEventRow,
  facts: NormalizedProviderEvent,
  now: number,
): Promise<EventApplyOutcome> {
  const db = env.DB;
  const ref = facts.link?.referenceId;
  if (!ref || !ref.startsWith(NATIVE_LINK_PREFIX)) return { state: 'ignored', outcome: 'link_not_native' };
  const link = await loadLink(db, ref);
  if (!link || link.account_id !== account.id) return { state: 'ignored', outcome: 'link_not_native' };
  if (facts.link?.id && link.provider_link_id && link.provider_link_id !== facts.link.id) {
    await db.batch([
      markEventStmt(db, event, 'review', 'provider_link_id_differs', now),
      changesOneFence(db),
      openReviewStmt(
        db,
        { kind: 'payment_identity_conflict', dedupeKey: `payment_identity_conflict:link:${link.id}:${event.id}`, accountId: account.id, linkId: link.id, objectType: link.object_type, objectId: link.object_id },
        now,
      ),
    ]);
    return { state: 'review', outcome: 'provider_link_id_differs' };
  }
  const closed: 'expired' | 'cancelled' = facts.event === 'payment_link.expired' ? 'expired' : 'cancelled';
  if (!(OPEN_PAYMENT_LINK_STATES as readonly string[]).includes(link.state)) {
    return { state: 'applied', outcome: `already_${link.state}` };
  }
  await db.batch([
    markEventStmt(db, event, 'applied', `link_${closed}`, now),
    changesOneFence(db),
    db
      .prepare(
        `UPDATE crm_payment_links
         SET state = ?, provider_link_id = COALESCE(provider_link_id, ?), lease_until = NULL, next_check_at = NULL,
             closed_at = ?, rev = rev + 1, updated_at = ?
         WHERE id = ? AND rev = ?`,
      )
      .bind(closed, facts.link?.id ?? null, now, now, link.id, link.rev),
    changesOneFence(db),
    closeRequestIfUnpaidStmt(db, link, closed, now),
    resolveReviewsStmt(
      db,
      [`link_outcome_unknown:${link.id}`, `link_cancel_conflict:${link.id}`, `stale_link:${link.id}`],
      `Provider reported the link ${closed}`,
      now,
    ),
  ]);
  return { state: 'applied', outcome: `link_${closed}` };
}

/**
 * Records provider refund evidence. It never writes the ledger and never changes attendance or cancellation: the
 * ledger refund entry is written once by the human, dual-controlled `refund.issue` citing a processed refund.
 */
async function applyRefundEvidence(
  env: Env,
  account: PaymentAccountRow,
  event: PaymentEventRow,
  facts: NormalizedProviderEvent,
  now: number,
): Promise<EventApplyOutcome> {
  const db = env.DB;
  const r = facts.refund!;
  const status = providerRefundStatusFromEvent(facts.event, r.status);
  if (!status) return { state: 'ignored', outcome: 'refund_status_unknown' };
  const pay = await db
    .prepare(`SELECT * FROM crm_provider_payments WHERE provider = ? AND provider_payment_id = ? AND account_id = ?`)
    .bind(account.provider, r.paymentId, account.id)
    .first<ProviderPaymentRow>();
  if (!pay) {
    // Refund evidence may precede the capture it refunds; after the deferral window it is not a native payment
    // (another system on a shared account must keep its own refund handling; nothing is created here).
    if (event.attempts <= CAPTURE_LINKAGE_DEFERRALS) return { state: 'defer', outcome: 'awaiting_payment' };
    return { state: 'ignored', outcome: 'payment_not_native' };
  }
  const existing = await db
    .prepare(`SELECT * FROM crm_provider_refunds WHERE provider = ? AND provider_refund_id = ?`)
    .bind(account.provider, r.id)
    .first<ProviderRefundRow>();
  const base = {
    accountId: account.id,
    objectType: pay.object_type,
    objectId: pay.object_id,
    providerPaymentId: pay.provider_payment_id,
    providerRefundId: r.id,
    amountMinor: r.amountMinor,
    currency: r.currency,
  };
  const stmts: D1PreparedStatement[] = [];
  if (existing && (existing.amount_minor !== r.amountMinor || existing.provider_payment_id !== r.paymentId || existing.currency !== r.currency)) {
    stmts.push(openReviewStmt(db, { ...base, kind: 'payment_identity_conflict', dedupeKey: `payment_identity_conflict:${r.id}:${event.id}` }, now));
    await db.batch([markEventStmt(db, event, 'review', 'refund_identity_conflict', now), changesOneFence(db), ...stmts]);
    return { state: 'review', outcome: 'refund_identity_conflict' };
  }
  if (r.currency !== pay.currency) {
    stmts.push(openReviewStmt(db, { ...base, kind: 'payment_identity_conflict', dedupeKey: `payment_identity_conflict:${r.id}:currency` }, now));
  }
  const merged = mergeProviderRefundStatus(existing?.status ?? null, status);
  if (!existing) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO crm_provider_refunds
             (id, provider, account_id, provider_refund_id, provider_payment_id, object_type, object_id, amount_minor, currency,
              status, refund_request_id, ledger_entry_id, first_seen_at, updated_at, rev)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, 1)`,
        )
        .bind(newId('prf_'), account.provider, account.id, r.id, r.paymentId, pay.object_type, pay.object_id, r.amountMinor, r.currency, merged.status, now, now),
    );
  } else if (merged.changed) {
    stmts.push(
      db
        .prepare(`UPDATE crm_provider_refunds SET status = ?, rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?`)
        .bind(merged.status, now, existing.id, existing.rev),
      changesOneFence(db),
    );
  }
  if (merged.conflict) {
    stmts.push(openReviewStmt(db, { ...base, kind: 'refund_terminal_conflict', dedupeKey: `refund_terminal_conflict:${r.id}`, detail: { recorded: existing!.status, incoming: status } }, now));
  } else if (merged.status === 'created' || merged.status === 'pending') {
    stmts.push(openReviewStmt(db, { ...base, kind: 'refund_pending', dedupeKey: `refund_pending:${r.id}` }, now));
  } else if (merged.status === 'failed') {
    stmts.push(
      resolveReviewsStmt(db, [`refund_pending:${r.id}`], 'Provider reported the refund failed', now),
      openReviewStmt(db, { ...base, kind: 'refund_failed', dedupeKey: `refund_failed:${r.id}` }, now),
    );
  } else if (merged.status === 'processed') {
    stmts.push(resolveReviewsStmt(db, [`refund_pending:${r.id}`], 'Provider reported the refund processed', now));
    if (!existing?.ledger_entry_id) {
      stmts.push(openReviewStmt(db, { ...base, kind: 'refund_unlinked', dedupeKey: `refund_unlinked:${r.id}` }, now));
    }
  }
  // Refunds totalling more than the payment are always reviewed.
  const total = await db
    .prepare(
      `SELECT COALESCE(SUM(amount_minor), 0) AS total FROM crm_provider_refunds
       WHERE provider = ? AND provider_payment_id = ? AND status <> 'failed' AND provider_refund_id <> ?`,
    )
    .bind(account.provider, r.paymentId, r.id)
    .first<{ total: number }>();
  if (merged.status !== 'failed' && Number(total?.total ?? 0) + r.amountMinor > pay.amount_minor) {
    stmts.push(openReviewStmt(db, { ...base, kind: 'refund_terminal_conflict', dedupeKey: `refund_exceeds_payment:${r.id}`, detail: { paymentAmountMinor: pay.amount_minor } }, now));
  }
  const outcome = merged.conflict ? 'refund_terminal_conflict' : `refund_${merged.status}`;
  await db.batch([markEventStmt(db, event, merged.conflict ? 'review' : 'applied', outcome, now), changesOneFence(db), ...stmts]);
  return { state: merged.conflict ? 'review' : 'applied', outcome };
}

const CAPTURE_EVENTS = new Set(['payment_link.paid', 'payment_link.partially_paid', 'payment.captured', 'order.paid']);
const LINK_CLOSE_EVENTS = new Set(['payment_link.expired', 'payment_link.cancelled']);
const REFUND_EVENTS = new Set(['refund.created', 'refund.processed', 'refund.failed']);

/**
 * Processes one accepted event under an exact lease. Failures leave the event `received` with backoff; it is never
 * dropped. Returns null when another worker holds it or it is already processed.
 */
export async function processPaymentEvent(env: Env, eventId: string, now: number): Promise<EventApplyOutcome | null> {
  const db = env.DB;
  const event = await db.prepare(`SELECT * FROM crm_payment_events WHERE id = ?`).bind(eventId).first<PaymentEventRow>();
  if (!event || event.state !== 'received') return null;
  if ((event.lease_until ?? 0) > now || (event.next_attempt_at ?? 0) > now) return null;
  const claimed = await db
    .prepare(
      `UPDATE crm_payment_events SET attempts = attempts + 1, lease_until = ?, next_attempt_at = ?
       WHERE id = ? AND state = 'received' AND attempts = ?
         AND COALESCE(lease_until, 0) <= ? AND COALESCE(next_attempt_at, 0) <= ?`,
    )
    .bind(now + EVENT_LEASE_MS, now + backoffMs(event.attempts), event.id, event.attempts, now, now)
    .run();
  if (!claimed.meta.changes) return null;
  const leased: PaymentEventRow = { ...event, attempts: event.attempts + 1, lease_until: now + EVENT_LEASE_MS };
  const account = await loadAccount(db, event.account_id);
  let facts: NormalizedProviderEvent | null = null;
  try {
    facts = JSON.parse(event.facts_json) as NormalizedProviderEvent;
  } catch {
    facts = null;
  }
  const release = async (outcome: string) => {
    await db
      .prepare(`UPDATE crm_payment_events SET lease_until = NULL, outcome = ? WHERE id = ? AND state = 'received' AND attempts = ?`)
      .bind(outcome.slice(0, 80), event.id, leased.attempts)
      .run();
  };
  const finish = async (state: 'applied' | 'ignored' | 'review', outcome: string) => {
    await markEventStmt(db, leased, state, outcome, now).run();
  };
  if (!account || !facts) {
    await finish('review', 'unreadable_event');
    return { state: 'review', outcome: 'unreadable_event' };
  }
  try {
    let result: EventApplyOutcome;
    if (facts.invalid.length > 0) {
      await db.batch([
        markEventStmt(db, leased, 'review', 'malformed_entity', now),
        changesOneFence(db),
        openReviewStmt(db, { kind: 'payment_identity_conflict', dedupeKey: `malformed:${event.id}`, accountId: account.id, detail: { invalid: facts.invalid.join(',') } }, now),
      ]);
      return { state: 'review', outcome: 'malformed_entity' };
    }
    if (CAPTURE_EVENTS.has(facts.event) && facts.payment) result = await applyCapture(env, account, leased, facts, now);
    else if (LINK_CLOSE_EVENTS.has(facts.event)) result = await applyLinkClosure(env, account, leased, facts, now);
    else if (REFUND_EVENTS.has(facts.event) && facts.refund) result = await applyRefundEvidence(env, account, leased, facts, now);
    else result = { state: 'ignored', outcome: `event_${facts.event}`.slice(0, 80) };
    if (result.state === 'defer') {
      await release(result.outcome);
      return result;
    }
    // Branches that did not mark the event inside their own atomic batch are marked here (idempotent).
    await finish(result.state, result.outcome);
    return result;
  } catch (err) {
    // Fence abort (concurrent financial change), constraint race or storage error: keep the event for retry.
    if (leased.attempts >= MAX_EVENT_ATTEMPTS_BEFORE_REVIEW) {
      await db.batch([
        openReviewStmt(db, { kind: 'conflicting_event', dedupeKey: `stuck_event:${event.id}`, accountId: account.id, detail: { reason: 'repeated_apply_failure' } }, now),
      ]);
    }
    await release(err instanceof Error ? `retry:${err.message}` : 'retry');
    return { state: 'defer', outcome: 'retry' };
  }
}

/* ---------- Bounded recovery (scheduled sweep and human "process now") ---------- */

export interface PaymentRecoverySummary {
  events: number;
  links: number;
  staleLinks: number;
}

const DUE_EVENTS = `FROM crm_payment_events
  WHERE state = 'received' AND COALESCE(next_attempt_at, received_at) <= ? AND COALESCE(lease_until, 0) <= ?`;
const DUE_LINKS = `FROM crm_payment_links
  WHERE ((state = 'creating' AND attempts > 0) OR state = 'cancelling')
    AND COALESCE(next_check_at, created_at) <= ? AND COALESCE(lease_until, 0) <= ?`;
const STALE_LINKS = `FROM crm_payment_links l
  LEFT JOIN crm_bookings b ON l.object_type = 'booking' AND b.id = l.object_id
  LEFT JOIN crm_memberships m ON l.object_type = 'membership' AND m.id = l.object_id
  WHERE ((l.state IN ('issued', 'partially_paid')
          AND (b.state IN ('cancelled', 'expired', 'completed', 'paid_without_seat') OR m.state IN ('cancelled', 'declined')
               OR b.payment_status IN ('paid', 'overpaid', 'refund_pending', 'refunded')
               OR m.payment_status IN ('paid', 'overpaid', 'refund_pending', 'refunded')
               OR l.expires_at <= ?))
         OR (l.state = 'creating' AND l.attempts = 0 AND l.created_at <= ?))
    AND NOT EXISTS (SELECT 1 FROM crm_payment_reviews r WHERE r.dedupe_key = 'stale_link:' || l.id)`;

/**
 * One bounded recovery pass. Scheduled recovery reconciles only: it never creates a provider link (creation needs a
 * human; ambiguous creations are looked up by reference) and completes only already-authorised cancellations.
 */
export async function recoverNativePayments(env: Env, now: number, maxItems: number): Promise<PaymentRecoverySummary> {
  const db = env.DB;
  const summary: PaymentRecoverySummary = { events: 0, links: 0, staleLinks: 0 };
  const due = await db.batch([
    db
      .prepare(
        `SELECT id, COALESCE(next_attempt_at, received_at) AS ready_at ${DUE_EVENTS}
         ORDER BY ready_at, id LIMIT ?`,
      )
      .bind(now, now, maxItems),
    db
      .prepare(
        `SELECT id, state, COALESCE(next_check_at, created_at) AS ready_at ${DUE_LINKS}
         ORDER BY ready_at, id LIMIT ?`,
      )
      .bind(now, now, maxItems),
    // Open links whose obligation closed or is already covered: surfaced for a person, never auto-cancelled.
    db
      .prepare(
        `SELECT l.id, l.account_id, l.object_type, l.object_id, l.amount_minor, l.currency ${STALE_LINKS}
         ORDER BY l.created_at, l.id LIMIT ?`,
      )
      .bind(now, now - ABANDONED_INTENT_MS, maxItems),
  ]);
  const events = due[0]!.results as { id: string; ready_at: number }[];
  const links = due[1]!.results as { id: string; state: PaymentLinkState; ready_at: number }[];
  const stale = due[2]!.results as { id: string; account_id: string; object_type: 'booking' | 'membership'; object_id: string; amount_minor: number; currency: string }[];
  if (stale.length > 0 && hasD1Budget(db, 2)) {
    await db.batch(
      stale.map((s) =>
        openReviewStmt(
          db,
          {
            kind: 'stale_link',
            dedupeKey: `stale_link:${s.id}`,
            accountId: s.account_id,
            objectType: s.object_type,
            objectId: s.object_id,
            linkId: s.id,
            amountMinor: s.amount_minor,
            currency: s.currency,
          },
          now,
        ),
      ),
    );
    summary.staleLinks = stale.length;
  }
  // Oldest-ready work wins across queues. A failed item backs off, while new events cannot displace a
  // ready link indefinitely. Reserve enough binding calls before entering each individual operation.
  const work = [...events, ...links].sort((a, b) => a.ready_at - b.ready_at || a.id.localeCompare(b.id));
  for (const item of work) {
    if (summary.events + summary.links >= maxItems) break;
    if ('state' in item) {
      if (!hasD1Budget(db, 10)) continue;
      const outcome = item.state === 'creating'
        ? await executeLinkCreate(env, item.id, now, { allowCreate: false })
        : await executeLinkCancel(env, item.id, now);
      if (outcome !== 'busy' && outcome !== 'not_applicable') summary.links += 1;
    } else {
      if (!hasD1Budget(db, 14)) continue;
      if (await processPaymentEvent(env, item.id, now)) summary.events += 1;
    }
  }
  return summary;
}

/** Cheap existence probe so the scheduled sweep costs one call when there is nothing to do. */
export async function nativePaymentRecoveryPending(db: D1Database, now: number): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT
         EXISTS (SELECT 1 ${DUE_EVENTS})
         OR EXISTS (SELECT 1 ${DUE_LINKS})
         OR EXISTS (SELECT 1 ${STALE_LINKS}) AS pending`,
    )
    .bind(now, now, now, now, now, now - ABANDONED_INTENT_MS)
    .first<{ pending: number }>();
  return Number(row?.pending ?? 0) === 1;
}
