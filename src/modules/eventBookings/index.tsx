// P5A Workspace surface for externally managed bookings (contract: docs/integrations/rebirth-bookings.md).
// A taskDetail slot on the canonical Event record that an external source (Rebirth) is mapped to: registrations,
// places, arrivals and outstanding actions, with a quick arrival check for the team on the day. It renders nothing
// unless the integration is on, the account can use the CRM and the record is a mapped Event, so every other
// Workspace screen is unchanged. Money stays in the CRM (finance capability); nothing here is synced or cached.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { CalendarCheck, CheckCircle2, ExternalLink, Ticket } from 'lucide-react';
import { api } from '../../core/api';
import { useCrmStatus } from '../../core/crmStatus';
import { useUsers } from '../../core/users';
import { useWorkspaceLocale } from '../../core/workspaceLocale';
import { useStore } from '../../core/store';
import { onlineStore } from '../../core/sync/engine';
import {
  EXT_ARRIVAL_LABELS,
  ownTentSummary,
  EXT_COMPLETENESS_LABELS,
  EXT_INDICATOR_LABELS,
  EXT_SOURCES,
  type ExtBookingDto,
  type ExtBookingsListResponse,
  type ExtEnvironment,
  type ExtEventReportResponse,
} from '../../../shared/crm/externalBookings';
import type { AppModule } from '../types';

const SOURCE = 'rebirth-booking' as const;
const box = 'rounded-xl border border-neutral-200/80 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900/40';
const sub = 'text-xs text-neutral-600 dark:text-neutral-400';
const btn =
  'inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-neutral-200 px-3 text-sm outline-none hover:bg-neutral-100 focus-visible:ring-2 focus-visible:ring-neutral-400 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800';

interface Loaded {
  environment: ExtEnvironment;
  sourceEventId: string;
  bookings: ExtBookingDto[];
  withheld: number;
  truncated: boolean;
  report: ExtEventReportResponse;
}

