import { z } from 'zod';
import { currencyMinorExponent } from './operations';

/**
 * Finance-authorised Canara Bank statement reconciliation helper (read-only preview).
 *
 * Authority invariants:
 * - Bank statement credits and Razorpay settlement notices are strictly independent evidence.
 * - Never infers bank receipts from a Razorpay settlement or UTR alone.
 * - Never writes to crm_ledger_entries or mutates financial state.
 */

export const BankReconciliationPreviewInputSchema = z.object({
  beneficiaryAccountLabel: z.string().trim().min(1).max(80),
  currency: z.string().regex(/^[A-Z]{3}$/).default('INR'),
  statementCsv: z.string().min(1).max(1_000_000),
});

export type BankReconciliationPreviewInput = z.infer<typeof BankReconciliationPreviewInputSchema>;

export interface NormalizedBankCreditRow {
  rowIndex: number;
  bookedDate: string;
  currency: string;
  creditMinor: number;
  utr: string | null;
  referenceSummary: string;
}

export interface ProviderSettlementEvidenceRow {
  id: string;
  status: string | null;
  currency: string;
  amountMinor: number;
  utr: string | null;
  createdAt: number;
}

export interface BankReconciliationMatch {
  outcome:
    | 'exact_match'
    | 'amount_or_currency_mismatch'
    | 'ambiguous_match'
    | 'unmatched_bank_credit'
    | 'unmatched_provider_settlement';
  utr: string | null;
  bankCredit: NormalizedBankCreditRow | null;
  providerSettlement: ProviderSettlementEvidenceRow | null;
  detail: string;
}

export interface BankReconciliationPreview {
  beneficiaryAccountLabel: string;
  currency: string;
  parsedBankCredits: number;
  skippedRows: number;
  providerSettlementsChecked: number;
  counts: {
    exactMatches: number;
    mismatches: number;
    ambiguous: number;
    unmatchedBankCredits: number;
    unmatchedProviderSettlements: number;
  };
  items: BankReconciliationMatch[];
  note: string;
}

const UTR_CANDIDATE_RE = /\b(?:AXISCN|HDFCN|ICICN|SBIN|CNRB|YESB|RATN|UTIB|KKBK|IDFB|BARB|PUNB|UBIN|IOBA|BKID)[A-Z0-9]{6,22}\b|\b[A-Z]{4}[0-9A-Z]{8,22}\b/gi;

function parseCsvLines(raw: string): { headers: string[]; rows: Record<string, string>[] } {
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
    if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((cell) => cell.trim().length > 0)) matrix.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim().length > 0)) matrix.push(row);
  }
  if (matrix.length === 0) return { headers: [], rows: [] };
  const headers = matrix[0]!.map((h) => h.trim().toLowerCase());
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < matrix.length; r += 1) {
    const cells = matrix[r]!;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      const k = headers[c];
      if (k) obj[k] = (cells[c] ?? '').trim();
    }
    rows.push(obj);
  }
  return { headers, rows };
}

function parseMinor(raw: string | undefined, currency: string): number | null {
  const cleaned = (raw ?? '').trim().replaceAll(',', '').replace(/^[₹$€£¥]\s*/, '');
  if (!cleaned || cleaned === '-' || cleaned === '0' || cleaned === '0.00') return null;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) return null;
  const decimals = currencyMinorExponent(currency);
  const whole = match[1]!;
  const frac = match[2] ?? '';
  if (frac.length > decimals && !/^0+$/.test(frac.slice(decimals))) return null;
  const value = Number(`${whole}${frac.slice(0, decimals).padEnd(decimals, '0')}`);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function extractBankUtr(refField: string, descriptionField: string): string | null {
  const cleanRef = refField.trim().toUpperCase();
  if (/^[A-Z0-9_-]{8,32}$/.test(cleanRef) && /[0-9]/.test(cleanRef)) return cleanRef;
  const combined = `${refField} ${descriptionField}`.toUpperCase();
  const matches = combined.match(UTR_CANDIDATE_RE);
  if (!matches) return null;
  const picked = matches.find((token) => /[0-9]{4,}/.test(token));
  return picked ?? null;
}

/**
 * Parses Canara Bank NetBanking / corporate statement CSV rows into normalized credit observations.
 * Recognises standard Canara Bank CSV column names without requiring a single rigid export layout.
 */
export function parseCanaraBankStatementCsv(
  csvText: string,
  defaultCurrency = 'INR',
): { credits: NormalizedBankCreditRow[]; skippedRows: number } {
  const { headers, rows } = parseCsvLines(csvText);
  const dateCol = headers.find((h) => ['txn date', 'transaction date', 'value date', 'date', 'booked date'].includes(h));
  const creditCol = headers.find((h) => ['credit', 'credits', 'credit amount', 'deposit', 'deposit amt', 'deposits', 'credit (inr)', 'amount'].includes(h));
  const refCol = headers.find((h) => ['utr', 'ref no', 'ref no.', 'cheque/ref no', 'chq./ref.no.', 'reference', 'transaction ref'].includes(h));
  const descCol = headers.find((h) => ['description', 'particulars', 'narration', 'details', 'remarks'].includes(h));
  const currCol = headers.find((h) => h === 'currency');
  const crDrCol = headers.find((h) => ['dr/cr', 'cr/dr', 'type'].includes(h));

  if (!dateCol || !creditCol) {
    throw new Error('missing_required_bank_statement_columns');
  }

  const credits: NormalizedBankCreditRow[] = [];
  let skippedRows = 0;

  rows.forEach((row, index) => {
    if (crDrCol) {
      const marker = (row[crDrCol] ?? '').trim().toUpperCase();
      if (marker && !['CR', 'CREDIT', 'C'].includes(marker)) {
        skippedRows += 1;
        return;
      }
    }
    const rowCurrencyRaw = currCol ? (row[currCol] ?? '').trim().toUpperCase() : '';
    const currency = /^[A-Z]{3}$/.test(rowCurrencyRaw) ? rowCurrencyRaw : defaultCurrency;
    const creditMinor = parseMinor(row[creditCol], currency);
    const bookedDate = (row[dateCol] ?? '').trim().slice(0, 32);
    if (!bookedDate || creditMinor === null) {
      skippedRows += 1;
      return;
    }
    const refVal = refCol ? (row[refCol] ?? '') : '';
    const descVal = descCol ? (row[descCol] ?? '') : '';
    const utr = extractBankUtr(refVal, descVal);
    // Store only a short non-sensitive reference summary (never full personal narrations).
    const referenceSummary = utr ? `UTR ${utr}` : (refVal.trim().slice(0, 40) || 'No UTR extracted');
    credits.push({
      rowIndex: index + 1,
      bookedDate,
      currency,
      creditMinor,
      utr,
      referenceSummary,
    });
  });

  return { credits, skippedRows };
}

