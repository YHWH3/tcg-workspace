// Google sign-in: only listed accounts, only tokens Google signed for this app
// and this attempt, and never a way around an enrolled second factor.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { auth, me, type AuthUser, type Env } from '../worker/auth';
import { googleAuthApi } from '../worker/googleAuth';
import { googleConfig, verifyGoogleIdToken } from '../worker/googleIdentity';
import { registerAuthorize } from '../worker/oauth';
import { openAuditFixture, ctx, type AuditFixture } from './audit-fixture';

const CLIENT = 'fixture-123.apps.googleusercontent.com';
const ORIGIN = 'https://workspace.example.invalid';
const AUTHORIZE = '/oauth/authorize?client_id=c1&state=xyz';
const b64 = (v: ArrayBuffer | string) => Buffer.from(v as never).toString('base64url');
let key: CryptoKeyPair, other: CryptoKeyPair, jwk: JsonWebKey, fx: AuditFixture, app: Hono<{ Bindings: Env; Variables: { user: AuthUser } }>;
const rsa = () => crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']) as Promise<CryptoKeyPair>;

async function idToken(claims: Record<string, unknown>, opts: { signer?: CryptoKeyPair; alg?: string } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64(JSON.stringify({ alg: opts.alg ?? 'RS256', kid: 'k1' }))}.${b64(JSON.stringify({ iss: 'https://accounts.google.com', aud: CLIENT, iat: now, exp: now + 3600, email: 'owner@gmail.com', email_verified: true, ...claims }))}`;
  return `${body}.${b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', (opts.signer ?? key).privateKey, new TextEncoder().encode(body)))}`;
}

class Browser {
  jar = new Map<string, string>();
  async go(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (this.jar.size) headers.set('cookie', [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '));
    const res = await app.request(ORIGIN + path, { ...init, headers, redirect: 'manual' }, fx.env, ctx);
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';'), at = pair.indexOf('='), name = pair.slice(0, at);
      if (/max-age=0/i.test(line)) this.jar.delete(name); else this.jar.set(name, pair.slice(at + 1));
    }
    return res;
  }
  form(path: string, data: Record<string, string>) { return this.go(path, { method: 'POST', body: new URLSearchParams(data) }); }
  async start() { return new URL((await this.go('/api/auth/google/start')).headers.get('location')!); }
  async back(google: URL, claims: Record<string, unknown> = {}) {
    return this.form('/api/auth/google/callback', { state: google.searchParams.get('state')!, id_token: await idToken({ nonce: google.searchParams.get('nonce'), ...claims }) });
  }
}

beforeAll(async () => { [key, other] = [await rsa(), await rsa()]; jwk = await crypto.subtle.exportKey('jwk', key.publicKey); });
beforeEach(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ keys: [{ ...jwk, kid: 'k1' }] })));
  const request = { clientId: 'c1', scope: ['mcp'], redirectUri: 'https://claude.example.invalid/cb' };
  fx = await openAuditFixture([{ id: 'alice', role: 'admin' }, { id: 'bob' }], {
    GOOGLE_CLIENT_ID: CLIENT, GOOGLE_SIGNIN_ACCOUNTS: 'Owner@gmail.com=alice, team@org.example=bob',
    OAUTH_PROVIDER: {
      parseAuthRequest: async () => request, beginConsent: async () => ({ handle: 'h1', headers: new Headers() }),
      describeConsent: async () => ({ clientName: 'Claude', redirectHost: 'claude.ai', redirectIsLoopback: false }),
      approveConsent: async () => ({ request, headers: new Headers() }),
    } as never,
  });
  app = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>();
  app.route('/api/auth/google', googleAuthApi); app.route('/api/auth', auth); app.route('/api/me', me); registerAuthorize(app);
});
afterEach(async () => { vi.unstubAllGlobals(); await fx.dispose(); });
const sessions = () => fx.db.prepare('SELECT COUNT(*) AS n FROM sessions').first<number>('n');

describe('configuration', () => {
  it('stays off without a client id, and refuses an ambiguous legacy list', async () => {
    expect(googleConfig({})).toBeNull();
    // A client id alone is enough: Admin Center emails approve people.
    expect(googleConfig({ GOOGLE_CLIENT_ID: CLIENT })).toMatchObject({ clientId: CLIENT });
    expect(googleConfig({ GOOGLE_CLIENT_ID: 'x', GOOGLE_SIGNIN_ACCOUNTS: 'a@gmail.com=a' })).toBeNull();
    expect(googleConfig({ GOOGLE_CLIENT_ID: CLIENT, GOOGLE_SIGNIN_ACCOUNTS: 'a@gmail.com=a,A@gmail.com=b' })).toBeNull();
    fx.env.GOOGLE_CLIENT_ID = undefined;
    const b = new Browser();
    expect(await (await b.go('/api/auth/status')).json()).toMatchObject({ googleSignIn: false });
    expect((await b.go('/api/auth/google/start')).status).toBe(404);
    expect(await (await b.go(AUTHORIZE)).text()).not.toContain('Continue with Google');
  });
});

