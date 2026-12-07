import { useEffect, useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ArrowRight } from 'lucide-react';
import type { CrmStatus } from '../../../../shared/crm/contracts';
import { formatMinorMoney } from '../../../../shared/crm/operations';
import { CRM_REPORT_IDS, validCrmReportPeriod, type CrmReport, type CrmReportMetric, type CrmReportQuery, type CrmReportsResponse } from '../../../../shared/crm/reports';
import { useCrmStatus } from '../../../core/crmStatus';
import { useStore } from '../../../core/store';
import { onlineStore } from '../../../core/sync/engine';
import { describeCommandError, fetchCrmReports } from '../api';

const labels: Record<CrmReport['id'], string> = {
  enquiry_age: 'Open enquiries by age',
  first_response: 'First response time',
  follow_ups: 'Due follow-ups',
  occupancy: 'Edition occupancy',
  participation: 'Participation by programme',
  renewals: 'Membership renewals',
  volunteer_pipeline: 'Volunteer pipeline',
  collaboration_pipeline: 'Collaboration pipeline',
  ledger: 'Recorded ledger activity and payment evidence',
  outstanding: 'Outstanding balances',
  payment_exceptions: 'Payment exceptions',
};

const descriptions: Partial<Record<CrmReport['id'], string>> = {
  first_response: 'Hours to the first recorded reply for enquiries received in the selected period.',
  occupancy: 'Confirmed and held places are shown against the recorded capacity.',
  participation: 'People are counted once per programme in the selected period.',
  ledger: 'Amounts are reported in their original currencies. Recorded receipts, provider fees, and bank settlements each have their own line.',
  outstanding: 'Issued obligations and allocation against them, as of the report run.',
};

function metricValue(metric: CrmReportMetric): string {
  if (metric.value === null) return 'Unavailable';
  if (metric.unit === 'minor' && metric.currency) return `${formatMinorMoney(metric.value, metric.currency)} ${metric.currency}`;
  const formatted = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(metric.value);
  return metric.unit === 'hours' ? `${formatted} h` : formatted;
}

