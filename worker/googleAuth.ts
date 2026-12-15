import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createSession, deviceLabel, userByToken, type AuthUser, type Env } from './auth';
import { esc, htmlRes, page } from './authPage';
import { googleConfig, verifyGoogleIdToken } from './googleIdentity';
import { matchGoogleAccount, type GoogleCandidate } from './googleAccess';
import { hashPassword, newSalt, randomToken, sha256Hex } from './password';

/**
 * Google sign-in over the OpenID Connect `id_token` + `form_post` flow: a
 * full-page redirect, no third-party script and no client secret.
 *
 * - The browser-bound flow cookie carries state, nonce and the return path.
 * - App sign-in hands the new session to the SPA through a one-minute HttpOnly
 *   cookie that only a same-origin POST can exchange; tokens never enter a URL.
 * - Connector sign-in returns to the same authorize request with a ten-minute,
 *   single-use proof. The person still chooses spaces and authorizes there.
 */
type Vars = { Bindings: Env; Variables: { user: AuthUser } };
type Ctx = Context<Vars>;

const FLOW = 'ws_google_flow', SESSION = 'ws_google_session', PROOF = 'ws_google_proof';
const AUTHORIZE = '/oauth/authorize?';
const PROOF_LABEL = 'Google sign-in for an AI connector';
const PROOF_TTL_MS = 10 * 60_000;
const host = { path: '/', secure: true, httpOnly: true, prefix: 'host' } as const;

const MESSAGES: Record<string, string> = {
  cancelled: 'Google sign-in was cancelled.',
  expired: 'This sign-in took too long or was opened in another browser. Try again.',
  not_allowed: "This Google account isn't approved for this workspace. Ask an administrator to add your Google email in Admin Center, or choose another account.",
  mfa: 'This account uses two-factor verification. Sign in with your username, password and code.',
  failed: 'Google sign-in could not be completed. Try again.',
};

/** Redirect to Google. `returnTo` is set only by the connector's authorize page. */
export function beginGoogle(c: Ctx, returnTo = ''): Response {
  const config = googleConfig(c.env);
  if (!config) return c.json({ error: 'not found' }, 404);
  const state = randomToken(), nonce = randomToken();
  // SameSite=None: Google answers with a cross-site POST that must carry it.
  setCookie(c, FLOW, JSON.stringify({ state, nonce, returnTo }), { ...host, sameSite: 'None', maxAge: 600 });
  c.header('Cache-Control', 'no-store');
  return c.redirect('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: config.clientId, redirect_uri: new URL('/api/auth/google/callback', c.req.url).href,
    response_type: 'id_token', response_mode: 'form_post', scope: 'openid email', prompt: 'select_account', state, nonce,
  }), 302);
}

const activeProof = `s.token_hash=? AND s.device_label=? AND s.expires_at>? AND u.disabled_at IS NULL AND u.deleted_at IS NULL`;

/** Who the pending connector proof belongs to, for display only. */
export async function googleProofName(c: Ctx): Promise<string | null> {
  const token = googleConfig(c.env) && getCookie(c, PROOF, 'host');
  if (!token) return null;
  return c.env.DB.prepare(`SELECT COALESCE(u.name,u.username) AS name FROM sessions s JOIN users u ON u.id=s.user_id WHERE ${activeProof}`)
    .bind(await sha256Hex(token), PROOF_LABEL, Date.now()).first<string>('name');
}

/** Spend the connector proof. Deleting the row makes a replay find nothing. */
export async function consumeGoogleProof(c: Ctx): Promise<string | null> {
  const token = googleConfig(c.env) && getCookie(c, PROOF, 'host');
  if (!token) return null;
  return c.env.DB.prepare(`DELETE FROM sessions WHERE token_hash=(SELECT s.token_hash FROM sessions s JOIN users u ON u.id=s.user_id WHERE ${activeProof}) RETURNING user_id`)
    .bind(await sha256Hex(token), PROOF_LABEL, Date.now()).first<string>('user_id');
}

