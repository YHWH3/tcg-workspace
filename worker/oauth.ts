import { Hono } from 'hono';
import { requireAuth, type AuthUser, type Env } from './auth';
import {availableConnectorSpaces,reduceConnection} from './connectorAccess';
import { esc, htmlRes, page } from './authPage';
import { beginGoogle, consumeGoogleProof, googleProofName } from './googleAuth';
import { googleConfig } from './googleIdentity';
import { hashPassword, verifyPassword, randomToken, sha256Hex } from './password';
import { clearLoginFailures, clientAddress, loginRetryAfter, recordLoginFailure } from './ratelimit';

function consentBody(details: { clientName: string; redirectHost: string; redirectIsLoopback: boolean; clientDomain?: string }, handle: string, error?: string, google: { enabled: boolean; name?: string | null } = { enabled: false }): string {
  const who = esc(details.clientName || 'An app');
  const from = details.clientDomain ? `Published by <b>${esc(details.clientDomain)}</b>. ` : 'This app registered itself; its name is not verified. ';
  const warn = details.redirectIsLoopback ? `<p class="warn">This sends access to an app on your computer. Continue only if you just started connecting it.</p>` : '';
  const errHtml = error ? `<div class="err">${esc(error)}</div>` : '';
  const intro = `
  <h1>${who} wants to access your Workspace</h1>
  <p class="sub">${from}Access will be sent to <b>${esc(details.redirectHost)}</b>. ${google.name ? `Signed in as <b>${esc(google.name)}</b>.` : 'Sign in to continue.'}</p>
  ${warn}`;
  const input = `<input type="hidden" name="handle" value="${esc(handle)}">`;
  // The affirmative button comes first: Enter activates a form's first submit button.
  const row = `<div class="row">
      <button class="allow" name="decision" value="allow" type="submit">Choose spaces</button>
      <button class="deny" name="decision" value="deny" type="submit" formnovalidate>Cancel</button>
    </div>`;
  if (google.name) return `${intro}
  <form method="post">${input}<input type="hidden" name="google" value="1">${errHtml}${row}</form>
  <form method="post">${input}<button class="link" name="decision" value="google" type="submit">Use a different Google account</button></form>`;
  return `${intro}
  ${google.enabled ? `<form method="post">${input}<button class="google" name="decision" value="google" type="submit">Continue with Google</button></form><p class="or">or use your workspace password</p>` : ''}
  <form method="post">
    ${input}
    <label for="u">Username</label>
    <input id="u" name="username" autocomplete="username" autocapitalize="none" required>
    <label for="p">Password</label>
    <input id="p" name="password" type="password" autocomplete="current-password" required>
    ${errHtml}
    ${row}
  </form>`;
}

function scopeBody(details:{clientName:string},handle:string,selection:string,spaces:{id:string;name:string}[]):string {
  return `<h1>Choose spaces for ${esc(details.clientName)}</h1><p class="sub">Only selected spaces will be available. Your current role still applies. Adding spaces later requires a new authorization.</p>
  <form method="post"><input type="hidden" name="handle" value="${esc(handle)}"><input type="hidden" name="selection" value="${esc(selection)}">
  <fieldset style="border:0;padding:0"><legend>Authorized spaces</legend>${spaces.map(s=>`<label style="display:flex;align-items:center;gap:8px"><input style="width:20px;height:20px" type="checkbox" name="spaces" value="${esc(s.id)}">${esc(s.name)}</label>`).join('')}</fieldset>
  <div class="row"><button class="allow" name="decision" value="allow" type="submit">Authorize selected spaces</button><button class="deny" name="decision" value="deny" type="submit">Cancel</button></div></form>`;
}

/**
 * The OAuth authorize page: parseAuthRequest + beginConsent render the form
 * (browser-bound one-time handle); the POST verifies workspace credentials,
 * then approveConsent + completeAuthorization mints the code.
 * Mounted on the default handler — the provider never serves this path itself.
 */
