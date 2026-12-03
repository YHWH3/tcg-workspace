import { sha256Hex } from '../password';
import type { MerchantMode } from './merchantProvider';

const PAYMENT_ID_RE = /^pay_[A-Za-z0-9]{1,80}$/;
const PAGE_ID_RE = /^pl_[A-Za-z0-9]{1,80}$/;
const LINK_ID_RE = /^plink_[A-Za-z0-9]{1,80}$/;
const ORDER_ID_RE = /^order_[A-Za-z0-9]{1,80}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
const STATUS_RE = /^[a-z_]{1,40}$/;
const ZERO_DECIMAL_CURRENCIES = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']);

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
  const cleaned = (raw ?? '').trim().replaceAll(',', '');
  if (!cleaned) return null;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) return null;
  const decimals = ZERO_DECIMAL_CURRENCIES.has(currency) ? 0 : 2;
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
    const paymentCaptured = capRaw === '1' || capRaw === 'true' ? true : capRaw === '0' || capRaw === 'false' ? false : null;
    const refundedMinor = parseExportAmountMinor(row['amount_refunded'], currency);
    const feeMinor = parseExportAmountMinor(row['fee'], 'INR');
    const taxMinor = parseExportAmountMinor(row['tax'], 'INR');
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
      feeCurrency: feeMinor === null && taxMinor === null ? null : (currency === 'INR' ? 'INR' : null),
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

/**
 * Idempotently imports normalized protected dashboard exports into server-only merchant observation tables.
 * Never posts to crm_ledger_entries, never creates bookings/allocations, and never stores customer PII.
 */
export async function importProtectedMerchantExport(
  db: D1Database,
  mode: MerchantMode,
  input: {
    paymentsCsv?: string;
    paymentPagesCsv?: string;
    paymentLinksCsv?: string;
    timeZoneOffsetMinutes: number;
    observedAt?: number;
  },
) {
  const observedAt = input.observedAt ?? Date.now();
  const stmts: D1PreparedStatement[] = [];

  const payments = input.paymentsCsv
    ? await parseRazorpayPaymentsExport(input.paymentsCsv, { timeZoneOffsetMinutes: input.timeZoneOffsetMinutes, observedAt })
    : null;
  const paymentPages = input.paymentPagesCsv
    ? await parseRazorpayPaymentPagesExport(input.paymentPagesCsv, observedAt)
    : null;
  const paymentLinks = input.paymentLinksCsv
    ? await parseRazorpayPaymentLinksExport(input.paymentLinksCsv, { timeZoneOffsetMinutes: input.timeZoneOffsetMinutes, observedAt })
    : null;

  if (payments?.rows.length) {
    stmts.push(
      db.prepare(`INSERT INTO crm_merchant_evidence (
        mode, kind, id, payment_id, status, currency, amount_minor, payment_captured, payment_refunded_minor,
        fee_minor, tax_minor, fee_currency, base_amount_minor, base_currency, reference, created_at, observed_at)
        SELECT ?, 'payment', value ->> '$.id', value ->> '$.paymentId', value ->> '$.status',
          value ->> '$.currency', value ->> '$.amountMinor',
          CASE WHEN value ->> '$.paymentCaptured' IS NULL THEN NULL WHEN value ->> '$.paymentCaptured' = 'true' THEN 1 ELSE 0 END,
          value ->> '$.paymentRefundedMinor', value ->> '$.feeMinor', value ->> '$.taxMinor',
          value ->> '$.feeCurrency', NULL, NULL, value ->> '$.reference', value ->> '$.createdAt', value ->> '$.observedAt'
        FROM json_each(?) WHERE true
        ON CONFLICT (mode, kind, id) DO UPDATE SET
          status = COALESCE(excluded.status, status),
          currency = CASE WHEN excluded.currency = 'XXX' THEN currency ELSE excluded.currency END,
          amount_minor = excluded.amount_minor,
          payment_captured = COALESCE(excluded.payment_captured, payment_captured),
          payment_refunded_minor = COALESCE(excluded.payment_refunded_minor, payment_refunded_minor),
          fee_minor = COALESCE(excluded.fee_minor, fee_minor),
          tax_minor = COALESCE(excluded.tax_minor, tax_minor),
          fee_currency = COALESCE(excluded.fee_currency, fee_currency),
          reference = COALESCE(excluded.reference, reference),
          observed_at = excluded.observed_at
        WHERE excluded.observed_at >= crm_merchant_evidence.observed_at`)
        .bind(mode, JSON.stringify(payments.rows)),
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
          payment_status = COALESCE(excluded.payment_status, payment_status),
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
          CASE WHEN value ->> '$.acceptPartial' = 'true' THEN 1 ELSE 0 END,
          NULL, NULL, NULL, '[]', value ->> '$.createdAt', value ->> '$.expiresAt', value ->> '$.observedAt'
        FROM json_each(?) WHERE true
        ON CONFLICT (mode, id) DO UPDATE SET
          status = excluded.status,
          amount_paid_minor = excluded.amount_paid_minor,
          expires_at = COALESCE(excluded.expires_at, expires_at),
          observed_at = excluded.observed_at
        WHERE excluded.observed_at >= crm_merchant_payment_links.observed_at`)
        .bind(mode, JSON.stringify(paymentLinks.rows)),
    );
  }

  if (stmts.length > 0) await db.batch(stmts);

  return {
    paymentsImported: payments?.rows.length ?? 0,
    paymentsSkipped: payments?.skippedRows ?? 0,
    paymentsSha256: payments?.sha256 ?? null,
    paymentPagesAttributed: paymentPages?.attributed.length ?? 0,
    paymentPagesUnresolved: paymentPages?.unresolvedWithoutPaymentId ?? 0,
    paymentPageCount: paymentPages?.distinctPageIds.length ?? 0,
    paymentPagesSha256: paymentPages?.sha256 ?? null,
    paymentLinksImported: paymentLinks?.rows.length ?? 0,
    paymentLinksHasPaymentIdColumn: paymentLinks?.hasPaymentIdColumn ?? null,
    paymentLinksSha256: paymentLinks?.sha256 ?? null,
  };
}