describe('ID token verification', () => {
  const check = async (claims: Record<string, unknown>, opts = {}) => verifyGoogleIdToken(await idToken({ nonce: 'n', ...claims }, opts), CLIENT, 'n');
  it('accepts Gmail and Workspace-hosted addresses', async () => {
    expect(await check({})).toBe('owner@gmail.com');
    expect(await check({ email: 'Team@Org.example', hd: 'org.example' })).toBe('team@org.example');
  });
  it.each([
    ['another app', { aud: 'other.apps.googleusercontent.com' }], ['another issuer', { iss: 'https://evil.example' }],
    ['another attempt', { nonce: 'x' }], ['an expired token', { exp: 1 }], ['a future token', { iat: 9_999_999_999 }],
    ['an unverified address', { email_verified: false }], ['an address Google does not host', { email: 'team@org.example' }],
    ['a mismatched hosted domain', { email: 'team@org.example', hd: 'evil.example' }],
  ])('refuses %s', async (_n, claims) => { expect(await check(claims)).toBeNull(); });
  it('refuses a token signed by anyone else, and alg tricks', async () => {
    expect(await check({}, { signer: other })).toBeNull();
    expect(await check({}, { alg: 'none' })).toBeNull();
    expect(await check({}, { alg: 'HS256' })).toBeNull();
  });
});

describe('app sign-in', () => {
  it('signs a listed account in without putting a token in a URL, once', async () => {
    const b = new Browser(), google = await b.start();
    expect(Object.fromEntries(google.searchParams)).toMatchObject({ client_id: CLIENT, response_type: 'id_token', response_mode: 'form_post', prompt: 'select_account', redirect_uri: `${ORIGIN}/api/auth/google/callback` });
    const res = await b.back(google);
    expect([res.status, res.headers.get('location')]).toEqual([303, '/?google=ok']);
    expect(res.headers.getSetCookie().find((c) => c.includes('google_session'))).toMatch(/HttpOnly.*Secure.*SameSite=Strict/i);
    const done = await b.go('/api/auth/google/session', { method: 'POST' });
    const body = await done.json() as { token: string; user: Record<string, unknown> };
    expect(body.user).toMatchObject({ id: 'alice' });
    expect(body.user).not.toHaveProperty('tokenHash'); expect(body.user).not.toHaveProperty('email');
    expect((await b.go('/api/me', { headers: { authorization: `Bearer ${body.token}` } })).status).toBe(200);
    expect((await b.go('/api/auth/google/session', { method: 'POST' })).status).toBe(401);
  });
  it('refuses an unlisted Google account and creates nothing', async () => {
    const b = new Browser(), before = await sessions();
    expect((await b.back(await b.start(), { email: 'stranger@gmail.com' })).headers.get('location')).toBe('/?google=not_allowed');
    expect(await sessions()).toBe(before);
    expect(await fx.db.prepare('SELECT COUNT(*) AS n FROM users').first('n')).toBe(2);
  });
  it('refuses a replayed, cross-browser or cancelled answer', async () => {
    const b = new Browser(), google = await b.start(), jar = new Map(b.jar);
    expect((await new Browser().back(google)).headers.get('location')).toBe('/?google=expired');
    await b.back(google);
    expect((await b.back(google)).headers.get('location')).toBe('/?google=expired');
    b.jar = jar;
    expect((await b.form('/api/auth/google/callback', { state: google.searchParams.get('state')!, error: 'access_denied' })).headers.get('location')).toBe('/?google=cancelled');
  });
  it('refuses disabled accounts and accounts with a second factor', async () => {
    const b = new Browser(), before = await sessions();
    await fx.db.prepare("INSERT INTO user_mfa(user_id,totp_secret,enabled_at,updated_at) VALUES('alice','x',1,1)").run();
    expect((await b.back(await b.start())).headers.get('location')).toBe('/?google=mfa');
    await fx.db.prepare('DELETE FROM user_mfa').run();
    await fx.db.prepare("UPDATE users SET disabled_at=1 WHERE id='alice'").run();
    expect((await b.back(await b.start())).headers.get('location')).toBe('/?google=not_allowed');
    expect(await sessions()).toBe(before);
  });
});

