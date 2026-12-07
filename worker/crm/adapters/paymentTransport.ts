import type { PaymentAccountMode, PaymentProvider } from '../../../shared/crm/payments';
import { PROVIDER_LINK_ID_RE } from '../../../shared/crm/payments';
import type { Env } from '../../auth';
import { sha256Hex } from '../../password';
import { isLocalTestSimulatedMode } from './simulated';
import { assertAllowedEgressUrl, readSecretBinding } from './types';

/*
 * P5B provider-independent payment transport (crm-p5b-v1 §3). Two implementations:
 * - `simulated`: deterministic, no network, only under WORKSPACE_ENV=local-test.
 * - `razorpay`: Payment Links REST API, fail closed unless the explicit activation binding
 *   `CRM_PAYMENT_TRANSPORT` equals `razorpay-<mode>` (`razorpay-test` or `razorpay-live`) AND the credential binding
 *   holds a key of the matching mode. Nothing here is activated by default.
 * Every outcome distinguishes a DEFINITE refusal (nothing happened at the provider) from an UNKNOWN outcome (the
 * provider may have acted); callers must reconcile unknown outcomes and never blindly repeat them.
 */

export interface PaymentAccountRow {
  id: string;
  provider: PaymentProvider;
  label: string;
  mode: PaymentAccountMode;
  provider_account_id: string;
  key_secret_name: string | null;
  webhook_secret_name: string | null;
  previous_webhook_secret_name: string | null;
  allow_partial: number;
  simulated_behavior: string | null;
  rev: number;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export interface ProviderLink {
  id: string;
  referenceId: string;
  status: string;
  amountMinor: number;
  currency: string;
  shortUrl: string;
  orderId: string | null;
}

export interface CreateLinkRequest {
  referenceId: string;
  amountMinor: number;
  currency: string;
  acceptPartial: boolean;
  firstMinPartialMinor: number | null;
  expiresAt: number;
  description: string;
  notes: Record<string, string>;
}

export type TransportErrorClass = 'disabled' | 'rejected' | 'unavailable' | 'invalid_response' | 'unknown';

export type TransportOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; definite: boolean; errorClass: TransportErrorClass; detail: string };

export interface PaymentTransport {
  readonly kind: PaymentProvider;
  createLink(req: CreateLinkRequest): Promise<TransportOutcome<ProviderLink>>;
  /**
   * `hint` lets the stateless simulated provider echo the link it would have created; real providers ignore it and
   * return only what the provider holds.
   */
  findLinksByReference(referenceId: string, hint?: { amountMinor: number; currency: string }): Promise<TransportOutcome<ProviderLink[]>>;
  cancelLink(providerLinkId: string): Promise<TransportOutcome<ProviderLink>>;
}

export const RAZORPAY_API_HOST = 'api.razorpay.com';
const RAZORPAY_TIMEOUT_MS = 10_000;
const SHORT_URL_RE = /^https:\/\/(?:rzp\.io|rzp\.in)\/[A-Za-z0-9/_-]{1,120}$/;
const SIM_SHORT_URL_RE = /^https:\/\/pay\.simulated\.invalid\/[A-Za-z0-9_]{1,64}$/;

/** Whether this account may reach its provider in this runtime. Disabled accounts never can. */
export function paymentTransportAvailable(env: Env, account: Pick<PaymentAccountRow, 'provider' | 'mode' | 'key_secret_name'>): boolean {
  if (account.mode === 'disabled') return false;
  if (account.provider === 'simulated') return account.mode === 'simulated' && isLocalTestSimulatedMode(env);
  if (account.mode !== 'test' && account.mode !== 'live') return false;
  if ((env.CRM_PAYMENT_TRANSPORT ?? '').trim() !== `razorpay-${account.mode}`) return false;
  return parseRazorpayCredentials(readSecretBinding(env, account.key_secret_name), account.mode) !== null;
}

/** Credential binding format: `<key_id>:<key_secret>`; the key id prefix must match the account mode. */
export function parseRazorpayCredentials(
  raw: string | null,
  mode: 'test' | 'live',
): { keyId: string; keySecret: string } | null {
  if (!raw) return null;
  const i = raw.indexOf(':');
  if (i <= 0) return null;
  const keyId = raw.slice(0, i).trim();
  const keySecret = raw.slice(i + 1).trim();
  if (!keyId.startsWith(mode === 'live' ? 'rzp_live_' : 'rzp_test_') || keySecret.length < 8) return null;
  return { keyId, keySecret };
}

