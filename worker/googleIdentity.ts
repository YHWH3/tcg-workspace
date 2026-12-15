import type { Env } from './auth';

/**
 * Google sign-in: configuration and ID-token verification (no I/O besides the
 * public signing keys). Off unless a client id is configured.
 *
 * GOOGLE_CLIENT_ID is public and switches Google sign-in on. Who may sign in
 * is decided per attempt by `matchGoogleAccount` (googleAccess.ts): the account
 * emails set in Admin Center, plus the optional legacy GOOGLE_SIGNIN_ACCOUNTS
 * secret (`email=username` pairs, kept so existing sign-ins keep working). An
 * unapproved Google account is refused: Google sign-in never creates an
 * account, role, seat or membership.
 */
const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const CLOCK_SKEW_S = 60;

export interface GoogleConfig { clientId: string; accounts: Map<string, string> }

export function googleConfig(env: Pick<Env, 'GOOGLE_CLIENT_ID' | 'GOOGLE_SIGNIN_ACCOUNTS'>): GoogleConfig | null {
  const clientId = (env.GOOGLE_CLIENT_ID ?? '').trim();
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) return null;
  const accounts = new Map<string, string>();
  for (const pair of (env.GOOGLE_SIGNIN_ACCOUNTS ?? '').split(',')) {
    const at = pair.lastIndexOf('=');
    const email = pair.slice(0, at).trim().toLowerCase(), username = pair.slice(at + 1).trim().toLowerCase();
    if (at < 1 || !/^[^\s@]+@[^\s@]+$/.test(email) || !username) continue;
    // Two owners for one address is a configuration mistake, never a choice.
    if (accounts.has(email)) return null;
    accounts.set(email, username);
  }
  return { clientId, accounts };
}

interface Claims { iss?: unknown; aud?: unknown; azp?: unknown; exp?: unknown; iat?: unknown; nonce?: unknown; email?: unknown; email_verified?: unknown; hd?: unknown }
type SigningKey = JsonWebKey & { kid?: string };

const bytes = (part: string) => Uint8Array.from(atob(part.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0));
const json = <T>(part: string): T => JSON.parse(new TextDecoder().decode(bytes(part))) as T;

async function signingKey(kid: string): Promise<SigningKey | undefined> {
  // A cached key set first; one uncached retry covers a key rotation.
  for (const init of [{ cf: { cacheTtl: 3600, cacheEverything: true } }, { cache: 'no-store' as const }]) {
    const res = await fetch(CERTS_URL, { ...init, redirect: 'manual' } as RequestInit);
    if (!res.ok) continue;
    const { keys } = (await res.json()) as { keys?: SigningKey[] };
    const key = keys?.find((k) => k.kid === kid && k.kty === 'RSA');
    if (key) return key;
  }
  return undefined;
}

/** The verified, lower-case Google email, or null. Never logs the token or address. */
export async function verifyGoogleIdToken(token: string, clientId: string, nonce: string, now = Date.now()): Promise<string | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || token.length > 8192 || !nonce) return null;
    const header = json<{ alg?: string; kid?: string }>(parts[0]);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
    const claims = json<Claims>(parts[1]);
    const seconds = now / 1000;
    if (!ISSUERS.has(String(claims.iss)) || claims.aud !== clientId || claims.nonce !== nonce) return null;
    if (claims.azp !== undefined && claims.azp !== clientId) return null;
    if (typeof claims.exp !== 'number' || claims.exp <= seconds - CLOCK_SKEW_S) return null;
    if (typeof claims.iat !== 'number' || claims.iat > seconds + CLOCK_SKEW_S) return null;
    if (claims.email_verified !== true || typeof claims.email !== 'string') return null;
    const email = claims.email.toLowerCase(), domain = email.split('@')[1];
    // Google is authoritative only for Gmail and for Workspace-hosted domains.
    // Another provider's address may have changed hands since Google checked it.
    if (domain !== 'gmail.com' && (typeof claims.hd !== 'string' || claims.hd.toLowerCase() !== domain)) return null;
    const jwk = await signingKey(header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    return ok ? email : null;
  } catch {
    return null;
  }
}
