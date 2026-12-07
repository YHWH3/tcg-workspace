import { Hono } from 'hono';
import type { MerchantWebhookStatus } from '../../shared/crm/merchantEvidence';
import type { Env } from '../auth';
import { boundedRequestBody } from '../forms';
import { sha256Hex } from '../password';
import { merchantMode, type MerchantMode } from './merchantProvider';
import { verifyProviderSignature } from './paymentWebhooks';
import { isCrmEnabled } from './rules';

/*
 * POST /api/crm/merchant-webhooks/:mode — dedicated, observation-only Razorpay merchant webhook receiver.
 *
 * Security & authority invariants:
 * - Independent of CRM_PAYMENT_TRANSPORT (native live payments stay disabled) and Rebirth webhooks.
 * - Requires only a dedicated HMAC-SHA256 webhook signing secret (never a payment-capable API key).
 * - Verifies X-Razorpay-Signature against raw bytes before JSON parsing (supports dual-secret rotation).
 * - Pins both runtime mode (CRM_MERCHANT_EVIDENCE_MODE === :mode) and merchant account_id.
 * - Deduplicates durably by X-Razorpay-Event-Id (or body SHA-256 fallback) in crm_merchant_webhook_events.
 * - Preserves monotonic state on out-of-order deliveries (observed_at >= existing, never downgrades
 *   payment_captured 1 -> 0, never shrinks payment_refunded_minor, never replaces known currency with XXX).
 * - Strips all customer PII (email, contact, card, vpa, notes, customer_details) and stores zero raw payloads.
 * - Never writes to crm_ledger_entries, never creates bookings/allocations, and never claims bank receipt.
 */

const MAX_WEBHOOK_BYTES = 128 * 1024;
const EVENT_ID_RE = /^[A-Za-z0-9_-]{6,80}$/;
const ACCOUNT_ID_RE = /^acc_[A-Za-z0-9]{4,40}$/;
const PAYMENT_ID_RE = /^pay_[A-Za-z0-9]{1,80}$/;
const REFUND_ID_RE = /^rfnd_[A-Za-z0-9]{1,80}$/;
const SETTLEMENT_ID_RE = /^setl_[A-Za-z0-9]{1,80}$/;
const DISPUTE_ID_RE = /^disp_[A-Za-z0-9]{1,80}$/;
const LINK_ID_RE = /^plink_[A-Za-z0-9]{1,80}$/;
const ORDER_ID_RE = /^order_[A-Za-z0-9]{1,80}$/;
const REF_RE = /^[A-Za-z0-9_-]{1,80}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
const STATUS_RE = /^[a-z_]{1,40}$/;

const PAYMENT_EVENTS = new Set(['payment.authorized', 'payment.captured', 'payment.failed']);
const REFUND_EVENTS = new Set(['refund.created', 'refund.processed', 'refund.failed', 'refund.speed_changed']);
const SETTLEMENT_EVENTS = new Set(['settlement.processed']);
const DISPUTE_EVENTS = new Set([
  'payment.dispute.created',
  'payment.dispute.won',
  'payment.dispute.lost',
  'payment.dispute.closed',
  'payment.dispute.under_review',
  'payment.dispute.action_required',
]);
const PAYMENT_LINK_EVENTS = new Set([
  'payment_link.paid',
  'payment_link.partially_paid',
  'payment_link.expired',
  'payment_link.cancelled',
]);

export const MERCHANT_WEBHOOK_LIMITATIONS = [
  'Webhooks observe push events only from subscription activation onward and do not backfill prior history.',
  'Razorpay webhooks do not supply Settlement Recon line-item mappings or Payment Page item metadata; use protected Dashboard CSV exports for historical backfill, missed deliveries, Settlement Recon, and Payment Page attribution.',
  'Settlement webhooks are gateway transfer notices only; confirm actual bank receipts against Canara Bank statements.',
];

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function safeInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
}

