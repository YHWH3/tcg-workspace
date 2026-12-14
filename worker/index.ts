import { googleAuthApi } from './googleAuth';
import { isCrmEnabled } from './crm/rules';
import {ideaConversionApi} from './ideaConversion';
import {aiConfigApi} from './aiConfig';
import {aiSuggestionsApi} from './aiSuggestions';
import {aiDigestApi} from './aiDigest';
import {aiPreviewApi} from './aiPreviews';
import {catalogApi} from './catalog';
import {usageApi} from './usage';
import {historyApi} from './history';
import {assistantApi} from './assistant/api';
import { Hono } from 'hono';
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { auth, me, sessionsApi, userByToken } from './auth';
import { emailApi } from './email';
import { unsubscribeApi } from './notificationEmail';
import { emailDigestApi } from './emailDigest';
import {pushApi} from './push';
import { sync } from './sync';
import { accessApi } from './syncAccess';
import { spacesApi } from './spacesApi';
import { admin } from './admin';
import { adminCenterApi } from './adminCenter';
import { files } from './files';
import { shares } from './shares';
import { publicApi } from './public';
import { oauthGrants, registerAuthorize } from './oauth';
import { changesApi } from './changesets';
import { mcpApiHandler } from './mcp';
import { notificationsApi } from './notifications';
import { approvalsApi } from './approvals';
import { formsApi, publicFormsApi } from './forms';
import { websiteIngestApi } from './websiteIngest';
import { automationsApi } from './automations';
import { searchApi } from './searchApi';
import { runScheduled } from './reminders';
import {workspaceSettingsApi,withWorkspaceContext} from './workspaceSettings';
import {guideApi} from './guide';
import {withD1Budget,D1BudgetExhausted} from './d1budget';
import { browserHardening } from './headers';
import type { Env, AuthUser } from './auth';
import { accessEnabled } from './readAccess';
import {attentionApi} from './attention';
import {projectHealthApi} from './projectHealth';
import {financeApi} from './finance';
import {fieldEvidenceApi} from './fieldEvidence';
import {commitmentsApi} from './commitments';
import {eventOpsApi} from './eventOps';
import { crmApi } from './crm';
import { crmWebhooksApi } from './crm/webhooks';
import { crmPaymentWebhooksApi } from './crm/paymentWebhooks';
import { crmMerchantWebhooksApi } from './crm/merchantWebhooks';
import { extBookingsIngestApi } from './crm/externalBookings';

const app = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>();
// API state must not survive account switches or public-form disable/re-enable
// through HTTP caches. The service worker separately excludes these routes.
app.use('/api/*',async(c,next)=>{c.header('Cache-Control','no-store');await next();});
app.use('*',browserHardening);

app.onError((err, c) => {
  if(err instanceof D1BudgetExhausted)return c.json({error:'processing_budget',retryable:true},503);
  console.error(JSON.stringify({ message: err.message, stack: err.stack }));
  return c.json({ error: 'internal error' }, 500);
});

/**
 * Live presence socket. Auth travels in Sec-WebSocket-Protocol as
 * `['ws-auth', <session token>]` — never in the URL. The subprotocol is
 * echoed back so the browser accepts the upgrade.
 */
app.get('/api/live', async (c) => {
  if ((c.req.header('upgrade') ?? '').toLowerCase() !== 'websocket') return c.json({ error: 'websocket upgrade expected' }, 400);
  const protos = (c.req.header('sec-websocket-protocol') ?? '').split(',').map((s) => s.trim());
  const token = protos[0] === 'ws-auth' ? (protos[1] ?? '') : '';
  if (!token) return c.json({ error: 'unauthenticated' }, 401);
  const user = await userByToken(c.env.DB, token);
  if (!user) return c.json({ error: 'unauthenticated' }, 401);
  const stub = c.env.LIVE.get(c.env.LIVE.idFromName('workspace'));
  const res = await stub.fetch(
    new Request('https://live-room/ws', {
      headers: { Upgrade: 'websocket', 'x-user-id': user.id, 'x-session-hash': user.tokenHash, ...((await accessEnabled(c.env.DB)) ? { 'x-scoped': '1' } : {}) },
    }),
  );
  const ws = res.webSocket;
  if (!ws) return c.json({ error: 'upgrade failed' }, 502);
  return new Response(null, {
    status: 101,
    webSocket: ws,
    headers: { 'Sec-WebSocket-Protocol': 'ws-auth' },
  });
});

