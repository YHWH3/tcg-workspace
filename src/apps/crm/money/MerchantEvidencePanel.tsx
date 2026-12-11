import { useEffect, useState, type FormEvent } from 'react';
import { RefreshCw, Upload } from 'lucide-react';
import {
  MerchantEvidenceFilterSchema,
  type MerchantEvidenceFilter,
  type MerchantEvidenceResponse,
  type MerchantExportImportInput,
} from '../../../../shared/crm/merchantEvidence';
import { formatMinorMoney } from '../../../../shared/crm/operations';
import { CrmTransportError, fetchMerchantEvidence, importMerchantEvidenceCsv } from '../api';

const kinds = {
  payment: 'Payment',
  refund: 'Refund',
  settlement: 'Provider settlement',
  dispute: 'Dispute',
} satisfies Record<NonNullable<MerchantEvidenceFilter['kind']>, string>;

const sources = {
  native: 'CRM native',
  rebirth: 'Rebirth',
  patron: 'Patron',
  settlement: 'Provider settlement',
  unmatched: 'Unmatched · needs review',
  conflict: 'Conflicting matches · needs review',
} satisfies Record<NonNullable<MerchantEvidenceFilter['source']>, string>;

const columns = ['Provider record', 'Source match', 'Amount and currency', 'Fees and conversion', 'Dates'];
const dateTimeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const providerSubunitsFormat = new Intl.NumberFormat();

function EvidenceTime({ value }: { value: number }) {
  return <time dateTime={new Date(value).toISOString()}>{dateTimeFormat.format(value)}</time>;
}

function EvidenceMoney({ amount, currency }: { amount: number | null; currency: string | null }) {
  if (amount === null) return <span>Unavailable</span>;
  if (currency === null || currency === 'XXX') {
    return <span className="crm-tabular">{providerSubunitsFormat.format(amount)} provider subunits · currency unavailable</span>;
  }
  const formatted = formatMinorMoney(amount, currency);
  return <span className="crm-tabular whitespace-nowrap">{formatted.includes(currency) ? formatted : `${formatted} ${currency}`}</span>;
}

type EvidenceRequest = { filters: Omit<MerchantEvidenceFilter, 'cursor'>; cursors: (string | undefined)[] };

type EvidenceResult = { request: EvidenceRequest } & (
  | { data: MerchantEvidenceResponse; error?: never }
  | { error: string; data?: never }
);

