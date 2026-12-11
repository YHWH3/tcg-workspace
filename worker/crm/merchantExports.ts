import { currencyMinorExponent } from '../../shared/crm/operations';
import { merchantObservationMerge } from './merchantMerge';
import { sha256Hex } from '../password';
import type { MerchantMode } from './merchantProvider';

const PAYMENT_ID_RE = /^pay_[A-Za-z0-9]{1,80}$/;
const REFUND_ID_RE = /^rfnd_[A-Za-z0-9]{1,80}$/;
const SETTLEMENT_ID_RE = /^setl_[A-Za-z0-9]{1,80}$/;
const DISPUTE_ID_RE = /^disp_[A-Za-z0-9]{1,80}$/;
const PAGE_ID_RE = /^pl_[A-Za-z0-9]{1,80}$/;
const LINK_ID_RE = /^plink_[A-Za-z0-9]{1,80}$/;
const ORDER_ID_RE = /^order_[A-Za-z0-9]{1,80}$/;
const REFERENCE_RE = /^[A-Za-z0-9_-]{1,80}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
const STATUS_RE = /^[a-z_]{1,40}$/;
// Construct once per isolate. Unknown ISO-like strings otherwise silently default to two decimal places.
const supportedCurrencies = new Set(Intl.supportedValuesOf('currency'));
/** Strict RFC-4180 CSV parser supporting quoted fields, embedded commas/newlines, and escaped quotes. */
export function parseCsvTable(raw: string): { headers: string[]; rows: Record<string, string>[] } {
  const text = raw.replace(/^\uFEFF/, '');
  const matrix: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((cell) => cell.length > 0)) matrix.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (inQuotes) throw new Error('invalid_csv_quotes');
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.length > 0)) matrix.push(row);
  }
  if (matrix.length === 0) return { headers: [], rows: [] };

  const headers = matrix[0]!.map((h) => h.trim().toLowerCase());
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < matrix.length; r += 1) {
    const cells = matrix[r]!;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      const key = headers[c];
      if (key) obj[key] = (cells[c] ?? '').trim();
    }
    rows.push(obj);
  }
  return { headers, rows };
}

/** Exact decimal-to-minor integer conversion (zero floating-point drift). */
export function parseExportAmountMinor(raw: string | undefined, currency: string): number | null {
  const text = (raw ?? '').trim();
  if (text.includes(',') && !/^\d{1,3}(?:,\d{2})*(?:,\d{3})+(?:\.\d+)?$/.test(text)) return null;
  const cleaned = text.replaceAll(',', '');
  if (!cleaned) return null;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) return null;
  if (!supportedCurrencies.has(currency)) return null;
  const decimals = currencyMinorExponent(currency);
  const whole = match[1]!;
  const frac = match[2] ?? '';
  if (frac.length > decimals) {
    const tail = frac.slice(decimals);
    if (!/^0+$/.test(tail)) return null;
  }
  const scaled = `${whole}${frac.slice(0, decimals).padEnd(decimals, '0')}`;
  const value = Number(scaled);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * Parse Razorpay dashboard timestamps with an explicit caller-provided UTC offset in minutes
 * (e.g. +330 for Asia/Kolkata). Supports DD/MM/YYYY HH:mm:ss, YYYY-MM-DD HH:mm:ss, ISO-8601, and Unix seconds.
 */
export function parseDashboardTimestampMs(raw: string | undefined, timeZoneOffsetMinutes: number): number | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  if (/^\d{10}$/.test(value)) return Number(value) * 1000;
  if (/^\d{13}$/.test(value)) return Number(value);
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  let m = /^(\d{2})\/(\d{2})\/(\d{4})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (m) {
    const [, dd, mm, yyyy, hh, mi, ss] = m;
    const utcMs = Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(mi), Number(ss ?? '0'));
    return utcMs - timeZoneOffsetMinutes * 60_000;
  }
  m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (m) {
    const [, yyyy, mm, dd, hh, mi, ss] = m;
    const utcMs = Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(mi), Number(ss ?? '0'));
    return utcMs - timeZoneOffsetMinutes * 60_000;
  }
  return null;
}

export interface NormalizedExportPayment {
  id: string;
  paymentId: string;
  status: string | null;
  currency: string;
  amountMinor: number;
  paymentCaptured: boolean | null;
  paymentRefundedMinor: number | null;
  feeMinor: number | null;
  taxMinor: number | null;
  feeCurrency: string | null;
  reference: string | null;
  createdAt: number;
  observedAt: number;
}