app.route('/api/assistant',assistantApi);
app.route('/api/ai/config',aiConfigApi);
app.route('/api/ai/previews',aiPreviewApi);
app.route('/api/ideas',ideaConversionApi);
app.route('/api/ai/suggestions',aiSuggestionsApi);
app.route('/api/ai/digest',aiDigestApi);
app.route('/api/auth/google', googleAuthApi);
app.route('/api/auth', auth);
app.route('/api/me/email', emailApi);
app.route('/api/email', unsubscribeApi);
app.route('/api/email/digest', emailDigestApi);
app.route('/api/push',pushApi);
app.route('/api/me', me);
app.route('/api/sessions', sessionsApi);
app.route('/api/sync', sync);
app.route('/api/access', accessApi);
app.route('/api/spaces', spacesApi);
app.route('/api/files', files);
app.route('/api/shares', shares);
app.route('/api/public', publicApi);
app.route('/api/oauth', oauthGrants);
app.route('/api/changes', changesApi);
app.route('/api/history',historyApi);
app.route('/api/admin/usage',usageApi);
app.route('/api/catalog',catalogApi);
app.route('/api/notifications', notificationsApi);
app.route('/api/approvals', approvalsApi);
app.route('/api/forms', formsApi);
app.route('/api/automations', automationsApi);
app.route('/api/search', searchApi);
app.route('/api/public/forms', publicFormsApi);
app.route('/api/ingest/website', websiteIngestApi);
app.route('/api/integrations/bookings', extBookingsIngestApi);
app.route('/api/workspace',workspaceSettingsApi);
app.route('/api/guide',guideApi);
app.route('/api/attention',attentionApi);
app.route('/api/project-health',projectHealthApi);
app.route('/api/finance',financeApi);
app.route('/api/field-evidence',fieldEvidenceApi);
app.route('/api/event-ops',eventOpsApi);
app.route('/api/commitments',commitmentsApi);
app.route('/api/crm/webhooks', crmWebhooksApi);
app.route('/api/crm/payment-webhooks', crmPaymentWebhooksApi);
app.route('/api/crm/merchant-webhooks', crmMerchantWebhooksApi);
app.route('/api/crm', crmApi);
app.route('/api/admin-center', adminCenterApi);
app.route('/api', admin);

app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));

registerAuthorize(app);

/**
 * The whole app sits behind the OAuth provider: `/mcp` (and anything under it)
 * requires an OAuth access token and lands on the stateless MCP handler with
 * `ctx.props`; the provider serves `/token`, `/register` and the
 * `/.well-known` metadata itself; everything else falls through to the Hono
 * app (SPA assets, `/api/*`, and our `/oauth/authorize` page).
 */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // Reject public plaintext requests before constructing OAuth metadata.
    // Never redirect a request carrying credentials or a submission body.
    const { origin: base, protocol, hostname } = new URL(request.url);
    const loopback = hostname === 'localhost' || hostname === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(hostname);
    if (protocol !== 'https:' && !(protocol === 'http:' && loopback)) {
      return Response.json({ error: 'https_required' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
    }
    env=withWorkspaceContext(withD1Budget(env));
    // The protected-resource URL must equal this request's origin or token
    // audience validation fails — derive it per request (no var needed).
    return new OAuthProvider<Env>({
      apiRoute: '/mcp',
      apiHandler: mcpApiHandler,
      defaultHandler: app as unknown as ExportedHandler<Env>,
      authorizeEndpoint: '/oauth/authorize',
      tokenEndpoint: '/token',
      clientRegistrationEndpoint: '/register',
      scopesSupported: ['mcp'],
      resourceMetadata: { resource: `${base}/mcp`, resource_name: 'Workspace' },
      allowPrivateUseRedirectUris: true,
    }).fetch(request, env, ctx);
  },

  /**
   * Phase 4 cron (every 15 min): reminders, date-offset automation triggers,
   * and the durable event-outbox sweep. Local testing:
   * `wrangler dev --test-scheduled` then POST /cdn-cgi/handler/scheduled.
   */
  scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): void {
    const budgeted = withD1Budget(env);
    if (event.cron === '*/3 * * * *') {
      if (isCrmEnabled(env)) {
        ctx.waitUntil(import('./crm/merchantSources').then(({ runMerchantSourceSweep }) =>
          runMerchantSourceSweep(budgeted, event.scheduledTime)));
      }
      return;
    }
    if (event.cron === '2,17,32,47 * * * *') {
      if (isCrmEnabled(env)) {
        ctx.waitUntil(import('./crm/merchantEvidence').then(({ runMerchantEvidenceSweep }) =>
          runMerchantEvidenceSweep(budgeted)));
      }
      return;
    }
    ctx.waitUntil(runScheduled(budgeted, event.scheduledTime));
  },
} satisfies ExportedHandler<Env>;

export { LiveRoom } from './live';
