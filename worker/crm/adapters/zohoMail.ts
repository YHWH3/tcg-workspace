import { z } from 'zod';
import {
  ZOHO_ACCOUNTS_HOSTS,
  ZOHO_API_HOSTS,
  formatZohoPollCursor,
  normalizeRfcMessageId,
  parseRawRfcHeaders,
  parseRfcReferences,
  parseZohoPollCursor,
  type ZohoDataCenter,
  type ZohoFolderCursor,
} from '../../../shared/crm/channels';
import { normalizeEmail } from '../../../shared/crm/identity';
import type { Env } from '../../auth';
import { sha256Hex } from '../../password';
import { isLocalTestSimulatedMode } from './simulated';
import {
  assertAllowedEgressUrl,
  evaluateSimulatedOutcome,
  readSecretBinding,
  type AdapterInboundEvent,
  type AdapterPollOutcome,
  type AdapterSendInput,
  type AdapterSendOutcome,
  type ChannelAccountRow,
  parseChannelAccountConfig,
} from './types';

interface ZohoSecretPayload {
  accessToken?: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
}

export function isZohoProductionEnabled(env: Env): boolean {
  const v = env.CRM_ZOHO_MAIL_ENABLED?.trim().toLowerCase();
  return v === '1' || v === 'true';
}

export function stripZohoHtmlToText(raw: string | null | undefined, maxLen = 8000): string {
  if (!raw || typeof raw !== 'string') return '';
  let text = raw
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, ' ')
    .replace(/<\s*(br|hr)\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|tr|h[1-6]|blockquote)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length > maxLen) {
    text = text.slice(0, maxLen).trimEnd() + '…';
  }
  return text;
}

export function extractEmailAddress(raw: string | null | undefined, excludeEmail?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const exclude = excludeEmail ? normalizeEmail(excludeEmail) : null;
  const parts = raw.split(/[,;]+/);
  let fallback: string | null = null;
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const angle = trimmed.match(/<([^<>@\s]+@[^<>@\s]+)>/);
    const candidate = normalizeEmail(angle ? angle[1] : trimmed.replace(/^["']|["']$/g, ''));
    if (!candidate) continue;
    if (!fallback) fallback = candidate;
    if (!exclude || candidate !== exclude) return candidate;
  }
  return fallback;
}

function parseZohoSecret(raw: string | null): ZohoSecretPayload | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as ZohoSecretPayload;
    return p && typeof p === 'object' ? p : null;
  } catch {
    return null;
  }
}

/**
 * Executes an outbound fetch without following redirects, compatible with both
 * Cloudflare Workers (`redirect: 'manual'`) and Node test runtimes. Any 3xx response
 * is treated as a rejected redirect.
 */
async function fetchNoRedirect(
  fetchFn: typeof fetch,
  url: string,
  init: Omit<RequestInit, 'redirect'>,
): Promise<Response> {
  const res = await fetchFn(url, { ...init, redirect: 'manual' });
  if (res.status >= 300 && res.status < 400) {
    throw new Error(`egress_redirect_denied:${res.status}`);
  }
  return res;
}

/**
 * Obtains a Zoho OAuth access token (never cached in module-level state; uses short-lived
 * `OAUTH_KV` cache with 50-minute TTL when bound to avoid Zoho's `/oauth/v2/token` rate limit).
 * Uses the exact regional `accounts.zoho.<dc>` allowlist and rejects redirects.
 */