function safeEpochMs(v: unknown, fallbackMs: number): number {
  const n = safeInt(v);
  if (n === null) return fallbackMs;
  if (n <= 9_999_999_999) return n * 1000;
  if (n <= 8_640_000_000_000_000) return n;
  return fallbackMs;
}

function safeCurrency(v: unknown): string {
  if (typeof v !== 'string') return 'XXX';
  const upper = v.trim().toUpperCase();
  return CURRENCY_RE.test(upper) ? upper : 'XXX';
}

function safeStatus(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const lower = v.trim().toLowerCase();
  return STATUS_RE.test(lower) ? lower : null;
}

function safeRef(v: unknown, re = REF_RE): string | null {
  if (typeof v !== 'string') return null;
  const trimmed = v.trim();
  return re.test(trimmed) ? trimmed : null;
}

export interface NormalizedMerchantWebhook {
  eventName: string;
  accountId: string;
  eventCreatedAtMs: number;
  entityKind: 'payment' | 'refund' | 'settlement' | 'dispute' | 'payment_link' | 'other';
  entityId: string | null;
  observations: {
    kind: 'payment' | 'refund' | 'settlement' | 'dispute';
    id: string;
    paymentId: string | null;
    status: string | null;
    currency: string;
    amountMinor: number;
    paymentCaptured: number | null;
    paymentRefundedMinor: number | null;
    feeMinor: number | null;
    taxMinor: number | null;
    feeCurrency: string | null;
    baseAmountMinor: number | null;
    baseCurrency: string | null;
    reference: string | null;
    createdAt: number;
    observedAt: number;
  }[];
  paymentLink: {
    id: string;
    status: string;
    currency: string;
    amountMinor: number;
    amountPaidMinor: number;
    acceptPartial: number;
    firstMinPartialMinor: number | null;
    orderId: string | null;
    paymentIds: string[];
    createdAt: number;
    expiresAt: number | null;
    observedAt: number;
  } | null;
  paymentLinkAssociation: { paymentId: string; linkId: string } | null;
}

function extractPaymentObservation(entity: Record<string, unknown> | null, observedAt: number) {
  if (!entity) return null;
  const id = safeRef(entity.id, PAYMENT_ID_RE);
  const amountMinor = safeInt(entity.amount);
  if (!id || amountMinor === null) return null;
  const currency = safeCurrency(entity.currency);
  const status = safeStatus(entity.status);
  const captured = typeof entity.captured === 'boolean' ? (entity.captured ? 1 : 0) : (status === 'captured' ? 1 : null);
  const refundedMinor = safeInt(entity.amount_refunded);
  const feeMinor = safeInt(entity.fee);
  const taxMinor = safeInt(entity.tax);
  const baseAmountMinor = safeInt(entity.base_amount);
  const baseCurrency = typeof entity.base_currency === 'string' && CURRENCY_RE.test(entity.base_currency.toUpperCase())
    ? entity.base_currency.toUpperCase()
    : null;
  const feeCurrency = feeMinor === null && taxMinor === null
    ? null
    : (baseCurrency ?? (currency === 'INR' ? 'INR' : null));
  const reference = safeRef(entity.order_id, ORDER_ID_RE);
  const createdAt = safeEpochMs(entity.created_at, observedAt);
  return {
    kind: 'payment' as const,
    id,
    paymentId: id,
    status,
    currency,
    amountMinor,
    paymentCaptured: captured,
    paymentRefundedMinor: refundedMinor,
    feeMinor,
    taxMinor,
    feeCurrency,
    baseAmountMinor,
    baseCurrency,
    reference,
    createdAt,
    observedAt,
  };
}