/**
 * Reconciles Canara Bank credits against Razorpay provider settlement observations read-only.
 */
export function reconcileBankCreditsWithSettlements(
  beneficiaryAccountLabel: string,
  currency: string,
  credits: NormalizedBankCreditRow[],
  skippedRows: number,
  settlements: ProviderSettlementEvidenceRow[],
): BankReconciliationPreview {
  const byUtrSettlements = new Map<string, ProviderSettlementEvidenceRow[]>();
  for (const s of settlements) {
    const key = s.utr?.trim().toUpperCase();
    if (!key) continue;
    const list = byUtrSettlements.get(key) ?? [];
    list.push(s);
    byUtrSettlements.set(key, list);
  }

  const byUtrCredits = new Map<string, NormalizedBankCreditRow[]>();
  for (const c of credits) {
    const key = c.utr?.trim().toUpperCase();
    if (!key) continue;
    const list = byUtrCredits.get(key) ?? [];
    list.push(c);
    byUtrCredits.set(key, list);
  }

  const matchedSettlementIds = new Set<string>();
  const items: BankReconciliationMatch[] = [];
  const counts = {
    exactMatches: 0,
    mismatches: 0,
    ambiguous: 0,
    unmatchedBankCredits: 0,
    unmatchedProviderSettlements: 0,
  };

  for (const credit of credits) {
    const key = credit.utr?.trim().toUpperCase();
    if (!key) {
      counts.unmatchedBankCredits += 1;
      items.push({
        outcome: 'unmatched_bank_credit',
        utr: null,
        bankCredit: credit,
        providerSettlement: null,
        detail: 'Bank credit has no traceable UTR matching a Razorpay settlement.',
      });
      continue;
    }
    const matchingSettlements = byUtrSettlements.get(key) ?? [];
    const sameUtrCredits = byUtrCredits.get(key) ?? [];
    if (matchingSettlements.length === 0) {
      counts.unmatchedBankCredits += 1;
      items.push({
        outcome: 'unmatched_bank_credit',
        utr: key,
        bankCredit: credit,
        providerSettlement: null,
        detail: 'Bank credit UTR was not found in observed Razorpay settlements.',
      });
      continue;
    }
    if (matchingSettlements.length > 1 || sameUtrCredits.length > 1) {
      for (const s of matchingSettlements) matchedSettlementIds.add(s.id);
      counts.ambiguous += 1;
      items.push({
        outcome: 'ambiguous_match',
        utr: key,
        bankCredit: credit,
        providerSettlement: matchingSettlements[0] ?? null,
        detail: 'Multiple bank credits or Razorpay settlements share this UTR; manual finance review required.',
      });
      continue;
    }
    const settlement = matchingSettlements[0]!;
    matchedSettlementIds.add(settlement.id);
    if (settlement.currency === 'XXX' || settlement.status !== 'processed') {
      counts.ambiguous += 1;
      items.push({
        outcome: 'ambiguous_match',
        utr: key,
        bankCredit: credit,
        providerSettlement: settlement,
        detail: 'Verify the settlement currency and processed status before matching this credit.',
      });
      continue;
    }
    const currencyMatches = settlement.currency === credit.currency;
    if (currencyMatches && settlement.amountMinor === credit.creditMinor) {
      counts.exactMatches += 1;
      items.push({
        outcome: 'exact_match',
        utr: key,
        bankCredit: credit,
        providerSettlement: settlement,
        detail: 'Exact UTR, currency, and booked credit amount match.',
      });
    } else {
      counts.mismatches += 1;
      items.push({
        outcome: 'amount_or_currency_mismatch',
        utr: key,
        bankCredit: credit,
        providerSettlement: settlement,
        detail: 'UTR matches Razorpay settlement, but booked credit amount or currency differs; manual finance review required.',
      });
    }
  }

  for (const settlement of settlements) {
    if (matchedSettlementIds.has(settlement.id)) continue;
    counts.unmatchedProviderSettlements += 1;
    items.push({
      outcome: 'unmatched_provider_settlement',
      utr: settlement.utr,
      bankCredit: null,
      providerSettlement: settlement,
      detail: 'Observed Razorpay settlement does not appear in this bank statement export yet.',
    });
  }

  return {
    beneficiaryAccountLabel,
    currency,
    parsedBankCredits: credits.length,
    skippedRows,
    providerSettlementsChecked: settlements.length,
    counts,
    items,
    note: 'Read-only reconciliation preview. No CRM ledger entries were created. Confirm receipts under accounting policy (O-10).',
  };
}
