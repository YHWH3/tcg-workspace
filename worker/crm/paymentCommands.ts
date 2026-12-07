import { isForeignCurrencyBlocked } from '../../shared/crm/operations';
import {
  ApplyUnmatchedPaymentInputSchema,
  ConfigurePaymentAccountInputSchema,
  CreatePaymentLinkInputSchema,
  MAX_LINK_VALIDITY_MS,
  MIN_LINK_VALIDITY_MS,
  PROVIDER_ACCOUNT_ID_RE,
  PaymentLinkRefInputSchema,
  ProcessPaymentsNowInputSchema,
  ResolvePaymentReviewInputSchema,
  outstandingForLink,
  type ApplyUnmatchedPaymentInput,
  type ConfigurePaymentAccountInput,
  type CreatePaymentLinkInput,
  type CrmPaymentAccountDto,
  type CrmPaymentLinkDto,
  type CrmPaymentReviewDto,
  type PaymentLinkRefInput,
  type ProcessPaymentsNowInput,
  type ResolvePaymentReviewInput,
} from '../../shared/crm/payments';
import { CRM_PROJECTION } from '../../shared/crm/projection';
import type { Env } from '../auth';
import { pokeLive } from '../sync';
import { paymentTransportAvailable, type PaymentAccountRow } from './adapters/paymentTransport';
import { effectiveBookingState } from './bookings';
import type { AnyCommandDefinition, CommandDefinition, FenceInput } from './commands';
import {
  buildReceiptLedgerEffects,
  buildFinancialSnapshotFence,
  buildMembershipPaymentTermsFence,
  changesOneFence,
  computeObjectFinancialSnapshot,
  resolveFinancialTarget,
  type LedgerEntryRow,
  type TargetObjectContext,
} from './money';
import {
  NATIVE_LINK_PREFIX,
  executeLinkCancel,
  executeLinkCreate,
  loadAccount,
  loadLink,
  newId,
  recoverNativePayments,
  type PaymentLinkRow,
  type PaymentRecoverySummary,
  type ProviderPaymentRow,
} from './payments';
import { loadLinkDto, mapAccountDto, mapReviewDto, type PaymentReviewRow } from './paymentReads';
import { crmActorFence } from './read';
import { canAccessCrmApi, evaluateCapability, type CrmActor } from './rules';

const DEFAULT_LINK_VALIDITY_MS = 7 * 24 * 60 * 60 * 1000;

function rowFence(db: D1Database, table: string, id: string, rev: number): D1PreparedStatement {
  return db
    .prepare(`SELECT CASE WHEN EXISTS (SELECT 1 FROM ${table} WHERE id = ? AND rev = ?) THEN 1 ELSE json_extract('{', '$') END`)
    .bind(id, rev);
}

/** Re-checks session, grant and record readability immediately before an external provider call. */
async function revalidateBeforeProvider(
  env: Env,
  actor: CrmActor,
  tokenHash: string,
  link: Pick<PaymentLinkRow, 'object_type' | 'object_id'>,
): Promise<boolean> {
  try {
    await env.DB.batch([crmActorFence(env.DB, actor, tokenHash, 'crm.finance.record', '*')]);
  } catch {
    return false;
  }
  return (await resolveFinancialTarget(env, actor.id, link.object_type, link.object_id)) !== null;
}

/** Collection eligibility: a native obligation that may still be collected (never a closed or seatless booking). */
function collectionBlock(target: TargetObjectContext, now: number): string | null {
  if (target.booking) {
    const eff = effectiveBookingState(target.booking, now);
    return eff === 'held' || eff === 'awaiting_payment' || eff === 'confirmed' ? null : `booking_${eff}`;
  }
  const st = target.membership?.state;
  return st === 'approved' || st === 'awaiting_contribution' || st === 'renewal_due' || st === 'active' ? null : `membership_${st}`;
}

/* ---------- payment_account.configure ---------- */