function ReportResults({ report }: { report: CrmReport }) {
  const baseId = useId();
  const [open, setOpen] = useState<string | null>(null);
  const records = new Map(report.records.map((record) => [record.key, record]));
  const chart = report.id === 'volunteer_pipeline' || report.id === 'collaboration_pipeline';
  return (
    <section className="min-w-0" aria-labelledby={`${baseId}-title`}>
      <h2 id={`${baseId}-title`} className="text-lg font-semibold tracking-tight">{labels[report.id]}</h2>
      {descriptions[report.id] && <p className="mt-1 text-sm text-[var(--crm-text-muted)]">{descriptions[report.id]}</p>}
      {report.coverage === 'restricted' ? (
        <p className="mt-4 text-sm text-[var(--crm-text-muted)]">This report requires finance access.</p>
      ) : (
        <>
          {(report.coverage === 'limited' || report.coverage === 'partial') && (
            <p className="mt-3 rounded-md bg-[var(--crm-warn-bg)] p-3 text-sm text-[var(--crm-warn-text)]">
              {report.coverage === 'limited' ? 'Some records are not visible to you.' : 'This is a partial report. The scan reached its limit, or some records are unavailable.'}
            </p>
          )}
          {!report.groups.length && <p className="mt-4 text-sm text-[var(--crm-text-muted)]">No matching records.</p>}
          <div className="mt-5 grid min-w-0 gap-x-8 gap-y-6 lg:grid-cols-2">
            {report.groups.map((group, groupIndex) => {
              const max = Math.max(1, ...group.metrics.filter((m) => m.unit === 'count').map((m) => m.value ?? 0));
              return (
                <section key={group.key} aria-labelledby={`${baseId}-group-${groupIndex}`} className="min-w-0">
                  <h3 id={`${baseId}-group-${groupIndex}`} className="break-words border-b border-[var(--crm-border)] pb-2 text-[13px] font-medium text-[var(--crm-text-muted)]">{group.label}</h3>
                  <ul>
                    {group.metrics.map((metric, metricIndex) => {
                      const key = `${groupIndex}-${metricIndex}`;
                      const expanded = open === key;
                      const id = `${baseId}-records-${key}`;
                      const value = metricValue(metric);
                      const drill = metric.recordKeys.length > 0;
                      return (
                        <li key={metric.key} className="min-w-0 border-b border-[var(--crm-border)] text-sm">
                          {drill ? (
                            <button
                              type="button" aria-expanded={expanded} aria-controls={id}
                              onClick={() => setOpen(expanded ? null : key)}
                              className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 py-2 text-left hover:bg-[var(--crm-surface-2)]"
                            >
                              <span className="min-w-0 break-words">{metric.label}</span>
                              <span className="inline-flex items-center gap-2 font-semibold tabular-nums text-[var(--crm-primary)]">{value}<ArrowRight size={14} aria-hidden="true" /></span>
                            </button>
                          ) : (
                            <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 py-2">
                              <span className="min-w-0 break-words">{metric.label}</span><span className="font-semibold tabular-nums">{value}</span>
                            </div>
                          )}
                          {chart && metric.unit === 'count' && (metric.value ?? 0) > 0 && (
                            <div aria-hidden="true" className="mb-2 h-1.5 rounded bg-[var(--crm-surface-2)]">
                              <div className="h-full rounded bg-[var(--crm-primary)]" style={{ width: `${(metric.value ?? 0) / max * 100}%` }} />
                            </div>
                          )}
                          {drill && (
                            <div id={id} hidden={!expanded} className="mb-2 min-w-0 rounded-md bg-[var(--crm-surface-2)] px-3 py-2">
                              {expanded && (
                                <ul aria-label={`${metric.label} records`} className="divide-y divide-[var(--crm-border)]">
                                  {metric.recordKeys.map((recordKey) => {
                                    const record = records.get(recordKey);
                                    if (!record) return null;
                                    return (
                                      <li key={record.key} className="break-words py-1">
                                        {record.href ? <Link to={record.href} className="flex min-h-11 items-center font-medium text-[var(--crm-primary)] hover:underline">{record.label}</Link> : <p className="font-medium">{record.label}</p>}
                                        {record.detail && <p className="pb-1 text-[var(--crm-text-muted)]">{record.detail}</p>}
                                      </li>
                                    );
                                  })}
                                </ul>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

function ReportsPage({ status }: { status: CrmStatus }) {
  const online = useStore(onlineStore);
  const [params, setParams] = useSearchParams();
  const selected = CRM_REPORT_IDS.find((id) => id === params.get('report')) ?? CRM_REPORT_IDS[0];
  const periodReport = selected === 'first_response' || selected === 'participation' || selected === 'ledger';
  const renewalReport = selected === 'renewals';
  const [data, setData] = useState<CrmReportsResponse | null>(null);
  const [request, setRequest] = useState<CrmReportQuery>({});
  const [reload, setReload] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [validation, setValidation] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!online) return;
    let active = true;
    setLoading(true);
    setError(null);
    void fetchCrmReports(request).then((response) => {
      if (active) setData(response);
    }).catch((err) => {
      if (active) {
        setData(null);
        setError(describeCommandError(err));
      }
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [online, request, reload]);

  const report = online && !loading ? data?.reports.find((r) => r.id === selected) : undefined;
  const statusAnnouncement = !online
    ? 'Reconnect to load live reports.'
    : loading
      ? 'Loading reports…'
      : error
        ? `Report error: ${error}`
        : report
          ? `${labels[report.id]} loaded. ${
              report.coverage === 'restricted'
                ? 'This report requires finance access.'
                : report.groups.length === 0
                  ? 'No matching records.'
                  : `${report.groups.length} ${report.groups.length === 1 ? 'section' : 'sections'} shown.`
            }`
          : '';
  return (
    <div className="crm-page crm-page-wide flex min-w-0 flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="crm-h1">Reports</h1>
          <p className="mt-1 text-[13px] text-[var(--crm-text-muted)]">Working reports from records you can read, in their original currencies.</p>
        </div>
        {status.externalBookings && <Link to="/crm/bookings/external" className="crm-btn-secondary">Rebirth event reports <ArrowRight size={15} aria-hidden="true" /></Link>}
      </header>
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {statusAnnouncement}
      </p>
      {!online ? <p className="text-sm text-[var(--crm-text-muted)]">Reconnect to load live reports.</p> : (
        <>
          <div className="flex min-w-0 flex-wrap items-end gap-3 border-b border-[var(--crm-border)] pb-4">
            <label className="grid min-w-0 gap-1 text-xs font-medium text-[var(--crm-text-muted)]">
              Report
              <select value={selected} onChange={(e) => {
                setValidation(null);
                setParams({ report: e.target.value }, { replace: true });
              }} className="crm-select min-h-11 w-full max-w-full">
                {CRM_REPORT_IDS.map((id) => <option key={id} value={id}>{id === 'ledger' ? 'Ledger and payment evidence' : labels[id]}</option>)}
              </select>
            </label>
            {data && (periodReport || renewalReport) && (
              <form className="flex min-w-0 flex-wrap items-end gap-3" key={`${data.period.from}:${data.period.to}:${renewalReport}:${reload}`} onSubmit={(event) => {
                event.preventDefault();
                const values = new FormData(event.currentTarget);
                const from = String(values.get('from') ?? data.period.from);
                const to = String(values.get('to') ?? data.period.to);
                const renewal = values.get('renewalDays');
                if (periodReport && !validCrmReportPeriod(from, to)) {
                  setValidation('Choose an end date on or after the start date, within 366 days.');
                  return;
                }
                setValidation(null);
                setRequest(renewalReport
                  ? { ...request, renewalDays: renewal ? Number(renewal) : undefined }
                  : { ...request, from, to });
              }}>
                {periodReport && <>
                  <label className="grid gap-1 text-xs font-medium text-[var(--crm-text-muted)]">From<input type="date" name="from" required defaultValue={data.period.from} className="crm-input min-h-11" /></label>
                  <label className="grid gap-1 text-xs font-medium text-[var(--crm-text-muted)]">Through<input type="date" name="to" required defaultValue={data.period.to} className="crm-input min-h-11" /></label>
                </>}
                {renewalReport && <label className="grid gap-1 text-xs font-medium text-[var(--crm-text-muted)]">Renewal horizon (days)<input type="number" name="renewalDays" min={1} max={365} defaultValue={request.renewalDays ?? ''} placeholder="Scheme setting" className="crm-input min-h-11 w-40" /></label>}
                <button className="crm-btn-secondary" type="submit" disabled={loading}>Run report</button>
              </form>
            )}
            {data && !periodReport && !renewalReport && <p className="pb-1.5 text-xs text-[var(--crm-text-subtle)]">Current snapshot</p>}
            {validation && <p role="alert" className="basis-full text-sm text-[var(--crm-err-text)]">{validation}</p>}
          </div>
          {loading && <p aria-hidden="true" className="text-sm text-[var(--crm-text-muted)]">Loading reports…</p>}
          {error && <div><p role="alert" className="text-sm text-[var(--crm-err-text)]">{error}</p><button type="button" className="crm-btn-secondary mt-2" onClick={() => setReload((value) => value + 1)}>Retry</button></div>}
          {report && <ReportResults key={`${report.id}:${data?.asOf}`} report={report} />}
        </>
      )}
    </div>
  );
}

export function ReportsView({ status }: { status: CrmStatus }) {
  const auth = useCrmStatus();
  return <ReportsPage key={auth.revision} status={status} />;
}