/** Pure, strictly PII-stripping Razorpay merchant webhook payload normalizer. */
export function normalizeMerchantWebhookPayload(rawBody: unknown, fallbackNowMs: number): NormalizedMerchantWebhook | null {
  const root = asRecord(rawBody);
  if (!root || root.entity !== 'event') return null;
  const eventName = typeof root.event === 'string' ? root.event.trim().slice(0, 80) : '';
  const accountId = safeRef(root.account_id, ACCOUNT_ID_RE);
  if (!eventName || !accountId) return null;

  const eventCreatedAtMs = safeEpochMs(root.created_at, fallbackNowMs);
  const payload = asRecord(root.payload);
  const paymentEntity = asRecord(asRecord(payload?.payment)?.entity);
  const refundEntity = asRecord(asRecord(payload?.refund)?.entity);
  const settlementEntity = asRecord(asRecord(payload?.settlement)?.entity);
  const disputeEntity = asRecord(asRecord(payload?.dispute)?.entity);
  const linkEntity = asRecord(asRecord(payload?.payment_link)?.entity);

  const observations: NormalizedMerchantWebhook['observations'] = [];
  let paymentLink: NormalizedMerchantWebhook['paymentLink'] = null;
  let paymentLinkAssociation: NormalizedMerchantWebhook['paymentLinkAssociation'] = null;

  if (PAYMENT_EVENTS.has(eventName)) {
    const obs = extractPaymentObservation(paymentEntity, eventCreatedAtMs);
    if (!obs) return null;
    observations.push(obs);
    return {
      eventName,
      accountId,
      eventCreatedAtMs,
      entityKind: 'payment',
      entityId: obs.id,
      observations,
      paymentLink: null,
      paymentLinkAssociation: null,
    };
  }

  if (REFUND_EVENTS.has(eventName)) {
    const id = safeRef(refundEntity?.id, REFUND_ID_RE);
    const amountMinor = safeInt(refundEntity?.amount);
    if (!id || amountMinor === null) return null;
    const paymentId = safeRef(refundEntity?.payment_id, PAYMENT_ID_RE) ?? safeRef(paymentEntity?.id, PAYMENT_ID_RE);
    const currency = safeCurrency(refundEntity?.currency ?? paymentEntity?.currency);
    const status = safeStatus(refundEntity?.status) ?? (eventName === 'refund.processed' ? 'processed' : eventName === 'refund.failed' ? 'failed' : 'pending');
    const createdAt = safeEpochMs(refundEntity?.created_at, eventCreatedAtMs);
    observations.push({
      kind: 'refund',
      id,
      paymentId,
      status,
      currency,
      amountMinor,
      paymentCaptured: null,
      paymentRefundedMinor: null,
      feeMinor: null,
      taxMinor: null,
      feeCurrency: null,
      baseAmountMinor: null,
      baseCurrency: null,
      reference: safeRef(refundEntity?.receipt),
      createdAt,
      observedAt: eventCreatedAtMs,
    });
    const payObs = extractPaymentObservation(paymentEntity, eventCreatedAtMs);
    if (payObs) observations.push(payObs);
    return {
      eventName,
      accountId,
      eventCreatedAtMs,
      entityKind: 'refund',
      entityId: id,
      observations,
      paymentLink: null,
      paymentLinkAssociation: null,
    };
  }

  if (SETTLEMENT_EVENTS.has(eventName)) {
    const id = safeRef(settlementEntity?.id, SETTLEMENT_ID_RE);
    const amountMinor = safeInt(settlementEntity?.amount);
    if (!id || amountMinor === null) return null;
    const currency = safeCurrency(settlementEntity?.currency);
    const feeMinor = safeInt(settlementEntity?.fees ?? settlementEntity?.fee);
    const taxMinor = safeInt(settlementEntity?.tax);
    const status = safeStatus(settlementEntity?.status) ?? 'processed';
    const reference = safeRef(settlementEntity?.utr);
    const createdAt = safeEpochMs(settlementEntity?.created_at, eventCreatedAtMs);
    observations.push({
      kind: 'settlement',
      id,
      paymentId: null,
      status,
      currency,
      amountMinor,
      paymentCaptured: null,
      paymentRefundedMinor: null,
      feeMinor,
      taxMinor,
      feeCurrency: feeMinor === null && taxMinor === null ? null : (currency === 'INR' ? 'INR' : null),
      baseAmountMinor: null,
      baseCurrency: null,
      reference,
      createdAt,
      observedAt: eventCreatedAtMs,
    });
    return {
      eventName,
      accountId,
      eventCreatedAtMs,
      entityKind: 'settlement',
      entityId: id,
      observations,
      paymentLink: null,
      paymentLinkAssociation: null,
    };
  }

  if (DISPUTE_EVENTS.has(eventName)) {
    const id = safeRef(disputeEntity?.id, DISPUTE_ID_RE);
    const amountMinor = safeInt(disputeEntity?.amount);
    if (!id || amountMinor === null) return null;
    const paymentId = safeRef(disputeEntity?.payment_id, PAYMENT_ID_RE) ?? safeRef(paymentEntity?.id, PAYMENT_ID_RE);
    const currency = safeCurrency(disputeEntity?.currency ?? paymentEntity?.currency);
    const status = safeStatus(disputeEntity?.status) ?? eventName.replace('payment.dispute.', '');
    const createdAt = safeEpochMs(disputeEntity?.created_at, eventCreatedAtMs);
    observations.push({
      kind: 'dispute',
      id,
      paymentId,
      status,
      currency,
      amountMinor,
      paymentCaptured: null,
      paymentRefundedMinor: null,
      feeMinor: null,
      taxMinor: null,
      feeCurrency: null,
      baseAmountMinor: null,
      baseCurrency: null,
      reference: null,
      createdAt,
      observedAt: eventCreatedAtMs,
    });
    const payObs = extractPaymentObservation(paymentEntity, eventCreatedAtMs);
    if (payObs) observations.push(payObs);
    return {
      eventName,
      accountId,
      eventCreatedAtMs,
      entityKind: 'dispute',
      entityId: id,
      observations,
      paymentLink: null,
      paymentLinkAssociation: null,
    };
  }

  if (PAYMENT_LINK_EVENTS.has(eventName)) {
    const id = safeRef(linkEntity?.id, LINK_ID_RE);
    const amountMinor = safeInt(linkEntity?.amount);
    if (!id || amountMinor === null) return null;
    const currency = safeCurrency(linkEntity?.currency);
    const status = safeStatus(linkEntity?.status) ?? eventName.replace('payment_link.', '');
    const amountPaidMinor = safeInt(linkEntity?.amount_paid) ?? 0;
    const acceptPartial = linkEntity?.accept_partial === true ? 1 : 0;
    const firstMinPartialMinor = safeInt(linkEntity?.first_min_partial_amount);
    const orderId = safeRef(linkEntity?.order_id, ORDER_ID_RE) ?? safeRef(paymentEntity?.order_id, ORDER_ID_RE);
    const createdAt = safeEpochMs(linkEntity?.created_at, eventCreatedAtMs);
    const expiresAt = linkEntity?.expire_by ? safeEpochMs(linkEntity.expire_by, eventCreatedAtMs) : null;
    const payObs = extractPaymentObservation(paymentEntity, eventCreatedAtMs);
    const paymentIds: string[] = [];
    if (payObs) {
      observations.push(payObs);
      paymentIds.push(payObs.id);
      paymentLinkAssociation = { paymentId: payObs.id, linkId: id };
    }
    paymentLink = {
      id,
      status,
      currency,
      amountMinor,
      amountPaidMinor,
      acceptPartial,
      firstMinPartialMinor,
      orderId,
      paymentIds,
      createdAt,
      expiresAt,
      observedAt: eventCreatedAtMs,
    };
    return {
      eventName,
      accountId,
      eventCreatedAtMs,
      entityKind: 'payment_link',
      entityId: id,
      observations,
      paymentLink,
      paymentLinkAssociation,
    };
  }

  return {
    eventName,
    accountId,
    eventCreatedAtMs,
    entityKind: 'other',
    entityId: null,
    observations: [],
    paymentLink: null,
    paymentLinkAssociation: null,
  };
}

