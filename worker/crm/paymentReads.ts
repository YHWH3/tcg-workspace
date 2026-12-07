import {
  CrmPaymentAccountDtoSchema,
  CrmPaymentLinkDtoSchema,
  CrmPaymentReviewDtoSchema,
  CrmProviderPaymentDtoSchema,
  CrmProviderRefundDtoSchema,
  NativePaymentsResponseSchema,
  type CrmPaymentAccountDto,
  type CrmPaymentLinkDto,
  type CrmPaymentReviewDto,
  type NativePaymentsResponse,
  type PaymentAccountMode,
  type PaymentProvider,
  type PaymentReviewKind,
} from '../../shared/crm/payments';
import type { Env } from '../auth';
import { createReadGate } from '../readAccess';
import { paymentTransportAvailable, type PaymentAccountRow } from './adapters/paymentTransport';
import type { PaymentLinkRow, ProviderPaymentRow, ProviderRefundRow } from './payments';
import {
  actorGrantsStmt,
  crmReaderStmt,
  evaluateCrmReadAuthRows,
  finalizeCrmReadAuth,
  loadReadableTaskRecords,
  type CrmReadCredential,
  type CrmGrantRow,
  type CrmSessionRow,
} from './read';
import { readSecretBinding } from './adapters/types';
import { evaluateCapability, isCrmEnabled } from './rules';

/*
 * P5B shared, permission-checked read service for native payments (crm-p5b-v1 §8). The browser route and any future
 * AI/MCP read tool call this same function with the caller's identity: there is no privileged alternative path.
 * Requires `crm.finance.read`; every row tied to a booking or membership is shown only when its Person (and, for
 * bookings, its Event) is readable through the ReadGate. Private checkout URLs only reach `crm.finance.record`
 * holders. Raw provider payloads are never stored, so they can never be returned.
 */

export interface PaymentReviewRow {
  id: string;
  kind: PaymentReviewKind;
  dedupe_key: string;
  status: 'open' | 'resolved' | 'dismissed';
  account_id: string | null;
  object_type: 'booking' | 'membership' | null;
  object_id: string | null;
  link_id: string | null;
  provider_payment_id: string | null;
  provider_refund_id: string | null;
  amount_minor: number | null;
  currency: string | null;
  detail_json: string;
  opened_at: number;
  resolved_by: string | null;
  resolved_at: number | null;
  resolution_note: string | null;
  rev: number;
  updated_at: number;
}

export const NATIVE_PAYMENT_LIST_LIMIT = 100;

export function mapAccountDto(env: Env, r: PaymentAccountRow): CrmPaymentAccountDto {
  return CrmPaymentAccountDtoSchema.parse({
    id: r.id,
    provider: r.provider,
    label: r.label,
    mode: r.mode,
    providerAccountId: r.provider_account_id,
    credentialsConfigured: r.provider === 'simulated' || readSecretBinding(env, r.key_secret_name) !== null,
    webhookSecretConfigured: readSecretBinding(env, r.webhook_secret_name) !== null,
    allowPartial: r.allow_partial === 1,
    transportAvailable: paymentTransportAvailable(env, r),
    rev: r.rev,
    updatedAt: r.updated_at,
  });
}

export function mapReviewDto(r: PaymentReviewRow): CrmPaymentReviewDto {
  let detail: Record<string, string | number | boolean | null> = {};
  try {
    const parsed = JSON.parse(r.detail_json) as Record<string, unknown>;
    for (const [k, v] of Object.entries(parsed)) {
      if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') detail[k] = v;
    }
  } catch {
    detail = {};
  }
  return CrmPaymentReviewDtoSchema.parse({
    id: r.id,
    kind: r.kind,
    status: r.status,
    objectType: r.object_type,
    objectId: r.object_id,
    linkId: r.link_id,
    providerPaymentId: r.provider_payment_id,
    providerRefundId: r.provider_refund_id,
    amountMinor: r.amount_minor,
    currency: r.currency,
    detail,
    openedAt: r.opened_at,
    resolvedBy: r.resolved_by,
    resolvedAt: r.resolved_at,
    resolutionNote: r.resolution_note,
    rev: r.rev,
  });
}

function mapLinkDto(
  r: PaymentLinkRow & { provider: PaymentProvider; mode: PaymentAccountMode; received_minor: number },
  includeUrl: boolean,
): CrmPaymentLinkDto {
  return CrmPaymentLinkDtoSchema.parse({
    id: r.id,
    paymentRequestId: r.payment_request_id,
    accountId: r.account_id,
    provider: r.provider,
    mode: r.mode,
    objectType: r.object_type,
    objectId: r.object_id,
    personId: r.person_id,
    amountMinor: r.amount_minor,
    currency: r.currency,
    acceptPartial: r.accept_partial === 1,
    state: r.state,
    receivedMinor: Number(r.received_minor ?? 0),
    shortUrl: includeUrl && (r.state === 'issued' || r.state === 'partially_paid') ? r.short_url : null,
    expiresAt: r.expires_at,
    attempts: r.attempts,
    outcomeUnknown: (r.state === 'creating' || r.state === 'cancelling') && r.attempts > 0,
    rev: r.rev,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  });
}