export function registerAuthorize(app: Hono<{ Bindings: Env; Variables: { user: AuthUser } }>) {
  app.get('/oauth/authorize', async (c) => {
    try {
      const authReq = await c.env.OAUTH_PROVIDER.parseAuthRequest(c.req.raw);
      const details = await c.env.OAUTH_PROVIDER.describeConsent(authReq);
      const consent = await c.env.OAUTH_PROVIDER.beginConsent(authReq);
      return htmlRes(page(consentBody(details, consent.handle, undefined, { enabled: Boolean(googleConfig(c.env)), name: await googleProofName(c) })), 200, consent.headers);
    } catch {
      return htmlRes(page(`<h1>Invalid request</h1><p class="sub">This link is incomplete or has expired. Start the connection from your AI app again.</p>`), 400);
    }
  });

  app.post('/oauth/authorize', async (c) => {
    const form = await c.req.formData().catch(() => null);
    const handle = String(form?.get('handle') ?? '');
    const decision = String(form?.get('decision') ?? '');
    try {
      if ((decision === 'deny'&&!form?.get('selection')) || !handle) {
        const denied = await c.env.OAUTH_PROVIDER.denyConsent(c.req.raw, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      const authReq=await c.env.OAUTH_PROVIDER.parseAuthRequest(c.req.raw);
      const details=await c.env.OAUTH_PROVIDER.describeConsent(authReq);
      const selection=String(form?.get('selection')??'');
      if(decision==='google'&&!selection) {
        const url=new URL(c.req.url);
        return beginGoogle(c,url.pathname+url.search);
      }
      if(!selection) {
        const google={enabled:Boolean(googleConfig(c.env))};
        let userId:string;
        if(form?.get('google')==='1') {
          const proven=await consumeGoogleProof(c);
          if(!proven)return htmlRes(page(consentBody(details,handle,'Your Google sign-in expired. Sign in again.',google)),401);
          userId=proven;
        } else {
        const username=String(form?.get('username')??'').trim(),password=String(form?.get('password')??'');
        const ip=clientAddress(c.req),wait=await loginRetryAfter(c.env,ip,username);
        if(wait>0)return htmlRes(page(consentBody(details,handle,'Too many failed attempts. Try again later.',google)),429,new Headers({'Retry-After':String(wait)}));
        const user=await c.env.DB.prepare('SELECT id,password_hash,salt FROM users WHERE username=? AND disabled_at IS NULL').bind(username).first<{id:string;password_hash:string;salt:string}>();
        if(!user)await hashPassword(password,new Uint8Array(16));
        if(!user||!await verifyPassword(password,user.salt,user.password_hash)) {
          await recordLoginFailure(c.env,ip,username);
          return htmlRes(page(consentBody(details,handle,'Incorrect username or password.',google)),401);
        }
        await clearLoginFailures(c.env,ip,username);
        userId=user.id;
        }
        const approved=await c.env.OAUTH_PROVIDER.approveConsent(c.req.raw,handle);
        const token=randomToken();
        const saved=await c.env.DB.prepare('INSERT INTO ai_scope_consents(token_hash,user_id,handle,client_id,request_json,cookie_hash,expires_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM users WHERE id=? AND disabled_at IS NULL)')
          .bind(await sha256Hex(token),userId,handle,authReq.clientId,JSON.stringify(approved.request),await sha256Hex(c.req.header('Cookie')??''),Date.now()+300_000,userId).run();
        if(!saved.meta.changes)throw new Error('account unavailable');
        return htmlRes(page(scopeBody(details,handle,token,await availableConnectorSpaces(c.env,userId))));
      }
      const tokenHash=await sha256Hex(selection);
      const pending=await c.env.DB.prepare('SELECT user_id,request_json FROM ai_scope_consents WHERE token_hash=? AND handle=? AND client_id=? AND cookie_hash=? AND expires_at>? AND consumed_at IS NULL')
        .bind(tokenHash,handle,authReq.clientId,await sha256Hex(c.req.header('Cookie')??''),Date.now()).first<{user_id:string;request_json:string}>();
      if(!pending)throw new Error('selection expired');
      if(decision==='deny'){
        const used=await c.env.DB.prepare('UPDATE ai_scope_consents SET consumed_at=? WHERE token_hash=? AND consumed_at IS NULL').bind(Date.now(),tokenHash).run();if(!used.meta.changes)throw new Error('selection consumed');
        const request=JSON.parse(pending.request_json),redirect=new URL(request.redirectUri);redirect.searchParams.set('error','access_denied');if(typeof request.state==='string')redirect.searchParams.set('state',request.state);
        return new Response(null,{status:302,headers:{Location:redirect.href}});
      }
      if(decision!=='allow')throw new Error('invalid decision');
      const spaces=[...new Set((form?.getAll('spaces')??[]).map(String))];
      const available=new Set((await availableConnectorSpaces(c.env,pending.user_id)).map(s=>s.id));
      if(spaces.some(id=>!available.has(id)))throw new Error('space access changed');
      const approved={request:JSON.parse(pending.request_json),headers:new Headers()};
      const id=crypto.randomUUID(),now=Date.now();
      // One-use selection and connection creation share a transaction. A concurrent
      // replay cannot create another connection, even if the OAuth callback fails.
      await c.env.DB.batch([
        c.env.DB.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM ai_scope_consents WHERE token_hash=? AND consumed_at IS NULL AND expires_at>? AND EXISTS(SELECT 1 FROM users WHERE id=ai_scope_consents.user_id AND disabled_at IS NULL)) THEN 1 ELSE json_extract('{','$') END").bind(tokenHash,now),
        c.env.DB.prepare('UPDATE ai_scope_consents SET consumed_at=? WHERE token_hash=?').bind(now,tokenHash),
        c.env.DB.prepare('INSERT INTO ai_connections(id,user_id,client_id,spaces_json,created_at,expires_at) VALUES(?,?,?,?,?,?)')
          .bind(id,pending.user_id,authReq.clientId,JSON.stringify(spaces),now,now+365*86_400_000),
      ]);
      const {redirectTo}=await c.env.OAUTH_PROVIDER.completeAuthorization({
        request:approved.request,userId:pending.user_id,metadata:{connectionId:id},scope:approved.request.scope,
        props:{userId:pending.user_id,clientName:details.clientName,connectionId:id},
      });
      approved.headers.set('Location', redirectTo);
      return new Response(null, { status: 302, headers: approved.headers });
    } catch (e) {
      console.error('[oauth] authorize POST failed:', e instanceof Error ? `${e.name}: ${e.message}` : e);
      return htmlRes(page(`<h1>Something went wrong</h1><p class="sub">The authorization request is invalid or has expired. Go back to your AI app and start the connection again.</p>`), 400);
    }
  });
}

/** Settings → AI connectors: list/revoke the signed-in user's OAuth grants. */
export const oauthGrants = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>();
oauthGrants.use('*', requireAuth);

oauthGrants.get('/grants', async (c) => {
  const user = c.get('user');
  const out = await c.env.OAUTH_PROVIDER.listUserGrants(user.id, { limit: 100,...(c.req.query('cursor')?{cursor:c.req.query('cursor')}: {}) });
  const items = await Promise.all(
    out.items.map(async (g) => {
      const client = await c.env.OAUTH_PROVIDER.lookupClient(g.clientId).catch(() => null);
      return {
        id: g.id,
        clientId: g.clientId,
        clientName: client?.clientName ?? g.clientId,
        scope: g.scope,
        connectionId: typeof g.metadata?.connectionId==='string'?g.metadata.connectionId:null,
        createdAt: g.createdAt,
        expiresAt: g.expiresAt ?? null,
      };
    }),
  );
  const connections=(await c.env.DB.prepare('SELECT id,spaces_json,version,revoked_at FROM ai_connections WHERE user_id=? AND id IN(SELECT value FROM json_each(?))').bind(user.id,JSON.stringify(items.map(g=>g.connectionId).filter(Boolean))).all<{id:string;spaces_json:string;version:number;revoked_at:number|null}>()).results;
  return c.json({nextCursor:out.cursor??null, grants: items.map(g=>({...g,connection:connections.find(x=>x.id===g.connectionId)??null})), spaces:await availableConnectorSpaces(c.env,user.id) });
});

oauthGrants.delete('/grants/:id', async (c) => {
  const user = c.get('user');
  const grants=await c.env.OAUTH_PROVIDER.listUserGrants(user.id,{limit:100});
  const grant=grants.items.find(g=>g.id===c.req.param('id'));
  const connectionId=grant?.metadata?.connectionId??c.req.query('connection');
  if(!grant&&!connectionId)return c.json({error:'grant_not_in_current_page_use_connection_reference'},409);
  if(connectionId)await c.env.DB.prepare('UPDATE ai_connections SET revoked_at=?,version=version+1 WHERE id=? AND user_id=?').bind(Date.now(),connectionId,user.id).run();
  await c.env.OAUTH_PROVIDER.revokeGrant(c.req.param('id'), user.id);
  return c.json({ ok: true });
});

oauthGrants.patch('/connections/:id',async c=>{
  const body=await c.req.json().catch(()=>null);
  if(!body||!await reduceConnection(c.env,c.get('user').id,c.req.param('id'),body.spaces,body.expectedVersion))return c.json({error:'scope_increase_requires_reauthorization_or_version_changed'},409);
  return c.json({ok:true});
});