async function resolveZohoAccessToken(
  env: Env,
  dc: ZohoDataCenter,
  secret: ZohoSecretPayload,
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: true; token: string; cacheKey: string | null } | { ok: false; errorClass: 'auth' | 'rate_limited'; detail: string }> {
  if (secret.accessToken && !secret.refreshToken) {
    return { ok: true, token: secret.accessToken, cacheKey: null };
  }
  if (!secret.refreshToken || !secret.clientId || !secret.clientSecret) {
    return { ok: false, errorClass: 'auth', detail: 'zoho_oauth_secret_incomplete' };
  }
  const cacheKey = env.OAUTH_KV
    ? `zoho_tok:${dc}:${(await sha256Hex(`${secret.clientId}:${secret.refreshToken}`)).slice(0, 24)}`
    : null;
  if (cacheKey && env.OAUTH_KV) {
    const cached = await env.OAUTH_KV.get(cacheKey).catch(() => null);
    if (cached && cached.trim()) {
      return { ok: true, token: cached.trim(), cacheKey };
    }
  }
  const accountsHost = ZOHO_ACCOUNTS_HOSTS[dc];
  const url = assertAllowedEgressUrl(`https://${accountsHost}/oauth/v2/token`, [accountsHost]);
  const params = new URLSearchParams({
    refresh_token: secret.refreshToken,
    client_id: secret.clientId,
    client_secret: secret.clientSecret,
    grant_type: 'refresh_token',
  });
  let res: Response;
  try {
    res = await fetchNoRedirect(fetchFn, url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
  } catch {
    return { ok: false, errorClass: 'rate_limited', detail: 'zoho_oauth_network_error' };
  }
  const json = (await res.json().catch(() => null)) as { access_token?: string; error?: string; error_description?: string } | null;
  if (!res.ok) {
    const desc = `${json?.error ?? ''} ${json?.error_description ?? ''}`.toLowerCase();
    const isThrottle = res.status === 429 || desc.includes('too many') || desc.includes('access denied');
    return { ok: false, errorClass: isThrottle ? 'rate_limited' : 'auth', detail: `zoho_oauth_http_${res.status}` };
  }
  if (!json?.access_token) {
    return { ok: false, errorClass: 'auth', detail: 'zoho_oauth_missing_access_token' };
  }
  if (cacheKey && env.OAUTH_KV) {
    await env.OAUTH_KV.put(cacheKey, json.access_token, { expirationTtl: 3000 }).catch(() => {});
  }
  return { ok: true, token: json.access_token, cacheKey };
}

/**
 * Sends an email via Zoho Mail REST API (`email_zoho`) or simulated local-test transport.
 * - Production calls are strictly disabled unless `account.mode === 'production' && account.active === 1`.
 * - No open/click tracking (P-16).
 * - Ambiguous transport failures (timeout, HTTP 5xx, malformed ack) return `{ unknown: true }`
 *   so the outbox moves the message to `review_required` instead of blind resending.
 */
export async function sendViaZohoMail(
  env: Env,
  input: AdapterSendInput,
  fetchFn: typeof fetch = fetch,
): Promise<AdapterSendOutcome> {
  const { account, config } = input;
  const recipientNorm = normalizeEmail(input.recipientEndpoint);
  if (!recipientNorm) {
    return { ok: false, errorClass: 'recipient_invalid', detail: 'invalid_email_recipient' };
  }

  if (!account || account.mode === 'disabled' || account.active !== 1) {
    return { ok: false, errorClass: 'auth', detail: 'channel_account_disabled' };
  }

  const rfcMessageId = `<crm-${input.messageId}-${input.now}@${account.external_id.split('@')[1] || 'zoho.local'}>`;

  if (account.mode === 'simulated') {
    if (!isLocalTestSimulatedMode(env)) {
      return { ok: false, errorClass: 'auth', detail: 'simulated_transport_requires_local_test' };
    }
    return evaluateSimulatedOutcome(config.simulatedBehavior, 'zoho_sim', input.messageId, input.now, {
      rfcMessageId,
    });
  }

  // Production Zoho Mail REST API path:
  // Blocked pending G3 unless CRM_ZOHO_MAIL_ENABLED is explicitly enabled after O-20/O-21 verification.
  // Read-only accounts (default in production unless readOnly === false) refuse outbound dispatch.
  if (account.mode === 'production') {
    const dc: ZohoDataCenter | undefined = config.dataCenter;
    if (!dc || !(dc in ZOHO_API_HOSTS)) {
      return { ok: false, errorClass: 'auth', detail: 'zoho_datacenter_unconfigured_O20' };
    }
    if (!config.zohoAccountId || !config.fromAddress) {
      return { ok: false, errorClass: 'auth', detail: 'zoho_account_config_incomplete_O20' };
    }
    if (!isLocalTestSimulatedMode(env)) {
      if (!isZohoProductionEnabled(env)) {
        return { ok: false, errorClass: 'auth', detail: 'zoho_production_pending_G3' };
      }
      if (config.readOnly !== false) {
        return { ok: false, errorClass: 'auth', detail: 'zoho_account_read_only' };
      }
    }
  }

  const dc: ZohoDataCenter | undefined = config.dataCenter;
  if (!dc || !(dc in ZOHO_API_HOSTS)) {
    return { ok: false, errorClass: 'auth', detail: 'zoho_datacenter_unconfigured_O20' };
  }
  if (!config.zohoAccountId || !config.fromAddress) {
    return { ok: false, errorClass: 'auth', detail: 'zoho_account_config_incomplete_O20' };
  }

  const secret = parseZohoSecret(readSecretBinding(env, account.secret_name));
  if (!secret) {
    return { ok: false, errorClass: 'auth', detail: 'zoho_secret_missing' };
  }

  const tokenRes = await resolveZohoAccessToken(env, dc, secret, fetchFn);
  if (!tokenRes.ok) {
    return { ok: false, errorClass: tokenRes.errorClass, detail: tokenRes.detail };
  }

  const apiHost = ZOHO_API_HOSTS[dc];
  const endpoint = assertAllowedEgressUrl(
    `https://${apiHost}/api/accounts/${encodeURIComponent(config.zohoAccountId)}/messages`,
    [apiHost],
  );

  const payload: Record<string, unknown> = {
    fromAddress: config.fromAddress,
    toAddress: recipientNorm,
    subject: input.subject || 'Following up',
    content: input.bodyText,
    mailFormat: 'plaintext',
    askReceipt: 'no',
  };
  const replyToId = normalizeRfcMessageId(input.inReplyTo);
  if (replyToId) {
    payload.inReplyTo = replyToId;
  }

  let res: Response;
  try {
    res = await fetchNoRedirect(fetchFn, endpoint.toString(), {
      method: 'POST',
      headers: {
        Authorization: `Zoho-oauthtoken ${tokenRes.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Request may already have reached Zoho Mail -> NEVER blind retry!
    return { unknown: true, detail: 'zoho_network_error_ambiguous_delivery' };
  }

  if (res.status === 401 || res.status === 403) {
    return { ok: false, errorClass: 'auth', detail: `zoho_auth_http_${res.status}` };
  }
  if (res.status === 429) {
    return { ok: false, errorClass: 'rate_limited', detail: 'zoho_rate_limited' };
  }
  if (res.status === 400 || res.status === 422) {
    const errText = (await res.text().catch(() => '')).slice(0, 200);
    return { ok: false, errorClass: 'recipient_invalid', detail: `zoho_rejected_${res.status}:${errText}` };
  }
  if (res.status >= 500) {
    // 5xx after POST submit is ambiguous on Zoho (no guaranteed client idempotency key) -> review!
    return { unknown: true, detail: `zoho_server_http_${res.status}_ambiguous` };
  }
  if (!res.ok) {
    return { unknown: true, detail: `zoho_unexpected_http_${res.status}` };
  }

  const data = (await res.json().catch(() => null)) as {
    data?: { messageId?: string; mailId?: string };
    status?: { code?: number };
  } | null;
  const providerMsgId = data?.data?.messageId ?? data?.data?.mailId;
  if (!providerMsgId) {
    return { unknown: true, detail: 'zoho_ack_missing_message_id' };
  }
  return {
    ok: true,
    externalId: String(providerMsgId),
    rfcMessageId: normalizeRfcMessageId(String(providerMsgId)) ?? rfcMessageId,
  };
}

export interface SimulatedZohoPollItem {
  externalEventId: string;
  rfcMessageId?: string;
  inReplyTo?: string;
  references?: string[];
  externalThreadId?: string;
  fromAddress: string;
  subject?: string;
  bodyText: string;
  receivedAt?: number;
}

// Some Zoho accounts supply blank or zero secondary dates even alongside a
// valid receivedTime. Choose the first usable timestamp, never the poll time.
const ZohoMessageTime = z.union([z.string(), z.number()]).nullish().transform((value) => {
  const timestamp = Number(value);
  return Number.isSafeInteger(timestamp) && timestamp > 0 ? timestamp : undefined;
});
const ZohoListSchema = z.object({
  data: z.array(z.object({
    messageId: z.string().min(1).max(160),
    folderId: z.string().nullish(),
    threadId: z.string().nullish(),
    fromAddress: z.string().nullish(),
    toAddress: z.string().nullish(),
    subject: z.string().nullish(),
    receivedTime: ZohoMessageTime,
    sentDateInGMT: ZohoMessageTime,
    headerMessageId: z.string().nullish(),
    inReplyTo: z.string().nullish(),
    references: z.union([z.string(), z.array(z.string())]).nullish(),
  })).max(25),
});
const ZohoHeaderSchema = z.object({ data: z.object({ headerContent: z.string().min(1) }) });
const ZohoContentSchema = z.object({ data: z.object({ content: z.string() }) });

/**
 * Polls inbound emails for a Zoho Mail account using a durable cursor.
 * - Simulated accounts ingest `simulatedMessages` only in `WORKSPACE_ENV === 'local-test'`.
 * - Production accounts call Zoho Mail REST API with exact DC allowlist and bounded limit.
 */
export async function pollZohoMailInbound(
  env: Env,
  account: ChannelAccountRow,
  opts: {
    cursor: string | null;
    limit: number;
    now: number;
    backfillStart?: number;
    folder?: 'inbox' | 'sent';
    filterSeen?: (externalIds: readonly string[]) => Promise<ReadonlySet<string>>;
    simulatedMessages?: readonly SimulatedZohoPollItem[];
  },
  fetchFn: typeof fetch = fetch,
): Promise<AdapterPollOutcome> {
  const config = parseChannelAccountConfig(account.config_json);
  if (account.mode === 'disabled' || account.active !== 1) {
    return { ok: false, errorClass: 'auth', detail: 'channel_account_disabled' };
  }

  if (account.mode === 'simulated') {
    if (!isLocalTestSimulatedMode(env)) {
      return { ok: false, errorClass: 'auth', detail: 'simulated_poll_requires_local_test' };
    }
    const cursorState = parseZohoPollCursor(opts.cursor);
    const items = [...(opts.simulatedMessages ?? [])]
      .sort((a, b) => (a.receivedAt ?? opts.now) - (b.receivedAt ?? opts.now))
      .slice(0, opts.limit);
    const events: AdapterInboundEvent[] = [];
    let maxTs = cursorState.watermarkTs;
    for (const item of items) {
      const fromNorm = normalizeEmail(item.fromAddress);
      if (!fromNorm) continue;
      const receivedAt = item.receivedAt ?? opts.now;
      if (receivedAt > maxTs) maxTs = receivedAt;
      const rfcId = normalizeRfcMessageId(item.rfcMessageId ?? `<${item.externalEventId}@mail.zoho.local>`);
      const inReplyTo = normalizeRfcMessageId(item.inReplyTo);
      const refs = parseRfcReferences(item.references ?? (inReplyTo ? [inReplyTo] : []));
      events.push({
        kind: 'message',
        externalEventId: item.externalEventId,
        channel: 'email',
        receivingAccountId: account.external_id,
        fromEndpoint: fromNorm,
        toEndpoint: config.fromAddress ?? account.external_id,
        externalThreadId: item.externalThreadId ?? null,
        rfcMessageId: rfcId,
        inReplyTo,
        references: refs,
        subject: item.subject?.trim() || 'Email enquiry',
        bodyText: item.bodyText,
        receivedAt,
        rawHashInput: item,
      });
    }
    const nextCursor = maxTs > 0 ? formatZohoPollCursor({ watermarkTs: maxTs, offset: 0 }) : opts.cursor;
    return {
      ok: true,
      events,
      nextCursor,
      more: (opts.simulatedMessages?.length ?? 0) > items.length,
    };
  }

  // Production Zoho Mail REST API polling (verified against live Zoho Mail India in G3):
  // - `/messages/view?folderId=...&start=...&limit=...` returns messages newest-first (`receivedTime` DESC).
  // - Full body (`/folders/{folderId}/messages/{id}/content`) and raw RFC 5322 headers
  //   (`/folders/{folderId}/messages/{id}/header?raw=true` -> `headerContent`) are fetched ONLY for unseen messages,
  //   bounded to stay well under Cloudflare Workers' 50-subrequest limit.
  const dc: ZohoDataCenter | undefined = config.dataCenter;
  if (!dc || !(dc in ZOHO_API_HOSTS) || !config.zohoAccountId) {
    return { ok: false, errorClass: 'auth', detail: 'zoho_account_config_incomplete_O20' };
  }
  if (!isLocalTestSimulatedMode(env) && !isZohoProductionEnabled(env)) {
    return { ok: false, errorClass: 'auth', detail: 'zoho_production_pending_G3' };
  }
  const secret = parseZohoSecret(readSecretBinding(env, account.secret_name));
  if (!secret) {
    return { ok: false, errorClass: 'auth', detail: 'zoho_secret_missing' };
  }
  const tokenRes = await resolveZohoAccessToken(env, dc, secret, fetchFn);
  if (!tokenRes.ok) {
    return { ok: false, errorClass: tokenRes.errorClass, detail: tokenRes.detail };
  }

  const cursorState = parseZohoPollCursor(opts.cursor);
  const isBackfill = typeof opts.backfillStart === 'number' && opts.backfillStart >= 1;
  const apiHost = ZOHO_API_HOSTS[dc];
  const ownEmail = normalizeEmail(config.fromAddress ?? account.external_id);

  type FolderPlan = { folderId?: string; direction: 'inbound' | 'outbound' };
  const folderPlans: FolderPlan[] = [];
  if (opts.folder === 'sent') {
    if (!config.sentFolderId) {
      return { ok: false, errorClass: 'auth', detail: 'zoho_sent_folder_unconfigured' };
    }
    folderPlans.push({ folderId: config.sentFolderId, direction: 'outbound' });
  } else if (opts.folder === 'inbox') {
    folderPlans.push({ folderId: config.folderId, direction: 'inbound' });
  } else {
    folderPlans.push({ folderId: config.folderId, direction: 'inbound' });
    if (config.pollSentCopies && config.sentFolderId) {
      folderPlans.push({ folderId: config.sentFolderId, direction: 'outbound' });
    }
  }

  // Ten message details cost up to 20 external calls. Give each configured
  // folder its own share and reserve headroom for OAuth and both list reads.
  const pageLimit = Math.min(Math.floor(10 / folderPlans.length), Math.max(1, opts.limit));
  const previous = cursorState.folders ?? {};
  const folders = { ...previous };
  const candidates: {
    row: z.infer<typeof ZohoListSchema>['data'][number];
    plan: FolderPlan;
    recTs: number;
  }[] = [];
  let incomplete: Extract<AdapterPollOutcome, { ok: true }>['incomplete'];
  let anyFolderHasMore = false;
  const failedFolders = new Set<FolderPlan['direction']>();
  const rejectFolder = (plan: FolderPlan, detail: string) => {
    failedFolders.add(plan.direction);
    incomplete ??= { detail, errorClass: 'transient' };
  };
  const fallback: ZohoFolderCursor = {
    watermarkTs: cursorState.watermarkTs,
    offset: cursorState.offset,
    highTs: cursorState.watermarkTs,
  };

  // A targeted Inbox poll must never advance Sent (or vice versa).
  folders.inbound ??= fallback;
  if (config.sentFolderId) folders.outbound ??= fallback;
  for (const plan of folderPlans) {
    const prior = previous[plan.direction] ?? fallback;
    const startOffset = isBackfill ? opts.backfillStart! : prior.offset + 1;
    const qs = new URLSearchParams({
      start: String(startOffset),
      limit: String(pageLimit),
      ...(plan.folderId ? { folderId: plan.folderId } : {}),
    });
    const listUrl = assertAllowedEgressUrl(
      `https://${apiHost}/api/accounts/${encodeURIComponent(config.zohoAccountId)}/messages/view?${qs.toString()}`,
      [apiHost],
    );

    let listRes: Response;
    try {
      listRes = await fetchNoRedirect(fetchFn, listUrl.toString(), {
        method: 'GET',
        signal: AbortSignal.timeout(8000),
        headers: { Authorization: `Zoho-oauthtoken ${tokenRes.token}` },
      });
    } catch {
      return { ok: false, errorClass: 'transient', detail: 'zoho_poll_network_error' };
    }
    if (listRes.status === 401 || listRes.status === 403) {
      if (tokenRes.cacheKey && env.OAUTH_KV) {
        await env.OAUTH_KV.delete(tokenRes.cacheKey).catch(() => {});
      }
      return { ok: false, errorClass: 'auth', detail: `zoho_poll_auth_${listRes.status}` };
    }
    if (listRes.status === 429) {
      return { ok: false, errorClass: 'rate_limited', detail: 'zoho_poll_rate_limited' };
    }
    if (!listRes.ok) {
      return { ok: false, errorClass: 'transient', detail: `zoho_poll_http_${listRes.status}` };
    }

    const result = ZohoListSchema.safeParse(await listRes.json().catch(() => null));
    if (!result.success || result.data.data.length > pageLimit) {
      rejectFolder(plan, 'zoho_poll_invalid_list');
      continue;
    }
    const rows = result.data.data;
    const overlapMs = 5 * 60_000;
    const floor = Math.max(0, prior.watermarkTs - overlapMs);
    let highTs = prior.highTs;
    let reachedBoundary = false;
    for (const row of rows) {
      const recTs = row.receivedTime ?? row.sentDateInGMT;
      if (!recTs || (plan.folderId && row.folderId && row.folderId !== plan.folderId)) {
        rejectFolder(plan, 'zoho_poll_invalid_message');
        continue;
      }
      if (!isBackfill && recTs < floor) {
        reachedBoundary = true;
        continue;
      }
      highTs = Math.max(highTs, recTs);
      candidates.push({ row, plan, recTs });
    }
    // A fresh account takes a bounded initial snapshot. Older history is a
    // separate explicit backfill. A burst since the last cron must still drain.
    const continueScan = rows.length === pageLimit && !reachedBoundary &&
      (isBackfill || prior.watermarkTs > 0 || highTs >= opts.now - 15 * 60_000);
    anyFolderHasMore ||= continueScan;
    if (!isBackfill) {
      folders[plan.direction] = continueScan
        ? { watermarkTs: prior.watermarkTs || Math.max(0, opts.now - 15 * 60_000), highTs, offset: prior.offset + rows.length }
        : { watermarkTs: highTs, highTs, offset: 0 };
    }
  }

  const seenIds =
    opts.filterSeen && candidates.length > 0
      ? await opts.filterSeen(candidates.map((c) => String(c.row.messageId)))
      : new Set<string>();

  const events: AdapterInboundEvent[] = [];

  for (const item of candidates) {
    const { row: m, plan } = item;
    const msgIdStr = m.messageId;
    if (seenIds.has(msgIdStr)) continue;

    const fromNorm = plan.direction === 'outbound'
      ? ownEmail ?? extractEmailAddress(m.fromAddress)
      : extractEmailAddress(m.fromAddress);
    const toNorm = plan.direction === 'outbound'
      ? extractEmailAddress(m.toAddress, ownEmail)
      : extractEmailAddress(m.toAddress) ?? ownEmail;
    const folderId = m.folderId || plan.folderId;
    if (!folderId || !fromNorm || (plan.direction === 'outbound' && !toNorm)) {
      rejectFolder(plan, 'zoho_poll_incomplete_address_or_folder');
      continue;
    }

    // A summary is only a preview. Never durably deduplicate it as a complete
    // message when the provider's content or threading headers are unavailable.
    const path = `https://${apiHost}/api/accounts/${encodeURIComponent(config.zohoAccountId)}/folders/${encodeURIComponent(folderId)}/messages/${encodeURIComponent(msgIdStr)}`;
    const [hdrRes, cntRes] = await Promise.all(['header?raw=true', 'content'].map((suffix) =>
      fetchNoRedirect(fetchFn, assertAllowedEgressUrl(`${path}/${suffix}`, [apiHost]).toString(), {
        method: 'GET',
        headers: { Authorization: `Zoho-oauthtoken ${tokenRes.token}` },
        signal: AbortSignal.timeout(8000),
      }).catch(() => null),
    ));
    if (!hdrRes?.ok || !cntRes?.ok) {
      const statuses = [hdrRes?.status, cntRes?.status];
      if (statuses.includes(401) || statuses.includes(403)) {
        if (tokenRes.cacheKey && env.OAUTH_KV) await env.OAUTH_KV.delete(tokenRes.cacheKey);
        return { ok: false, errorClass: 'auth', detail: 'zoho_detail_auth' };
      }
      if (statuses.includes(429)) return { ok: false, errorClass: 'rate_limited', detail: 'zoho_detail_rate_limited' };
      rejectFolder(plan, 'zoho_detail_unavailable');
      continue;
    }
    const header = ZohoHeaderSchema.safeParse(await hdrRes.json().catch(() => null));
    const content = ZohoContentSchema.safeParse(await cntRes.json().catch(() => null));
    if (!header.success || !content.success) {
      rejectFolder(plan, 'zoho_detail_invalid');
      continue;
    }
    const headerContent = header.data.data.headerContent;
    const bodyText = stripZohoHtmlToText(content.data.data.content);
    const rawHdrs = parseRawRfcHeaders(headerContent);
    const rfcId = rawHdrs.messageId ?? normalizeRfcMessageId(m.headerMessageId ?? `<${msgIdStr}@mail.zoho.${dc}>`);
    const inReplyTo = rawHdrs.inReplyTo ?? normalizeRfcMessageId(m.inReplyTo);
    const refs =
      rawHdrs.references.length > 0 ? rawHdrs.references : parseRfcReferences(m.references ?? inReplyTo ?? null);

    events.push({
      kind: 'message',
      direction: plan.direction,
      externalEventId: msgIdStr,
      channel: 'email',
      receivingAccountId: config.zohoAccountId,
      fromEndpoint: fromNorm,
      toEndpoint: toNorm ?? config.fromAddress ?? account.external_id,
      externalThreadId: m.threadId ? String(m.threadId) : null,
      rfcMessageId: rfcId,
      inReplyTo,
      references: refs,
      subject: m.subject?.trim() || 'Email enquiry',
      bodyText: bodyText || '(No text content)',
      receivedAt: item.recTs,
      rawHashInput: {
        messageId: msgIdStr,
        folderId,
        direction: plan.direction,
        receivedTime: item.recTs,
        rfcId,
      },
    });
  }

  events.sort((a, b) => (a.kind === 'message' ? a.receivedAt : 0) - (b.kind === 'message' ? b.receivedAt : 0));
  if (incomplete && !events.length) return { ok: false, ...incomplete };
  for (const direction of failedFolders) folders[direction] = previous[direction] ?? fallback;

  const nextCursor = isBackfill ? opts.cursor : formatZohoPollCursor({
    watermarkTs: Math.max(...Object.values(folders).map((folder) => folder.watermarkTs), 0),
    offset: 0,
    folders,
  });
  return {
    ok: true,
    events,
    nextCursor,
    more: anyFolderHasMore || Boolean(incomplete),
    pageSize: pageLimit,
    incomplete,
  };
}
