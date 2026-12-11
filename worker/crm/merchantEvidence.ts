import { merchantObservationMerge } from './merchantMerge';
import { z } from 'zod';
import {
  MERCHANT_EVIDENCE_KINDS,
  MerchantEvidenceKindSchema,
  MerchantEvidenceRowSchema,
  type MerchantEvidenceFilter,
  type MerchantEvidenceKind,
  type MerchantEvidenceResponse,
  type MerchantEvidenceSummary,
  type MerchantExportImportInput,
  type MerchantExportImportResponse,
  type MerchantSecondaryStream,
} from '../../shared/crm/merchantEvidence';
import {
  parseCanaraBankStatementCsv,
  reconcileBankCreditsWithSettlements,
  type BankReconciliationPreviewInput,
} from '../../shared/crm/bankReconciliation';
import type { Env } from '../auth';
import { importProtectedMerchantExport } from './merchantExports';
import { fetchMerchantJson, merchantCredentials, merchantHistoryStart, merchantMode, type MerchantMode } from './merchantProvider';
import { merchantSourceProgressStatement } from './merchantSources';
import { readMerchantWebhookStatus } from './merchantWebhooks';
import { finalizeCrmReadAuth, loadCrmReadContext, type MCP_CRM_READER } from './read';

const PATHS: Record<MerchantEvidenceKind, string> = {
  payment: 'payments', refund: 'refunds', settlement: 'settlements', dispute: 'disputes',
};
const ID_PREFIX = { payment: 'pay_', refund: 'rfnd_', settlement: 'setl_', dispute: 'disp_' } as const;
const PAGE = 20;
const MAX_OFFSET = 1000;
const DAY = 86400;
const LEASE_MS = 30_000;
const LIST_LIMIT = 30;
const UNAVAILABLE = { status: 404, body: { error: 'not_found' } } as const;
const FORBIDDEN = { status: 403, body: { error: 'forbidden' } } as const;
const RUN_INTERVAL_MS = 15 * 60_000;
const RECENT_SWEEP_INTERVAL_MS = 6 * 60 * 60_000;
const providerMinor = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const providerCurrency = z.string().regex(/^[A-Z]{3}$/);
const providerId = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
type Lease = {
  kind: MerchantEvidenceKind;
  lane: 'history' | 'recent';
  window_start: number;
  window_end: number;
  cycle_end: number;
  page_offset: number;
  failures: number;
};
type Observation = Omit<z.infer<typeof MerchantEvidenceRowSchema>, 'source'>;

const ProviderEntitySchema = z.object({
  id: providerId,
  payment_id: providerId.nullish(),
  status: z.string().regex(/^[a-z_]{1,40}$/).nullish(),
  amount: providerMinor,
  captured: z.boolean().nullish(),
  amount_refunded: providerMinor.nullish(),
  currency: providerCurrency.nullish(),
  fee: providerMinor.nullish(),
  fees: providerMinor.nullish(),
  tax: providerMinor.nullish(),
  fee_currency: providerCurrency.nullish(),
  base_amount: providerMinor.nullish(),
  base_currency: providerCurrency.nullish(),
  order_id: providerId.nullish(),
  settlement_id: providerId.nullish(),
  utr: z.union([providerId, z.literal('')]).nullish(),
  created_at: z.number().int().min(0).max(9999999999),
});

const ProviderListSchema = z.object({
  entity: z.literal('collection'),
  count: z.number().int().min(0).max(PAGE).optional(),
  has_more: z.boolean().optional(),
  items: z.array(ProviderEntitySchema).max(PAGE).optional(),
});
const CursorSchema = z.tuple([z.number().int().nonnegative(), MerchantEvidenceKindSchema, providerId]);

export function normalizeMerchantPage(input: unknown, lease: Lease, now: number) {
  const list = ProviderListSchema.safeParse(input);
  if (!list.success) return null;
  const { count, items, has_more } = list.data;
  if (items === undefined && !(lease.kind === 'dispute' && has_more === false)) return null;
  const entities = items ?? [];
  if (count !== undefined && count !== entities.length) return null;

  const rows: Observation[] = [];
  const ids = new Set<string>();
  for (const item of entities) {
    const currency = item.currency;
    if (!item.id.startsWith(ID_PREFIX[lease.kind]) || ids.has(item.id) ||
      item.created_at < lease.window_start || item.created_at > lease.window_end ||
      (item.payment_id && !item.payment_id.startsWith(ID_PREFIX.payment))) return null;
    ids.add(item.id);
    const fee = item.fee ?? item.fees ?? null;
    const tax = item.tax ?? null;
    rows.push({
      id: item.id,
      kind: lease.kind,
      paymentId: lease.kind === 'payment' ? item.id : item.payment_id ?? null,
      status: item.status ?? null,
      // Razorpay omits currency on refund objects. 'XXX' is the ISO code for
      // amounts without a known currency and is resolved only by exact payment ID.
      currency: currency ?? 'XXX',
      amountMinor: item.amount,
      paymentCaptured: lease.kind === 'payment' ? item.captured ?? null : null,
      paymentRefundedMinor: lease.kind === 'payment' ? item.amount_refunded ?? null : null,
      feeMinor: fee,
      taxMinor: tax,
      feeCurrency: fee === null && tax === null ? null : (item.fee_currency ?? item.base_currency ?? (currency === 'INR' ? 'INR' : null)),
      baseAmountMinor: item.base_amount ?? null,
      baseCurrency: item.base_amount == null ? null : item.base_currency ?? null,
      reference: lease.kind === 'settlement' ? item.utr || null : item.settlement_id ?? item.order_id ?? null,
      createdAt: item.created_at * 1000,
      observedAt: now,
    });
  }
  return { rows, more: has_more ?? entities.length === PAGE };
}