function configurePaymentAccountCommand(): CommandDefinition<ConfigurePaymentAccountInput, { account: CrmPaymentAccountDto }> {
  const allowed = (actor: CrmActor) =>
    (actor.role === 'owner' || actor.role === 'admin') && evaluateCapability(actor, 'crm.configure', '*');
  return {
    name: 'payment_account.configure',
    authorizeCoarse: (actor, via) => via === 'ui' && canAccessCrmApi(actor) && allowed(actor),
    parseInput: (raw) => {
      const parsed = ConfigurePaymentAccountInputSchema.safeParse(raw);
      return parsed.success ? { ok: true, input: parsed.data } : { ok: false, error: 'invalid_input' };
    },
    authorizeReplay: (actor) => allowed(actor),
    plan: async ({ env, actor, tokenHash, input, now }) => {
      if (input.provider === 'simulated' && !(input.mode === 'simulated' || input.mode === 'disabled')) {
        return { kind: 'refuse', error: 'invalid_input', detail: { reason: 'simulated_provider_mode' } };
      }
      if (input.provider === 'razorpay' && !(input.mode === 'test' || input.mode === 'live' || input.mode === 'disabled')) {
        return { kind: 'refuse', error: 'invalid_input', detail: { reason: 'razorpay_mode' } };
      }
      if (!PROVIDER_ACCOUNT_ID_RE.test(input.providerAccountId)) {
        return { kind: 'refuse', error: 'invalid_input', detail: { reason: 'provider_account_id' } };
      }
      if (input.provider === 'razorpay' && input.simulatedBehavior) {
        return { kind: 'refuse', error: 'invalid_input', detail: { reason: 'simulated_behavior_on_real_provider' } };
      }
      const existing = input.accountId ? await loadAccount(env.DB, input.accountId) : null;
      if (input.accountId && !existing) return { kind: 'refuse', error: 'not_found' };
      if (existing && input.expectedRev !== undefined && existing.rev !== input.expectedRev) return { kind: 'refuse', error: 'stale' };
      if (existing && (existing.provider !== input.provider || existing.provider_account_id !== input.providerAccountId)) {
        // Changing provider or merchant account would re-home existing links and evidence: create a new account.
        return { kind: 'refuse', error: 'invalid_input', detail: { reason: 'account_identity_immutable' } };
      }
      const id = existing?.id ?? newId('cpa_', 16);
      const row: PaymentAccountRow = {
        id,
        provider: input.provider,
        label: input.label,
        mode: input.mode,
        provider_account_id: input.providerAccountId,
        key_secret_name: input.keySecretName ?? null,
        webhook_secret_name: input.webhookSecretName ?? null,
        previous_webhook_secret_name: input.previousWebhookSecretName ?? null,
        allow_partial: input.allowPartial ? 1 : 0,
        simulated_behavior: input.provider === 'simulated' ? input.simulatedBehavior ?? null : null,
        rev: existing ? existing.rev + 1 : 1,
        created_by: existing?.created_by ?? actor.id,
        created_at: existing?.created_at ?? now,
        updated_at: now,
      };
      const stmt = existing
        ? env.DB
            .prepare(
              `UPDATE crm_payment_accounts
               SET label = ?, mode = ?, key_secret_name = ?, webhook_secret_name = ?, previous_webhook_secret_name = ?,
                   allow_partial = ?, simulated_behavior = ?, rev = rev + 1, updated_at = ?
               WHERE id = ? AND rev = ?`,
            )
            .bind(row.label, row.mode, row.key_secret_name, row.webhook_secret_name, row.previous_webhook_secret_name,
              row.allow_partial, row.simulated_behavior, now, id, existing.rev)
        : env.DB
            .prepare(
              `INSERT INTO crm_payment_accounts
                 (id, provider, label, mode, provider_account_id, key_secret_name, webhook_secret_name, previous_webhook_secret_name,
                  allow_partial, simulated_behavior, rev, created_by, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
            )
            .bind(id, row.provider, row.label, row.mode, row.provider_account_id, row.key_secret_name, row.webhook_secret_name,
              row.previous_webhook_secret_name, row.allow_partial, row.simulated_behavior, actor.id, now, now);
      return {
        kind: 'commit',
        result: { account: mapAccountDto(env, row) },
        fences: [() => crmActorFence(env.DB, actor, tokenHash, 'crm.configure', '*')],
        rows: existing ? [stmt, changesOneFence(env.DB)] : [stmt],
      };
    },
    mapConstraintError: (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      return /UNIQUE/i.test(msg) ? { ok: false, error: 'idempotency_conflict', detail: { reason: 'account_exists' }, retryable: false } : null;
    },
    afterCommit: ({ env, executionCtx }) => pokeLive(env, executionCtx),
  };
}

/* ---------- payment_link.create ---------- */

function createPaymentLinkCommand(): CommandDefinition<CreatePaymentLinkInput, { link: CrmPaymentLinkDto }> {
  return {
    name: 'payment_link.create',
    authorizeCoarse: (actor, via) =>
      via === 'ui' && canAccessCrmApi(actor) && evaluateCapability(actor, 'crm.finance.record', '*'),
    parseInput: (raw) => {
      const parsed = CreatePaymentLinkInputSchema.safeParse(raw);
      return parsed.success ? { ok: true, input: parsed.data } : { ok: false, error: 'invalid_input' };
    },
    authorizeReplay: async (actor, input, _stored, { env }) =>
      evaluateCapability(actor, 'crm.finance.record', '*') &&
      (await resolveFinancialTarget(env, actor.id, input.objectType, input.objectId)) !== null,
    plan: async ({ env, actor, tokenHash, input, now }) => {
      // O-14 / C-03: foreign currencies stay blocked; INR alone never proves eligibility (residency is checked on capture).
      if (isForeignCurrencyBlocked(input.currency)) {
        return { kind: 'refuse', error: 'invalid_input', detail: { reason: 'foreign_contribution_blocked_pending_policy', currency: input.currency } };
      }
      const account = await loadAccount(env.DB, input.accountId);
      if (!account) return { kind: 'refuse', error: 'not_found' };
      if (!paymentTransportAvailable(env, account)) {
        return { kind: 'refuse', error: 'provider_unavailable', detail: { reason: 'provider_disabled', mode: account.mode } };
      }
      const target = await resolveFinancialTarget(env, actor.id, input.objectType, input.objectId);
      if (!target) return { kind: 'refuse', error: 'not_found' };
      if (target.expectedCurrency && target.expectedCurrency !== input.currency) {
        return { kind: 'refuse', error: 'currency_mismatch', detail: { expected: target.expectedCurrency, provided: input.currency } };
      }
      const blocked = collectionBlock(target, now);
      if (blocked) return { kind: 'refuse', error: 'stale', detail: { reason: 'not_collectible', state: blocked } };

      const [snap, openLink, blockingReview] = await Promise.all([
        computeObjectFinancialSnapshot(env.DB, target, input.currency),
        env.DB
          .prepare(
            `SELECT id FROM crm_payment_links WHERE object_type = ? AND object_id = ? AND currency = ?
             AND state IN ('creating', 'issued', 'partially_paid', 'cancelling') LIMIT 1`,
          )
          .bind(input.objectType, input.objectId, input.currency)
          .first<{ id: string }>(),
        env.DB
          .prepare(
            `SELECT id, kind FROM crm_payment_reviews WHERE object_type = ? AND object_id = ? AND status = 'open'
             AND kind IN ('overpayment', 'late_payment', 'payment_identity_conflict', 'multiple_payments', 'refund_pending',
                          'refund_terminal_conflict', 'link_outcome_unknown', 'link_cancel_conflict', 'amount_mismatch')
             LIMIT 1`,
          )
          .bind(input.objectType, input.objectId)
          .first<{ id: string; kind: string }>(),
      ]);
      if (openLink) return { kind: 'refuse', error: 'stale', detail: { reason: 'open_link_exists', linkId: openLink.id } };
      // Money blocked from collection: an unresolved payment or refund question pauses new collection.
      if (blockingReview) {
        return { kind: 'refuse', error: 'stale', detail: { reason: 'collection_paused_for_review', reviewKind: blockingReview.kind } };
      }
      if (snap.pendingRefundMinor > 0) return { kind: 'refuse', error: 'stale', detail: { reason: 'refund_pending' } };
      if (snap.dueMinor <= 0) return { kind: 'refuse', error: 'invalid_input', detail: { reason: 'no_authoritative_amount' } };
      const outstanding = outstandingForLink(snap.dueMinor, snap.netPaidMinor);
      if (outstanding <= 0) return { kind: 'refuse', error: 'stale', detail: { reason: 'nothing_outstanding' } };
      const amount = input.amountMinor ?? outstanding;
      if (amount > outstanding) {
        return { kind: 'refuse', error: 'invalid_input', detail: { reason: 'exceeds_outstanding', outstandingMinor: outstanding } };
      }
      const partialAllowed = account.allow_partial === 1;
      if ((amount < outstanding || input.acceptPartial) && !partialAllowed) {
        return { kind: 'refuse', error: 'invalid_input', detail: { reason: 'partial_collection_not_permitted' } };
      }
      if (input.acceptPartial && (!input.firstMinPartialMinor || input.firstMinPartialMinor > amount)) {
        return { kind: 'refuse', error: 'invalid_input', detail: { reason: 'first_min_partial_required' } };
      }

      let expiresAt = Math.min(input.expiresAt ?? now + DEFAULT_LINK_VALIDITY_MS, now + MAX_LINK_VALIDITY_MS);
      const holdUntil =
        target.booking && (target.booking.state === 'held' || target.booking.state === 'awaiting_payment')
          ? target.booking.hold_expires_at
          : null;
      if (holdUntil !== null) expiresAt = Math.min(expiresAt, holdUntil);
      if (expiresAt - now < MIN_LINK_VALIDITY_MS) {
        return { kind: 'refuse', error: 'hold_expired', detail: { reason: 'link_window_too_short' } };
      }

      const linkId = newId(NATIVE_LINK_PREFIX, 24);
      // Extend an existing open, unpaid payment request for exactly this amount (e.g. a membership contribution
      // request) instead of adding a second request that would inflate the requested total.
      const reusable = snap.openRequests.find((r) => r.state === 'issued' && r.amount_minor === amount);
      const reusableFree = reusable
        ? !(await env.DB.prepare(`SELECT 1 AS x FROM crm_payment_links WHERE payment_request_id = ?`).bind(reusable.id).first())
        : false;
      const requestId = reusable && reusableFree ? reusable.id : newId('pr_');
      const ownsRequest = !(reusable && reusableFree);
      const rows: D1PreparedStatement[] = [];
      if (ownsRequest) {
        rows.push(
          env.DB
            .prepare(
              `INSERT INTO crm_payment_requests
                 (id, object_type, object_id, person_id, programme_slug, amount_minor, currency, state, due_at, label, rev, created_by, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'issued', ?, ?, 1, ?, ?, ?)`,
            )
            .bind(requestId, input.objectType, input.objectId, target.personId, target.programmeSlug, amount, input.currency,
              expiresAt, input.label ?? 'Payment link', actor.id, now, now),
        );
      }
      rows.push(
        env.DB
          .prepare(
            `INSERT INTO crm_payment_links
               (id, payment_request_id, owns_request, account_id, object_type, object_id, person_id, amount_minor, currency, accept_partial,
                first_min_partial_minor, state, expires_at, attempts, rev, created_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'creating', ?, 0, 1, ?, ?, ?)`,
          )
          .bind(linkId, requestId, ownsRequest ? 1 : 0, account.id, input.objectType, input.objectId, target.personId, amount, input.currency,
            input.acceptPartial ? 1 : 0, input.acceptPartial ? input.firstMinPartialMinor ?? null : null, expiresAt, actor.id, now, now),
      );
      const fences: FenceInput[] = [
        () => crmActorFence(env.DB, actor, tokenHash, 'crm.finance.record', '*'),
        buildFinancialSnapshotFence(env.DB, input.objectType, input.objectId, input.currency, snap),
        rowFence(env.DB, 'crm_payment_accounts', account.id, account.rev),
      ];
      if (target.booking) {
        if (target.booking.state === 'held') {
          rows.push(
            env.DB
              .prepare(`UPDATE crm_bookings SET state = 'awaiting_payment', rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ? AND state = 'held'`)
              .bind(now, target.booking.id, target.booking.rev),
            changesOneFence(env.DB),
          );
        } else {
          fences.push(rowFence(env.DB, 'crm_bookings', target.booking.id, target.booking.rev));
        }
      } else if (target.membership) {
        fences.push(
          rowFence(env.DB, 'crm_memberships', target.membership.id, target.membership.rev),
          buildMembershipPaymentTermsFence(env.DB, target.membership),
        );
      }
      const intent: CrmPaymentLinkDto = {
        id: linkId,
        paymentRequestId: requestId,
        accountId: account.id,
        provider: account.provider,
        mode: account.mode,
        objectType: input.objectType,
        objectId: input.objectId,
        personId: target.personId,
        amountMinor: amount,
        currency: input.currency,
        acceptPartial: input.acceptPartial,
        state: 'creating',
        receivedMinor: 0,
        shortUrl: null,
        expiresAt,
        attempts: 0,
        outcomeUnknown: false,
        rev: 1,
        createdAt: now,
        updatedAt: now,
      };
      return {
        kind: 'commit',
        // The stored command result describes the durable INTENT only; clients re-read the link for its outcome.
        result: { link: intent },
        fences,
        rows,
        recordExpect: new Map([[target.personRec.id, target.personRec.seq], ...(target.eventRec ? [[target.eventRec.id, target.eventRec.seq] as [string, number]] : [])]),
        forceRecordsCommit: true,
        postCommitExecute: async ({ env: execEnv, now: execNow }) => {
          if (!(await revalidateBeforeProvider(execEnv, actor, tokenHash, { object_type: input.objectType, object_id: input.objectId }))) {
            return { ok: false, error: 'forbidden', detail: { reason: 'authority_changed_before_provider_call', linkId } };
          }
          await executeLinkCreate(execEnv, linkId, execNow, { allowCreate: true });
          const dto = await loadLinkDto(execEnv, linkId, true);
          return { ok: true, result: { link: dto ?? intent } };
        },
      };
    },
    mapConstraintError: (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (/crm_payment_links|one_open|UNIQUE/i.test(msg)) {
        return { ok: false, error: 'stale', detail: { reason: 'open_link_exists' }, retryable: false };
      }
      return null;
    },
    afterCommit: ({ env, executionCtx }) => pokeLive(env, executionCtx),
  };
}

/* ---------- payment_link.cancel / payment_link.recover ---------- */

async function linkReplayAllowed(env: Env, actor: CrmActor, linkId: string): Promise<boolean> {
  if (!evaluateCapability(actor, 'crm.finance.record', '*')) return false;
  const link = await loadLink(env.DB, linkId);
  return !!link && (await resolveFinancialTarget(env, actor.id, link.object_type, link.object_id)) !== null;
}

function cancelPaymentLinkCommand(): CommandDefinition<PaymentLinkRefInput, { link: CrmPaymentLinkDto }> {
  return {
    name: 'payment_link.cancel',
    authorizeCoarse: (actor, via) =>
      via === 'ui' && canAccessCrmApi(actor) && evaluateCapability(actor, 'crm.finance.record', '*'),
    parseInput: (raw) => {
      const parsed = PaymentLinkRefInputSchema.safeParse(raw);
      return parsed.success ? { ok: true, input: parsed.data } : { ok: false, error: 'invalid_input' };
    },
    authorizeReplay: (actor, input, _s, { env }) => linkReplayAllowed(env, actor, input.linkId),
    plan: async ({ env, actor, tokenHash, input, now }) => {
      const link = await loadLink(env.DB, input.linkId);
      if (!link) return { kind: 'refuse', error: 'not_found' };
      const target = await resolveFinancialTarget(env, actor.id, link.object_type, link.object_id);
      if (!target) return { kind: 'refuse', error: 'not_found' };
      if (input.expectedRev !== undefined && link.rev !== input.expectedRev) return { kind: 'refuse', error: 'stale' };
      if (!['creating', 'issued', 'partially_paid'].includes(link.state)) {
        return { kind: 'refuse', error: 'stale', detail: { reason: 'link_not_open', state: link.state } };
      }
      if (link.lease_until !== null && link.lease_until > now) {
        return { kind: 'refuse', error: 'stale', detail: { reason: 'provider_operation_in_progress' } };
      }
      // An intent that never reached the provider closes locally; anything else goes through the provider.
      const neverSent = link.state === 'creating' && link.attempts === 0;
      const rows: D1PreparedStatement[] = neverSent
        ? [
            env.DB
              .prepare(
                `UPDATE crm_payment_links SET state = 'cancelled', closed_at = ?, rev = rev + 1, updated_at = ?
                 WHERE id = ? AND rev = ? AND state = 'creating' AND attempts = 0 AND lease_until IS NULL`,
              )
              .bind(now, now, link.id, link.rev),
            changesOneFence(env.DB),
            env.DB
              .prepare(`UPDATE crm_payment_requests SET state = 'cancelled', rev = rev + 1, updated_at = ? WHERE id = ? AND state IN ('draft', 'issued') AND ? = 1`)
              .bind(now, link.payment_request_id, link.owns_request),
          ]
        : [
            env.DB
              .prepare(
                `UPDATE crm_payment_links SET state = 'cancelling', rev = rev + 1, updated_at = ?
                 WHERE id = ? AND rev = ? AND state IN ('creating', 'issued', 'partially_paid')`,
              )
              .bind(now, link.id, link.rev),
            changesOneFence(env.DB),
          ];
      return {
        kind: 'commit',
        result: { link: (await loadLinkDto(env, link.id, false))! },
        fences: [() => crmActorFence(env.DB, actor, tokenHash, 'crm.finance.record', '*')],
        rows,
        postCommitExecute: async ({ env: execEnv, now: execNow }) => {
          if (!neverSent) {
            if (!(await revalidateBeforeProvider(execEnv, actor, tokenHash, link))) {
              return { ok: false, error: 'forbidden', detail: { reason: 'authority_changed_before_provider_call', linkId: link.id } };
            }
            await executeLinkCancel(execEnv, link.id, execNow);
          }
          return { ok: true, result: { link: (await loadLinkDto(execEnv, link.id, true))! } };
        },
      };
    },
    afterCommit: ({ env, executionCtx }) => pokeLive(env, executionCtx),
  };
}

function recoverPaymentLinkCommand(): CommandDefinition<PaymentLinkRefInput, { link: CrmPaymentLinkDto }> {
  return {
    name: 'payment_link.recover',
    authorizeCoarse: (actor, via) =>
      via === 'ui' && canAccessCrmApi(actor) && evaluateCapability(actor, 'crm.finance.record', '*'),
    parseInput: (raw) => {
      const parsed = PaymentLinkRefInputSchema.safeParse(raw);
      return parsed.success ? { ok: true, input: parsed.data } : { ok: false, error: 'invalid_input' };
    },
    authorizeReplay: (actor, input, _s, { env }) => linkReplayAllowed(env, actor, input.linkId),
    plan: async ({ env, actor, tokenHash, input }) => {
      const link = await loadLink(env.DB, input.linkId);
      if (!link) return { kind: 'refuse', error: 'not_found' };
      const target = await resolveFinancialTarget(env, actor.id, link.object_type, link.object_id);
      if (!target) return { kind: 'refuse', error: 'not_found' };
      if (link.state !== 'creating' && link.state !== 'cancelling') {
        return { kind: 'refuse', error: 'stale', detail: { reason: 'nothing_to_recover', state: link.state } };
      }
      return {
        kind: 'commit',
        result: { link: (await loadLinkDto(env, link.id, false))! },
        fences: [() => crmActorFence(env.DB, actor, tokenHash, 'crm.finance.record', '*'), rowFence(env.DB, 'crm_payment_links', link.id, link.rev)],
        postCommitExecute: async ({ env: execEnv, now: execNow }) => {
          if (!(await revalidateBeforeProvider(execEnv, actor, tokenHash, link))) {
            return { ok: false, error: 'forbidden', detail: { reason: 'authority_changed_before_provider_call', linkId: link.id } };
          }
          // A human retry may re-issue creation, but only after a lookup by reference found nothing.
          if (link.state === 'creating') await executeLinkCreate(execEnv, link.id, execNow, { allowCreate: true });
          else await executeLinkCancel(execEnv, link.id, execNow);
          return { ok: true, result: { link: (await loadLinkDto(execEnv, link.id, true))! } };
        },
      };
    },
    afterCommit: ({ env, executionCtx }) => pokeLive(env, executionCtx),
  };
}

/* ---------- payments.process_now ---------- */

function processPaymentsNowCommand(): CommandDefinition<ProcessPaymentsNowInput, PaymentRecoverySummary> {
  return {
    name: 'payments.process_now',
    authorizeCoarse: (actor, via) =>
      via === 'ui' && canAccessCrmApi(actor) && evaluateCapability(actor, 'crm.finance.record', '*'),
    parseInput: (raw) => {
      const parsed = ProcessPaymentsNowInputSchema.safeParse(raw);
      return parsed.success ? { ok: true, input: parsed.data } : { ok: false, error: 'invalid_input' };
    },
    plan: async ({ env, actor, tokenHash, input }) => ({
      kind: 'commit',
      result: { events: 0, links: 0, staleLinks: 0 },
      fences: [() => crmActorFence(env.DB, actor, tokenHash, 'crm.finance.record', '*')],
      postCommitExecute: async ({ env: execEnv, now: execNow }) => ({
        ok: true,
        result: await recoverNativePayments(execEnv, execNow, input.maxItems),
      }),
    }),
    afterCommit: ({ env, executionCtx }) => pokeLive(env, executionCtx),
  };
}

/* ---------- payment_review.resolve / payment_review.apply_unmatched ---------- */

async function loadReview(db: D1Database, id: string): Promise<PaymentReviewRow | null> {
  return (await db.prepare(`SELECT * FROM crm_payment_reviews WHERE id = ?`).bind(id).first<PaymentReviewRow>()) ?? null;
}

async function reviewReadable(env: Env, actor: CrmActor, review: PaymentReviewRow): Promise<TargetObjectContext | null | 'none'> {
  if (!review.object_type || !review.object_id) return 'none';
  return resolveFinancialTarget(env, actor.id, review.object_type, review.object_id);
}

function resolvePaymentReviewCommand(): CommandDefinition<ResolvePaymentReviewInput, { review: CrmPaymentReviewDto }> {
  return {
    name: 'payment_review.resolve',
    authorizeCoarse: (actor, via) =>
      via === 'ui' && canAccessCrmApi(actor) && evaluateCapability(actor, 'crm.finance.record', '*'),
    parseInput: (raw) => {
      const parsed = ResolvePaymentReviewInputSchema.safeParse(raw);
      return parsed.success ? { ok: true, input: parsed.data } : { ok: false, error: 'invalid_input' };
    },
    authorizeReplay: async (actor, input, _s, { env }) => {
      if (!evaluateCapability(actor, 'crm.finance.record', '*')) return false;
      const review = await loadReview(env.DB, input.reviewId);
      return !!review && (await reviewReadable(env, actor, review)) !== null;
    },
    plan: async ({ env, actor, tokenHash, input, now }) => {
      const review = await loadReview(env.DB, input.reviewId);
      if (!review) return { kind: 'refuse', error: 'not_found' };
      if ((await reviewReadable(env, actor, review)) === null) return { kind: 'refuse', error: 'not_found' };
      if (input.expectedRev !== undefined && review.rev !== input.expectedRev) return { kind: 'refuse', error: 'stale' };
      if (review.status !== 'open') return { kind: 'refuse', error: 'stale', detail: { reason: 'review_closed' } };
      // Closing a review never moves money. An unmatched domestic payment is applied with apply_unmatched instead.
      const updated: PaymentReviewRow = {
        ...review,
        status: input.outcome,
        resolved_by: actor.id,
        resolved_at: now,
        resolution_note: input.note,
        rev: review.rev + 1,
        updated_at: now,
      };
      return {
        kind: 'commit',
        result: { review: mapReviewDto(updated) },
        fences: [() => crmActorFence(env.DB, actor, tokenHash, 'crm.finance.record', '*')],
        rows: [
          env.DB
            .prepare(
              `UPDATE crm_payment_reviews SET status = ?, resolved_by = ?, resolved_at = ?, resolution_note = ?, rev = rev + 1, updated_at = ?
               WHERE id = ? AND rev = ? AND status = 'open'`,
            )
            .bind(input.outcome, actor.id, now, input.note, now, review.id, review.rev),
          changesOneFence(env.DB),
        ],
      };
    },
    afterCommit: ({ env, executionCtx }) => pokeLive(env, executionCtx),
  };
}

function applyUnmatchedPaymentCommand(): CommandDefinition<
  ApplyUnmatchedPaymentInput,
  { review: CrmPaymentReviewDto; ledgerEntryId: string; paymentStatus: string }
> {
  return {
    name: 'payment_review.apply_unmatched',
    projectionKeys: [CRM_PROJECTION.paymentStatus, CRM_PROJECTION.bookingStatus],
    authorizeCoarse: (actor, via) =>
      via === 'ui' && canAccessCrmApi(actor) && evaluateCapability(actor, 'crm.finance.record', '*'),
    parseInput: (raw) => {
      const parsed = ApplyUnmatchedPaymentInputSchema.safeParse(raw);
      return parsed.success ? { ok: true, input: parsed.data } : { ok: false, error: 'invalid_input' };
    },
    authorizeReplay: async (actor, input, _s, { env }) =>
      evaluateCapability(actor, 'crm.finance.record', '*') &&
      (await resolveFinancialTarget(env, actor.id, input.objectType, input.objectId)) !== null,
    plan: async ({ env, actor, tokenHash, input, now }) => {
      const review = await loadReview(env.DB, input.reviewId);
      if (!review) return { kind: 'refuse', error: 'not_found' };
      if (input.expectedRev !== undefined && review.rev !== input.expectedRev) return { kind: 'refuse', error: 'stale' };
      if (review.status !== 'open' || review.kind !== 'unmatched_payment' || !review.provider_payment_id) {
        return { kind: 'refuse', error: 'stale', detail: { reason: 'not_an_open_unmatched_payment' } };
      }
      const pay = await env.DB
        .prepare(`SELECT * FROM crm_provider_payments WHERE provider_payment_id = ? AND account_id = ?`)
        .bind(review.provider_payment_id, review.account_id)
        .first<ProviderPaymentRow>();
      if (!pay || pay.ledger_entry_id || pay.disposition !== 'review') {
        return { kind: 'refuse', error: 'stale', detail: { reason: 'payment_already_applied' } };
      }
      // Residency must be provider-verified domestic (O-14 / C-03); otherwise the money stays held.
      if (pay.international !== 0) return { kind: 'refuse', error: 'invalid_input', detail: { reason: 'residency_unverified' } };
      if (isForeignCurrencyBlocked(pay.currency)) {
        return { kind: 'refuse', error: 'invalid_input', detail: { reason: 'foreign_contribution_blocked_pending_policy', currency: pay.currency } };
      }
      const target = await resolveFinancialTarget(env, actor.id, input.objectType, input.objectId);
      if (!target) return { kind: 'refuse', error: 'not_found' };
      if (target.expectedCurrency !== pay.currency) {
        return { kind: 'refuse', error: 'currency_mismatch', detail: { expected: target.expectedCurrency, provided: pay.currency } };
      }
      const snap = await computeObjectFinancialSnapshot(env.DB, target, pay.currency);
      const ledgerEntryId = newId('le_');
      const entryRow: LedgerEntryRow = {
        id: ledgerEntryId,
        kind: 'receipt',
        amount_minor: pay.amount_minor,
        currency: pay.currency,
        object_type: input.objectType,
        object_id: input.objectId,
        payment_request_id: null,
        person_id: target.personId,
        programme_slug: target.programmeSlug,
        evidence_kind: 'provider_event',
        evidence_ref: pay.provider_payment_id,
        evidence_note: input.note,
        contributor_residency: 'domestic',
        reverses_entry_id: null,
        refund_request_id: null,
        idempotency_key: `provider:${pay.provider}:${pay.provider_payment_id}`,
        recorded_by: actor.id,
        recorded_at: now,
      };
      const effects = buildReceiptLedgerEffects({ db: env.DB, target, snap, entryRow, now });
      const updatedReview: PaymentReviewRow = {
        ...review,
        status: 'resolved',
        resolved_by: actor.id,
        resolved_at: now,
        resolution_note: input.note,
        object_type: input.objectType,
        object_id: input.objectId,
        rev: review.rev + 1,
        updated_at: now,
      };
      return {
        kind: 'commit',
        result: { review: mapReviewDto(updatedReview), ledgerEntryId, paymentStatus: effects.nextPaymentStatus },
        fences: [() => crmActorFence(env.DB, actor, tokenHash, 'crm.finance.record', '*'), ...effects.fences],
        rows: [
          ...effects.rows,
          env.DB
            .prepare(
              `UPDATE crm_provider_payments
               SET object_type = ?, object_id = ?, disposition = 'ledger', ledger_entry_id = ?, rev = rev + 1, updated_at = ?
               WHERE id = ? AND rev = ? AND ledger_entry_id IS NULL`,
            )
            .bind(input.objectType, input.objectId, ledgerEntryId, now, pay.id, pay.rev),
          changesOneFence(env.DB),
          env.DB
            .prepare(
              `UPDATE crm_payment_reviews
               SET status = 'resolved', resolved_by = ?, resolved_at = ?, resolution_note = ?, object_type = ?, object_id = ?, rev = rev + 1, updated_at = ?
               WHERE id = ? AND rev = ? AND status = 'open'`,
            )
            .bind(actor.id, now, input.note, input.objectType, input.objectId, now, review.id, review.rev),
          changesOneFence(env.DB),
        ],
        records: [{ id: target.personRec.id, collection: 'tasks', patch: effects.personPatch, ts: now }],
        recordExpect: new Map([[target.personRec.id, target.personRec.seq], ...(target.eventRec ? [[target.eventRec.id, target.eventRec.seq] as [string, number]] : [])]),
      };
    },
    mapConstraintError: (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      return /idempotency_key|ledger_entry_id/i.test(msg)
        ? { ok: false, error: 'idempotency_conflict', detail: { reason: 'provider_payment_already_recorded' }, retryable: false }
        : null;
    },
    afterCommit: ({ env, executionCtx }) => pokeLive(env, executionCtx),
  };
}

export function createP5bPaymentCommandDefs(): AnyCommandDefinition[] {
  return [
    configurePaymentAccountCommand(),
    createPaymentLinkCommand(),
    cancelPaymentLinkCommand(),
    recoverPaymentLinkCommand(),
    processPaymentsNowCommand(),
    resolvePaymentReviewCommand(),
    applyUnmatchedPaymentCommand(),
  ];
}