/**
 * Strictly PII-stripping Razorpay Payments CSV parser.
 * Discards email, contact, card, vpa, bank, wallet, description, and notes columns completely.
 */
export async function parseRazorpayPaymentsExport(
  csvText: string,
  opts: { timeZoneOffsetMinutes: number; observedAt: number },
): Promise<{
  sha256: string;
  rows: NormalizedExportPayment[];
  skippedRows: number;
}> {
  const sha256 = await sha256Hex(csvText);
  const { headers, rows: rawRows } = parseCsvTable(csvText);
  for (const required of ['id', 'amount', 'currency', 'status', 'created_at']) {
    if (!headers.includes(required)) {
      throw new Error(`missing_required_payments_column:${required}`);
    }
  }
  const seen = new Set<string>();
  const rows: NormalizedExportPayment[] = [];
  let skippedRows = 0;

  for (const row of rawRows) {
    const id = row['id'] ?? '';
    const currency = (row['currency'] ?? '').toUpperCase();
    const statusRaw = (row['status'] ?? '').toLowerCase();
    const amountMinor = parseExportAmountMinor(row['amount'], currency);
    const createdAt = parseDashboardTimestampMs(row['created_at'], opts.timeZoneOffsetMinutes);
    if (!PAYMENT_ID_RE.test(id) || seen.has(id) || !CURRENCY_RE.test(currency) || amountMinor === null || createdAt === null) {
      skippedRows += 1;
      continue;
    }
    seen.add(id);
    const status = STATUS_RE.test(statusRaw) ? statusRaw : null;
    const capRaw = (row['captured'] ?? '').toLowerCase();
    const paymentCaptured = capRaw === '1' || capRaw === 'true' ? true
      : capRaw === '0' || capRaw === 'false' ? false
      : status === 'captured' || status === 'refunded' ? true : null;
    if ((paymentCaptured === false && (status === 'captured' || status === 'refunded'))
      || (paymentCaptured && (status === 'authorized' || status === 'failed' || status === 'created'))) {
      skippedRows++;
      continue;
    }
    const refundedMinor = parseExportAmountMinor(row['amount_refunded'], currency);
    const feeCode = (row['fee_currency'] || row['base_currency'] || (currency === 'INR' ? 'INR' : '')).toUpperCase();
    const feeMinor = parseExportAmountMinor(row['fee'], feeCode);
    const taxMinor = parseExportAmountMinor(row['tax'], feeCode);
    const orderId = row['order_id'] && ORDER_ID_RE.test(row['order_id']) ? row['order_id'] : null;
    rows.push({
      id,
      paymentId: id,
      status,
      currency,
      amountMinor,
      paymentCaptured,
      paymentRefundedMinor: refundedMinor,
      feeMinor,
      taxMinor,
      feeCurrency: feeMinor === null && taxMinor === null ? null : feeCode,
      reference: orderId,
      createdAt,
      observedAt: opts.observedAt,
    });
  }
  return { sha256, rows, skippedRows };
}

export interface NormalizedExportPaymentPageAssociation {
  paymentId: string;
  paymentPageId: string;
  orderId: string | null;
  pageTitle: string | null;
  itemName: string;
  currency: string;
  itemAmountMinor: number | null;
  totalAmountMinor: number | null;
  paymentStatus: string | null;
  exportSha256: string;
  observedAt: number;
}

/**
 * Strictly PII-stripping Razorpay Payment Pages CSV parser.
 * Ignores any custom form-response columns completely and preserves rows with blank payment IDs
 * as unresolved without ever synthesizing an association.
 */