function disabled(detail: string): TransportOutcome<never> {
  return { ok: false, definite: true, errorClass: 'disabled', detail };
}

export function createPaymentTransport(
  env: Env,
  account: PaymentAccountRow,
  fetchImpl: typeof fetch = fetch,
): PaymentTransport {
  if (account.provider === 'simulated') return simulatedTransport(env, account);
  return razorpayTransport(env, account, fetchImpl);
}

/* ---------- Simulated (local-test only, deterministic, no network) ---------- */

async function simulatedLinkFor(referenceId: string, req?: Partial<CreateLinkRequest>): Promise<ProviderLink> {
  const h = (await sha256Hex(`sim-link:${referenceId}`)).slice(0, 16);
  const id = `plink_sim${h}`;
  return {
    id,
    referenceId,
    status: 'created',
    amountMinor: req?.amountMinor ?? 0,
    currency: req?.currency ?? 'INR',
    shortUrl: `https://pay.simulated.invalid/${id}`,
    orderId: `order_sim${h}`,
  };
}

function simulatedTransport(env: Env, account: PaymentAccountRow): PaymentTransport {
  const behavior = account.simulated_behavior ?? 'ok';
  const gate = (): TransportOutcome<never> | null =>
    paymentTransportAvailable(env, account) ? null : disabled('simulated provider requires local-test');
  return {
    kind: 'simulated',
    async createLink(req) {
      const g = gate();
      if (g) return g;
      if (behavior === 'reject') return { ok: false, definite: true, errorClass: 'rejected', detail: 'simulated_rejection' };
      if (behavior === 'unavailable') return { ok: false, definite: false, errorClass: 'unavailable', detail: 'simulated_503' };
      if (behavior === 'timeout_after_create' || behavior === 'timeout_before_create') {
        return { ok: false, definite: false, errorClass: 'unknown', detail: 'simulated_timeout' };
      }
      return { ok: true, value: await simulatedLinkFor(req.referenceId, req) };
    },
    async findLinksByReference(referenceId, hint) {
      const g = gate();
      if (g) return g;
      if (behavior === 'unavailable') return { ok: false, definite: false, errorClass: 'unavailable', detail: 'simulated_503' };
      // `timeout_before_create`: the earlier attempt never reached the provider, so nothing exists.
      if (behavior === 'timeout_before_create' || behavior === 'reject') return { ok: true, value: [] };
      return { ok: true, value: [await simulatedLinkFor(referenceId, hint)] };
    },
    async cancelLink(providerLinkId) {
      const g = gate();
      if (g) return g;
      if (behavior === 'cancel_refused') {
        return { ok: false, definite: true, errorClass: 'rejected', detail: 'simulated_cancel_refused_payment_exists' };
      }
      if (behavior === 'unavailable') return { ok: false, definite: false, errorClass: 'unavailable', detail: 'simulated_503' };
      return {
        ok: true,
        value: {
          id: providerLinkId,
          referenceId: '',
          status: 'cancelled',
          amountMinor: 0,
          currency: 'INR',
          shortUrl: `https://pay.simulated.invalid/${providerLinkId}`,
          orderId: null,
        },
      };
    },
  };
}

/* ---------- Razorpay Payment Links (fail closed) ---------- */

function parseProviderLink(raw: unknown): ProviderLink | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id : '';
  const shortUrl = typeof r.short_url === 'string' ? r.short_url : '';
  if (!PROVIDER_LINK_ID_RE.test(id)) return null;
  if (!SHORT_URL_RE.test(shortUrl) && !SIM_SHORT_URL_RE.test(shortUrl)) return null;
  if (typeof r.amount !== 'number' || !Number.isSafeInteger(r.amount)) return null;
  if (typeof r.currency !== 'string' || !/^[A-Z]{3}$/.test(r.currency)) return null;
  return {
    id,
    referenceId: typeof r.reference_id === 'string' ? r.reference_id : '',
    status: typeof r.status === 'string' ? r.status : 'unknown',
    amountMinor: r.amount,
    currency: r.currency,
    shortUrl,
    orderId: typeof r.order_id === 'string' ? r.order_id : null,
  };
}

