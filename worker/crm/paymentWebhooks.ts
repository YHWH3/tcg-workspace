import { Hono } from 'hono';
import { normalizeProviderEvent } from '../../shared/crm/payments';
import type { Env } from '../auth';
import { D1BudgetExhausted, hasD1Budget } from '../d1budget';
import { boundedRequestBody } from '../forms';
import { sha256Hex } from '../password';
import { pokeLive } from '../sync';
import { isLocalTestSimulatedMode } from './adapters/simulated';
import { computeHmacSha256Hex, readSecretBinding, timingSafeEqualStr } from './adapters/types';
import type { PaymentAccountRow } from './adapters/paymentTransport';
import { loadAccount, newId, openReviewStmt, processPaymentEvent } from './payments';
import { isCrmEnabled } from './rules';

/*
 * POST /api/crm/payment-webhooks/:accountId — signature-verified provider events for CRM-native payments
 * (crm-p5b-v1 §5). Razorpay semantics (verified against the official webhook documentation, 2 Dec 2026):
 * - `X-Razorpay-Signature` is the lowercase hex HMAC-SHA256 of the exact raw body with the webhook secret; the body
 *   must not be parsed before verification. Retries of older events may be signed with the previous secret.
 * - `X-Razorpay-Event-Id` is unique per event; delivery is at-least-once and not ordered.
 * - Any non-2xx is retried with exponential backoff for 24 hours, after which the webhook is disabled. Therefore an
 *   event is answered 200 as soon as it is durably stored, even if applying it must wait for recovery.
 */

const MAX_PAYMENT_WEBHOOK_BYTES = 64 * 1024;
const EVENT_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

/** Whether this account may accept provider events in this runtime (same activation as its transport). */
export function paymentWebhookAccepted(env: Env, account: PaymentAccountRow): boolean {
  if (account.mode === 'disabled') return false;
  if (account.provider === 'simulated') return account.mode === 'simulated' && isLocalTestSimulatedMode(env);
  return (env.CRM_PAYMENT_TRANSPORT ?? '').trim() === `razorpay-${account.mode}`;
}

export async function verifyProviderSignature(raw: Uint8Array, header: string | null | undefined, secrets: string[]): Promise<boolean> {
  const provided = (header ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(provided)) return false;
  let ok = false;
  for (const secret of secrets) {
    // Evaluate every secret so timing does not reveal which one matched.
    const expected = await computeHmacSha256Hex(raw, secret);
    if (timingSafeEqualStr(provided, expected)) ok = true;
  }
  return ok;
}

export const crmPaymentWebhooksApi = new Hono<{ Bindings: Env }>();

crmPaymentWebhooksApi.post('/:accountId', async (c) => {
  const env = c.env;
  if (!isCrmEnabled(env)) return c.json({ error: 'not_found' }, 404);
  const accountId = c.req.param('accountId') ?? '';
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(accountId)) return c.json({ error: 'not_found' }, 404);
  try {
    const account = await loadAccount(env.DB, accountId);
    if (!account || !paymentWebhookAccepted(env, account)) return c.json({ error: 'not_found' }, 404);

    const secrets = [account.webhook_secret_name, account.previous_webhook_secret_name]
      .map((name) => readSecretBinding(env, name))
      .filter((s): s is string => Boolean(s));
    if (secrets.length === 0) return c.json({ error: 'webhook_unconfigured' }, 503);

    const raw = await boundedRequestBody(c.req.raw, MAX_PAYMENT_WEBHOOK_BYTES);
    if (raw === null) return c.json({ error: 'payload_too_large' }, 413);
    if (!(await verifyProviderSignature(raw, c.req.header('x-razorpay-signature'), secrets))) {
      return c.json({ error: 'invalid_signature' }, 401);
    }

    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
    } catch {
      return c.json({ error: 'invalid_json' }, 400);
    }
    const bodyHash = await sha256Hex(new TextDecoder().decode(raw));
    const facts = normalizeProviderEvent(body);
    // Account and environment ownership: the signed body must name this account's provider merchant account.
    // A correctly signed but unusable body is answered 200 (a non-2xx would make the provider retry for 24 hours and
    // then disable the webhook for every event); it is never stored as an event, only surfaced for review.
    if (!facts || facts.accountId !== account.provider_account_id) {
      await env.DB.batch([
        openReviewStmt(
          env.DB,
          {
            kind: 'payment_identity_conflict',
            dedupeKey: `unusable_event:${account.id}:${bodyHash.slice(0, 24)}`,
            accountId: account.id,
            detail: { reason: facts ? 'account_mismatch' : 'invalid_event' },
          },
          Date.now(),
        ),
      ]);
      return c.json({ ok: false, accepted: false, error: facts ? 'account_mismatch' : 'invalid_event' }, 200);
    }

    const headerId = c.req.header('x-razorpay-event-id') ?? '';
    const eventKey = EVENT_ID_RE.test(headerId) ? headerId : `sha256:${bodyHash}`;
    const now = Date.now();
    const eventId = newId('pev_');
    const inserted = await env.DB
      .prepare(
        `INSERT OR IGNORE INTO crm_payment_events
           (id, account_id, event_key, body_sha256, event_type, provider_created_at, facts_json, state, attempts, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'received', 0, ?)`,
      )
      .bind(eventId, account.id, eventKey, bodyHash, facts.event, facts.createdAt, JSON.stringify(facts), now)
      .run();

    if (!inserted.meta.changes) {
      const existing = await env.DB
        .prepare(`SELECT id, body_sha256, state FROM crm_payment_events WHERE account_id = ? AND event_key = ?`)
        .bind(account.id, eventKey)
        .first<{ id: string; body_sha256: string; state: string }>();
      if (existing && existing.body_sha256 !== bodyHash) {
        await env.DB.batch([
          openReviewStmt(
            env.DB,
            {
              kind: 'conflicting_event',
              dedupeKey: `conflicting_event:${account.id}:${eventKey}:${bodyHash.slice(0, 16)}`,
              accountId: account.id,
              detail: { eventType: facts.event, firstEventId: existing.id },
            },
            now,
          ),
        ]);
        return c.json({ ok: true, duplicate: true, conflicting: true }, 200);
      }
      if (existing?.state === 'received' && hasD1Budget(env.DB, 16)) {
        await processPaymentEvent(env, existing.id, now).catch(() => null);
      }
      return c.json({ ok: true, duplicate: true }, 200);
    }

    // Stored: from here the provider is always answered 200; processing failures are retried by recovery.
    let outcome: string = 'stored';
    if (hasD1Budget(env.DB, 16)) {
      try {
        const res = await processPaymentEvent(env, eventId, now);
        outcome = res?.outcome ?? 'stored';
      } catch (err) {
        if (err instanceof D1BudgetExhausted) outcome = 'stored';
        else outcome = 'retry';
      }
    }
    try {
      pokeLive(env, c.executionCtx);
    } catch {
      /* live refresh is best effort; the event is stored */
    }
    return c.json({ ok: true, outcome: outcome.slice(0, 40) }, 200);
  } catch (err) {
    // Nothing stored yet (or storage failed): a retryable failure lets the provider redeliver.
    if (err instanceof D1BudgetExhausted) return c.json({ error: 'processing_budget', retryable: true }, 503);
    return c.json({ error: 'ingest_failed', retryable: true }, 500);
  }
});