export async function parseRazorpayPaymentPagesExport(
  csvText: string,
  observedAt: number,
): Promise<{
  sha256: string;
  attributed: NormalizedExportPaymentPageAssociation[];
  unresolvedWithoutPaymentId: number;
  distinctPageIds: string[];
  skippedMalformed: number;
}> {
  const sha256 = await sha256Hex(csvText);
  const { headers, rows: rawRows } = parseCsvTable(csvText);
  for (const required of ['payment page id', 'currency', 'payment id']) {
    if (!headers.includes(required)) {
      throw new Error(`missing_required_payment_pages_column:${required}`);
    }
  }
  const attributed: NormalizedExportPaymentPageAssociation[] = [];
  const pageIds = new Set<string>();
  let unresolvedWithoutPaymentId = 0;
  let skippedMalformed = 0;

  for (const row of rawRows) {
    const paymentPageId = row['payment page id'] ?? '';
    if (!PAGE_ID_RE.test(paymentPageId)) {
      skippedMalformed += 1;
      continue;
    }
    pageIds.add(paymentPageId);

    const paymentId = row['payment id'] ?? '';
    if (!paymentId) {
      unresolvedWithoutPaymentId += 1;
      continue;
    }
    const currency = (row['currency'] ?? '').toUpperCase();
    if (!PAYMENT_ID_RE.test(paymentId) || !CURRENCY_RE.test(currency)) {
      skippedMalformed += 1;
      continue;
    }
    const orderId = row['order_id'] && ORDER_ID_RE.test(row['order_id']) ? row['order_id'] : null;
    const statusRaw = (row['payment status'] ?? '').toLowerCase();
    const paymentStatus = STATUS_RE.test(statusRaw) ? statusRaw : null;
    const pageTitle = (row['payment page title'] ?? '').slice(0, 120) || null;
    const itemName = (row['item name'] ?? '').slice(0, 120);
    const itemAmountMinor = parseExportAmountMinor(row['item payment amount'] || row['item amount'], currency);
    const totalAmountMinor = parseExportAmountMinor(row['total payment amount'], currency);

    attributed.push({
      paymentId,
      paymentPageId,
      orderId,
      pageTitle,
      itemName,
      currency,
      itemAmountMinor,
      totalAmountMinor,
      paymentStatus,
      exportSha256: sha256,
      observedAt,
    });
  }

  return {
    sha256,
    attributed,
    unresolvedWithoutPaymentId,
    distinctPageIds: [...pageIds].sort(),
    skippedMalformed,
  };
}

export interface NormalizedExportPaymentLink {
  id: string;
  status: string;
  currency: string;
  amountMinor: number;
  amountPaidMinor: number;
  acceptPartial: boolean;
  createdAt: number;
  expiresAt: number | null;
  observedAt: number;
}

/**
 * Strictly PII-stripping Razorpay Payment Links CSV parser.
 * Discards customer_name, customer_email, customer_contact, notes, and description.
 */
export async function parseRazorpayPaymentLinksExport(
  csvText: string,
  opts: { timeZoneOffsetMinutes: number; observedAt: number },
): Promise<{
  sha256: string;
  rows: NormalizedExportPaymentLink[];
  hasPaymentIdColumn: boolean;
  skippedRows: number;
}> {
  const sha256 = await sha256Hex(csvText);
  const { headers, rows: rawRows } = parseCsvTable(csvText);
  for (const required of ['id', 'status', 'amount', 'currency', 'created_at']) {
    if (!headers.includes(required)) {
      throw new Error(`missing_required_payment_links_column:${required}`);
    }
  }
  const hasPaymentIdColumn = headers.includes('payment_id') || headers.includes('payment id');
  const seen = new Set<string>();
  const rows: NormalizedExportPaymentLink[] = [];
  let skippedRows = 0;

  for (const row of rawRows) {
    const id = row['id'] ?? '';
    const status = (row['status'] ?? '').toLowerCase();
    const currency = (row['currency'] ?? '').toUpperCase();
    const amountMinor = parseExportAmountMinor(row['amount'], currency);
    const amountPaidMinor = parseExportAmountMinor(row['amount_paid'] || '0', currency) ?? 0;
    const createdAt = parseDashboardTimestampMs(row['created_at'], opts.timeZoneOffsetMinutes);
    if (!LINK_ID_RE.test(id) || seen.has(id) || !STATUS_RE.test(status) || !CURRENCY_RE.test(currency) || amountMinor === null || createdAt === null) {
      skippedRows += 1;
      continue;
    }
    seen.add(id);
    const expiresAt = parseDashboardTimestampMs(row['expire_by'], opts.timeZoneOffsetMinutes);
    const partialRaw = (row['partial_payment'] ?? '').toLowerCase();
    const acceptPartial = partialRaw === '1' || partialRaw === 'true' || partialRaw === 'yes';
    rows.push({
      id,
      status,
      currency,
      amountMinor,
      amountPaidMinor,
      acceptPartial,
      createdAt,
      expiresAt,
      observedAt: opts.observedAt,
    });
  }
  return { sha256, rows, hasPaymentIdColumn, skippedRows };
}