describe('AI connector sign-in', () => {
  it('returns to the same request, then still asks which spaces to share', async () => {
    const b = new Browser();
    expect(await (await b.go(AUTHORIZE)).text()).toContain('Continue with Google');
    const google = new URL((await b.form(AUTHORIZE, { handle: 'h1', decision: 'google' })).headers.get('location')!);
    expect((await b.back(google)).headers.get('location')).toBe(AUTHORIZE);
    const page = await (await b.go(AUTHORIZE)).text();
    expect(page).toContain('Signed in as'); expect(page).not.toContain('name="password"');
    const next = await b.form(AUTHORIZE, { handle: 'h1', decision: 'allow', google: '1' });
    expect(await next.text()).toContain('Authorize selected spaces');
    expect(await fx.db.prepare('SELECT user_id FROM ai_scope_consents').first('user_id')).toBe('alice');
    // The proof is single use.
    expect((await b.form(AUTHORIZE, { handle: 'h1', decision: 'allow', google: '1' })).status).toBe(401);
  });
  it('never treats an ordinary session as proof, and explains a refusal', async () => {
    const b = new Browser(); await b.back(await b.start());
    b.jar.set('__Host-ws_google_proof', b.jar.get('__Host-ws_google_session')!);
    expect((await b.form(AUTHORIZE, { handle: 'h1', decision: 'allow', google: '1' })).status).toBe(401);
    const c = new Browser(), google = new URL((await c.form(AUTHORIZE, { handle: 'h1', decision: 'google' })).headers.get('location')!);
    const refused = await c.back(google, { email: 'stranger@gmail.com' });
    expect(refused.status).toBe(403); expect(await refused.text()).toContain('approved for this workspace');
    expect(c.jar.size).toBe(0);
  });
  it('makes Enter continue rather than cancel', async () => {
    const page = await (await new Browser().go(AUTHORIZE)).text(), form = page.slice(page.indexOf('id="p"'));
    expect(form.indexOf('value="allow"')).toBeLessThan(form.indexOf('value="deny"'));
  });
});

describe('approval in Admin Center', () => {
  const asBob = async (b: Browser, email: string) => (await b.back(await b.start(), { email })).headers.get('location');
  it('lets an account email sign in, and only while it is set', async () => {
    await fx.db.prepare("UPDATE users SET email='Team.Mate@gmail.com' WHERE id='bob'").run();
    const b = new Browser();
    expect(await asBob(b, 'teammate@gmail.com')).toBe('/?google=ok');
    const body = await (await b.go('/api/auth/google/session', { method: 'POST' })).json() as { user: { id: string } };
    expect(body.user.id).toBe('bob');
    await fx.db.prepare("UPDATE users SET email=NULL WHERE id='bob'").run();
    expect(await asBob(new Browser(), 'teammate@gmail.com')).toBe('/?google=not_allowed');
  });
  it('refuses an address two people share, and removed accounts', async () => {
    // The database refuses identical emails; a dotted Gmail twin is still the same inbox.
    await fx.db.prepare("UPDATE users SET email=CASE id WHEN 'alice' THEN 'sha.red@gmail.com' ELSE 'shared@gmail.com' END WHERE id IN ('alice','bob')").run();
    expect(await asBob(new Browser(), 'shared@gmail.com')).toBe('/?google=not_allowed');
    await fx.db.prepare("UPDATE users SET email=NULL, deleted_at=1 WHERE id='alice'").run();
    expect(await asBob(new Browser(), 'shared@gmail.com')).toBe('/?google=ok');
    await fx.db.prepare("UPDATE users SET deleted_at=1 WHERE id='bob'").run();
    expect(await asBob(new Browser(), 'shared@gmail.com')).toBe('/?google=not_allowed');
  });
  it('retires an unused temporary password instead of demanding a change', async () => {
    await fx.db.prepare("UPDATE users SET email='new@gmail.com', password_hash='temp', must_change_password=1, temp_password_expires_at=9 WHERE id='bob'").run();
    const b = new Browser();
    expect(await asBob(b, 'new@gmail.com')).toBe('/?google=ok');
    const row = await fx.db.prepare("SELECT password_hash, must_change_password, temp_password_expires_at FROM users WHERE id='bob'").first<Record<string, unknown>>();
    expect(row).toMatchObject({ must_change_password: 0, temp_password_expires_at: null });
    expect(row!.password_hash).not.toBe('temp');
    const done = await (await b.go('/api/auth/google/session', { method: 'POST' })).json() as { user: { mustChangePassword?: boolean } };
    expect(done.user.mustChangePassword).toBeFalsy();
  });
});