export const googleAuthApi = new Hono<Vars>();

googleAuthApi.get('/start', (c) => beginGoogle(c));

googleAuthApi.post('/callback', async (c) => {
  c.header('Cache-Control', 'no-store');
  const config = googleConfig(c.env);
  if (!config) return c.json({ error: 'not found' }, 404);
  let flow: { state?: string; nonce?: string; returnTo?: string } = {};
  try { flow = JSON.parse(getCookie(c, FLOW, 'host') ?? '{}') ?? {}; } catch { /* treated as expired */ }
  deleteCookie(c, FLOW, { ...host, sameSite: 'None' });
  const returnTo = typeof flow.returnTo === 'string' && flow.returnTo.startsWith(AUTHORIZE) ? flow.returnTo : '';
  const fail = (code: keyof typeof MESSAGES & string) => returnTo
    ? htmlRes(page(`<h1>Google sign-in</h1><div class="err" role="alert">${esc(MESSAGES[code])}</div><div class="row"><a class="button" href="${esc(returnTo)}">Back to sign in</a></div>`), 403, new Headers(c.res.headers))
    : c.redirect(`/?google=${code}`, 303);

  const form = await c.req.formData().catch(() => null);
  if (!flow.state || !flow.nonce || form?.get('state') !== flow.state) return fail('expired');
  if (form.get('error')) return fail(form.get('error') === 'access_denied' ? 'cancelled' : 'failed');
  const email = await verifyGoogleIdToken(String(form.get('id_token') ?? ''), config.clientId, flow.nonce);
  if (!email) return fail('failed');
  // At most seven active accounts, so reading them all is one small query.
  const { results: active } = await c.env.DB.prepare(`SELECT u.id,u.username,u.email,(SELECT enabled_at FROM user_mfa m WHERE m.user_id=u.id) AS mfa
    FROM users u WHERE u.disabled_at IS NULL AND u.deleted_at IS NULL`).all<GoogleCandidate>();
  const user = matchGoogleAccount(email, config.accounts, active);
  if (!user.ok) return fail('not_allowed');
  // Google must not become a way around an enrolled second factor.
  if (user.mfa) return fail('mfa');

  const now = Date.now();
  const token = await createSession(c.env.DB, user.userId, returnTo ? PROOF_LABEL : deviceLabel(c.req.header('user-agent')), returnTo ? PROOF_TTL_MS : undefined);
  if (!token) return fail('not_allowed');
  // Someone who signs in with Google never needs the temporary password an
  // administrator issued: retire it (random hash) instead of asking them to
  // change a password they were never told.
  const retired = await hashPassword(randomToken(), Uint8Array.from(atob(newSalt()), (ch) => ch.charCodeAt(0)));
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET last_login_at=? WHERE id=?').bind(now, user.userId),
    c.env.DB.prepare(`UPDATE users SET password_hash=?, must_change_password=0, temp_password_expires_at=NULL
      WHERE id=? AND COALESCE(must_change_password,0)=1`).bind(retired, user.userId),
  ]);
  if (returnTo) {
    setCookie(c, PROOF, token, { ...host, sameSite: 'Lax', maxAge: PROOF_TTL_MS / 1000 });
    return c.redirect(returnTo, 303);
  }
  setCookie(c, SESSION, token, { ...host, sameSite: 'Strict', maxAge: 60 });
  return c.redirect('/?google=ok', 303);
});

/** Same-origin exchange of the one-minute cookie for the SPA's bearer session. */
googleAuthApi.post('/session', async (c) => {
  c.header('Cache-Control', 'no-store');
  const token = googleConfig(c.env) && getCookie(c, SESSION, 'host');
  deleteCookie(c, SESSION, { ...host, sameSite: 'Strict' });
  const user = token ? await userByToken(c.env.DB, token) : null;
  if (!user) return c.json({ error: MESSAGES.expired }, 401);
  const { tokenHash: _hash, email: _email, ...publicUser } = user;
  return c.json({ token, user: publicUser });
});