export interface NormalizedExportEvidenceRow {
  kind: 'refund' | 'settlement' | 'dispute';
  id: string;
  paymentId: string | null;
  status: string | null;
  currency: string;
  amountMinor: number;
  feeMinor: number | null;
  taxMinor: number | null;
  feeCurrency: string | null;
  reference: string | null;
  createdAt: number;
  observedAt: number;
}

export interface NormalizedExportSettlementRecon {
  kind: 'payment' | 'refund';
  id: string;
  settlementId: string;
  paymentId: string | null;
  observedAt: number;
}

/** Strictly PII-stripping Razorpay Refunds CSV parser. */
export async function parseRazorpayRefundsExport(
  csvText: string,
  opts: { timeZoneOffsetMinutes: number; observedAt: number; paymentCurrencies?: ReadonlyMap<string, string> },
): Promise<{ sha256: string; rows: NormalizedExportEvidenceRow[]; skippedRows: number }> {
  const sha256 = await sha256Hex(csvText);
  const { headers, rows: rawRows } = parseCsvTable(csvText);
  const idCol = headers.includes('id') ? 'id' : headers.includes('refund_id') ? 'refund_id' : null;
  if (!idCol || !headers.includes('amount') || !headers.includes('created_at')) {
    throw new Error('missing_required_refunds_column');
  }
  const seen = new Set<string>();
  const rows: NormalizedExportEvidenceRow[] = [];
  let skippedRows = 0;
  for (const row of rawRows) {
    const id = row[idCol] ?? '';
    const paymentIdRaw = row['payment_id'] ?? row['payment id'] ?? '';
    const paymentId = PAYMENT_ID_RE.test(paymentIdRaw) ? paymentIdRaw : null;
    const currencyRaw = (row['currency'] ?? '').toUpperCase();
    const paymentCurrency = paymentId ? opts.paymentCurrencies?.get(paymentId) : undefined;
    if (paymentCurrency && currencyRaw && currencyRaw !== paymentCurrency) {
      skippedRows++;
      continue;
    }
    const currency = currencyRaw || paymentCurrency || 'XXX';
    const amountMinor = parseExportAmountMinor(row['amount'], currency);
    const createdAt = parseDashboardTimestampMs(row['created_at'], opts.timeZoneOffsetMinutes);
    const statusRaw = (row['status'] ?? '').toLowerCase();
    const status = STATUS_RE.test(statusRaw) ? statusRaw : null;
    if (!REFUND_ID_RE.test(id) || seen.has(id) || amountMinor === null || createdAt === null) {
      skippedRows += 1;
      continue;
    }
    seen.add(id);
    const refRaw = row['acquirer_rrn'] || row['receipt'] || '';
    const reference = REFERENCE_RE.test(refRaw) ? refRaw : null;
    rows.push({
      kind: 'refund',
      id,
      paymentId,
      status,
      currency,
      amountMinor,
      feeMinor: null,
      taxMinor: null,
      feeCurrency: null,
      reference,
      createdAt,
      observedAt: opts.observedAt,
    });
  }
  return { sha256, rows, skippedRows };
}

/** Strictly PII-stripping Razorpay Settlements CSV parser (never posts to bank or CRM ledgers). */
export async function parseRazorpaySettlementsExport(
  csvText: string,
  opts: { timeZoneOffsetMinutes: number; observedAt: number },
): Promise<{ sha256: string; rows: NormalizedExportEvidenceRow[]; skippedRows: number }> {
  const sha256 = await sha256Hex(csvText);
  const { headers, rows: rawRows } = parseCsvTable(csvText);
  const idCol = headers.includes('id') ? 'id' : headers.includes('settlement_id') ? 'settlement_id' : null;
  if (!idCol || !headers.includes('amount') || !headers.includes('created_at')) {
    throw new Error('missing_required_settlements_column');
  }
  const seen = new Set<string>();
  const rows: NormalizedExportEvidenceRow[] = [];
  let skippedRows = 0;
  for (const row of rawRows) {
    const id = row[idCol] ?? '';
    const currencyRaw = (row['currency'] ?? '').toUpperCase();
    const currency = CURRENCY_RE.test(currencyRaw) ? currencyRaw : 'XXX';
    const amountMinor = parseExportAmountMinor(row['amount'], currency);
    const createdAt = parseDashboardTimestampMs(row['created_at'], opts.timeZoneOffsetMinutes);
    const statusRaw = (row['status'] ?? '').toLowerCase();
    const status = STATUS_RE.test(statusRaw) ? statusRaw : null;
    if (!SETTLEMENT_ID_RE.test(id) || seen.has(id) || amountMinor === null || createdAt === null) {
      skippedRows += 1;
      continue;
    }
    seen.add(id);
    const feeCode = (row['fee_currency'] || currency).toUpperCase();
    const feeMinor = parseExportAmountMinor(row['fees'] || row['fee'], feeCode);
    const taxMinor = parseExportAmountMinor(row['tax'], feeCode);
    const utrRaw = row['utr'] ?? '';
    const reference = REFERENCE_RE.test(utrRaw) ? utrRaw : null;
    rows.push({
      kind: 'settlement',
      id,
      paymentId: null,
      status,
      currency,
      amountMinor,
      feeMinor,
      taxMinor,
      feeCurrency: feeMinor === null && taxMinor === null ? null : feeCode,
      reference,
      createdAt,
      observedAt: opts.observedAt,
    });
  }
  return { sha256, rows, skippedRows };
}

