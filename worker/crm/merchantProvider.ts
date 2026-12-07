import type { Env } from '../auth';
import { sha256Hex } from '../password';

export type MerchantMode = 'test' | 'live';
const PROVIDER_DEADLINE_MS = 8000;

export function merchantMode(env: Env): MerchantMode | null {
  return env.CRM_MERCHANT_EVIDENCE_MODE === 'test' || env.CRM_MERCHANT_EVIDENCE_MODE === 'live'
    ? env.CRM_MERCHANT_EVIDENCE_MODE
    : null;
}

export function merchantHistoryStart(env: Env): number | null {
  const value = env.CRM_MERCHANT_EVIDENCE_FROM;
  if (!value || !/^20\d\d-\d\d-\d\d$/.test(value)) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return date.getTime() / 1000;
}

export async function merchantCredentials(env: Env) {
  const mode = merchantMode(env);
  const key = env.CRM_MERCHANT_EVIDENCE_KEYS;
  if (mode !== 'test' || !key || !/^rzp_test_[a-zA-Z0-9_-]{6,40}:[a-zA-Z0-9_-]{8,128}$/.test(key)) return null;
  // Collection responses carry no merchant ID. Pin the verified key identity.
  return { mode, key, fingerprint: await sha256Hex(key.split(':', 1)[0]) };
}

export async function fetchMerchantJson(url: URL, key: string): Promise<{ error: string | null; body?: unknown }> {
  try {
    const response = await fetch(url, {
      // The pinned Workers compatibility date supports manual redirects.
      // Every redirect is refused below before any second request.
      method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(PROVIDER_DEADLINE_MS),
      headers: { Authorization: `Basic ${btoa(key)}`, Accept: 'application/json' },
    });
    if (!response.ok) {
      await response.body?.cancel();
      const error = response.status >= 300 && response.status < 400 ? 'provider_redirect_rejected'
        : response.status === 401 || response.status === 403 ? 'provider_access_denied' : 'provider_unavailable';
      return { error };
    }
    const reader = response.body?.getReader();
    if (!reader) return { error: 'provider_page_invalid' };
    const decoder = new TextDecoder();
    let body = '';
    let bytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 256_000) {
          await reader.cancel();
          return { error: 'provider_page_too_large' };
        }
        body += decoder.decode(value, { stream: true });
      }
      body += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    try {
      return { error: null, body: JSON.parse(body) as unknown };
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return { error: 'provider_page_invalid' };
    }
  } catch {
    return { error: 'provider_unavailable' };
  }
}