const LINK_SELECT = `SELECT l.*, a.provider AS provider, a.mode AS mode,
  COALESCE((SELECT SUM(p.amount_minor) FROM crm_provider_payments p WHERE p.link_id = l.id AND p.disposition = 'ledger'), 0) AS received_minor
  FROM crm_payment_links l JOIN crm_payment_accounts a ON a.id = l.account_id`;

/** Command-internal reload after an authorised command (the command already fenced authority). */
export async function loadLinkDto(env: Env, linkId: string, includeUrl: boolean): Promise<CrmPaymentLinkDto | null> {
  const row = await env.DB
    .prepare(`${LINK_SELECT} WHERE l.id = ?`)
    .bind(linkId)
    .first<PaymentLinkRow & { provider: PaymentProvider; mode: PaymentAccountMode; received_minor: number }>();
  return row ? mapLinkDto(row, includeUrl) : null;
}

export interface NativePaymentsFilter {
  objectType?: 'booking' | 'membership';
  objectId?: string;
  accountMode?: PaymentAccountMode;
}

export async function readNativePayments(
  env: Env,
  actorId: string,
  tokenHash: CrmReadCredential,
  filter: NativePaymentsFilter = {},
): Promise<{ status: 200; body: NativePaymentsResponse } | { status: 401 | 403 | 404; body: { error: string } }> {
  if (!isCrmEnabled(env)) return { status: 404, body: { error: 'not_found' } };
  const now = Date.now();
  const mcp = typeof tokenHash !== 'string';
  const L = NATIVE_PAYMENT_LIST_LIMIT + 1;
  const predicates: string[] = [];
  const args: string[] = [];
  if (filter.objectType && filter.objectId) {
    predicates.push('object_type = ? AND object_id = ?');
    args.push(filter.objectType, filter.objectId);
  }
  if (filter.accountMode) {
    predicates.push('account_id IN (SELECT id FROM crm_payment_accounts WHERE mode = ?)');
    args.push(filter.accountMode);
  }
  if (mcp) predicates.push('object_type IS NOT NULL AND object_id IS NOT NULL');
  const where = predicates.length ? `WHERE ${predicates.join(' AND ')}` : '';
  const [sessionRes, grantsRes, accRes, linkRes, payRes, refRes, revRes, pendRes] = await env.DB.batch([
    crmReaderStmt(env.DB, actorId, tokenHash, now),
    actorGrantsStmt(env.DB, actorId),
    env.DB.prepare(`SELECT * FROM crm_payment_accounts ORDER BY created_at ASC LIMIT 20`),
    env.DB.prepare(`${LINK_SELECT} ${where} ORDER BY l.created_at DESC, l.id DESC LIMIT ?`).bind(...args, L),
    env.DB.prepare(`SELECT * FROM crm_provider_payments ${where} ORDER BY recorded_at DESC, id DESC LIMIT ?`).bind(...args, L),
    env.DB.prepare(`SELECT * FROM crm_provider_refunds ${where} ORDER BY updated_at DESC, id DESC LIMIT ?`).bind(...args, L),
    env.DB
      .prepare(`SELECT * FROM crm_payment_reviews ${where} ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, opened_at DESC, id DESC LIMIT ?`)
      .bind(...args, L),
    env.DB.prepare(mcp ? 'SELECT 0 AS n, NULL AS oldest' : `SELECT COUNT(*) AS n, MIN(received_at) AS oldest FROM crm_payment_events WHERE state = 'received'`),
  ]);
  const batchAuth = evaluateCrmReadAuthRows(
    sessionRes!.results[0] as CrmSessionRow | undefined,
    grantsRes!.results as unknown as CrmGrantRow[],
  );
  if (!batchAuth.ok) return { status: batchAuth.status, body: batchAuth.body };
  if (!evaluateCapability(batchAuth.actor, 'crm.finance.read', '*')) return { status: 403, body: { error: 'forbidden' } };

  const accounts = accRes!.results as unknown as PaymentAccountRow[];
  const links = linkRes!.results as unknown as (PaymentLinkRow & { provider: PaymentProvider; mode: PaymentAccountMode; received_minor: number })[];
  const pays = payRes!.results as unknown as ProviderPaymentRow[];
  const refs = refRes!.results as unknown as ProviderRefundRow[];
  const revs = revRes!.results as unknown as PaymentReviewRow[];

  // Every object-bound row needs its Person (and a booking's Event) readable now.
  const objRows = [...links, ...pays, ...refs, ...revs].filter(
    (r): r is typeof r & { object_type: 'booking' | 'membership'; object_id: string } => !!r.object_type && !!r.object_id,
  );
  const bookingIds = [...new Set(objRows.filter((r) => r.object_type === 'booking').map((r) => r.object_id))];
  const membershipIds = [...new Set(objRows.filter((r) => r.object_type === 'membership').map((r) => r.object_id))];
  const [bkRes, memRes] = await env.DB.batch([
    env.DB
      .prepare(
        `SELECT b.id, b.booker_person_id AS person_id, e.event_record_id FROM crm_bookings b JOIN crm_editions e ON e.id = b.edition_id
         WHERE b.id IN (SELECT value FROM json_each(?))`,
      )
      .bind(JSON.stringify(bookingIds)),
    env.DB.prepare(`SELECT id, person_id FROM crm_memberships WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(membershipIds)),
  ]);
  const objRecords = new Map<string, string[]>();
  for (const r of bkRes!.results as { id: string; person_id: string; event_record_id: string }[]) {
    objRecords.set(`booking:${r.id}`, [r.person_id, r.event_record_id]);
  }
  for (const r of memRes!.results as { id: string; person_id: string }[]) objRecords.set(`membership:${r.id}`, [r.person_id]);

  const gate = mcp ? env.READ_GATE ?? createReadGate(env.DB, actorId, env.CONNECTOR) : createReadGate(env.DB, actorId);
  const readable = await loadReadableTaskRecords(env, gate, [...objRecords.values()].flat());
  const finalAuth = await finalizeCrmReadAuth(env, actorId, tokenHash, { gate });
  if (!finalAuth.ok) return { status: finalAuth.status, body: finalAuth.body };
  if (!evaluateCapability(finalAuth.actor, 'crm.finance.read', '*')) return { status: 403, body: { error: 'forbidden' } };
  const canRecord = !mcp && evaluateCapability(finalAuth.actor, 'crm.finance.record', '*');
  const canConfigure =
    (finalAuth.actor.role === 'owner' || finalAuth.actor.role === 'admin') && evaluateCapability(finalAuth.actor, 'crm.configure', '*');

  const visible = (r: { object_type: string | null; object_id: string | null }): boolean => {
    if (!r.object_type || !r.object_id) return !mcp; // Unmatched evidence has no approved record scope for MCP.
    const ids = objRecords.get(`${r.object_type}:${r.object_id}`);
    return !!ids && ids.every((id) => readable.has(id));
  };
  const cover = <T,>(rows: T[], keep: (r: T) => boolean) => {
    const page = rows.slice(0, NATIVE_PAYMENT_LIST_LIMIT);
    const kept = page.filter(keep);
    return { kept, coverage: { limit: NATIVE_PAYMENT_LIST_LIMIT, truncated: rows.length > NATIVE_PAYMENT_LIST_LIMIT, withheld: page.length - kept.length } };
  };
  const l = cover(links, visible);
  const p = cover(pays, visible);
  const f = cover(refs, visible);
  const v = cover(revs, visible);
  const modeOf = new Map(accounts.map((a) => [a.id, a.mode]));
  const queue = pendRes.results[0] as { n: number; oldest: number | null };

  return {
    status: 200,
    body: NativePaymentsResponseSchema.parse({
      accounts: accounts.map((a) => mapAccountDto(env, a)),
      links: l.kept.map((r) => mapLinkDto(r, canRecord)),
      providerPayments: p.kept.map((r) =>
        CrmProviderPaymentDtoSchema.parse({
          id: r.id,
          provider: r.provider,
          mode: modeOf.get(r.account_id) ?? 'disabled',
          providerPaymentId: r.provider_payment_id,
          linkId: r.link_id,
          objectType: r.object_type,
          objectId: r.object_id,
          amountMinor: r.amount_minor,
          currency: r.currency,
          method: r.method,
          international: r.international === null ? null : r.international === 1,
          feeMinor: r.fee_minor,
          taxMinor: r.tax_minor,
          capturedAt: r.captured_at,
          disposition: r.disposition,
          ledgerEntryId: r.ledger_entry_id,
          recordedAt: r.recorded_at,
        }),
      ),
      providerRefunds: f.kept.map((r) =>
        CrmProviderRefundDtoSchema.parse({
          id: r.id,
          provider: r.provider,
          providerRefundId: r.provider_refund_id,
          providerPaymentId: r.provider_payment_id,
          objectType: r.object_type,
          objectId: r.object_id,
          amountMinor: r.amount_minor,
          currency: r.currency,
          status: r.status,
          refundRequestId: r.refund_request_id,
          ledgerEntryId: r.ledger_entry_id,
          updatedAt: r.updated_at,
        }),
      ),
      reviews: v.kept.map(mapReviewDto),
      coverage: { links: l.coverage, providerPayments: p.coverage, providerRefunds: f.coverage, reviews: v.coverage },
      pendingEvents: Number(queue.n),
      oldestPendingEventAt: queue.oldest,
      canRecordFinance: canRecord,
      canConfigure,
      settlementsRecorded: false,
    }),
  };
}