/** Strictly PII-stripping Razorpay Settlement Recon CSV parser (exact payment/refund → settlement links only). */
export async function parseRazorpaySettlementReconExport(
  csvText: string,
  observedAt: number,
): Promise<{ sha256: string; rows: NormalizedExportSettlementRecon[]; skippedRows: number }> {
  const sha256 = await sha256Hex(csvText);
  const { headers, rows: rawRows } = parseCsvTable(csvText);
  const entityCol = headers.includes('entity_id') ? 'entity_id' : headers.includes('transaction_entity_id') ? 'transaction_entity_id' : null;
  if (!entityCol || !headers.includes('settlement_id')) {
    throw new Error('missing_required_settlement_recon_column');
  }
  const seen = new Set<string>();
  const rows: NormalizedExportSettlementRecon[] = [];
  let skippedRows = 0;
  for (const row of rawRows) {
    const entityId = row[entityCol] ?? '';
    const settlementId = row['settlement_id'] ?? '';
    if (!SETTLEMENT_ID_RE.test(settlementId)) {
      skippedRows += 1;
      continue;
    }
    const kind: 'payment' | 'refund' | null = PAYMENT_ID_RE.test(entityId)
      ? 'payment'
      : REFUND_ID_RE.test(entityId)
        ? 'refund'
        : null;
    if (!kind) {
      skippedRows += 1;
      continue;
    }
    const key = `${kind}:${entityId}:${settlementId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const paymentIdRaw = row['payment_id'] ?? '';
    const paymentId = kind === 'payment' ? entityId : (PAYMENT_ID_RE.test(paymentIdRaw) ? paymentIdRaw : null);
    rows.push({ kind, id: entityId, settlementId, paymentId, observedAt });
  }
  return { sha256, rows, skippedRows };
}

/** Strictly PII-stripping Razorpay Disputes CSV parser. */
export async function parseRazorpayDisputesExport(
  csvText: string,
  opts: { timeZoneOffsetMinutes: number; observedAt: number; paymentCurrencies?: ReadonlyMap<string, string> },
): Promise<{ sha256: string; rows: NormalizedExportEvidenceRow[]; skippedRows: number }> {
  const sha256 = await sha256Hex(csvText);
  const { headers, rows: rawRows } = parseCsvTable(csvText);
  const idCol = headers.includes('id') ? 'id' : headers.includes('dispute_id') ? 'dispute_id' : null;
  if (!idCol || !headers.includes('amount') || !headers.includes('created_at')) {
    throw new Error('missing_required_disputes_column');
  }
  const seen = new Set<string>();
  const rows: NormalizedExportEvidenceRow[] = [];
  let skippedRows = 0;
  for (const row of rawRows) {
    const id = row[idCol] ?? '';
    const paymentIdRaw = row['payment_id'] ?? row['payment id'] ?? '';
    const paymentId = PAYMENT_ID_RE.test(paymentIdRaw) ? paymentIdRaw : null;
    const currencyRaw = (row['currency'] ?? '').toUpperCase();
    const paymentCurrency = paymentId ? opts.paymentCurrencies?.get(paymentId) : undefined;
    if (paymentCurrency && currencyRaw && currencyRaw !== paymentCurrency) {
      skippedRows++;
      continue;
    }
    const currency = currencyRaw || paymentCurrency || 'XXX';
    const amountMinor = parseExportAmountMinor(row['amount'], currency);
    const createdAt = parseDashboardTimestampMs(row['created_at'], opts.timeZoneOffsetMinutes);
    const statusRaw = (row['status'] ?? '').toLowerCase();
    const status = STATUS_RE.test(statusRaw) ? statusRaw : null;
    if (!DISPUTE_ID_RE.test(id) || seen.has(id) || amountMinor === null || createdAt === null) {
      skippedRows += 1;
      continue;
    }
    seen.add(id);
    rows.push({
      kind: 'dispute',
      id,
      paymentId,
      status,
      currency,
      amountMinor,
      feeMinor: null,
      taxMinor: null,
      feeCurrency: null,
      reference: null,
      createdAt,
      observedAt: opts.observedAt,
    });
  }
  return { sha256, rows, skippedRows };
}

/**
 * Idempotently imports normalized protected dashboard exports into server-only merchant observation tables.
 * Never posts to crm_ledger_entries, never creates bookings/allocations, and never stores customer PII.
 */
export async function importProtectedMerchantExport(
  db: D1Database,
  mode: MerchantMode,
  input: {
    paymentsCsv?: string;
    refundsCsv?: string;
    settlementsCsv?: string;
    settlementReconCsv?: string;
    disputesCsv?: string;
    paymentPagesCsv?: string;
    paymentLinksCsv?: string;
    timeZoneOffsetMinutes: number;
    observedAt?: number;
    historyStartSec?: number | null;
  },
) {
  const observedAt = input.observedAt ?? Date.now();
  const stmts: D1PreparedStatement[] = [];

  const payments = input.paymentsCsv?.trim()
    ? await parseRazorpayPaymentsExport(input.paymentsCsv, { timeZoneOffsetMinutes: input.timeZoneOffsetMinutes, observedAt })
    : null;
  // Resolve scale before converting any decimal. One bounded database query
  // covers all payment identities across both exports, including an older capture.
  const paymentCurrencies = new Map(payments?.rows.map(row => [row.id, row.currency]));
  const linkedIds = new Set<string>();
  for (const csv of [input.refundsCsv, input.disputesCsv]) {
    if (!csv?.trim()) continue;
    for (const row of parseCsvTable(csv).rows) {
      const id = row['payment_id'] ?? row['payment id'];
      if (id && PAYMENT_ID_RE.test(id)) linkedIds.add(id);
    }
  }
  if (linkedIds.size) {
    const matches = await db.prepare(`SELECT id, currency FROM crm_merchant_evidence
      WHERE mode = ? AND kind = 'payment' AND currency <> 'XXX' AND id IN (SELECT value FROM json_each(?))`)
      .bind(mode, JSON.stringify([...linkedIds])).all<{ id: string; currency: string }>();
    for (const match of matches.results) paymentCurrencies.set(match.id, match.currency);
  }
  const refunds = input.refundsCsv?.trim()
    ? await parseRazorpayRefundsExport(input.refundsCsv, { timeZoneOffsetMinutes: input.timeZoneOffsetMinutes, observedAt, paymentCurrencies })
    : null;
  const settlements = input.settlementsCsv?.trim()
    ? await parseRazorpaySettlementsExport(input.settlementsCsv, { timeZoneOffsetMinutes: input.timeZoneOffsetMinutes, observedAt })
    : null;
  const settlementRecon = input.settlementReconCsv?.trim()
    ? await parseRazorpaySettlementReconExport(input.settlementReconCsv, observedAt)
    : null;
  const disputes = input.disputesCsv?.trim()
    ? await parseRazorpayDisputesExport(input.disputesCsv, { timeZoneOffsetMinutes: input.timeZoneOffsetMinutes, observedAt, paymentCurrencies })
    : null;
  const paymentPages = input.paymentPagesCsv?.trim()
    ? await parseRazorpayPaymentPagesExport(input.paymentPagesCsv, observedAt)
    : null;
  const paymentLinks = input.paymentLinksCsv?.trim()
    ? await parseRazorpayPaymentLinksExport(input.paymentLinksCsv, { timeZoneOffsetMinutes: input.timeZoneOffsetMinutes, observedAt })
    : null;

  if (payments?.rows.length) {
    stmts.push(
      db.prepare(`INSERT INTO crm_merchant_evidence (
        mode, kind, id, payment_id, status, currency, amount_minor, payment_captured, payment_refunded_minor,
        fee_minor, tax_minor, fee_currency, base_amount_minor, base_currency, reference, created_at, observed_at)
        SELECT ?, 'payment', value ->> '$.id', value ->> '$.paymentId', value ->> '$.status',
          value ->> '$.currency', value ->> '$.amountMinor',
          CASE WHEN value ->> '$.paymentCaptured' IS NULL THEN NULL WHEN value ->> '$.paymentCaptured' IN (1, '1', 'true') THEN 1 ELSE 0 END,
          value ->> '$.paymentRefundedMinor', value ->> '$.feeMinor', value ->> '$.taxMinor',
          value ->> '$.feeCurrency', NULL, NULL, value ->> '$.reference', value ->> '$.createdAt', value ->> '$.observedAt'
        FROM json_each(?) WHERE true
        ${merchantObservationMerge('dashboard')}`)
        .bind(mode, JSON.stringify(payments.rows)),
    );
  }

  const genericRows = [
    ...(refunds?.rows ?? []),
    ...(settlements?.rows ?? []),
    ...(disputes?.rows ?? []),
  ];
  if (genericRows.length) {
    stmts.push(
      db.prepare(`INSERT INTO crm_merchant_evidence (
        mode, kind, id, payment_id, status, currency, amount_minor, payment_captured, payment_refunded_minor,
        fee_minor, tax_minor, fee_currency, base_amount_minor, base_currency, reference, created_at, observed_at)
        SELECT ?, value ->> '$.kind', value ->> '$.id', value ->> '$.paymentId', value ->> '$.status',
          value ->> '$.currency', value ->> '$.amountMinor', NULL, NULL,
          value ->> '$.feeMinor', value ->> '$.taxMinor', value ->> '$.feeCurrency',
          NULL, NULL, value ->> '$.reference', value ->> '$.createdAt', value ->> '$.observedAt'
        FROM json_each(?) WHERE true
        ${merchantObservationMerge('dashboard')}`)
        .bind(mode, JSON.stringify(genericRows)),
    );
  }

  if (settlementRecon?.rows.length) {
    stmts.push(
      db.prepare(`INSERT INTO crm_merchant_settlement_associations (
        mode, kind, id, settlement_id, payment_id, observed_at)
        SELECT ?, value ->> '$.kind', value ->> '$.id', value ->> '$.settlementId',
          value ->> '$.paymentId', value ->> '$.observedAt'
        FROM json_each(?) WHERE true
        ON CONFLICT (mode, kind, id, settlement_id) DO UPDATE SET
          payment_id = COALESCE(excluded.payment_id, payment_id),
          observed_at = excluded.observed_at
        WHERE excluded.observed_at >= crm_merchant_settlement_associations.observed_at`)
        .bind(mode, JSON.stringify(settlementRecon.rows)),
    );
  }

  if (paymentPages?.attributed.length) {
    stmts.push(
      db.prepare(`INSERT INTO crm_merchant_payment_page_associations (
        mode, payment_id, payment_page_id, order_id, page_title, item_name, currency,
        item_amount_minor, total_amount_minor, payment_status, export_sha256, observed_at)
        SELECT ?, value ->> '$.paymentId', value ->> '$.paymentPageId', value ->> '$.orderId',
          value ->> '$.pageTitle', value ->> '$.itemName', value ->> '$.currency',
          value ->> '$.itemAmountMinor', value ->> '$.totalAmountMinor', value ->> '$.paymentStatus',
          value ->> '$.exportSha256', value ->> '$.observedAt'
        FROM json_each(?) WHERE true
        ON CONFLICT (mode, payment_id, payment_page_id, item_name) DO UPDATE SET
          order_id = COALESCE(excluded.order_id, order_id),
          page_title = COALESCE(excluded.page_title, page_title),
          item_amount_minor = COALESCE(excluded.item_amount_minor, item_amount_minor),
          total_amount_minor = COALESCE(excluded.total_amount_minor, total_amount_minor),
          payment_status = COALESCE(payment_status, excluded.payment_status),
          export_sha256 = excluded.export_sha256,
          observed_at = excluded.observed_at
        WHERE excluded.observed_at >= crm_merchant_payment_page_associations.observed_at`)
        .bind(mode, JSON.stringify(paymentPages.attributed)),
    );
  }

  if (paymentLinks?.rows.length) {
    stmts.push(
      db.prepare(`INSERT INTO crm_merchant_payment_links (
        mode, id, status, currency, amount_minor, amount_paid_minor, accept_partial,
        first_min_partial_minor, native_reference, order_id, payment_ids, created_at, expires_at, observed_at)
        SELECT ?, value ->> '$.id', value ->> '$.status', value ->> '$.currency',
          value ->> '$.amountMinor', value ->> '$.amountPaidMinor',
          CASE WHEN value ->> '$.acceptPartial' IN (1, '1', 'true') THEN 1 ELSE 0 END,
          NULL, NULL, NULL, '[]', value ->> '$.createdAt', value ->> '$.expiresAt', value ->> '$.observedAt'
        FROM json_each(?) WHERE true
        ON CONFLICT (mode, id) DO UPDATE SET
          status = CASE WHEN excluded.amount_paid_minor > amount_paid_minor THEN excluded.status ELSE status END,
          amount_paid_minor = MAX(amount_paid_minor, excluded.amount_paid_minor),
          expires_at = COALESCE(excluded.expires_at, expires_at),
          observed_at = excluded.observed_at
        WHERE excluded.amount_minor = amount_minor AND excluded.currency = currency
          AND excluded.amount_paid_minor > amount_paid_minor AND status <> 'paid' `)
        .bind(mode, JSON.stringify(paymentLinks.rows)),
    );
  }

  // An upload proves receipt of this file only. It cannot attest to a
  // contiguous provider history or clear a prior scan/credential error.
  if (input.historyStartSec != null) {
    const streams = { payment: payments, refund: refunds, settlement: settlements, dispute: disputes,
      settlement_recon: settlementRecon, payment_link: paymentLinks };
    for (const [kind, result] of Object.entries(streams)) {
      if (!result) continue;
      const table = kind === 'payment_link' || kind === 'settlement_recon'
        ? 'crm_merchant_source_progress' : 'crm_merchant_evidence_progress';
      const error = result.skippedRows ? 'export_rows_skipped' : result.rows.length ? null : 'export_no_rows';
      stmts.push(db.prepare(`INSERT INTO ${table} (mode, kind, lane, history_start, last_success_at, last_error)
        VALUES (?, ?, 'history', ?, ?, ?)
        ON CONFLICT (mode, kind, lane) DO UPDATE SET
          last_success_at = COALESCE(MAX(last_success_at, excluded.last_success_at), last_success_at, excluded.last_success_at),
          last_error = CASE WHEN last_error IN ('export_rows_skipped', 'export_no_rows') OR last_error IS NULL
            THEN excluded.last_error ELSE last_error END`)
        .bind(mode, kind, input.historyStartSec, error ? null : observedAt, error));
    }
  }

  if (stmts.length > 0) await db.batch(stmts);

  return {
    paymentsImported: payments?.rows.length ?? 0,
    paymentsSkipped: payments?.skippedRows ?? 0,
    paymentsSha256: payments?.sha256 ?? null,
    refundsImported: refunds?.rows.length ?? 0,
    refundsSkipped: refunds?.skippedRows ?? 0,
    refundsSha256: refunds?.sha256 ?? null,
    settlementsImported: settlements?.rows.length ?? 0,
    settlementsSkipped: settlements?.skippedRows ?? 0,
    settlementsSha256: settlements?.sha256 ?? null,
    settlementReconImported: settlementRecon?.rows.length ?? 0,
    settlementReconSkipped: settlementRecon?.skippedRows ?? 0,
    settlementReconSha256: settlementRecon?.sha256 ?? null,
    disputesImported: disputes?.rows.length ?? 0,
    disputesSkipped: disputes?.skippedRows ?? 0,
    disputesSha256: disputes?.sha256 ?? null,
    paymentPagesSkipped: paymentPages?.skippedMalformed ?? 0,
    paymentPagesAttributed: paymentPages?.attributed.length ?? 0,
    paymentPagesUnresolved: paymentPages?.unresolvedWithoutPaymentId ?? 0,
    paymentPageCount: paymentPages?.distinctPageIds.length ?? 0,
    paymentPagesSha256: paymentPages?.sha256 ?? null,
    paymentLinksSkipped: paymentLinks?.skippedRows ?? 0,
    paymentLinksImported: paymentLinks?.rows.length ?? 0,
    paymentLinksHasPaymentIdColumn: paymentLinks?.hasPaymentIdColumn ?? null,
    paymentLinksSha256: paymentLinks?.sha256 ?? null,
  };
}
