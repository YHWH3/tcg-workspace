import { z } from 'zod';
import type { Env } from '../auth';
import { fetchMerchantJson, merchantCredentials, merchantHistoryStart, type MerchantMode } from './merchantProvider';
import { normalizeMerchantPaymentLinkDetail, normalizeMerchantPaymentLinkPage } from './merchantMetadata';

const PAGE = 5;
const DAY = 86400;
const LEASE_MS = 30_000;
const MAX_OFFSET = 1000;
const SLOT_INTERVAL_MS = 180_000;
const RECENT_INTERVAL_MS = 6 * 60 * 60_000;
const KINDS = ['settlement_recon', 'payment_link'] as const;
type SourceKind = typeof KINDS[number];
type SourceJob = {
  kind: SourceKind; lane: 'history' | 'recent'; complete_through: number | null;
  window_start: number | null; window_end: number | null; cycle_end: number | null; page_offset: number; failures: number; next_run_at: number;
};

const PaymentId = z.string().regex(/^pay_[A-Za-z0-9]+$/);
const SettlementId = z.string().regex(/^setl_[A-Za-z0-9]+$/);
const SettlementPage = z.object({
  entity: z.literal('collection'),
  count: z.number().int().min(0).max(PAGE),
  items: z.array(z.object({
    type: z.string(),
    entity_id: z.string(),
    payment_id: PaymentId.nullish(),
    settlement_id: SettlementId.nullish(),
    settled: z.boolean(),
  })).max(PAGE),
});

export function normalizeSettlementAssociationPage(input: unknown, observedAt: number) {
  const parsed = SettlementPage.safeParse(input);
  if (!parsed.success || parsed.data.count !== parsed.data.items.length) return null;
  const rows = [];
  for (const item of parsed.data.items) {
    if (item.type !== 'payment' && item.type !== 'refund') continue;
    if (item.type === 'payment' ? !PaymentId.safeParse(item.entity_id).success
      : !/^rfnd_[A-Za-z0-9]+$/.test(item.entity_id)) return null;
    if (!item.settled || !item.settlement_id) continue;
    if (item.type === 'payment' && item.payment_id && item.payment_id !== item.entity_id) return null;
    rows.push({
      kind: item.type, id: item.entity_id, settlementId: item.settlement_id,
      paymentId: item.type === 'payment' ? item.entity_id : item.payment_id ?? null, observedAt,
    });
  }
  return { rows, more: parsed.data.count === PAGE };
}

function sourceWindow(job: SourceJob, seed: number, cutoff: number) {
  const from = job.window_start ?? (job.lane === 'history' ? (job.complete_through ?? seed - 1) + 1 : seed);
  if (job.kind === 'payment_link') {
    const start = job.window_start ?? (job.lane === 'recent' ? Math.max(seed, cutoff - 14 * DAY) : from);
    return { from: start, to: job.window_end ?? Math.min(cutoff, start + 7 * DAY - 1) };
  }
  // Reconciliation periods are provider settlement dates, not payment creation dates.
  // Query whole days, including for an incomplete recent day that gets reread.
  const start = job.window_start ?? Math.floor(from / DAY) * DAY;
  return { from: start, to: job.window_end ?? start + DAY - 1 };
}

async function refreshOlderPaymentLink(env: Env, mode: MerchantMode, fingerprint: string, key: string, now: number) {
  const row = await env.DB.prepare(`SELECT id FROM crm_merchant_payment_links
    WHERE mode = ? AND created_at < ? AND status IN ('created', 'partially_paid') AND observed_at <= ?
      AND EXISTS (SELECT 1 FROM crm_merchant_evidence_source WHERE mode = ? AND credential_fingerprint = ?)
    ORDER BY observed_at ASC, id ASC LIMIT 1`)
    .bind(mode, now - 14 * DAY * 1000, now - RECENT_INTERVAL_MS, mode, fingerprint)
    .first<{ id: string }>();
  if (!row) return false;
  const url = new URL(`https://api.razorpay.com/v1/payment_links/${encodeURIComponent(row.id)}`);
  const answer = await fetchMerchantJson(url, key);
  const detail = answer.error ? null : normalizeMerchantPaymentLinkDetail(answer.body, row.id, now);
  if (!detail) {
    await env.DB.prepare(`UPDATE crm_merchant_payment_links SET observed_at = ?
      WHERE mode = ? AND id = ? AND observed_at <= ?`)
      .bind(now, mode, row.id, now).run();
    return true;
  }
  const sourceGuard = `EXISTS (SELECT 1 FROM crm_merchant_evidence_source WHERE mode = ? AND credential_fingerprint = ?)`;
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(`UPDATE crm_merchant_payment_links SET
      status = ?, amount_paid_minor = ?, order_id = COALESCE(?, order_id),
      payment_ids = ?, expires_at = COALESCE(?, expires_at), observed_at = ?
      WHERE mode = ? AND id = ? AND observed_at <= ? AND ${sourceGuard}`)
      .bind(
        detail.status, detail.amountPaidMinor, detail.orderId,
        JSON.stringify(detail.paymentIds), detail.expiresAt, now,
        mode, detail.id, now, mode, fingerprint,
      ),
  ];
  if (detail.paymentIds.length > 0) {
    stmts.push(
      env.DB.prepare(`INSERT OR IGNORE INTO crm_merchant_payment_link_associations
        SELECT ?, payment.value, ? FROM json_each(?) payment WHERE ${sourceGuard}`)
        .bind(mode, detail.id, JSON.stringify(detail.paymentIds), mode, fingerprint),
    );
  }
  await env.DB.batch(stmts);
  return true;
}