export function EventBookingsPanel({ taskId }: { taskId: string }) {
  const crm = useCrmStatus();
  const online = useStore(onlineStore);
  const users = useUsers();
  const { today } = useWorkspaceLocale();
  const enabled = !!crm.data?.externalBookings;
  const [data, setData] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!enabled || !online) return;
    for (const environment of ['live', 'test'] as const) {
      const list = await api<ExtBookingsListResponse>(`/api/crm/read/external-bookings?source=${SOURCE}&environment=${environment}`).catch(() => null);
      const event = list?.events.find((e) => e.eventRecordId === taskId);
      if (!list || !event) continue;
      const report = await api<ExtEventReportResponse>(
        `/api/crm/read/external-bookings/report?source=${SOURCE}&environment=${environment}&event=${encodeURIComponent(event.sourceEventId)}`,
      ).catch(() => null);
      if (!report) continue;
      // This event's bookings only, so the list limit applies to them rather than to every event's bookings.
      const own = await api<ExtBookingsListResponse>(
        `/api/crm/read/external-bookings?source=${SOURCE}&environment=${environment}&event=${encodeURIComponent(event.sourceEventId)}`,
      ).catch(() => null);
      if (!own) continue;
      setData({ environment, sourceEventId: event.sourceEventId, bookings: own.bookings, withheld: own.withheld, truncated: own.truncated, report });
      return;
    }
    setData(null);
  }, [enabled, online, taskId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!enabled || !data) return null;
  const { report, bookings } = data;
  const arriving = bookings
    .filter((b) => b.status === 'confirmed' || b.status === 'exception')
    .sort((a, b) => (a.personTitle ?? a.leadName ?? '').localeCompare(b.personTitle ?? b.leadName ?? ''));
  const actions = bookings.filter((b) => b.indicators.length > 0);
  const ev = report.event;
  const tent = report.report.ownTent;
  const nameOf = (id: string | null) => (id ? (users.find((u) => u.id === id)?.name || users.find((u) => u.id === id)?.username || 'Someone') : null);
  const followUps = bookings
    .filter((b) => b.coordination.followUpOn || b.coordination.assigneeId)
    .filter((b) => b.status !== 'cancelled' && b.status !== 'expired')
    .sort((a, b) => (a.coordination.followUpOn ?? '9999').localeCompare(b.coordination.followUpOn ?? '9999'));
  const due = followUps.filter((b) => b.coordination.followUpOn && b.coordination.followUpOn <= today).length;

  const markArrived = async (b: ExtBookingDto) => {
    setBusy(b.externalId);
    setMessage(null);
    const res = await api<{ ok: boolean; error?: string }>(`/api/crm/commands/ext_booking.coordinate`, {
      method: 'POST',
      body: {
        requestId: `arrive-${crypto.randomUUID()}`,
        input: {
          source: SOURCE,
          environment: data.environment,
          externalId: b.externalId,
          expectedRev: b.coordination.rev,
          arrival: b.coordination.arrival === 'arrived' ? 'expected' : 'arrived',
        },
      },
    }).catch(() => ({ ok: false, error: 'unavailable' }));
    setBusy(null);
    setMessage(res.ok ? 'Arrival updated.' : res.error === 'stale' ? 'Someone else updated this booking; refreshed.' : 'Could not update. Try again.');
    await load();
  };

  return (
    <section aria-labelledby="ext-event-bookings" className="mt-6 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="ext-event-bookings" className="flex items-center gap-2 text-sm font-semibold">
          <Ticket size={15} className="text-neutral-400" aria-hidden />
          Registrations · managed in {EXT_SOURCES[SOURCE].label}
        </h2>
        <Link to="/crm/bookings/external" className={btn}>
          Coordinate in the CRM
        </Link>
      </div>
      <p className={sub}>
        Bookings, places and payments come from the {EXT_SOURCES[SOURCE].label} booking system and cannot be edited here.
        {' '}Open a booking in the CRM to see each guest’s ticket under Participants.
        {data.environment === 'test' ? ' Test data.' : ''}
      </p>
      <p className={sub} data-testid="ext-event-freshness">
        {report.freshness.sourceState === 'paused'
          ? 'Updates from the source are paused and not applied.'
          : report.freshness.lastReceivedAt
            ? `Last update from the source ${new Date(report.freshness.lastReceivedAt).toLocaleString()}.`
            : 'No update received from the source yet.'}
      </p>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className={box}>
          <dt className={sub}>Registrations</dt>
          <dd className="text-2xl font-semibold tabular-nums">{report.report.bookingsByStatus.confirmed + report.report.bookingsByStatus.exception}</dd>
          <dd className={sub}>{report.report.bookingsByStatus.held} held</dd>
        </div>
        <div className={box}>
          <dt className={sub}>Places</dt>
          <dd className="text-2xl font-semibold tabular-nums">{ev?.capacity != null ? `${ev.used ?? '—'} / ${ev.capacity}` : '—'}</dd>
          <dd className={sub}>{ev?.remaining != null ? `${ev.remaining} left` : 'Not reported'}</dd>
        </div>
        <div className={box}>
          <dt className={sub}>Own tent</dt>
          <dd className="text-2xl font-semibold tabular-nums">{tent.placesByStatus.confirmed + tent.placesByStatus.exception}</dd>
          <dd className={sub}>
            <Link className="inline-flex min-h-11 items-center underline underline-offset-2" to={`/crm/bookings/external?event=${encodeURIComponent(data.sourceEventId)}&environment=${data.environment}&filter=own_tent`}>
              Who is bringing a tent
            </Link>
          </dd>
        </div>
        <div className={box}>
          <dt className={sub}>Arrived</dt>
          <dd className="text-2xl font-semibold tabular-nums">{report.arrivals.arrived} / {report.arrivals.places}</dd>
          <dd className={sub}>{report.arrivals.notChecked} not checked</dd>
        </div>
        <div className={box}>
          <dt className={sub}>Needs action</dt>
          <dd className="text-2xl font-semibold tabular-nums">{actions.length}</dd>
          <dd className={sub}>{due} follow-up{due === 1 ? '' : 's'} due</dd>
        </div>
      </dl>
      {(data.withheld > 0 || data.truncated || report.completeness.state === 'partial') && (
        <div role="status" className={box} data-testid="ext-event-coverage">
          <p className="text-sm font-semibold">{report.completeness.state === 'partial' ? 'Figures are partial' : 'Some bookings are not listed'}</p>
          <ul className={`mt-1 list-disc pl-5 ${sub}`}>
            {data.withheld > 0 && (
              <li>
                {data.withheld} {data.withheld === 1 ? 'booking is' : 'bookings are'} not listed because you cannot open the linked person or event.
              </li>
            )}
            {data.truncated && (
              <li>
                Only the newest 500 bookings are listed. Registrations, places and arrivals cover the whole event; actions and
                follow-ups cover the listed bookings only.
              </li>
            )}
            {report.completeness.reasons.map((r) => (
              <li key={r}>{EXT_COMPLETENESS_LABELS[r]}</li>
            ))}
          </ul>
        </div>
      )}
      {message && <p role="status" className="text-sm">{message}</p>}
      {actions.length > 0 && (
        <div className={box}>
          <h3 className="text-sm font-semibold">Outstanding actions</h3>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {actions.slice(0, 12).map((b) => (
              <li key={b.externalId} className="flex flex-wrap items-center justify-between gap-2">
                <span>{b.personTitle ?? b.leadName ?? b.externalId}</span>
                <span className={sub}>{b.indicators.map((i) => EXT_INDICATOR_LABELS[i]).join(' · ')}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {followUps.length > 0 && (
        <div className={box}>
          <h3 className="text-sm font-semibold">Team follow-ups</h3>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {followUps.slice(0, 20).map((b) => {
              const isDue = !!b.coordination.followUpOn && b.coordination.followUpOn <= today;
              return (
                <li key={b.externalId} className="flex flex-wrap items-center justify-between gap-2">
                  <span>{b.personTitle ?? b.leadName ?? b.externalId}</span>
                  <span className={sub}>
                    {nameOf(b.coordination.assigneeId) ? `Assigned to ${nameOf(b.coordination.assigneeId)}` : 'Unassigned'}
                    {b.coordination.followUpOn ? ` · follow up ${b.coordination.followUpOn}${isDue ? ' (due)' : ''}` : ''}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <div className={box}>
        <h3 className="flex items-center gap-2 text-sm font-semibold"><CalendarCheck size={14} aria-hidden /> Arrivals</h3>
        {arriving.length === 0 ? (
          <p className={`mt-2 ${sub}`}>No confirmed registrations yet.</p>
        ) : (
          <ul className="mt-2 flex flex-col divide-y divide-neutral-200/80 text-sm dark:divide-neutral-800">
            {arriving.map((b) => (
              <li key={b.externalId} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span className="min-w-0">
                  <span className="font-medium">{b.personTitle ?? b.leadName ?? 'No name'}</span>
                  <span className={`ml-2 ${sub}`}>
                    {b.places} {b.places === 1 ? 'place' : 'places'}{b.ownTentGuests.length ? ` · ${ownTentSummary(b)}` : ''} · {EXT_ARRIVAL_LABELS[b.coordination.arrival]}
                    {nameOf(b.coordination.assigneeId) ? ` · ${nameOf(b.coordination.assigneeId)}` : ''}
                  </span>
                </span>
                <button
                  type="button"
                  className={btn}
                  disabled={!online || busy === b.externalId}
                  aria-pressed={b.coordination.arrival === 'arrived'}
                  onClick={() => void markArrived(b)}
                >
                  <CheckCircle2 size={14} aria-hidden />
                  {b.coordination.arrival === 'arrived' ? 'Arrived' : 'Mark arrived'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <a className={`${btn} self-start`} href={`${EXT_SOURCES[SOURCE].adminOrigin}/admin`} target="_blank" rel="noopener noreferrer">
        <ExternalLink size={14} aria-hidden /> {EXT_SOURCES[SOURCE].label} admin (refunds, transfers, payments)
      </a>
    </section>
  );
}

export const eventBookingsModule: AppModule = {
  id: 'event-bookings',
  label: 'Event bookings',
  icon: Ticket,
  routes: [],
  collections: [],
  slots: { taskDetail: EventBookingsPanel },
};