export function merchantWebhookConfigured(env: Env, mode: MerchantMode): {
  configured: boolean;
  accountId: string | null;
  secrets: string[];
} {
  const activeMode = merchantMode(env);
  const accountIdRaw = (env.CRM_MERCHANT_WEBHOOK_ACCOUNT_ID ?? '').trim();
  const accountId = ACCOUNT_ID_RE.test(accountIdRaw) ? accountIdRaw : null;
  const secrets = [env.CRM_MERCHANT_WEBHOOK_SECRET, env.CRM_MERCHANT_WEBHOOK_PREVIOUS_SECRET]
    .map((s) => (s ?? '').trim())
    .filter((s) => s.length >= 16);
  return {
    configured: activeMode === mode && accountId !== null && secrets.length > 0,
    accountId,
    secrets,
  };
}

export async function readMerchantWebhookStatus(env: Env, mode: MerchantMode): Promise<MerchantWebhookStatus> {
  const cfg = merchantWebhookConfigured(env, mode);
  let row: {
    account_id: string;
    enabled_since: number;
    last_received_at: number | null;
    last_applied_at: number | null;
    last_event_name: string | null;
    applied_count: number;
    duplicate_count: number;
    ignored_count: number;
    mismatch_count: number;
    conflict_count?: number;
  } | null = null;
  try {
    row = await env.DB.prepare(
      `SELECT account_id, enabled_since, last_received_at, last_applied_at, last_event_name,
        applied_count, duplicate_count, ignored_count, mismatch_count, conflict_count
       FROM crm_merchant_webhook_state WHERE mode = ?`,
    ).bind(mode).first();
  } catch {
    row = null;
  }
  return {
    configured: cfg.configured,
    accountId: cfg.accountId ?? row?.account_id ?? null,
    enabledSince: row?.enabled_since ?? null,
    lastReceivedAt: row?.last_received_at ?? null,
    lastAppliedAt: row?.last_applied_at ?? null,
    lastEventName: row?.last_event_name ?? null,
    appliedCount: Number(row?.applied_count ?? 0),
    duplicateCount: Number(row?.duplicate_count ?? 0),
    ignoredCount: Number(row?.ignored_count ?? 0),
    mismatchCount: Number(row?.mismatch_count ?? 0),
    conflictCount: Number(row?.conflict_count ?? 0),
    limitations: MERCHANT_WEBHOOK_LIMITATIONS,
  };
}