export async function runMerchantSourceSweep(env: Env, scheduledTime: number, now = Date.now()) {
  const credential = await merchantCredentials(env);
  const start = merchantHistoryStart(env);
  if (!credential || start === null) return;
  const { mode, key, fingerprint } = credential;
  const cutoff = Math.floor(now / 1000) - 120;
  if (start > cutoff) return;
  // Reserve 1/4 of secondary slots for older unresolved payment link detail refresh.
  // A vacant watch slot falls straight through to normal history/recent scanning.
  if (Math.floor(now / SLOT_INTERVAL_MS) % 4 === 0 && await refreshOlderPaymentLink(env, mode, fingerprint, key, now)) {
    return;
  }
  const token = crypto.randomUUID();
  const [,, lease] = await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO crm_merchant_evidence_source (mode, credential_fingerprint) VALUES (?,?)`)
      .bind(mode, fingerprint),
    env.DB.prepare(`INSERT OR IGNORE INTO crm_merchant_source_progress (mode, kind, lane, history_start, next_run_at)
      SELECT ?, kind.value, lane.value, ?, ? FROM json_each(?) kind CROSS JOIN json_each(?) lane`)
      .bind(mode, start, now, JSON.stringify(KINDS), JSON.stringify(['history', 'recent'])),
    env.DB.prepare(`UPDATE crm_merchant_source_progress SET lease_until = ?, lease_token = ?
      WHERE (mode, kind, lane) = (
        SELECT mode, kind, lane FROM crm_merchant_source_progress
        WHERE mode = ? AND history_start = ? AND next_run_at <= ? AND lease_until <= ?
          AND (lane = 'recent' OR COALESCE(complete_through, history_start - 1) < ?)
        ORDER BY next_run_at, lane DESC, kind LIMIT 1
      ) AND EXISTS (SELECT 1 FROM crm_merchant_evidence_source WHERE mode = ? AND credential_fingerprint = ?)
      RETURNING kind, lane, complete_through, window_start, window_end, cycle_end, page_offset, failures, next_run_at`)
      .bind(now + LEASE_MS, token, mode, start, now, now, Math.floor(cutoff / DAY) * DAY - 1, mode, fingerprint),
  ]);
  const job = lease.results[0] as SourceJob | undefined;
  if (!job) return;
  const seed = job.kind === 'settlement_recon' && job.lane === 'recent'
    ? Math.max(start, Math.floor(cutoff / DAY) * DAY - DAY)
    : start;
  const cycleEnd = job.cycle_end ?? cutoff;
  const { from, to } = sourceWindow(job, seed, cycleEnd);
  const url = new URL(job.kind === 'payment_link' ? 'https://api.razorpay.com/v1/payment_links'
    : 'https://api.razorpay.com/v1/settlements/recon/combined');
  url.searchParams.set('count', String(PAGE));
  url.searchParams.set('skip', String(job.page_offset));
  if (job.kind === 'payment_link') {
    url.searchParams.set('from', String(from));
    url.searchParams.set('to', String(to));
  } else {
    const [year, month, day] = new Date(from * 1000).toISOString().slice(0, 10).split('-');
    url.searchParams.set('year', year);
    url.searchParams.set('month', month);
    url.searchParams.set('day', day);
  }
  const answer = await fetchMerchantJson(url, key);

  const observedDelay = Math.max(0, now - job.next_run_at);
  console.log('merchant_source_slot', job.kind, job.lane, Math.max(0, now - scheduledTime), observedDelay);
  const fence = [mode, job.kind, job.lane, token, mode, fingerprint];
  const activeLease = `EXISTS (SELECT 1 FROM crm_merchant_source_progress
      WHERE mode = ? AND kind = ? AND lane = ? AND lease_token = ?)
    AND EXISTS (SELECT 1 FROM crm_merchant_evidence_source WHERE mode = ? AND credential_fingerprint = ?)`;
  const links = job.kind === 'payment_link' && !answer.error ? normalizeMerchantPaymentLinkPage(answer.body,
    { windowStart: from, windowEnd: to, pageSize: PAGE }, now) : null;
  const recon = job.kind === 'settlement_recon' && !answer.error ? normalizeSettlementAssociationPage(answer.body, now) : null;
  const page = links ?? recon;
  if (page?.more && job.page_offset + PAGE > MAX_OFFSET && job.kind === 'payment_link' && from < to) {
    await env.DB.prepare(`UPDATE crm_merchant_source_progress SET
      window_start = ?, window_end = ?, cycle_end = ?, page_offset = 0, next_run_at = ?, lease_until = 0, lease_token = NULL
      WHERE mode = ? AND kind = ? AND lane = ? AND lease_token = ?`)
      .bind(from, Math.floor((from + to) / 2), cycleEnd, now, mode, job.kind, job.lane, token).run();
    return;
  }
  if (!page || (page.more && job.page_offset + PAGE > MAX_OFFSET)) {
    await env.DB.prepare(`UPDATE crm_merchant_source_progress
      SET failures = failures + 1, last_error = ?, next_run_at = ?, last_queue_delay_ms = ?, lease_until = 0, lease_token = NULL
      WHERE mode = ? AND kind = ? AND lane = ? AND lease_token = ?`)
      .bind(answer.error ?? (page ? 'provider_window_limit' : 'provider_page_invalid'),
        now + Math.min(RECENT_INTERVAL_MS, 180_000 * 2 ** Math.min(job.failures, 7)), observedDelay,
        mode, job.kind, job.lane, token).run();
    return;
  }
  const operations: D1PreparedStatement[] = [];
  if (recon?.rows.length) operations.push(env.DB.prepare(`INSERT INTO crm_merchant_settlement_associations
    SELECT ?, value ->> '$.kind', value ->> '$.id', value ->> '$.settlementId', value ->> '$.paymentId', value ->> '$.observedAt'
    FROM json_each(?) WHERE ${activeLease}
    ON CONFLICT (mode, kind, id, settlement_id) DO UPDATE SET
      payment_id = COALESCE(excluded.payment_id, payment_id), observed_at = excluded.observed_at
    WHERE excluded.observed_at >= crm_merchant_settlement_associations.observed_at`)
    .bind(mode, JSON.stringify(recon.rows), ...fence));
  if (links?.rows.length) {
    const payload = JSON.stringify(links.rows);
    operations.push(env.DB.prepare(`INSERT INTO crm_merchant_payment_links
      SELECT ?, value ->> '$.id', value ->> '$.status', value ->> '$.currency', value ->> '$.amountMinor',
      value ->> '$.amountPaidMinor', value ->> '$.acceptPartial', value ->> '$.firstMinPartialMinor',
      value ->> '$.nativeReference', value ->> '$.orderId', value -> '$.paymentIds',
      value ->> '$.createdAt', value ->> '$.expiresAt', value ->> '$.observedAt'
      FROM json_each(?) WHERE ${activeLease}
      ON CONFLICT (mode, id) DO UPDATE SET
        status = excluded.status, amount_paid_minor = excluded.amount_paid_minor,
        order_id = COALESCE(excluded.order_id, order_id), payment_ids = excluded.payment_ids,
        expires_at = excluded.expires_at, observed_at = excluded.observed_at
      WHERE excluded.observed_at >= crm_merchant_payment_links.observed_at`).bind(mode, payload, ...fence));
    operations.push(env.DB.prepare(`INSERT OR IGNORE INTO crm_merchant_payment_link_associations
      SELECT ?, payment.value, link.value ->> '$.id'
      FROM json_each(?) link CROSS JOIN json_each(link.value, '$.paymentIds') payment WHERE ${activeLease}`)
      .bind(mode, payload, ...fence));
  }
  const continueRecent = job.lane === 'recent' && to < cycleEnd
    && (job.kind === 'payment_link' || to < Math.floor(cycleEnd / DAY) * DAY);
  operations.push(env.DB.prepare(`UPDATE crm_merchant_source_progress
    SET window_start = ?, window_end = ?, cycle_end = ?, page_offset = ?, complete_through = COALESCE(?, complete_through),
      last_success_at = ?, last_queue_delay_ms = ?, last_error = NULL, failures = 0, next_run_at = ?,
      lease_token = NULL, lease_until = 0
    WHERE mode = ? AND kind = ? AND lane = ? AND lease_token = ?`)
    .bind(page.more ? from : continueRecent ? to + 1 : null, page.more ? to : null,
      page.more || continueRecent ? cycleEnd : null, page.more ? job.page_offset + PAGE : 0,
      page.more || continueRecent ? null : Math.min(to, cycleEnd), now, observedDelay,
      now + (job.lane === 'recent' && !page.more && !continueRecent ? RECENT_INTERVAL_MS : 0), mode, job.kind, job.lane, token));
  await env.DB.batch(operations);
}

export function merchantSourceProgressStatement(db: D1Database, mode: MerchantMode) {
  return db.prepare(`SELECT kind,
    MAX(CASE WHEN lane = 'history' THEN history_start * 1000 END) historyStart,
    MAX(CASE WHEN lane = 'history' THEN complete_through * 1000 END) completeThrough,
    MAX(last_success_at) lastSuccessAt, MAX(last_error) lastError,
    MAX(last_queue_delay_ms) lastQueueDelayMs
    FROM crm_merchant_source_progress WHERE mode = ? GROUP BY kind`).bind(mode);
}