function razorpayTransport(env: Env, account: PaymentAccountRow, fetchImpl: typeof fetch): PaymentTransport {
  const call = async (method: 'GET' | 'POST', path: string, body?: unknown): Promise<TransportOutcome<unknown>> => {
    if (!paymentTransportAvailable(env, account)) return disabled('razorpay transport not activated for this account');
    const creds = parseRazorpayCredentials(readSecretBinding(env, account.key_secret_name), account.mode as 'test' | 'live');
    if (!creds) return disabled('credentials missing or wrong mode');
    const url = assertAllowedEgressUrl(`https://${RAZORPAY_API_HOST}/v1${path}`, [RAZORPAY_API_HOST]);
    let res: Response;
    try {
      res = await fetchImpl(url.toString(), {
        method,
        headers: {
          Authorization: `Basic ${btoa(`${creds.keyId}:${creds.keySecret}`)}`,
          'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(RAZORPAY_TIMEOUT_MS),
      });
    } catch (err) {
      // Network failure or timeout: the provider may or may not have acted.
      return { ok: false, definite: false, errorClass: 'unknown', detail: err instanceof Error ? err.name : 'fetch_failed' };
    }
    // Workerd requires manual redirect handling on this compatibility date. A redirect leaves the operation outcome
    // unknown. Reconcile by reference without contacting the redirect destination.
    if (res.status >= 300 && res.status < 400) {
      return { ok: false, definite: false, errorClass: 'unknown', detail: `http_${res.status}` };
    }
    const data = (await res.json().catch(() => null)) as { error?: { reason?: string; description?: string } } | null;
    if (res.ok) return { ok: true, value: data };
    const description = String(data?.error?.description ?? '').slice(0, 200);
    if (res.status === 429 || res.status >= 500) {
      return { ok: false, definite: false, errorClass: 'unavailable', detail: `http_${res.status}` };
    }
    // A 4xx about the reference (duplicate) means an earlier attempt may have created the link: not definite.
    const definite = !/reference[_ ]id|duplicate|already/i.test(description);
    return { ok: false, definite, errorClass: 'rejected', detail: `http_${res.status}` };
  };

  return {
    kind: 'razorpay',
    async createLink(req) {
      const body: Record<string, unknown> = {
        amount: req.amountMinor,
        currency: req.currency,
        accept_partial: req.acceptPartial,
        reference_id: req.referenceId,
        description: req.description.slice(0, 2048),
        expire_by: Math.floor(req.expiresAt / 1000),
        // Nothing is sent to the payer by the provider; staff copy and share the link themselves.
        notify: { sms: false, email: false },
        reminder_enable: false,
        notes: req.notes,
      };
      if (req.acceptPartial && req.firstMinPartialMinor) body.first_min_partial_amount = req.firstMinPartialMinor;
      const out = await call('POST', '/payment_links', body);
      if (!out.ok) return out;
      const link = parseProviderLink(out.value);
      if (!link || link.referenceId !== req.referenceId || link.amountMinor !== req.amountMinor || link.currency !== req.currency) {
        return { ok: false, definite: false, errorClass: 'invalid_response', detail: 'unexpected_payment_link_response' };
      }
      return { ok: true, value: link };
    },
    async findLinksByReference(referenceId) {
      const out = await call('GET', `/payment_links?reference_id=${encodeURIComponent(referenceId)}`);
      if (!out.ok) return out;
      const list = (out.value as { payment_links?: unknown[] } | null)?.payment_links;
      if (!Array.isArray(list)) return { ok: false, definite: false, errorClass: 'invalid_response', detail: 'no_payment_links_array' };
      const links: ProviderLink[] = [];
      for (const item of list) {
        const l = parseProviderLink(item);
        if (!l) return { ok: false, definite: false, errorClass: 'invalid_response', detail: 'malformed_link' };
        if (l.referenceId === referenceId) links.push(l);
      }
      return { ok: true, value: links };
    },
    async cancelLink(providerLinkId) {
      if (!PROVIDER_LINK_ID_RE.test(providerLinkId)) return { ok: false, definite: true, errorClass: 'rejected', detail: 'bad_link_id' };
      const out = await call('POST', `/payment_links/${encodeURIComponent(providerLinkId)}/cancel`, {});
      if (!out.ok) return out;
      const link = parseProviderLink(out.value);
      if (!link || link.id !== providerLinkId) {
        return { ok: false, definite: false, errorClass: 'invalid_response', detail: 'unexpected_cancel_response' };
      }
      return { ok: true, value: link };
    },
  };
}