export function MerchantEvidencePanel({ compact, offline }: { compact: boolean; offline: boolean }) {
  const [request, setRequest] = useState<EvidenceRequest>({ filters: {}, cursors: [undefined] });
  const [result, setResult] = useState<EvidenceResult | null>(null);
  const [importing, setImporting] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  async function handleExportImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (offline || importing) return;
    const form = event.currentTarget;
    const fd = new FormData(form);
    const readFile = async (name: string) => {
      const entry = fd.get(name);
      if (!(entry instanceof File) || entry.size === 0) return undefined;
      return entry.text();
    };
    setImporting(true);
    setImportError(null);
    setImportStatus('Importing protected Razorpay CSV exports…');
    try {
      const payload: MerchantExportImportInput = {
        paymentsCsv: await readFile('paymentsCsv'),
        refundsCsv: await readFile('refundsCsv'),
        settlementsCsv: await readFile('settlementsCsv'),
        settlementReconCsv: await readFile('settlementReconCsv'),
        disputesCsv: await readFile('disputesCsv'),
        paymentPagesCsv: await readFile('paymentPagesCsv'),
        paymentLinksCsv: await readFile('paymentLinksCsv'),
        timeZoneOffsetMinutes: Number(fd.get('timeZoneOffsetMinutes') ?? 330),
      };
      if (
        !payload.paymentsCsv
        && !payload.refundsCsv
        && !payload.settlementsCsv
        && !payload.settlementReconCsv
        && !payload.disputesCsv
        && !payload.paymentPagesCsv
        && !payload.paymentLinksCsv
      ) {
        setImportStatus(null);
        setImportError('Select at least one Razorpay CSV export file before importing.');
        return;
      }
      const res = await importMerchantEvidenceCsv(payload);
      const parts: string[] = [];
      if (res.paymentsImported) parts.push(`${res.paymentsImported} payments`);
      if (res.refundsImported) parts.push(`${res.refundsImported} refunds`);
      if (res.settlementsImported) parts.push(`${res.settlementsImported} settlements`);
      if (res.settlementReconImported) parts.push(`${res.settlementReconImported} settlement matches`);
      if (res.disputesImported) parts.push(`${res.disputesImported} disputes`);
      if (res.paymentPagesAttributed || res.paymentPagesUnresolved) {
        parts.push(`${res.paymentPagesAttributed} payment page matches (${res.paymentPagesUnresolved} blank-ID rows preserved unresolved)`);
      }
      if (res.paymentLinksImported) parts.push(`${res.paymentLinksImported} payment links`);
      const skipped = [
        ['payments', res.paymentsSkipped],
        ['refunds', res.refundsSkipped],
        ['settlements', res.settlementsSkipped],
        ['settlement matches', res.settlementReconSkipped],
        ['disputes', res.disputesSkipped],
        ['payment page rows', res.paymentPagesSkipped],
        ['payment links', res.paymentLinksSkipped],
      ].filter(([, count]) => count).map(([kind, count]) => `${count} ${kind}`);
      setImportStatus(parts.length ? `Processed ${parts.join(', ')}.` : 'No usable rows found.');
      if (skipped.length) {
        setImportError(`Skipped ${skipped.join(', ')}. Review the source files for missing currencies, IDs or invalid amounts.`);
      }
      form.reset();
      setRequest((previous) => ({ filters: previous.filters, cursors: [undefined] }));
    } catch (error) {
      setImportStatus(null);
      setImportError(error instanceof CrmTransportError ? error.userMessage : 'Could not import Razorpay CSV export.');
    } finally {
      setImporting(false);
    }
  }

  useEffect(() => {
    if (offline) {
      setResult(null);
      return;
    }
    let current = true;
    void fetchMerchantEvidence({ ...request.filters, cursor: request.cursors.at(-1) }).then(
      (data) => {
        if (current) setResult({ request, data });
      },
      (error: unknown) => {
        if (!current) return;
        let message = 'Could not load Razorpay evidence. Try refreshing.';
        if (error instanceof CrmTransportError) {
          if (error.kind === 'not_found') message = 'Razorpay evidence is disabled for this environment.';
          if (error.kind === 'forbidden') message = 'Your account does not have access to Razorpay evidence.';
          if (error.kind === 'unauthenticated') message = 'Your session expired. Sign in again to continue.';
          if (error.kind === 'identity_changed') message = 'Access changed while loading. Try refreshing.';
        }
        setResult({ request, error: message });
      },
    );
    return () => { current = false; };
  }, [offline, request]);

  const latest = !offline && result?.request === request ? result : null;
  const data = latest?.data;
  const loading = !offline && !latest;
  const page = request.cursors.length;
  const nextCursor = data?.nextCursor;
  const hasScannedHistory = data?.streams.some((stream) =>
    stream.completeThrough !== null && (!request.filters.kind || stream.kind === request.filters.kind),
  );

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const filters = MerchantEvidenceFilterSchema.parse({
      kind: form.get('stream') || undefined,
      source: form.get('source') || undefined,
      review: form.get('review') || undefined,
      currency: String(form.get('currency') ?? '').trim().toUpperCase() || undefined,
    });
    setRequest({ filters, cursors: [undefined] });
  }

  const records = data?.rows.map((row) => ({
    key: `${row.kind}:${row.id}`,
    fields: [
      <div className="space-y-0.5">
        <p className="font-semibold">{kinds[row.kind]}{row.status && ` · ${row.status.replaceAll('_', ' ')}`}</p>
        {row.kind === 'payment' && (
          <p>
            {row.paymentCaptured == null
              ? 'Capture confirmation unavailable'
              : row.paymentCaptured ? 'Capture confirmed' : 'Capture unconfirmed'}
          </p>
        )}
        <p className="break-all">{row.id}</p>
        {row.paymentId && row.paymentId !== row.id && <p className="break-all">Payment {row.paymentId}</p>}
        {row.kind === 'settlement' && (
          <p>{row.linkedTransactionCount ? `${row.linkedTransactionCount} linked transactions` : 'Transaction references missing'}</p>
        )}
        {row.paymentCaptured && !row.settlementMatches?.length && <p>Settlement link pending</p>}
        {row.reference && <p className="break-all">Reference {row.reference}</p>}
        {row.settlementMatches?.map((id) => <p key={id} className="break-all">Provider settlement {id}</p>)}
        {(row.settlementMatches?.length ?? 0) > 1 && <p>Multiple provider settlements · needs review</p>}
        {row.paymentLinkMatches?.map((id) => <p key={id} className="break-all">Payment link {id}</p>)}
        {(row.paymentLinkMatches?.length ?? 0) > 1 && <p>Conflicting payment links · needs review</p>}
        {row.paymentPageMatches?.map((pp) => (
          <p key={`${pp.pageId}:${pp.itemName}`} className="break-all">
            Payment page {pp.pageId}{pp.pageTitle ? ` · ${pp.pageTitle}` : ''}{pp.itemName ? ` (${pp.itemName})` : ''}
          </p>
        ))}
      </div>,
      sources[row.source],
      <div className="space-y-1">
        <EvidenceMoney amount={row.amountMinor} currency={row.currency} />
        {row.kind === 'payment' && row.paymentRefundedMinor != null && (
          <dl>
            <dt>Provider refunded total</dt>
            <dd><EvidenceMoney amount={row.paymentRefundedMinor} currency={row.currency} /></dd>
          </dl>
        )}
      </div>,
      <dl className="space-y-1">
        {row.feeMinor !== null && <div><dt>Gateway fee</dt><dd><EvidenceMoney amount={row.feeMinor} currency={row.feeCurrency} /></dd></div>}
        {row.taxMinor !== null && <div><dt>Tax</dt><dd><EvidenceMoney amount={row.taxMinor} currency={row.feeCurrency} /></dd></div>}
        {row.baseAmountMinor !== null && <div><dt>Provider base amount</dt><dd><EvidenceMoney amount={row.baseAmountMinor} currency={row.baseCurrency} /></dd></div>}
        {row.feeMinor === null && row.taxMinor === null && row.baseAmountMinor === null && (
          <div><dt>Fees, tax and base amount</dt><dd>Unavailable</dd></div>
        )}
      </dl>,
      <dl className="space-y-1">
        <div><dt>Created</dt><dd><EvidenceTime value={row.createdAt} /></dd></div>
        <div><dt>Last observed</dt><dd><EvidenceTime value={row.observedAt} /></dd></div>
      </dl>,
    ],
  })) ?? [];

  return (
    <section id="crm-money-merchant" role="tabpanel" aria-labelledby="crm-money-tab-merchant" tabIndex={0} className="space-y-4">
      <div className="crm-panel flex flex-wrap items-start justify-between gap-3 p-4">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold">Razorpay evidence {data && <span className="font-normal">({data.mode === 'test' ? 'Test Mode' : 'Live Mode'})</span>}</h2>
          <p className="text-xs text-[var(--crm-text-muted)]">
            Provider evidence is read-only and separate from CRM ledger entries. Confirm bank receipts against bank evidence.
          </p>
          {data?.mode === 'live' && (
            <p className="text-xs text-[var(--crm-text-muted)]">
              {data.webhookStatus?.configured
                ? 'Live Mode receives observation-only signed Razorpay webhooks automatically (no Basic Live API key). Use protected Dashboard CSV exports to reconcile history, missed events, Settlement Recon, and Payment Page attribution.'
                : 'Live Mode uses protected Razorpay Dashboard CSV exports for historical backfill and reconciliation (observation-only signed webhooks are supported without Basic Live API keys once configured in Razorpay Dashboard).'}
            </p>
          )}
        </div>
        <button
          type="button"
          className="crm-btn-secondary min-h-11"
          disabled={offline}
          onClick={() => setRequest((previous) => ({ filters: previous.filters, cursors: [undefined] }))}
        >
          <RefreshCw size={14} aria-hidden="true" /> Refresh evidence
        </button>
      </div>

      {data && (
        <details className="crm-panel p-4 text-xs">
          <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">
            Import protected Razorpay CSV export
          </summary>
          <form onSubmit={handleExportImport} className="mt-3 space-y-3">
            <p className="text-[var(--crm-text-muted)]">
              Choose Razorpay Dashboard CSV files. Imports preserve confirmed captures and exclude customer contact details.
              A file provides a snapshot. It cannot verify continuous coverage of the period.
            </p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[
                ['paymentsCsv', 'Payments CSV'],
                ['refundsCsv', 'Refunds CSV'],
                ['settlementsCsv', 'Settlements CSV'],
                ['settlementReconCsv', 'Settlement Recon CSV'],
                ['disputesCsv', 'Disputes CSV'],
                ['paymentPagesCsv', 'Payment Pages CSV'],
                ['paymentLinksCsv', 'Payment Links CSV'],
              ].map(([name, label]) => (
                <label key={name} className="block space-y-1">
                  <span className="font-medium">{label}</span>
                  <input
                    type="file"
                    name={name}
                    accept=".csv,text/csv"
                    disabled={offline || importing}
                    className="crm-input min-h-11 w-full text-xs"
                  />
                </label>
              ))}
              <label className="block space-y-1">
                <span className="font-medium">Report timezone</span>
                <select name="timeZoneOffsetMinutes" defaultValue="330" disabled={offline || importing} className="crm-select min-h-11 w-full">
                  <option value="330">Asia/Kolkata (UTC+05:30)</option>
                  <option value="0">UTC (UTC+00:00)</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button type="submit" className="crm-btn-primary min-h-11" disabled={offline || importing}>
                <Upload size={14} aria-hidden="true" /> {importing ? 'Importing…' : 'Import CSV export'}
              </button>
              {importStatus && <p role="status" className="text-[var(--crm-text-muted)]">{importStatus}</p>}
              {importError && <p role="alert" className="text-[var(--crm-err-text)]">{importError}</p>}
            </div>
          </form>
        </details>
      )}

      {data && (
        <section aria-labelledby="crm-merchant-coverage" className="crm-panel space-y-3 p-4 text-xs">
          <h3 id="crm-merchant-coverage" className="text-sm font-semibold">Sync coverage</h3>
          {data.webhookStatus && (
            <div className="rounded-lg border border-[var(--crm-border)] p-3 space-y-1">
              <p className="font-semibold">
                Signed merchant webhooks: {data.webhookStatus.configured ? 'Configured (push-only observation)' : 'Not yet configured'}
                {data.webhookStatus.accountId ? ` · ${data.webhookStatus.accountId}` : ''}
              </p>
              <p className="text-[var(--crm-text-muted)]">
                Applied: {data.webhookStatus.appliedCount} · Duplicates skipped: {data.webhookStatus.duplicateCount}
                {(data.webhookStatus.conflictCount ?? 0) > 0 && ` · Conflicting event IDs flagged: ${data.webhookStatus.conflictCount}`}
                {data.webhookStatus.lastAppliedAt ? <> · Last applied: <EvidenceTime value={data.webhookStatus.lastAppliedAt} /></> : ' · No deliveries received yet'}
                {data.webhookStatus.lastEventName ? ` (${data.webhookStatus.lastEventName})` : ''}
              </p>
              <p className="text-[var(--crm-text-muted)]">
                Webhooks alone do not provide historical backfill, Settlement Recon line items, or Payment Page item attribution; reconcile periodically with protected Dashboard CSV exports.
              </p>
            </div>
          )}
          {!data.streams.length && <p>No scanning checkpoints recorded.</p>}
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[...data.streams, ...(data.secondaryStreams ?? [])].map((stream) => (
              <li key={stream.kind} className="space-y-1">
                <h4 className="font-semibold">{stream.kind === 'settlement_recon' ? 'Settlement reconciliation'
                  : stream.kind === 'payment_link' ? 'Payment links' : kinds[stream.kind]}</h4>
                <dl>
                  <dt className="text-[var(--crm-text-muted)]">Configured start</dt>
                  <dd>{stream.historyStart === null ? 'Not recorded' : <EvidenceTime value={stream.historyStart} />}</dd>
                  <dt className="text-[var(--crm-text-muted)]">Scanned through</dt>
                  <dd>{stream.completeThrough === null ? 'No completed range' : <EvidenceTime value={stream.completeThrough} />}</dd>
                  <dt className="text-[var(--crm-text-muted)]">{data.mode === 'live' ? 'Last successful import' : 'Last successful sync'}</dt>
                  <dd>{stream.lastSuccessAt === null ? 'No successful sync' : <EvidenceTime value={stream.lastSuccessAt} />}</dd>
                </dl>
                {stream.lastError && <p className="text-[var(--crm-warn-text)]">
                  {stream.lastError === 'export_rows_skipped' ? 'Import incomplete. Check the skipped rows.'
                    : stream.lastError === 'export_no_rows' ? 'The last file had no rows.' : 'Sync error. Recent activity may be missing.'}
                </p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {data?.recentPaymentLinks && data.recentPaymentLinks.length > 0 && (
        <details className="crm-panel p-4 text-xs">
          <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">Recent payment links</summary>
          <ul className="divide-y divide-[var(--crm-border)]">
            {data.recentPaymentLinks.map((link) => (
              <li key={link.id} className="space-y-1 py-3">
                <p className="font-semibold">{link.id} · {link.status.replaceAll('_', ' ')}</p>
                <dl className="grid grid-cols-2 gap-1">
                  <dt>Link amount</dt><dd><EvidenceMoney amount={link.amountMinor} currency={link.currency} /></dd>
                  <dt>Paid against link</dt><dd><EvidenceMoney amount={link.amountPaidMinor} currency={link.currency} /></dd>
                  <dt>Partial payments</dt><dd>{link.acceptsPartial ? 'Allowed' : 'Unavailable'}</dd>
                  <dt>Last observed</dt><dd><EvidenceTime value={link.observedAt} /></dd>
                </dl>
              </li>
            ))}
          </ul>
        </details>
      )}

      <form aria-label="Filter provider records" onSubmit={applyFilters} className="crm-panel flex flex-wrap items-end gap-3 p-4 text-xs">
        <label className="min-w-0 flex-[1_1_12rem] space-y-1">
          <span className="font-medium">Record type</span>
          <select className="crm-select min-h-11" name="stream">
            <option value="">All record types</option>
            {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="min-w-0 flex-[1_1_9rem] space-y-1">
          <span className="font-medium">Currency code (e.g. INR)</span>
          <input className="crm-input min-h-11 uppercase" name="currency" placeholder="All currencies" maxLength={3} pattern="[A-Za-z]{3}" autoCapitalize="characters" spellCheck={false} />
        </label>
        <label className="min-w-0 flex-[1_1_12rem] space-y-1">
          <span className="font-medium">Source match</span>
          <select className="crm-select min-h-11" name="source">
            <option value="">All sources</option>
            {Object.entries(sources).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="min-w-0 flex-[1_1_12rem] space-y-1">
          <span className="font-medium">Reconciliation</span>
          <select className="crm-select min-h-11" name="review">
            <option value="">All records</option>
            <option value="missing_settlement">Missing processed settlement</option>
            <option value="unlinked_settlement">Settlement without transactions</option>
            <option value="unknown_currency">Currency needs review</option>
          </select>
        </label>
        <button type="submit" className="crm-btn-secondary min-h-11" disabled={offline}>Apply filters</button>
      </form>

      {data?.byKindAndCurrency?.length ? (
        <section aria-labelledby="merchant-filtered-totals" className="crm-panel space-y-3 p-4 text-xs">
          <h3 className="text-sm font-semibold" id="merchant-filtered-totals">Totals for all matching records</h3>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {data.byKindAndCurrency.map((group) => (
              <div key={`${group.kind}:${group.currency}`} className="space-y-1">
                <h4 className="font-semibold">
                  {kinds[group.kind]} · {group.currency === 'XXX' ? 'Currency unavailable' : group.currency} ({group.count})
                </h4>
                {group.currency === 'XXX' ? (
                  <p>Amount withheld until the currency is verified.</p>
                ) : (
                  <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1">
                    {group.kind === 'payment' ? (
                      <>
                        <dt>Captured</dt><dd><EvidenceMoney amount={group.capturedMinor} currency={group.currency} /></dd>
                        <dt>Authorised only</dt><dd><EvidenceMoney amount={group.authorizedMinor} currency={group.currency} /></dd>
                        <dt>Pending or unknown</dt><dd><EvidenceMoney amount={group.pendingMinor} currency={group.currency} /></dd>
                        <dt>Failed</dt><dd><EvidenceMoney amount={group.failedMinor} currency={group.currency} /></dd>
                        <dt>All attempts</dt><dd><EvidenceMoney amount={group.attemptedMinor} currency={group.currency} /></dd>
                      </>
                    ) : group.kind === 'dispute' ? (
                      <><dt>Disputed</dt><dd><EvidenceMoney amount={group.amountMinor} currency={group.currency} /></dd></>
                    ) : (
                      <><dt>Processed</dt><dd><EvidenceMoney amount={group.processedMinor} currency={group.currency} /></dd></>
                    )}
                  </dl>
                )}
                {group.missingSettlementCount > 0 && <p>{group.missingSettlementCount} without a processed settlement</p>}
                {group.unlinkedSettlementCount > 0 && <p>{group.unlinkedSettlementCount} without transaction references</p>}
              </div>
            ))}
          </div>
          {data.feesByCurrency?.map((group) => (
            <p key={`${group.kind}:${group.currency}`}>
              {kinds[group.kind]} fees · <EvidenceMoney amount={group.feeMinor} currency={group.currency} />
              {' · Tax '}<EvidenceMoney amount={group.taxMinor} currency={group.currency} />
            </p>
          ))}
        </section>
      ) : null}

      <p role="status" className="text-xs text-[var(--crm-text-muted)]">
        {offline && 'Razorpay evidence needs a connection.'}
        {loading && 'Loading Razorpay evidence…'}
        {latest?.error}
        {data && records.length > 0 && `Page ${page} · ${records.length} ${records.length === 1 ? 'record' : 'records'} shown`}
        {data && records.length === 0 && (hasScannedHistory ? 'No provider records match these filters in the scanned history.' : 'No matching evidence yet. Historical coverage is incomplete.')}
      </p>

      {records.length > 0 && (compact ? (
        <ul aria-label="Razorpay provider records" className="space-y-3">
          {records.map(({ key, fields }) => (
            <li key={key} className="crm-panel p-4 text-sm">
              <dl className="space-y-3">
                {fields.map((field, index) => (
                  <div key={columns[index]}>
                    <dt className="text-xs font-semibold text-[var(--crm-text-muted)]">{columns[index]}</dt>
                    <dd>{field}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      ) : (
        <div className="crm-table-wrap" role="region" aria-label="Razorpay provider records" tabIndex={0}>
          <table className="crm-table">
            <caption className="sr-only">Razorpay provider records</caption>
            <thead><tr>{columns.map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
            <tbody>
              {records.map(({ key, fields }) => (
                <tr key={key}>{fields.map((field, index) => <td key={columns[index]}>{field}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      {result?.data && !offline && (
        <nav aria-label="Razorpay evidence pages" className="flex flex-wrap gap-2">
          <button
            type="button"
            className="crm-btn-secondary min-h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            aria-disabled={loading || page === 1}
            onClick={() => {
              if (!loading && page > 1) setRequest({ ...request, cursors: request.cursors.slice(0, -1) });
            }}
          >
            Previous page
          </button>
          <button
            type="button"
            className="crm-btn-secondary min-h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            aria-disabled={!nextCursor}
            onClick={() => {
              if (nextCursor) setRequest({ ...request, cursors: [...request.cursors, nextCursor] });
            }}
          >
            Next page
          </button>
        </nav>
      )}
    </section>
  );
}