async function refreshOlderMerchantException(env: Env, mode: MerchantMode, fingerprint: string, key: string, now: number) {
  const token = crypto.randomUUID();
  const row = await env.DB.prepare(`UPDATE crm_merchant_evidence SET
    next_watch_at = ?, watch_token = ?
    WHERE (mode, kind, id) = (
      SELECT mode, kind, id FROM crm_merchant_evidence
      WHERE mode = ? AND next_watch_at <= ? AND created_at < ?
        AND status IN ('created', 'authorized', 'pending', 'open', 'under_review', 'action_required', 'in_progress')
      ORDER BY next_watch_at, observed_at, kind, id LIMIT 1)
    AND EXISTS (SELECT 1 FROM crm_merchant_evidence_source WHERE mode = ? AND credential_fingerprint = ?)
    RETURNING kind, id, created_at`)
    .bind(now + LEASE_MS, token, mode, now, now - 14 * DAY * 1000, mode, fingerprint)
    .first<{ kind: MerchantEvidenceKind; id: string; created_at: number }>();
  if (!row) return false;
  const created = Math.floor(row.created_at / 1000);
  const url = new URL(`https://api.razorpay.com/v1/${PATHS[row.kind]}/${encodeURIComponent(row.id)}`);
  const response = await fetchMerchantJson(url, key);
  const page = response.error ? null : normalizeMerchantPage(
    { entity: 'collection', count: 1, items: [response.body] },
    { kind: row.kind, lane: 'recent', window_start: created, window_end: created,
      cycle_end: created, page_offset: 0, failures: 0 }, now);
  const current = page?.rows[0];
  if (!current || current.id !== row.id) {
    await env.DB.prepare(`UPDATE crm_merchant_evidence SET next_watch_at = ?, watch_token = NULL
      WHERE mode = ? AND kind = ? AND id = ? AND watch_token = ?`)
      .bind(now + RECENT_SWEEP_INTERVAL_MS, mode, row.kind, row.id, token).run();
  } else {
    await env.DB.prepare(`UPDATE crm_merchant_evidence SET
      next_watch_at = ?, watch_token = NULL,
      status = COALESCE(?, status), payment_captured = COALESCE(?, payment_captured),
      payment_refunded_minor = COALESCE(?, payment_refunded_minor), fee_minor = COALESCE(?, fee_minor),
      tax_minor = COALESCE(?, tax_minor), fee_currency = COALESCE(?, fee_currency),
      reference = COALESCE(?, reference), observed_at = ?
      WHERE mode = ? AND kind = ? AND id = ? AND watch_token = ? AND observed_at <= ?`)
      .bind(now + DAY * 1000, current.status, current.paymentCaptured === null || current.paymentCaptured === undefined
        ? null : Number(current.paymentCaptured),
        current.paymentRefundedMinor ?? null, current.feeMinor, current.taxMinor, current.feeCurrency,
        current.reference, now, mode, row.kind, row.id, token, now).run();
  }
  return true;
}