export const crmMerchantWebhooksApi = new Hono<{ Bindings: Env }>();

crmMerchantWebhooksApi.post('/:mode', async (c) => {
  const env = c.env;
  if (!isCrmEnabled(env)) return c.json({ error: 'not_found' }, 404);
  const modeParam = c.req.param('mode');
  if (modeParam !== 'live' && modeParam !== 'test') return c.json({ error: 'not_found' }, 404);
  const mode: MerchantMode = modeParam;
  const activeMode = merchantMode(env);
  if (activeMode !== mode) return c.json({ error: 'not_found' }, 404);

  const cfg = merchantWebhookConfigured(env, mode);
  if (!cfg.configured || !cfg.accountId) return c.json({ error: 'webhook_unconfigured' }, 503);

  const raw = await boundedRequestBody(c.req.raw, MAX_WEBHOOK_BYTES);
  if (raw === null) return c.json({ error: 'payload_too_large' }, 413);
  if (!(await verifyProviderSignature(raw, c.req.header('x-razorpay-signature'), cfg.secrets))) {
    return c.json({ error: 'invalid_signature' }, 401);
  }

  let bodyText: string;
  let parsedJson: unknown;
  try {
    bodyText = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    parsedJson = JSON.parse(bodyText);
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }

  const now = Date.now();
  const bodyHash = await sha256Hex(bodyText);
  const headerEventId = (c.req.header('x-razorpay-event-id') ?? '').trim();
  const eventKey = EVENT_ID_RE.test(headerEventId) ? headerEventId : `sha256:${bodyHash}`;
  const normalized = normalizeMerchantWebhookPayload(parsedJson, now);

  if (!normalized) {
    // Acknowledge signed malformed payload with 200 so Razorpay does not disable the webhook after 24h retries.
    await env.DB.batch([
      env.DB.prepare(
        `INSERT OR IGNORE INTO crm_merchant_webhook_events
          (mode, event_key, event_name, account_id, entity_kind, entity_id, event_created_at, received_at, status)
         VALUES (?, ?, 'malformed', ?, NULL, NULL, ?, ?, 'malformed')`,
      ).bind(mode, eventKey, cfg.accountId, now, now),
      env.DB.prepare(
        `INSERT INTO crm_merchant_webhook_state
          (mode, account_id, enabled_since, last_received_at, last_event_name, ignored_count)
         VALUES (?, ?, ?, ?, 'malformed', 1)
         ON CONFLICT(mode) DO UPDATE SET
           last_received_at = excluded.last_received_at,
           last_event_name = excluded.last_event_name,
           ignored_count = ignored_count + 1`,
      ).bind(mode, cfg.accountId, now, now),
    ]);
    return c.json({ ok: false, accepted: false, error: 'malformed_event' }, 200);
  }

  if (normalized.accountId !== cfg.accountId) {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT OR IGNORE INTO crm_merchant_webhook_events
          (mode, event_key, event_name, account_id, entity_kind, entity_id, event_created_at, received_at, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'account_mismatch')`,
      ).bind(mode, eventKey, normalized.eventName, normalized.accountId, normalized.entityKind, normalized.entityId, normalized.eventCreatedAtMs, now),
      env.DB.prepare(
        `INSERT INTO crm_merchant_webhook_state
          (mode, account_id, enabled_since, last_received_at, last_event_name, mismatch_count)
         VALUES (?, ?, ?, ?, ?, 1)
         ON CONFLICT(mode) DO UPDATE SET
           last_received_at = excluded.last_received_at,
           last_event_name = excluded.last_event_name,
           mismatch_count = mismatch_count + 1`,
      ).bind(mode, cfg.accountId, now, now, normalized.eventName),
    ]);
    return c.json({ ok: false, accepted: false, error: 'account_mismatch' }, 200);
  }

  const outcomeStatus = normalized.entityKind === 'other' ? 'ignored' : 'applied';
  const attemptId = crypto.randomUUID();
  const stmts: D1PreparedStatement[] = [
    // Statement 0: atomically claim (mode, event_key) in the SAME transaction as every observation write.
    // If any observation statement fails, D1 rolls back the entire batch so retries re-process cleanly.
    env.DB.prepare(
      `INSERT OR IGNORE INTO crm_merchant_webhook_events
        (mode, event_key, event_name, account_id, entity_kind, entity_id, event_created_at, received_at, status, body_hash, attempt_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      mode,
      eventKey,
      normalized.eventName,
      normalized.accountId,
      normalized.entityKind,
      normalized.entityId,
      normalized.eventCreatedAtMs,
      now,
      outcomeStatus,
      bodyHash,
      attemptId,
    ),
  ];

  for (const obs of normalized.observations) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO crm_merchant_evidence (
          mode, kind, id, payment_id, status, currency, amount_minor, payment_captured, payment_refunded_minor,
          fee_minor, tax_minor, fee_currency, base_amount_minor, base_currency, reference, created_at, observed_at
        )
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE EXISTS (
          SELECT 1 FROM crm_merchant_webhook_events
          WHERE mode = ? AND event_key = ? AND attempt_id = ?
        )
        ON CONFLICT(mode, kind, id) DO UPDATE SET
          payment_id = COALESCE(excluded.payment_id, payment_id),
          status = CASE
            WHEN excluded.observed_at >= crm_merchant_evidence.observed_at THEN COALESCE(excluded.status, status)
            ELSE status
          END,
          currency = CASE WHEN excluded.currency = 'XXX' THEN currency ELSE excluded.currency END,
          amount_minor = CASE
            WHEN excluded.observed_at >= crm_merchant_evidence.observed_at THEN excluded.amount_minor
            ELSE amount_minor
          END,
          payment_captured = CASE
            WHEN crm_merchant_evidence.payment_captured = 1 OR excluded.payment_captured = 1 THEN 1
            ELSE COALESCE(excluded.payment_captured, crm_merchant_evidence.payment_captured)
          END,
          payment_refunded_minor = CASE
            WHEN crm_merchant_evidence.payment_refunded_minor IS NULL THEN excluded.payment_refunded_minor
            WHEN excluded.payment_refunded_minor IS NULL THEN crm_merchant_evidence.payment_refunded_minor
            ELSE MAX(crm_merchant_evidence.payment_refunded_minor, excluded.payment_refunded_minor)
          END,
          fee_minor = CASE
            WHEN excluded.observed_at >= crm_merchant_evidence.observed_at THEN COALESCE(excluded.fee_minor, fee_minor)
            ELSE COALESCE(fee_minor, excluded.fee_minor)
          END,
          tax_minor = CASE
            WHEN excluded.observed_at >= crm_merchant_evidence.observed_at THEN COALESCE(excluded.tax_minor, tax_minor)
            ELSE COALESCE(tax_minor, excluded.tax_minor)
          END,
          fee_currency = CASE
            WHEN excluded.observed_at >= crm_merchant_evidence.observed_at THEN COALESCE(excluded.fee_currency, fee_currency)
            ELSE COALESCE(fee_currency, excluded.fee_currency)
          END,
          base_amount_minor = CASE
            WHEN excluded.observed_at >= crm_merchant_evidence.observed_at THEN COALESCE(excluded.base_amount_minor, base_amount_minor)
            ELSE COALESCE(base_amount_minor, excluded.base_amount_minor)
          END,
          base_currency = CASE
            WHEN excluded.observed_at >= crm_merchant_evidence.observed_at THEN COALESCE(excluded.base_currency, base_currency)
            ELSE COALESCE(base_currency, excluded.base_currency)
          END,
          reference = COALESCE(excluded.reference, reference),
          observed_at = MAX(crm_merchant_evidence.observed_at, excluded.observed_at)`,
      ).bind(
        mode,
        obs.kind,
        obs.id,
        obs.paymentId,
        obs.status,
        obs.currency,
        obs.amountMinor,
        obs.paymentCaptured,
        obs.paymentRefundedMinor,
        obs.feeMinor,
        obs.taxMinor,
        obs.feeCurrency,
        obs.baseAmountMinor,
        obs.baseCurrency,
        obs.reference,
        obs.createdAt,
        obs.observedAt,
        mode,
        eventKey,
        attemptId,
      ),
    );
  }

  if (normalized.paymentLink) {
    const l = normalized.paymentLink;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO crm_merchant_payment_links (
          mode, id, status, currency, amount_minor, amount_paid_minor, accept_partial,
          first_min_partial_minor, native_reference, order_id, payment_ids, created_at, expires_at, observed_at
        )
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?
        WHERE EXISTS (
          SELECT 1 FROM crm_merchant_webhook_events
          WHERE mode = ? AND event_key = ? AND attempt_id = ?
        )
        ON CONFLICT(mode, id) DO UPDATE SET
          status = CASE WHEN excluded.observed_at >= crm_merchant_payment_links.observed_at THEN excluded.status ELSE status END,
          amount_paid_minor = MAX(crm_merchant_payment_links.amount_paid_minor, excluded.amount_paid_minor),
          order_id = COALESCE(excluded.order_id, order_id),
          expires_at = COALESCE(excluded.expires_at, expires_at),
          observed_at = MAX(crm_merchant_payment_links.observed_at, excluded.observed_at)`,
      ).bind(
        mode,
        l.id,
        l.status,
        l.currency,
        l.amountMinor,
        l.amountPaidMinor,
        l.acceptPartial,
        l.firstMinPartialMinor,
        l.orderId,
        JSON.stringify(l.paymentIds),
        l.createdAt,
        l.expiresAt,
        l.observedAt,
        mode,
        eventKey,
        attemptId,
      ),
    );
  }

  if (normalized.paymentLinkAssociation) {
    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO crm_merchant_payment_link_associations (mode, payment_id, link_id)
         SELECT ?, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM crm_merchant_webhook_events
           WHERE mode = ? AND event_key = ? AND attempt_id = ?
         )`,
      ).bind(
        mode,
        normalized.paymentLinkAssociation.paymentId,
        normalized.paymentLinkAssociation.linkId,
        mode,
        eventKey,
        attemptId,
      ),
    );
  }

  if (outcomeStatus === 'applied') {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO crm_merchant_webhook_state
          (mode, account_id, enabled_since, last_received_at, last_applied_at, last_event_name, applied_count)
         SELECT ?, ?, ?, ?, ?, ?, 1
         WHERE EXISTS (
           SELECT 1 FROM crm_merchant_webhook_events
           WHERE mode = ? AND event_key = ? AND attempt_id = ?
         )
         ON CONFLICT(mode) DO UPDATE SET
           account_id = excluded.account_id,
           last_received_at = excluded.last_received_at,
           last_applied_at = excluded.last_applied_at,
           last_event_name = excluded.last_event_name,
           applied_count = applied_count + 1`,
      ).bind(mode, cfg.accountId, now, now, now, normalized.eventName, mode, eventKey, attemptId),
    );
  } else {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO crm_merchant_webhook_state
          (mode, account_id, enabled_since, last_received_at, last_event_name, ignored_count)
         SELECT ?, ?, ?, ?, ?, 1
         WHERE EXISTS (
           SELECT 1 FROM crm_merchant_webhook_events
           WHERE mode = ? AND event_key = ? AND attempt_id = ?
         )
         ON CONFLICT(mode) DO UPDATE SET
           last_received_at = excluded.last_received_at,
           last_event_name = excluded.last_event_name,
           ignored_count = ignored_count + 1`,
      ).bind(mode, cfg.accountId, now, now, normalized.eventName, mode, eventKey, attemptId),
    );
  }

  const batchResults = await env.DB.batch(stmts);
  const claimed = (batchResults[0]?.meta?.changes ?? 0) > 0;
  if (!claimed) {
    const existing = await env.DB.prepare(
      `SELECT body_hash FROM crm_merchant_webhook_events WHERE mode = ? AND event_key = ?`,
    ).bind(mode, eventKey).first<{ body_hash: string | null }>();
    if (existing?.body_hash && existing.body_hash !== bodyHash) {
      await env.DB.batch([
        env.DB.prepare(
          `INSERT OR IGNORE INTO crm_merchant_webhook_conflicts
            (mode, event_key, existing_hash, conflicting_hash, event_name, received_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).bind(mode, eventKey, existing.body_hash, bodyHash, normalized.eventName, now),
        env.DB.prepare(
          `INSERT INTO crm_merchant_webhook_state
            (mode, account_id, enabled_since, last_received_at, conflict_count)
           VALUES (?, ?, ?, ?, 1)
           ON CONFLICT(mode) DO UPDATE SET
             last_received_at = excluded.last_received_at,
             conflict_count = conflict_count + 1`,
        ).bind(mode, cfg.accountId, now, now),
      ]);
      return c.json({ ok: false, accepted: false, error: 'conflicting_event_id', eventKey }, 200);
    }
    await env.DB.prepare(
      `INSERT INTO crm_merchant_webhook_state
        (mode, account_id, enabled_since, last_received_at, duplicate_count)
       VALUES (?, ?, ?, ?, 1)
       ON CONFLICT(mode) DO UPDATE SET
         last_received_at = excluded.last_received_at,
         duplicate_count = duplicate_count + 1`,
    ).bind(mode, cfg.accountId, now, now).run();
    return c.json({ ok: true, duplicate: true, eventKey }, 200);
  }

  return c.json({ ok: true, status: outcomeStatus, eventKey, observed: normalized.observations.length }, 200);
});