/** One dated provider page per scheduled invocation. Never uses a write method or follows a redirect. */
export async function runMerchantEvidenceSweep(env: Env, now = Date.now()): Promise<void> {
  const mode = merchantMode(env);
  const start = merchantHistoryStart(env);
  const cutoff = Math.floor(now / 1000) - 120;
  if (!mode || start === null || start > cutoff) return;
  const credential = await merchantCredentials(env);
  const { key, fingerprint } = credential ?? {};
  // Reserve one quarter of provider opportunities for unresolved old evidence.
  // A vacant watch slot immediately proceeds with normal historical work.
  if (key && fingerprint && Math.floor(now / RUN_INTERVAL_MS) % 4 === 0
    && await refreshOlderMerchantException(env, mode, fingerprint, key, now)) return;
  const token = crypto.randomUUID();
  const lease = await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO crm_merchant_evidence_progress (mode, kind, lane, history_start)
      SELECT ?, value, lane, ? FROM json_each(?) CROSS JOIN (SELECT 'history' lane UNION ALL SELECT 'recent')`)
      .bind(mode, start, JSON.stringify(MERCHANT_EVIDENCE_KINDS)),
    env.DB.prepare(`UPDATE crm_merchant_evidence_progress SET
      lease_until = ?, lease_token = ?,
      window_start = COALESCE(window_start, CASE lane WHEN 'history' THEN MAX(history_start, COALESCE(complete_through + 1, history_start)) ELSE MAX(history_start, ? - ?) END),
      window_end = COALESCE(window_end, CASE lane WHEN 'history' THEN MIN(?, MAX(history_start, COALESCE(complete_through + 1, history_start)) + ? - 1) ELSE ? END),
      cycle_end = COALESCE(cycle_end, ?)
      WHERE (mode, kind, lane) = (SELECT mode, kind, lane FROM crm_merchant_evidence_progress
        WHERE mode = ? AND history_start = ? AND next_run_at <= ? AND lease_until <= ?
          AND (lane = 'recent' OR COALESCE(complete_through, history_start - 1) < ?)
        ORDER BY next_run_at, kind, lane LIMIT 1)
      RETURNING kind, lane, window_start, window_end, cycle_end, page_offset, failures`)
      .bind(now + LEASE_MS, token, cutoff, 14 * DAY, cutoff, 7 * DAY, cutoff, cutoff, mode, start, now, now, cutoff),
    env.DB.prepare('SELECT credential_fingerprint FROM crm_merchant_evidence_source WHERE mode = ?').bind(mode),
  ]);
  const job = lease[1].results[0] as Lease | undefined;
  if (!job) return;

  let failure: string | null = null;
  let page: ReturnType<typeof normalizeMerchantPage> = null;
  const pinned = (lease[2].results[0] as { credential_fingerprint: string } | undefined)?.credential_fingerprint;
  if (!key || !fingerprint) {
    failure = 'credentials_unavailable';
  } else if (pinned && pinned !== fingerprint) {
    failure = 'credential_identity_changed';
  } else {
    const url = new URL(`https://api.razorpay.com/v1/${PATHS[job.kind]}`);
    url.search = new URLSearchParams({
      from: String(job.window_start), to: String(job.window_end), count: String(PAGE), skip: String(job.page_offset),
    }).toString();
    const response = await fetchMerchantJson(url, key);
    failure = response.error;
    if (!failure) {
      page = normalizeMerchantPage(response.body, job, now);
      if (!page) failure = 'provider_page_invalid';
    }
  }

  if (!failure && page?.more && job.page_offset + PAGE > MAX_OFFSET) {
    if (job.window_start === job.window_end) {
      failure = 'provider_window_limit';
    } else {
      await env.DB.prepare(`UPDATE crm_merchant_evidence_progress SET
        window_end = ?, page_offset = 0, lease_until = 0, lease_token = NULL, next_run_at = ?
        WHERE mode = ? AND kind = ? AND lane = ? AND lease_token = ?`)
        .bind(Math.floor((job.window_start + job.window_end) / 2), now + RUN_INTERVAL_MS, mode, job.kind, job.lane, token).run();
      return;
    }
  }
  if (failure || !page) {
    const retryAt = now + Math.min(6 * 60 * 60_000, RUN_INTERVAL_MS * 2 ** Math.min(job.failures, 5));
    await env.DB.prepare(`UPDATE crm_merchant_evidence_progress SET
      lease_until = 0, lease_token = NULL, failures = failures + 1, last_error = ?, next_run_at = ?
      WHERE mode = ? AND kind = ? AND lane = ? AND lease_token = ?`)
      .bind(failure ?? 'provider_page_invalid', retryAt, mode, job.kind, job.lane, token).run();
    return;
  }

  const { rows, more } = page;
  const hasRecentTail = job.lane === 'recent' && job.window_end < job.cycle_end;
  await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO crm_merchant_evidence_source (mode, credential_fingerprint)
      SELECT ?, ? WHERE EXISTS (
        SELECT 1 FROM crm_merchant_evidence_progress WHERE mode = ? AND kind = ? AND lane = ? AND lease_token = ?
      )`).bind(mode, fingerprint, mode, job.kind, job.lane, token),
    env.DB.prepare(`INSERT INTO crm_merchant_evidence (
      mode, kind, id, payment_id, status, currency, amount_minor, payment_captured, payment_refunded_minor, fee_minor, tax_minor,
      fee_currency, base_amount_minor, base_currency, reference, created_at, observed_at)
      SELECT ?, ?, value ->> '$.id', value ->> '$.paymentId', value ->> '$.status',
        value ->> '$.currency', value ->> '$.amountMinor', value ->> '$.paymentCaptured',
        value ->> '$.paymentRefundedMinor', value ->> '$.feeMinor',
        value ->> '$.taxMinor', value ->> '$.feeCurrency', value ->> '$.baseAmountMinor',
        value ->> '$.baseCurrency', value ->> '$.reference', value ->> '$.createdAt', value ->> '$.observedAt'
      FROM json_each(?) WHERE EXISTS (
        SELECT 1 FROM crm_merchant_evidence_progress WHERE mode = ? AND kind = ? AND lane = ? AND lease_token = ?
      ) AND EXISTS (SELECT 1 FROM crm_merchant_evidence_source WHERE mode = ? AND credential_fingerprint = ?)
      ${merchantObservationMerge('provider')}`)
      .bind(mode, job.kind, JSON.stringify(rows), mode, job.kind, job.lane, token, mode, fingerprint),
    env.DB.prepare(`UPDATE crm_merchant_evidence_progress SET
      window_start = ?, window_end = ?, cycle_end = ?, page_offset = ?,
      complete_through = COALESCE(?, complete_through), last_success_at = ?, last_error = NULL, failures = 0,
      lease_until = 0, lease_token = NULL, next_run_at = ?
      WHERE mode = ? AND kind = ? AND lane = ? AND lease_token = ?
        AND EXISTS (SELECT 1 FROM crm_merchant_evidence_source WHERE mode = ? AND credential_fingerprint = ?)`)
      .bind(more ? job.window_start : hasRecentTail ? job.window_end + 1 : null,
        more ? job.window_end : hasRecentTail ? job.cycle_end : null,
        more || hasRecentTail ? job.cycle_end : null, more ? job.page_offset + PAGE : 0,
        more || hasRecentTail ? null : job.window_end, now,
        now + (job.lane === 'recent' && !more && !hasRecentTail ? RECENT_SWEEP_INTERVAL_MS : RUN_INTERVAL_MS),
        mode, job.kind, job.lane, token, mode, fingerprint),
  ]);
}

function merchantProgressStatement(db: D1Database, mode: MerchantMode) {
  return db.prepare(`SELECT kind,
    MAX(CASE WHEN lane = 'history' THEN history_start * 1000 END) historyStart,
    MAX(CASE WHEN lane = 'history' THEN complete_through * 1000 END) completeThrough,
    MAX(last_success_at) lastSuccessAt, MAX(last_error) lastError
    FROM crm_merchant_evidence_progress WHERE mode = ? GROUP BY kind`).bind(mode);
}

function merchantStreams(env: Env, rows: MerchantEvidenceResponse['streams']) {
  const configuredStart = merchantHistoryStart(env);
  return MERCHANT_EVIDENCE_KINDS.map(kind => {
    const stream = rows.find(row => row.kind === kind)
      ?? { kind, historyStart: null, completeThrough: null, lastSuccessAt: null, lastError: null };
    if (configuredStart === null) return { ...stream, lastError: 'history_start_invalid' };
    if (stream.historyStart !== null && stream.historyStart !== configuredStart * 1000) {
      return { ...stream, lastError: 'history_configuration_changed' };
    }
    return env.CRM_MERCHANT_EVIDENCE_MODE === 'live' ? { ...stream, completeThrough: null } : stream;
  });
}

function secondaryMerchantStreams(env: Env, rows: MerchantSecondaryStream[]): MerchantSecondaryStream[] {
  const configuredStart = merchantHistoryStart(env);
  return (['settlement_recon', 'payment_link'] as const).map(kind => {
    const row = rows.find(stream => stream.kind === kind) ?? {
      kind, historyStart: null, completeThrough: null, lastSuccessAt: null, lastError: null, lastQueueDelayMs: null,
    };
    if (configuredStart === null) return { ...row, lastError: 'history_start_invalid' };
    if (row.historyStart !== null && row.historyStart !== configuredStart * 1000) {
      return { ...row, lastError: 'history_configuration_changed' };
    }
    return env.CRM_MERCHANT_EVIDENCE_MODE === 'live' ? { ...row, completeThrough: null } : row;
  });
}

/** Dataset freshness has no provider amounts, transaction identities or other customer data. */
export async function readMerchantCoverage(env: Env) {
  const mode = merchantMode(env);
  if (!mode) return { status: 'disabled' } as const;
  const [[progress, secondary], webhookStatus] = await Promise.all([
    env.DB.batch([merchantProgressStatement(env.DB, mode), merchantSourceProgressStatement(env.DB, mode)]),
    readMerchantWebhookStatus(env, mode),
  ]);
  return {
    status: 'enabled',
    mode,
    streams: merchantStreams(env, progress.results as MerchantEvidenceResponse['streams']),
    secondaryStreams: secondaryMerchantStreams(env, secondary.results as MerchantSecondaryStream[]),
    webhookStatus,
  } as const;
}

// Compute each observation once. Source matching and settlement links use
// EXISTS or correlated counts, so multiple links cannot multiply amounts.
const MERCHANT_CLASSIFICATION = `WITH matched AS (
      SELECT e.*, COALESCE(NULLIF(e.currency,'XXX'), NULLIF(p.currency,'XXX'), 'XXX') original_currency,
        EXISTS (SELECT 1 FROM crm_provider_payments pay JOIN crm_payment_accounts a ON a.id = pay.account_id
          WHERE pay.provider = 'razorpay' AND pay.provider_payment_id = e.payment_id AND a.mode = e.mode) native_found,
        EXISTS (SELECT 1 FROM crm_ext_payments x WHERE x.source_system = 'rebirth-booking' AND x.environment = e.mode
          AND x.payment_ref = e.payment_id) rebirth_found,
        EXISTS (SELECT 1 FROM crm_patron_payment_identities x
          WHERE x.environment = e.mode AND x.payment_id = e.payment_id) patron_found
      FROM crm_merchant_evidence e
      LEFT JOIN crm_merchant_evidence p ON p.mode = e.mode AND p.kind = 'payment' AND p.id = e.payment_id
      WHERE e.mode = ?
    ), classified AS (
      SELECT mode, kind, id, payment_id, status, original_currency AS currency, amount_minor, payment_captured, payment_refunded_minor,
        fee_minor, tax_minor, fee_currency, base_amount_minor, base_currency, reference, created_at, observed_at,
        CASE WHEN kind = 'settlement' THEN 'settlement'
          WHEN native_found + rebirth_found + patron_found > 1 THEN 'conflict'
          WHEN native_found THEN 'native' WHEN rebirth_found THEN 'rebirth'
          WHEN patron_found THEN 'patron' ELSE 'unmatched' END AS source
      FROM matched
    ), reviewed AS (
      SELECT classified.*,
        CASE WHEN kind = 'settlement' THEN (
          SELECT COUNT(*) FROM crm_merchant_settlement_associations a
          JOIN crm_merchant_evidence line ON line.mode = a.mode AND line.kind = a.kind AND line.id = a.id
          WHERE a.mode = classified.mode AND a.settlement_id = classified.id
            AND (a.payment_id IS NULL OR a.payment_id = line.payment_id)
        ) ELSE 0 END AS linked_transactions,
        CASE WHEN (kind = 'payment' AND payment_captured = 1) OR (kind = 'refund' AND status = 'processed')
          THEN NOT EXISTS (
            SELECT 1 FROM crm_merchant_settlement_associations a
            JOIN crm_merchant_evidence settlement ON settlement.mode = a.mode AND settlement.kind = 'settlement'
              AND settlement.id = a.settlement_id AND settlement.status = 'processed'
            WHERE a.mode = classified.mode AND a.kind = classified.kind AND a.id = classified.id
              AND (a.payment_id IS NULL OR a.payment_id = classified.payment_id)
          ) ELSE 0 END AS missing_settlement
      FROM classified
    )`;

function merchantTotalsStatements(db: D1Database, bindings: (number | string)[], predicates: string[] = []) {
  const where = predicates.length ? `WHERE ${predicates.join(' AND ')}` : '';
  const totals = db.prepare(`${MERCHANT_CLASSIFICATION}
    SELECT kind, currency, COUNT(*) AS count,
      SUM(CASE WHEN kind = 'payment' AND payment_captured = 1 THEN 1 ELSE 0 END) AS capturedCount,
      CASE WHEN currency <> 'XXX' THEN SUM(CASE WHEN kind <> 'payment' OR payment_captured = 1 THEN amount_minor ELSE 0 END) END AS amountMinor,
      CASE WHEN kind = 'payment' AND currency <> 'XXX' THEN SUM(amount_minor) END AS attemptedMinor,
      CASE WHEN kind = 'payment' AND currency <> 'XXX' THEN SUM(CASE WHEN payment_captured = 1 THEN amount_minor ELSE 0 END) END AS capturedMinor,
      CASE WHEN kind = 'payment' AND currency <> 'XXX' THEN SUM(CASE WHEN COALESCE(payment_captured,0) = 0 AND status = 'authorized' THEN amount_minor ELSE 0 END) END AS authorizedMinor,
      CASE WHEN kind = 'payment' AND currency <> 'XXX' THEN SUM(CASE WHEN COALESCE(payment_captured,0) = 0 AND status = 'failed' THEN amount_minor ELSE 0 END) END AS failedMinor,
      CASE WHEN kind = 'payment' AND currency <> 'XXX' THEN SUM(CASE WHEN COALESCE(payment_captured,0) = 0 AND COALESCE(status,'') NOT IN ('authorized','failed') THEN amount_minor ELSE 0 END) END AS pendingMinor,
      CASE WHEN kind IN ('settlement','refund') AND currency <> 'XXX' THEN SUM(CASE WHEN status = 'processed' THEN amount_minor ELSE 0 END) END AS processedMinor,
      CASE WHEN kind = 'payment' AND currency <> 'XXX' THEN SUM(payment_refunded_minor) END AS refundedMinor,
      SUM(CASE WHEN currency = fee_currency AND currency <> 'XXX' THEN fee_minor END) AS feeMinor,
      SUM(CASE WHEN currency = fee_currency AND currency <> 'XXX' THEN tax_minor END) AS taxMinor,
      SUM(missing_settlement) AS missingSettlementCount,
      SUM(CASE WHEN kind = 'settlement' AND linked_transactions = 0 THEN 1 ELSE 0 END) AS unlinkedSettlementCount
    FROM reviewed ${where}
    GROUP BY kind, currency ORDER BY kind, currency`).bind(...bindings);
  const costs = db.prepare(`${MERCHANT_CLASSIFICATION}
    SELECT kind, COALESCE(fee_currency, 'XXX') AS currency, COUNT(*) AS count,
      CASE WHEN fee_currency <> 'XXX' THEN SUM(fee_minor) END AS feeMinor,
      CASE WHEN fee_currency <> 'XXX' THEN SUM(tax_minor) END AS taxMinor
    FROM (SELECT * FROM reviewed ${where}) WHERE fee_minor IS NOT NULL OR tax_minor IS NOT NULL
    GROUP BY kind, COALESCE(fee_currency, 'XXX') ORDER BY kind, currency`).bind(...bindings);
  return [totals, costs];
}

export async function readMerchantEvidence(env: Env, actorId: string, tokenHash: string, filter: MerchantEvidenceFilter) {
  const mode = merchantMode(env);
  if (!mode) return UNAVAILABLE;
  const auth = await loadCrmReadContext(env, actorId, tokenHash, 'crm.finance.read');
  if (!auth.ok) return auth;
  if (auth.actor.role !== 'owner') return FORBIDDEN;

  let cursor: z.infer<typeof CursorSchema> | undefined;
  if (filter.cursor) {
    try {
      const result = CursorSchema.safeParse(JSON.parse(filter.cursor));
      if (!result.success) return { status: 400, body: { error: 'invalid_cursor' } } as const;
      cursor = result.data;
    } catch {
      return { status: 400, body: { error: 'invalid_cursor' } } as const;
    }
  }
  const predicates: string[] = [];
  const bindings: (string | number)[] = [mode];
  if (filter.kind) { predicates.push('kind = ?'); bindings.push(filter.kind); }
  if (filter.currency) { predicates.push('currency = ?'); bindings.push(filter.currency); }
  if (filter.source) { predicates.push('source = ?'); bindings.push(filter.source); }
  if (filter.review === 'missing_settlement') predicates.push('missing_settlement = 1');
  if (filter.review === 'unlinked_settlement') predicates.push("kind = 'settlement' AND linked_transactions = 0");
  if (filter.review === 'unknown_currency') predicates.push("currency = 'XXX'");
  const totals = merchantTotalsStatements(env.DB, bindings, predicates);
  if (cursor) { predicates.push('(created_at,kind,id) < (?,?,?)'); bindings.push(...cursor); }
  const [progress, secondary, paymentLinks, byKindCurr, costs, page] = await env.DB.batch([
    merchantProgressStatement(env.DB, mode),
    merchantSourceProgressStatement(env.DB, mode),
    env.DB.prepare(`SELECT id, status, currency, amount_minor amountMinor, amount_paid_minor amountPaidMinor,
      accept_partial, created_at createdAt, observed_at observedAt FROM crm_merchant_payment_links
      WHERE mode = ? ORDER BY created_at DESC, id DESC LIMIT 10`).bind(mode),
    ...totals,
    env.DB.prepare(`${MERCHANT_CLASSIFICATION}
    SELECT id, kind, payment_id paymentId, linked_transactions linkedTransactionCount, source, status, currency, amount_minor amountMinor, payment_captured,
      payment_refunded_minor paymentRefundedMinor,
      fee_minor feeMinor, tax_minor taxMinor, fee_currency feeCurrency, base_amount_minor baseAmountMinor,
      base_currency baseCurrency, reference, created_at createdAt, observed_at observedAt,
      (SELECT json_group_array(settlement_id) FROM (
        SELECT settlement_id FROM crm_merchant_settlement_associations a
        WHERE a.mode = reviewed.mode AND a.kind = reviewed.kind AND a.id = reviewed.id
          AND (a.kind <> 'refund' OR a.payment_id IS NULL OR a.payment_id = reviewed.payment_id)
        ORDER BY settlement_id LIMIT 10
      )) settlement_matches,
      (SELECT json_group_array(link_id) FROM (
        SELECT link_id FROM crm_merchant_payment_link_associations l
        WHERE l.mode = reviewed.mode AND l.payment_id = reviewed.payment_id ORDER BY link_id LIMIT 10
      )) payment_link_matches,
      (SELECT json_group_array(json_object('pageId', payment_page_id, 'pageTitle', page_title, 'itemName', item_name)) FROM (
        SELECT payment_page_id, page_title, item_name FROM crm_merchant_payment_page_associations pp
        WHERE pp.mode = reviewed.mode AND pp.payment_id = reviewed.payment_id ORDER BY payment_page_id, item_name LIMIT 10
      )) payment_page_matches
    FROM reviewed ${predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''}
    ORDER BY created_at DESC, kind DESC, id DESC LIMIT ?`).bind(...bindings, LIST_LIMIT + 1),
  ]);
  const lastAuth = await finalizeCrmReadAuth(env, actorId, tokenHash, { requiredCap: 'crm.finance.read' });
  if (!lastAuth.ok) return lastAuth;
  if (lastAuth.actor.role !== 'owner') return FORBIDDEN;

  const streams = merchantStreams(env, progress.results as MerchantEvidenceResponse['streams']);
  const rows = (page.results as (MerchantEvidenceResponse['rows'][number] & { payment_captured: number | null; settlement_matches: string; payment_link_matches: string; payment_page_matches: string })[])
    .slice(0, LIST_LIMIT).map(({ payment_captured, settlement_matches, payment_link_matches, payment_page_matches, ...row }) => ({
      settlementMatches: JSON.parse(settlement_matches) as string[],
      paymentLinkMatches: JSON.parse(payment_link_matches) as string[],
      paymentPageMatches: JSON.parse(payment_page_matches) as NonNullable<MerchantEvidenceResponse['rows'][number]['paymentPageMatches']>,
      ...row, paymentCaptured: payment_captured === null ? null : payment_captured === 1,
    }));
  const last = rows.at(-1);
  const nextCursor = page.results.length > LIST_LIMIT && last ? JSON.stringify([last.createdAt, last.kind, last.id]) : null;
  type PaymentLink = NonNullable<MerchantEvidenceResponse['recentPaymentLinks']>[number];
  const recentPaymentLinks = (paymentLinks.results as (Omit<PaymentLink, 'acceptsPartial'> & { accept_partial: number })[])
    .map(({ accept_partial, ...link }) => ({ ...link, acceptsPartial: accept_partial === 1 }));
  const secondaryStreams = secondaryMerchantStreams(env, secondary.results as MerchantSecondaryStream[]);
  const webhookStatus = await readMerchantWebhookStatus(env, mode);
  const body: MerchantEvidenceResponse = {
    mode, streams, secondaryStreams, webhookStatus, recentPaymentLinks, rows, nextCursor,
    byKindAndCurrency: byKindCurr.results as MerchantEvidenceSummary['byKindAndCurrency'],
    feesByCurrency: costs.results as MerchantEvidenceSummary['feesByCurrency'],
  };
  return { status: 200, body } as const;
}

/**
 * Owner-only protected Razorpay Dashboard CSV export import.
 * Strictly strips PII, records non-PII stream checkpoints, and never posts to crm_ledger_entries.
 */
export async function importMerchantEvidenceExport(
  env: Env,
  actorId: string,
  tokenHash: string,
  input: MerchantExportImportInput,
) {
  const mode = merchantMode(env);
  if (!mode) return UNAVAILABLE;
  const auth = await loadCrmReadContext(env, actorId, tokenHash, 'crm.finance.read');
  if (!auth.ok) return auth;
  if (auth.actor.role !== 'owner') return FORBIDDEN;

  const totalBytes = [
    input.paymentsCsv,
    input.refundsCsv,
    input.settlementsCsv,
    input.settlementReconCsv,
    input.disputesCsv,
    input.paymentPagesCsv,
    input.paymentLinksCsv,
  ].reduce((sum, s) => sum + (s ? s.length : 0), 0);
  if (totalBytes > 2_000_000) {
    return { status: 413, body: { error: 'export_too_large' } } as const;
  }

  let result;
  try {
    result = await importProtectedMerchantExport(env.DB, mode, {
      ...input,
      historyStartSec: merchantHistoryStart(env),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'invalid_export_csv';
    return { status: 400, body: { error: msg } } as const;
  }

  const lastAuth = await finalizeCrmReadAuth(env, actorId, tokenHash, { requiredCap: 'crm.finance.read' });
  if (!lastAuth.ok) return lastAuth;
  if (lastAuth.actor.role !== 'owner') return FORBIDDEN;

  const body: MerchantExportImportResponse = { mode, ...result };
  return { status: 200, body } as const;
}

/**
 * Owner-only consolidated merchant evidence summary in original currencies.
 * Separated from CRM ledger entries and bank receipts; safe for owner-authorised MCP/Assistant reads.
 */
export async function readMerchantEvidenceSummary(env: Env, actorId: string, tokenHash: string | typeof MCP_CRM_READER) {
  const mode = merchantMode(env);
  if (!mode) return UNAVAILABLE;
  const auth = await loadCrmReadContext(env, actorId, tokenHash, 'crm.finance.read');
  if (!auth.ok) return auth;
  if (auth.actor.role !== 'owner') return FORBIDDEN;

  const [progress, secondary, byKindCurr, costs, bySource, counts] = await env.DB.batch([
    merchantProgressStatement(env.DB, mode),
    merchantSourceProgressStatement(env.DB, mode),
    ...merchantTotalsStatements(env.DB, [mode]),
    env.DB.prepare(`${MERCHANT_CLASSIFICATION}
      SELECT source, COUNT(*) AS count FROM classified GROUP BY source`).bind(mode),
    env.DB.prepare(`SELECT
      (SELECT COUNT(*) FROM crm_merchant_payment_page_associations WHERE mode = ?) AS paymentPageAssociations,
      (SELECT COUNT(*) FROM crm_merchant_payment_links WHERE mode = ?) AS paymentLinks,
      (SELECT COUNT(*) FROM crm_merchant_settlement_associations WHERE mode = ?) AS settlementAssociations`).bind(mode, mode, mode),
  ]);

  const lastAuth = await finalizeCrmReadAuth(env, actorId, tokenHash, { requiredCap: 'crm.finance.read' });
  if (!lastAuth.ok) return lastAuth;
  if (lastAuth.actor.role !== 'owner') return FORBIDDEN;

  const sourceCounts = { native: 0, rebirth: 0, patron: 0, settlement: 0, unmatched: 0, conflict: 0 };
  for (const row of bySource.results as { source: keyof typeof sourceCounts; count: number }[]) {
    if (row.source in sourceCounts) sourceCounts[row.source] = Number(row.count) || 0;
  }
  const cRow = (counts.results[0] as { paymentPageAssociations: number; paymentLinks: number; settlementAssociations: number } | undefined)
    ?? { paymentPageAssociations: 0, paymentLinks: 0, settlementAssociations: 0 };

  const body: MerchantEvidenceSummary = {
    mode,
    byKindAndCurrency: byKindCurr.results as MerchantEvidenceSummary['byKindAndCurrency'],
    feesByCurrency: costs.results as MerchantEvidenceSummary['feesByCurrency'],
    bySource: sourceCounts,
    paymentPageAssociations: Number(cRow.paymentPageAssociations) || 0,
    paymentLinks: Number(cRow.paymentLinks) || 0,
    settlementAssociations: Number(cRow.settlementAssociations) || 0,
    streams: merchantStreams(env, progress.results as MerchantEvidenceResponse['streams']),
    secondaryStreams: secondaryMerchantStreams(env, secondary.results as MerchantSecondaryStream[]),
    webhookStatus: await readMerchantWebhookStatus(env, mode),
    note: 'Provider observations only. Payment amountMinor equals capturedMinor. Use attemptedMinor for all attempts. Fees and tax are grouped separately by kind and fee currency. Refund totals can overlap refund events. Use processedMinor for processed refunds and settlements. Unknown currencies have no monetary totals. No verified bank receipts or revenue are inferred.',
  };
  return { status: 200, body } as const;
}

/**
 * Owner-only stateless read-only reconciliation preview matching finance-authorised Canara Bank
 * statement CSV credits against observed Razorpay provider settlements by exact UTR and amount.
 * Never stores raw bank statements and never writes to crm_ledger_entries.
 */
export async function previewBankReconciliation(
  env: Env,
  actorId: string,
  tokenHash: string,
  input: BankReconciliationPreviewInput,
) {
  const mode = merchantMode(env);
  if (!mode) return UNAVAILABLE;
  const auth = await loadCrmReadContext(env, actorId, tokenHash, 'crm.finance.read');
  if (!auth.ok) return auth;
  if (auth.actor.role !== 'owner') return FORBIDDEN;

  let parsed;
  try {
    parsed = parseCanaraBankStatementCsv(input.statementCsv, input.currency);
  } catch (error) {
    return { status: 400, body: { error: error instanceof Error ? error.message : 'invalid_bank_statement_csv' } } as const;
  }

  const { results } = await env.DB.prepare(
    `SELECT id, status, currency, amount_minor AS amountMinor, reference AS utr, created_at AS createdAt
     FROM crm_merchant_evidence
     WHERE mode = ? AND kind = 'settlement'
     ORDER BY created_at DESC LIMIT 500`,
  ).bind(mode).all<{
    id: string;
    status: string | null;
    currency: string;
    amountMinor: number;
    utr: string | null;
    createdAt: number;
  }>();

  const lastAuth = await finalizeCrmReadAuth(env, actorId, tokenHash, { requiredCap: 'crm.finance.read' });
  if (!lastAuth.ok) return lastAuth;
  if (lastAuth.actor.role !== 'owner') return FORBIDDEN;

  const preview = reconcileBankCreditsWithSettlements(
    input.beneficiaryAccountLabel,
    input.currency,
    parsed.credits,
    parsed.skippedRows,
    results,
  );
  return { status: 200, body: { mode, ...preview } } as const;
}
