// P5A: bookings managed by an external source (Rebirth). Contract: docs/integrations/rebirth-bookings.md.
// Read-only import of the source's bookings, participants and money; the team edits only coordination fields.
// Consequential actions (refunds, transfers, balance links, capacity) stay in the source admin, linked from here.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useSearchParams } from 'react-router';
import { AlertTriangle, CheckCircle2, CloudOff, ExternalLink, Link2, PauseCircle, PlayCircle, RefreshCw, Tent, Ticket, Users } from 'lucide-react';
import type { CrmStatus } from '../../../../shared/crm/contracts';
import { currencyMinorExponent } from '../../../../shared/crm/operations';
import {
  EXT_ARRIVAL_LABELS,
  EXT_ARRIVAL_STATES,
  EXT_INDICATOR_LABELS,
  EXT_SOURCES,
  EXT_STATUS_LABELS,
  formatExtMinor,
  isOwnTentBooking,
  ownTentSummary,
  rebirthBookingPath,
  type ExtArrivalState,
  type ExtBookingDetailResponse,
  type ExtBookingDto,
  type ExtBookingsListResponse,
  type ExtEnvironment,
  type ExtEventReportResponse,
  type ExtIndicator,
  type ExtReviewsResponse,
  type PartialSum,
  EXT_COMPLETENESS_LABELS,
} from '../../../../shared/crm/externalBookings';
import { recordTitle } from '../../../core/records';
import { useCrmStatus } from '../../../core/crmStatus';
import { useStore } from '../../../core/store';
import { onlineStore } from '../../../core/sync/engine';
import { AdaptiveDialog } from '../../../core/ui';
import { useUsers } from '../../../core/users';
import {
  coordinateExternalBooking,
  describeCommandError,
  fetchExternalBookingDetail,
  fetchExternalBookings,
  fetchExternalEventReport,
  fetchExternalReviews,
  isIdentityChangedError,
  linkExternalBookingPerson,
  mapExternalEvent,
  resolveExternalQuarantine,
  setExternalSourceState,
} from '../api';
import { useCrmDatabases } from '../hooks/useCrmDatabases';

const SOURCE = 'rebirth-booking' as const;
const card = 'rounded-xl border border-[var(--crm-border)] bg-[var(--crm-surface)] p-4';
const muted = 'text-[var(--crm-text-muted)]';

/** Shared tab strip on /crm/bookings, shown only while the integration is enabled. */
export function BookingSourceTabs() {
  const tab = (to: string, label: string, end: boolean) => (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--crm-primary)] ${
          isActive ? 'bg-[var(--crm-primary-soft)] text-[var(--crm-primary)]' : `${muted} hover:text-[var(--crm-text)]`
        }`
      }
    >
      {label}
    </NavLink>
  );
  return (
    <nav aria-label="Booking sources" className="flex flex-wrap gap-1">
      {tab('/crm/bookings', 'CRM editions', true)}
      {tab('/crm/bookings/external', `${EXT_SOURCES[SOURCE].label} (managed externally)`, false)}
    </nav>
  );
}

function fmtTime(ms: number | null | undefined): string {
  if (!ms) return '—';
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(ms);
}

function money(minor: number | null | undefined, currency: string, exponent = 2): string {
  return typeof minor === 'number' ? formatExtMinor(minor, currency, exponent) : 'Not available';
}

function partialInr(s: PartialSum): string {
  const v = formatExtMinor(s.minor, 'INR', 2);
  return s.missing ? `${v} (${s.missing} without a figure)` : v;
}

function StatusBadge({ status }: { status: ExtBookingDto['status'] }) {
  const tone =
    status === 'confirmed'
      ? 'bg-[var(--crm-status-river)] text-[var(--crm-status-fg)]'
      : status === 'held' || status === 'exception'
        ? 'bg-[var(--crm-warn-bg)] text-[var(--crm-warn-text)]'
        : 'bg-[var(--crm-bg)] text-[var(--crm-text-muted)]';
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>{EXT_STATUS_LABELS[status]}</span>;
}

function ExternalBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--crm-border)] px-2 py-0.5 text-[11px] font-medium text-[var(--crm-text-muted)]">
      <Link2 size={11} aria-hidden="true" />
      Managed in {EXT_SOURCES[SOURCE].label}
    </span>
  );
}

function Indicators({ items }: { items: ExtIndicator[] }) {
  if (!items.length) return <span className={`text-xs ${muted}`}>None</span>;
  return (
    <ul className="flex flex-wrap gap-1">
      {items.map((i) => (
        <li key={i} className="rounded border border-[var(--crm-warn-border)] bg-[var(--crm-warn-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--crm-warn-text)]">
          {EXT_INDICATOR_LABELS[i]}
        </li>
      ))}
    </ul>
  );
}

/** Marks a booking with own-tent guests; `names` lists who is bringing one. */
function OwnTent({ booking, names = false }: { booking: ExtBookingDto; names?: boolean }) {
  if (!booking.ownTentGuests.length) return null;
  return (
    <span className="mt-1 flex flex-col items-start gap-1 text-xs">
      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--crm-border)] px-2 py-0.5 font-medium">
        <Tent size={12} aria-hidden="true" />
        {ownTentSummary(booking)}
      </span>
      {names && <span className={muted}>Bringing a tent: {booking.ownTentGuests.map((n) => n ?? 'Name not given').join(', ')}</span>}
    </span>
  );
}

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className={card}>
      <dt className={`text-xs font-medium ${muted}`}>{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
      {hint && <dd className={`mt-1 text-xs ${muted}`}>{hint}</dd>}
    </div>
  );
}

type Filter = 'all' | 'action' | 'own_tent' | 'unlinked' | 'confirmed' | 'held' | 'closed';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'action', label: 'Needs action' },
  { id: 'confirmed', label: 'Confirmed' },
  { id: 'own_tent', label: 'Own tent' },
  { id: 'unlinked', label: 'Confirmed without a person' },
  { id: 'held', label: 'Held' },
  { id: 'closed', label: 'Cancelled or expired' },
];

export function ExternalBookingsView({ status }: { status: CrmStatus }) {
  const { revision } = useCrmStatus();
  const online = useStore(onlineStore);
  return <ExternalBookingsPage key={`${revision}:${online}`} status={status} isOffline={!online} />;
}

function ExternalBookingsPage({ status, isOffline }: { status: CrmStatus; isOffline: boolean }) {
  const [params, setParams] = useSearchParams();
  const requestedEnvironment = params.get('environment');
  const requestedBooking = params.get('booking');
  const linkedEnvironment = requestedEnvironment === 'test' || requestedEnvironment === 'live' ? requestedEnvironment : null;
  const [chosenEnvironment, setEnvironment] = useState<ExtEnvironment>('live');
  const environment = linkedEnvironment ?? chosenEnvironment;
  const [list, setList] = useState<ExtBookingsListResponse | null>(null);
  const [eventId, setEventId] = useState(params.get('event') ?? '');
  const [report, setReport] = useState<ExtEventReportResponse | null>(null);
  const [reviews, setReviews] = useState<ExtReviewsResponse | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const filter = FILTERS.find((item) => item.id === params.get('filter'))?.id ?? 'all';
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pauseOpen, setPauseOpen] = useState(false);
  const enabled = !!status.externalBookings;
  const loadGeneration = useRef(0);

  const load = useCallback(async () => {
    if (!enabled || isOffline) return;
    const generation = ++loadGeneration.current;
    setLoading(true);
    setError(null);
    try {
      const l = await fetchExternalBookings({ source: SOURCE, environment });
      if (generation !== loadGeneration.current) return;
      const ev = l.events.some((event) => event.sourceEventId === eventId) ? eventId : l.events[0]?.sourceEventId ?? '';
      const [r, rv] = await Promise.all([
        ev ? fetchExternalEventReport({ source: SOURCE, environment, event: ev }) : Promise.resolve(null),
        fetchExternalReviews(),
      ]);
      if (generation !== loadGeneration.current) return;
      setList(l);
      setReport(r);
      setReviews(rv);
      if (ev !== eventId) setEventId(ev);
      if (!linkedEnvironment && !l.sources.some((s) => s.environment === environment) && l.sources[0]) setEnvironment(l.sources[0].environment);
    } catch (e) {
      if (generation === loadGeneration.current && !isIdentityChangedError(e)) setError(describeCommandError(e));
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  }, [enabled, environment, eventId, isOffline, linkedEnvironment]);

  useEffect(() => {
    void load();
    return () => { loadGeneration.current += 1; };
  }, [load]);

  const bookings = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (list?.bookings ?? [])
      .filter((b) => filter === 'unlinked' || !eventId || b.sourceEventId === eventId)
      .filter((b) => {
        if (filter === 'action') return b.indicators.length > 0;
        if (filter === 'confirmed') return b.status === 'confirmed';
        if (filter === 'own_tent') return isOwnTentBooking(b);
        if (filter === 'unlinked') return b.status === 'confirmed' && !b.personId
          && (b.matchState === 'unmatched' || b.matchState === 'ambiguous');
        if (filter === 'held') return b.status === 'held' || b.status === 'exception';
        if (filter === 'closed') return b.status === 'cancelled' || b.status === 'expired';
        return true;
      })
      .filter((b) => !q || [b.externalId, b.leadName, b.leadEmail, b.personTitle].some((v) => v?.toLowerCase().includes(q)));
  }, [list, eventId, filter, query]);

  const chooseFilter = (id: Filter) => {
    const next = new URLSearchParams(params);
    if (id === 'all') next.delete('filter');
    else next.set('filter', id);
    setParams(next, { replace: true });
  };
  const listHeading = useRef<HTMLHeadingElement>(null);

  const sourceStatus = list?.sources.find((s) => s.environment === environment) ?? null;
  const event = list?.events.find((e) => e.sourceEventId === eventId) ?? null;
  const actionCount = (list?.bookings ?? []).filter((b) => b.indicators.length > 0 && b.sourceEventId === eventId).length;

  const tent = report?.report.ownTent;
  const tentPlaces = tent ? tent.placesByStatus.confirmed + tent.placesByStatus.exception : 0;
  const tentBookings = tent ? tent.bookingsByStatus.confirmed + tent.bookingsByStatus.exception : 0;

  if (!enabled) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <p className={muted}>The external booking integration is switched off.</p>
        <Link to="/crm/bookings" className="crm-btn-secondary mt-4 inline-flex min-h-11">Back to editions</Link>
      </div>
    );
  }

  return (
    <div className="crm-page crm-page-wide flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <BookingSourceTabs />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className={`text-xs font-medium ${muted}`}>Operations · {EXT_SOURCES[SOURCE].longLabel}</p>
            <h1 className="mt-0.5 text-xl font-semibold leading-tight">{EXT_SOURCES[SOURCE].label} bookings</h1>
            <p className={`mt-1 max-w-prose text-sm ${muted}`}>
              Bookings, places and payments are managed in the {EXT_SOURCES[SOURCE].label} booking system and shown here read-only.
              Arrival checks, assignments, follow-ups and team notes are yours to edit.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="crm-btn-secondary min-h-11" disabled={loading || isOffline} onClick={() => void load()}>
              <RefreshCw size={14} aria-hidden="true" className={loading ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>
            <a className="crm-btn-secondary min-h-11" href={`${EXT_SOURCES[SOURCE].adminOrigin}/admin`} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={14} aria-hidden="true" />
              <span>{EXT_SOURCES[SOURCE].label} admin</span>
            </a>
          </div>
        </div>
      </header>

      {isOffline && (
        <p role="status" className="flex items-center gap-2 rounded-lg border border-[var(--crm-border)] bg-[var(--crm-bg)] px-4 py-3 text-sm">
          <CloudOff size={14} aria-hidden="true" /> Offline: imported bookings are not cached on this device. Reconnect to see them.
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-lg border border-[var(--crm-err-border)] bg-[var(--crm-err-bg)] px-4 py-3 text-sm text-[var(--crm-err-text)]">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg border border-[var(--crm-border)] bg-[var(--crm-surface)] px-4 py-3 text-sm">
          {notice}
        </p>
      )}

      <section aria-labelledby="ext-connection" className={`${card} flex flex-wrap items-center justify-between gap-3`}>
        <div className="min-w-0 text-sm">
          <h2 id="ext-connection" className="font-semibold">Connection</h2>
          {sourceStatus ? (
            <p className={muted}>
              {sourceStatus.state === 'paused' ? 'Paused' : 'Receiving'} · {environment === 'live' ? 'Live' : 'Test'} · last update {fmtTime(sourceStatus.lastReceivedAt)}
              {sourceStatus.lastOutcome ? ` (${sourceStatus.lastOutcome.replaceAll('_', ' ')})` : ''}
              {!sourceStatus.configured && ' · no credential configured'}
            </p>
          ) : (
            <p className={muted}>Nothing received yet.</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(list?.sources.length ?? 0) > 1 && (
            <label className="flex items-center gap-2 text-sm">
              <span>Environment</span>
              <select className="crm-select" value={environment} onChange={(e) => {
                setEnvironment(e.target.value as ExtEnvironment);
                setEventId('');
                setList(null);
                setReport(null);
                if (linkedEnvironment) setParams({}, { replace: true });
              }}>
                {list!.sources.map((s) => (
                  <option key={s.environment} value={s.environment}>{s.environment === 'live' ? 'Live' : 'Test'}</option>
                ))}
              </select>
            </label>
          )}
          {list?.canConfigure && sourceStatus && (
            <button type="button" className="crm-btn-secondary min-h-11" disabled={isOffline} onClick={() => setPauseOpen(true)}>
              {sourceStatus.state === 'paused' ? <PlayCircle size={14} aria-hidden="true" /> : <PauseCircle size={14} aria-hidden="true" />}
              <span>{sourceStatus.state === 'paused' ? 'Resume receiving' : 'Pause receiving'}</span>
            </button>
          )}
        </div>
      </section>

      {list && list.events.length > 0 && (
        <EventHeader
          list={list}
          eventId={eventId}
          onEvent={setEventId}
          canConfigure={list.canConfigure}
          environment={environment}
          onChanged={(msg) => {
            setNotice(msg);
            void load();
          }}
          onError={setError}
        />
      )}

      {report && (
        <dl aria-label="Event overview" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Stat
            label="Registrations"
            value={report.report.bookingsByStatus.confirmed + report.report.bookingsByStatus.exception}
            hint={`${report.report.placesByStatus.confirmed} confirmed places · ${report.report.bookingsByStatus.held} held`}
          />
          <Stat
            label="Places (from the source)"
            value={event?.capacity != null ? `${event.used ?? '—'} / ${event.capacity}` : 'Not reported'}
            hint={event?.remaining != null ? `${event.remaining} left · observed ${fmtTime(event.observedAt)}` : 'Capacity arrives with v2 updates'}
          />
          <Stat
            label="Own tent"
            value={`${tentPlaces} ${tentPlaces === 1 ? 'place' : 'places'}`}
            hint={
              <>
                {tentBookings} {tentBookings === 1 ? 'booking' : 'bookings'}
                {report.report.ownTent.placesByStatus.held > 0 && ` · ${report.report.ownTent.placesByStatus.held} held`}
                {tentBookings > 0 && (
                  <button
                    type="button"
                    className="flex min-h-11 items-center font-medium text-[var(--crm-primary)] underline underline-offset-2"
                    onClick={() => {
                      chooseFilter('own_tent');
                      listHeading.current?.focus();
                    }}
                  >
                    Show own-tent bookings
                  </button>
                )}
              </>
            }
          />
          <Stat
            label="Arrivals"
            value={`${report.arrivals.arrived} / ${report.arrivals.places}`}
            hint={`${report.arrivals.expected} expected · ${report.arrivals.notChecked} not checked${report.arrivals.noShow ? ` · ${report.arrivals.noShow} did not arrive` : ''}`}
          />
          <Stat
            label="Needs action"
            value={actionCount}
            hint={`${report.report.coverage.shared_ground} booking-system · ${report.report.coverage.hosted_payment_page} original-page bookings`}
          />
        </dl>
      )}

      {report && <ReportCompleteness report={report} />}
      {report && list?.finance && <MoneyPanel report={report} />}

      <section aria-labelledby="ext-list" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="ext-list" ref={listHeading} tabIndex={-1} className="scroll-mt-20 text-base font-semibold outline-none">Bookings</h2>
          <label className="flex min-w-0 flex-1 items-center gap-2 text-sm sm:max-w-xs">
            <span className="sr-only">Search bookings</span>
            <input className="crm-input w-full" placeholder="Search name, email or reference" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
        </div>
        <div role="group" aria-label="Filter bookings" className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => chooseFilter(f.id)}
              className={`min-h-11 rounded-lg border px-3 text-sm ${
                filter === f.id ? 'border-[var(--crm-primary)] bg-[var(--crm-primary-soft)] text-[var(--crm-primary)]' : 'border-[var(--crm-border)]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        {list?.truncated && <p role="status" className={`text-xs ${muted}`}>Showing the newest 500 bookings.</p>}
        {!!list?.withheld && (
          <p role="status" className={`text-xs ${muted}`}>
            {list.withheld} {list.withheld === 1 ? 'booking is' : 'bookings are'} not shown because you cannot open the linked person or event.
          </p>
        )}
        {!list && loading && <p role="status" className={muted}>Loading…</p>}
        {filter === 'unlinked' && <p className={`text-xs ${muted}`}>Showing confirmed bookings across all events that need an identity review. Open a booking to check the lead and link a person.</p>}
        {filter === 'own_tent' && <p className={`text-xs ${muted}`}>Confirmed bookings with at least one “Pitch your own tent” ticket. These guests bring their own tent and bedding.</p>}
        {list && bookings.length === 0 && <p className={muted}>No bookings match.</p>}
        <ul className="flex flex-col gap-2 md:hidden">
          {bookings.map((b) => (
            <li key={b.externalId}>
              <button
                type="button"
                onClick={() => setSelected(b.externalId)}
                className={`${card} flex w-full min-h-11 flex-col gap-2 text-left focus-visible:ring-2 focus-visible:ring-[var(--crm-primary)]`}
              >
                <span className="flex w-full flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{b.personTitle ?? b.leadName ?? 'No name'}</span>
                  <StatusBadge status={b.status} />
                </span>
                <span className={`text-xs ${muted}`}>
                  {b.externalId} · {b.places} {b.places === 1 ? 'place' : 'places'} · {EXT_ARRIVAL_LABELS[b.coordination.arrival]}
                </span>
                <OwnTent booking={b} names={filter === 'own_tent'} />
                <Indicators items={b.indicators} />
              </button>
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto rounded-xl border border-[var(--crm-border)] md:block" role="region" aria-label="Bookings table" tabIndex={0}>
          <table className="w-full text-left text-sm">
            <thead className="bg-[var(--crm-bg)] text-xs font-medium text-[var(--crm-text-muted)]">
              <tr>
                <th scope="col" className="px-3 py-2">Lead</th>
                <th scope="col" className="px-3 py-2">Reference</th>
                <th scope="col" className="px-3 py-2">Status</th>
                <th scope="col" className="px-3 py-2">Places</th>
                <th scope="col" className="px-3 py-2">Arrival</th>
                {list?.finance && <th scope="col" className="px-3 py-2">Owed</th>}
                <th scope="col" className="px-3 py-2">Needs action</th>
              </tr>
            </thead>
            <tbody>
              {bookings.map((b) => (
                <tr key={b.externalId} className="border-t border-[var(--crm-border)] align-top">
                  <td className="px-3 py-2">
                    <button type="button" className="min-h-11 text-left font-medium text-[var(--crm-primary)] underline-offset-2 hover:underline" onClick={() => setSelected(b.externalId)}>
                      {b.personTitle ?? b.leadName ?? 'No name'}
                    </button>
                    {!b.personId && <p className={`text-xs ${muted}`}>{b.leadEmail ?? 'no email'}</p>}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">{b.externalId}</td>
                  <td className="px-3 py-2"><StatusBadge status={b.status} /></td>
                  <td className="px-3 py-2 tabular-nums">
                    {b.places}
                    <OwnTent booking={b} names={filter === 'own_tent'} />
                  </td>
                  <td className="px-3 py-2">{EXT_ARRIVAL_LABELS[b.coordination.arrival]}</td>
                  {list?.finance && (
                    <td className="px-3 py-2 tabular-nums">
                      {b.money?.balanceState === 'tracked' ? money(Math.max(0, b.money.owedMinor ?? 0), b.money.currency, b.money.exponent) : 'Not tracked'}
                      {b.indicators.includes('collection_paused') && <span className={`block text-xs ${muted}`}>collection paused</span>}
                    </td>
                  )}
                  <td className="px-3 py-2"><Indicators items={b.indicators} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {reviews && <ReviewsPanel reviews={reviews} canConfigure={!!list?.canConfigure} onChanged={(m) => { setNotice(m); void load(); }} onError={setError} />}

      {!isOffline && (selected || requestedBooking) && (
        <ExternalBookingDialog
          key={`${environment}:${selected ?? requestedBooking}`}
          environment={environment}
          externalId={(selected ?? requestedBooking)!}
          onClose={() => {
            setSelected(null);
            if (requestedBooking) {
              setEnvironment(environment);
              const next = new URLSearchParams(params);
              next.delete('booking');
              setParams(next, { replace: true });
            }
          }}
          onChanged={() => void load()}
        />
      )}
      {pauseOpen && sourceStatus && (
        <PauseDialog
          paused={sourceStatus.state === 'paused'}
          rev={sourceStatus.rev}
          environment={environment}
          onClose={() => setPauseOpen(false)}
          onDone={(m) => {
            setPauseOpen(false);
            setNotice(m);
            void load();
          }}
        />
      )}
    </div>
  );
}

function EventHeader({
  list,
  eventId,
  onEvent,
  canConfigure,
  environment,
  onChanged,
  onError,
}: {
  list: ExtBookingsListResponse;
  eventId: string;
  onEvent: (id: string) => void;
  canConfigure: boolean;
  environment: ExtEnvironment;
  onChanged: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const { eventsDb, tasks } = useCrmDatabases();
  const [mapTo, setMapTo] = useState('');
  const [busy, setBusy] = useState(false);
  const event = list.events.find((e) => e.sourceEventId === eventId);
  const eventOptions = useMemo(
    () =>
      eventsDb
        ? tasks.filter((t) => !t.deleted && !t.archived && t.boardId === eventsDb.id).map((t) => ({ id: t.id, title: recordTitle(t) }))
        : [],
    [eventsDb, tasks],
  );
  return (
    <section aria-labelledby="ext-event" className={`${card} flex flex-col gap-3`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="ext-event" className="text-base font-semibold">Event</h2>
        {list.events.length > 1 && (
          <label className="flex items-center gap-2 text-sm">
            <span>Source event</span>
            <select className="crm-select" value={eventId} onChange={(e) => onEvent(e.target.value)}>
              {list.events.map((e) => (
                <option key={e.sourceEventId} value={e.sourceEventId}>{e.eventTitle ?? e.sourceEventId}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      <p className="text-sm">
        <span className="font-mono text-xs">{eventId}</span>
        {' · '}
        {event?.eventRecordId ? (
          <Link className="text-[var(--crm-primary)] underline-offset-2 hover:underline" to={`/boards/${eventsDb?.id ?? ''}/tasks/${event.eventRecordId}`}>
            Workspace event: {event.eventTitle}
          </Link>
        ) : (
          <span className="text-[var(--crm-warn-text)]">Not linked to a Workspace event yet</span>
        )}
      </p>
      {canConfigure && event && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-0 flex-col gap-1 text-sm">
            <span>Link to Workspace event</span>
            <select className="crm-select" value={mapTo} onChange={(e) => setMapTo(e.target.value)}>
              <option value="">Choose an event…</option>
              {eventOptions.map((o) => (
                <option key={o.id} value={o.id}>{o.title}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="crm-btn-secondary min-h-11"
            disabled={!mapTo || busy}
            onClick={async () => {
              setBusy(true);
              const res = await mapExternalEvent({ source: SOURCE, environment, sourceEventId: eventId, eventRecordId: mapTo, expectedRev: event.rev }).catch((e) => e);
              setBusy(false);
              if (res && res.ok) onChanged('Event linked. Its seats stay managed by the source; it cannot also become a CRM edition.');
              else onError(describeCommandError(res));
            }}
          >
            Link event
          </button>
        </div>
      )}
    </section>
  );
}


/** Says plainly whether the report is complete, and how fresh its source information is. */
function ReportCompleteness({ report }: { report: ExtEventReportResponse }) {
  const { completeness, freshness } = report;
  return (
    <section aria-labelledby="ext-completeness" className={`${card} flex flex-col gap-1 text-sm`}>
      <h2 id="ext-completeness" className="text-base font-semibold">
        {completeness.state === 'complete' ? 'Report complete' : 'Report partial'}
      </h2>
      {completeness.reasons.length > 0 && (
        <ul className="list-disc pl-5">
          {completeness.reasons.map((r) => (
            <li key={r}>{EXT_COMPLETENESS_LABELS[r]}</li>
          ))}
        </ul>
      )}
      <p className={`text-xs ${muted}`}>
        Source {freshness.sourceState === 'paused' ? 'paused: updates are kept by the source and not applied' : freshness.sourceState === 'active' ? 'receiving' : 'not yet heard from'}
        {' · '}last update {fmtTime(freshness.lastReceivedAt)} · places as of {fmtTime(freshness.eventObservedAt)}
        {report.finance && <> · bank settlements {freshness.settlementsRecorded ? 'partly recorded' : 'not recorded by the source'}</>}
      </p>
    </section>
  );
}

function MoneyPanel({ report }: { report: ExtEventReportResponse }) {
  const r = report.report;
  const sourceMoney = (minor: number, currency: string) => money(minor, currency, report.currencyExponents[currency] ?? currencyMinorExponent(currency));
  return (
    <section aria-labelledby="ext-money" className={`${card} flex flex-col gap-3`}>
      <h2 id="ext-money" className="text-base font-semibold">Money (read-only, from the source)</h2>
      <p className={`text-xs ${muted}`}>
        Each currency is shown on its own; nothing is converted or added across currencies. Captured money is not the same as money settled in the bank.
        These figures never enter the CRM ledger.
      </p>
      <div className="overflow-x-auto" role="region" aria-label="Money by currency" tabIndex={0}>
        <table className="w-full text-left text-sm">
          <thead className="text-xs font-medium text-[var(--crm-text-muted)]">
            <tr>
              <th scope="col" className="py-1 pr-3">Currency</th>
              <th scope="col" className="py-1 pr-3">Agreed</th>
              <th scope="col" className="py-1 pr-3">Captured</th>
              <th scope="col" className="py-1 pr-3">Refunded</th>
              <th scope="col" className="py-1 pr-3">Credits</th>
              <th scope="col" className="py-1 pr-3">Outstanding</th>
            </tr>
          </thead>
          <tbody>
            {r.byCurrency.map((c) => (
              <tr key={c.currency} className="border-t border-[var(--crm-border)]">
                <th scope="row" className="py-1.5 pr-3 font-medium">{c.currency}</th>
                <td className="py-1.5 pr-3 tabular-nums">{sourceMoney(c.agreedMinor, c.currency)}</td>
                <td className="py-1.5 pr-3 tabular-nums">{sourceMoney(c.capturedMinor, c.currency)}</td>
                <td className="py-1.5 pr-3 tabular-nums">{sourceMoney(c.refundedMinor, c.currency)}</td>
                <td className="py-1.5 pr-3 tabular-nums">{sourceMoney(c.creditMinor, c.currency)}</td>
                <td className="py-1.5 pr-3 tabular-nums">
                  {sourceMoney(c.owedTrackedMinor, c.currency)}
                  {c.collectionPausedBookings > 0 && (
                    <span className={`block text-xs ${muted}`}>
                      of which {sourceMoney(c.owedCollectionPausedMinor, c.currency)} paused in Rebirth ({c.collectionPausedBookings} {c.collectionPausedBookings === 1 ? 'booking' : 'bookings'}, refund needs a decision)
                    </span>
                  )}
                  {c.owedUntrackedBookings > 0 && <span className={`block text-xs ${muted}`}>+ {c.owedUntrackedBookings} not tracked by the source</span>}
                  {c.amountsUnavailableBookings > 0 && <span className={`block text-xs ${muted}`}>{c.amountsUnavailableBookings} without amounts</span>}
                </td>
              </tr>
            ))}
            {r.byCurrency.length === 0 && (
              <tr><td colSpan={6} className={`py-2 ${muted}`}>No confirmed bookings with amounts yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <h3 className="text-sm font-semibold">Money moved, all bookings (original currency, before fees and settlement)</h3>
      <div className="overflow-x-auto" role="region" aria-label="Money moved by currency" tabIndex={0}>
        <table className="w-full text-left text-sm">
          <thead className="text-xs font-medium text-[var(--crm-text-muted)]">
            <tr>
              <th scope="col" className="py-1 pr-3">Currency</th>
              <th scope="col" className="py-1 pr-3">Captured online</th>
              <th scope="col" className="py-1 pr-3">Bank receipts</th>
              <th scope="col" className="py-1 pr-3">Refunded</th>
              <th scope="col" className="py-1 pr-3">Transfer credits</th>
            </tr>
          </thead>
          <tbody>
            {r.cashByCurrency.map((c) => (
              <tr key={c.currency} className="border-t border-[var(--crm-border)]">
                <th scope="row" className="py-1.5 pr-3 font-medium">{c.currency}</th>
                <td className="py-1.5 pr-3 tabular-nums">
                  {sourceMoney(c.onlineCapturedMinor, c.currency)}
                  <span className={`block text-xs ${muted}`}>{c.onlinePayments} payments</span>
                </td>
                <td className="py-1.5 pr-3 tabular-nums">
                  {sourceMoney(c.bankRecordedMinor, c.currency)}
                  <span className={`block text-xs ${muted}`}>
                    {c.bankReceipts} receipts
                    {c.bankDeductionsMinor.counted > 0 && ` · includes ${sourceMoney(c.bankDeductionsMinor.minor, c.currency)} bank deductions absorbed`}
                    {c.bankDeductionsMinor.missing > 0 && ` · ${c.bankDeductionsMinor.missing} without deduction figures`}
                  </span>
                </td>
                <td className="py-1.5 pr-3 tabular-nums">{sourceMoney(c.refundedMinor, c.currency)}</td>
                <td className="py-1.5 pr-3 tabular-nums">
                  {sourceMoney(c.creditMinor, c.currency)}
                  {c.amountsUnavailableBookings > 0 && <span className={`block text-xs ${muted}`}>{c.amountsUnavailableBookings} bookings without amounts</span>}
                </td>
              </tr>
            ))}
            {r.cashByCurrency.length === 0 && (
              <tr><td colSpan={5} className={`py-2 ${muted}`}>No money recorded yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {r.retainedByCurrency.length > 0 && (
        <section aria-labelledby="ext-retained" className="space-y-1">
          <h3 id="ext-retained" className="text-sm font-semibold">Retained funds from cancelled bookings</h3>
          <p className={`text-xs ${muted}`}>Reviewed allocations from money already recorded by Rebirth.</p>
          <dl className="grid gap-2 sm:grid-cols-2">
            {r.retainedByCurrency.map(({ currency, retainedMinor }) => (
              <div key={currency} className="text-sm">
                <dt className={muted}>{currency}</dt>
                <dd className="tabular-nums">{retainedMinor.counted ? sourceMoney(retainedMinor.minor, currency) : 'Not available'}</dd>
                {retainedMinor.missing > 0 && <dd className={`text-xs ${muted}`}>{retainedMinor.missing} bookings without a current figure</dd>}
              </div>
            ))}
          </dl>
        </section>
      )}
      <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className={`text-xs ${muted}`}>Razorpay's INR conversion of online payments (before settlement; not revenue)</dt>
          <dd className="tabular-nums">{partialInr(r.providerInr.baseInrPaise)}</dd>
        </div>
        <div>
          <dt className={`text-xs ${muted}`}>Gateway fees · tax on fees (INR)</dt>
          <dd className="tabular-nums">{partialInr(r.providerInr.feeInrPaise)} · {partialInr(r.providerInr.taxInrPaise)}</dd>
        </div>
        <div>
          <dt className={`text-xs ${muted}`}>Bank settlements</dt>
          <dd>{r.settlements.available ? partialInr(r.settlements.settledInrPaise) : 'Not recorded by the source yet'}</dd>
        </div>
        <div>
          <dt className={`text-xs ${muted}`}>Bank transfers received in another currency</dt>
          <dd>
            {r.transfersOtherCurrency.length
              ? r.transfersOtherCurrency.map((t) => `${sourceMoney(t.receivedMinor, t.currency)} (${t.count})`).join(' · ')
              : 'None'}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function ExternalBookingDialog({
  environment,
  externalId,
  onClose,
  onChanged,
}: {
  environment: ExtEnvironment;
  externalId: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const isOffline = !useStore(onlineStore);
  const users = useUsers();
  const { peopleDb, tasks } = useCrmDatabases();
  const [detail, setDetail] = useState<ExtBookingDetailResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [arrival, setArrival] = useState<ExtArrivalState>('not_checked');
  const [assignee, setAssignee] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [note, setNote] = useState('');
  const [person, setPerson] = useState('');

  const load = useCallback(async () => {
    try {
      const d = await fetchExternalBookingDetail(SOURCE, environment, externalId);
      setDetail(d);
      setArrival(d.booking.coordination.arrival);
      setAssignee(d.booking.coordination.assigneeId ?? '');
      setFollowUp(d.booking.coordination.followUpOn ?? '');
      setNote(d.booking.coordination.teamNote ?? '');
    } catch (e) {
      if (!isIdentityChangedError(e)) setError(describeCommandError(e));
    }
  }, [environment, externalId]);
  useEffect(() => {
    void load();
  }, [load]);

  const people = useMemo(
    () =>
      peopleDb
        ? tasks.filter((t) => !t.deleted && !t.archived && t.boardId === peopleDb.id).map((t) => ({ id: t.id, title: recordTitle(t) })).sort((a, b) => a.title.localeCompare(b.title))
        : [],
    [peopleDb, tasks],
  );
  const b = detail?.booking;
  const key = { source: SOURCE, environment, externalId };

  return (
    <AdaptiveDialog onClose={onClose} title={`Booking ${externalId}`}>
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col gap-4 overflow-y-auto p-4 sm:p-5" data-app="crm">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">{b?.personTitle ?? b?.leadName ?? externalId}</h2>
          {b && <StatusBadge status={b.status} />}
          <ExternalBadge />
        </div>
        {error && <p role="alert" className="text-sm text-[var(--crm-err-text)]">{error}</p>}
        {!detail && !error && <p role="status" className={muted}>Loading…</p>}
        {b && detail && (
          <>
            <p className={`text-sm ${muted}`}>
              <span className="font-mono">{b.externalId}</span> · {b.kind === 'hosted_payment_page' ? 'Original booking page' : 'Booking system'} ·{' '}
              {b.plan ?? '—'} · {b.method ?? '—'} · booked {fmtTime(b.srcCreatedAt)} · revision {b.revision}
            </p>
            <Indicators items={b.indicators} />
            {b.adminUrl ? (
              <a className="crm-btn-secondary min-h-11 self-start" href={b.adminUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={14} aria-hidden="true" />
                <span>Refunds, transfers and payments: open in {EXT_SOURCES[SOURCE].label} admin</span>
              </a>
            ) : (
              <p className={`text-xs ${muted}`}>
                Original-page bookings have no admin page. Check the payment in the Razorpay Dashboard by its reference.
              </p>
            )}

            <section aria-labelledby="ext-people">
              <h3 id="ext-people" className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><Users size={14} aria-hidden="true" /> Participants</h3>
              <ul className="flex flex-col gap-1 text-sm">
                {detail.attendees.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--crm-border)] px-3 py-2">
                    <span>
                      {a.name ?? 'Name not given'} <span className={`text-xs ${muted}`}>· {a.rateLabel ?? a.rate}</span>
                    </span>
                    <span className={`text-xs ${muted}`}>
                      {a.status}
                      {detail.finance && typeof a.amountMinor === 'number' && b.money ? ` · ${money(a.amountMinor, b.currency, b.money.exponent)}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
              <p className={`mt-1 text-xs ${muted}`}>Participants without their own email stay separate from People records.</p>
            </section>

            <section aria-labelledby="ext-person" className="flex flex-col gap-2">
              <h3 id="ext-person" className="text-sm font-semibold">Lead person</h3>
              <p className="text-sm">
                {b.personId ? (
                  <Link className="text-[var(--crm-primary)] underline-offset-2 hover:underline" to={`/crm/people/${b.personId}`}>{b.personTitle}</Link>
                ) : (
                  <span>{b.leadName ?? 'No name'} · {b.leadEmail ?? 'no email'} — {b.matchState === 'ambiguous' ? 'several people share this email' : 'not linked'}</span>
                )}
                <span className={`ml-1 text-xs ${muted}`}>({b.matchState.replace('_', ' ')})</span>
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex min-w-0 flex-col gap-1 text-sm">
                  <span>Link to a person</span>
                  <select className="crm-select" value={person} onChange={(e) => setPerson(e.target.value)}>
                    <option value="">Choose…</option>
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>{p.title}</option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="crm-btn-secondary min-h-11"
                  disabled={busy || isOffline || !person}
                  onClick={async () => {
                    setBusy(true);
                    const res = await linkExternalBookingPerson({ ...key, personId: person, expectedRevision: b.revision }).catch((e) => e);
                    setBusy(false);
                    if (res?.ok) { setSaved('Person linked.'); await load(); onChanged(); } else setError(describeCommandError(res));
                  }}
                >
                  Link
                </button>
                {b.personId && (
                  <button
                    type="button"
                    className="crm-btn-secondary min-h-11"
                    disabled={busy || isOffline}
                    onClick={async () => {
                      setBusy(true);
                      const res = await linkExternalBookingPerson({ ...key, personId: null, expectedRevision: b.revision }).catch((e) => e);
                      setBusy(false);
                      if (res?.ok) { setSaved('Person unlinked.'); await load(); onChanged(); } else setError(describeCommandError(res));
                    }}
                  >
                    Unlink
                  </button>
                )}
              </div>
            </section>

            <section aria-labelledby="ext-coord" className="flex flex-col gap-2">
              <h3 id="ext-coord" className="text-sm font-semibold">Team coordination</h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-sm">
                  <span>Arrival</span>
                  <select className="crm-select" value={arrival} onChange={(e) => setArrival(e.target.value as ExtArrivalState)}>
                    {EXT_ARRIVAL_STATES.map((s) => (
                      <option key={s} value={s}>{EXT_ARRIVAL_LABELS[s]}</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span>Assigned to</span>
                  <select className="crm-select" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                    <option value="">Nobody</option>
                    {users.filter((u) => !u.disabled).map((u) => (
                      <option key={u.id} value={u.id}>{u.name || u.username}</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span>Follow up on</span>
                  <input className="crm-input" type="date" value={followUp} onChange={(e) => setFollowUp(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 text-sm sm:col-span-2">
                  <span>Team note</span>
                  <textarea className="crm-input min-h-20" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} aria-describedby="ext-note-help" />
                  <span id="ext-note-help" className={`text-xs ${muted}`}>
                    Visible to everyone with CRM access. No medical, dietary or payment details.
                  </span>
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="crm-btn-primary min-h-11"
                  disabled={busy || isOffline}
                  onClick={async () => {
                    setBusy(true);
                    setSaved(null);
                    const res = await coordinateExternalBooking({
                      ...key,
                      expectedRev: b.coordination.rev,
                      arrival,
                      assigneeId: assignee || null,
                      followUpOn: followUp || null,
                      teamNote: note || null,
                    }).catch((e) => e);
                    setBusy(false);
                    if (res?.ok) { setSaved('Saved.'); await load(); onChanged(); }
                    else setError(res?.error === 'stale' ? 'Someone else changed this booking’s coordination. It has been reloaded.' : describeCommandError(res));
                    if (res?.error === 'stale') await load();
                  }}
                >
                  <CheckCircle2 size={14} aria-hidden="true" />
                  <span>Save coordination</span>
                </button>
                {saved && <span role="status" className="text-sm">{saved}</span>}
              </div>
            </section>

            {detail.finance && b.money && (
              <section aria-labelledby="ext-money-detail" className="flex flex-col gap-2 text-sm">
                <h3 id="ext-money-detail" className="text-sm font-semibold">Payments (read-only)</h3>
                {!b.money.amountsAvailable ? (
                  <p className={muted}>The source sent display amounts only ({b.money.display?.total ?? '—'} total). Exact figures are unavailable.</p>
                ) : (
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
                    {([
                      ['Agreed', b.money.agreedMinor],
                      ['Captured', b.money.capturedMinor],
                      ['Refunded', b.money.refundedMinor],
                      ['Credits', b.money.creditMinor],
                      ...(b.status === 'cancelled' ? [['Retained funds', b.money.retainedMinor] as const] : []),
                    ] as const).map(([label, v]) => (
                      <div key={label}>
                        <dt className={`text-xs ${muted}`}>{label}</dt>
                        <dd className="tabular-nums">{money(v, b.money!.currency, b.money!.exponent)}</dd>
                      </div>
                    ))}
                    <div>
                      <dt className={`text-xs ${muted}`}>Outstanding (source)</dt>
                      <dd className="tabular-nums">{b.money.balanceState === 'tracked' ? money(b.money.owedMinor, b.money.currency, b.money.exponent) : 'Not tracked by the source'}</dd>
                      {b.indicators.includes('collection_paused') && (
                        <dd className={`text-xs ${muted}`}>Rebirth has paused collection until a leader records what the refund was for. Nothing is being chased.</dd>
                      )}
                    </div>
                  </dl>
                )}
                {(detail.payments ?? []).length > 0 && (
                  <ul className="flex flex-col gap-1">
                    {detail.payments!.map((p) => (
                      <li key={p.ref} className="flex flex-wrap justify-between gap-2 rounded-lg border border-[var(--crm-border)] px-3 py-2">
                        <span className="font-mono text-xs">{p.ref}</span>
                        <span className="tabular-nums">
                          {money(p.amountMinor, p.currency, b.money!.exponent)} · {p.kind.replace('_', ' ')} · {fmtTime(p.capturedAt)}
                          {p.settledInrPaise == null ? ' · not settled' : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {detail.quarantine.length > 0 && (
              <section aria-labelledby="ext-q" className="text-sm">
                <h3 id="ext-q" className="flex items-center gap-1.5 text-sm font-semibold"><AlertTriangle size={14} aria-hidden="true" /> Updates held for review</h3>
                <ul className="mt-1 flex flex-col gap-1">
                  {detail.quarantine.map((q) => (
                    <li key={q.id} className={muted}>Revision {q.revision}: {q.reason.replaceAll('_', ' ')} · {q.state} · {fmtTime(q.receivedAt)}</li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </AdaptiveDialog>
  );
}

function PauseDialog({ paused, rev, environment, onClose, onDone }: { paused: boolean; rev: number; environment: ExtEnvironment; onClose: () => void; onDone: (m: string) => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <AdaptiveDialog onClose={onClose} title={paused ? 'Resume receiving' : 'Pause receiving'}>
      <div className="flex w-full max-w-md flex-col gap-3 p-4 sm:p-5" data-app="crm">
        <h2 className="text-lg font-semibold">{paused ? 'Resume receiving updates?' : 'Pause receiving updates?'}</h2>
        <p className={`text-sm ${muted}`}>
          {paused
            ? 'Updates the booking system kept while paused will arrive on its next run.'
            : 'The booking system keeps taking bookings and payments. It holds its updates and resends them when you resume.'}
        </p>
        <label className="flex flex-col gap-1 text-sm">
          <span>Reason (recorded)</span>
          <input className="crm-input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        </label>
        {error && <p role="alert" className="text-sm text-[var(--crm-err-text)]">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="crm-btn-secondary min-h-11" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="crm-btn-primary min-h-11"
            disabled={busy || !reason.trim()}
            onClick={async () => {
              setBusy(true);
              const res = await setExternalSourceState({ source: SOURCE, environment, state: paused ? 'active' : 'paused', reason: reason.trim(), expectedRev: rev }).catch((e) => e);
              setBusy(false);
              if (res?.ok) onDone(paused ? 'Receiving resumed.' : 'Receiving paused. Bookings and payments continue in the source.');
              else setError(describeCommandError(res));
            }}
          >
            {paused ? 'Resume' : 'Pause'}
          </button>
        </div>
      </div>
    </AdaptiveDialog>
  );
}

function ReviewsPanel({ reviews, canConfigure, onChanged, onError }: { reviews: ExtReviewsResponse; canConfigure: boolean; onChanged: (m: string) => void; onError: (m: string) => void }) {
  const cov = reviews.coverage;
  const withheld = cov ? cov.identity.withheld + cov.unmappedEvents.withheld + cov.quarantine.withheld : 0;
  const truncated = cov ? cov.identity.truncated || cov.unmappedEvents.truncated || cov.quarantine.truncated : false;
  if (!reviews.identity.length && !reviews.unmappedEvents.length && !reviews.quarantine.length && !withheld && !truncated) return null;
  return (
    <section aria-labelledby="ext-reviews" className={`${card} flex flex-col gap-3`}>
      <h2 id="ext-reviews" className="flex items-center gap-1.5 text-base font-semibold"><Ticket size={15} aria-hidden="true" /> Review</h2>
      {(withheld > 0 || truncated || !cov) && (
        <p role="status" className={`text-xs ${muted}`} data-testid="ext-review-coverage">
          {!cov && 'These lists may be incomplete. '}
          {truncated && 'Some lists are longer than one page can show; resolve the items shown to see the rest. '}
          {withheld > 0 && `${withheld} ${withheld === 1 ? 'item is' : 'items are'} not shown because you cannot open the linked person or event.`}
        </p>
      )}
      {reviews.identity.length > 0 && (
        <div className="text-sm">
          <h3 className="font-medium">People to link ({reviews.identity.length}{reviews.coverage?.identity.truncated ? '+' : ''})</h3>
          {reviews.identity.length > 20 && <p className={`text-xs ${muted}`}>Showing the newest 20.</p>}
          <p className={`text-xs ${muted}`}>Matched only by exact email. Names alone never link people. Open a booking to link it.</p>
          <ul className="mt-1 flex flex-col gap-0.5">
            {reviews.identity.slice(0, 20).map((r) => (
              <li key={`${r.environment}:${r.externalId}`} className={muted}>
                <Link className="crm-link inline-flex min-h-11 items-center" to={rebirthBookingPath(r.environment === 'test' ? 'test' : 'live', r.externalId)}>
                  Review {r.environment === 'test' ? 'test ' : ''}booking {r.externalId}
                </Link>
                <p>{r.leadName ?? 'No name'} · {r.leadEmail ?? 'no email'} · {r.matchState === 'ambiguous' ? 'several possible people' : 'no match'}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {reviews.unmappedEvents.length > 0 && (
        <p className="text-sm">{reviews.unmappedEvents.length}{reviews.coverage?.unmappedEvents.truncated ? '+' : ''} source event(s) not linked to a Workspace event.</p>
      )}
      {reviews.quarantine.length > 0 && (
        <div className="text-sm">
          <h3 className="font-medium">Updates held for review ({reviews.quarantine.length}{reviews.coverage?.quarantine.truncated ? '+' : ''})</h3>
          {reviews.quarantine.some((q) => q.needsEscalation) && (
            <p className={`text-xs ${muted}`}>Escalate updates held for seven days or more to the CRM owner and the Rebirth booking lead.</p>
          )}
          <ul className="mt-1 flex flex-col gap-1">
            {reviews.quarantine.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className={muted}>{q.externalId} · revision {q.revision} · {q.reason.replaceAll('_', ' ')} · {fmtTime(q.receivedAt)}{q.needsEscalation && ' · Escalation due'}</span>
                {canConfigure && (
                  <button
                    type="button"
                    className="crm-btn-secondary min-h-11"
                    onClick={async () => {
                      const res = await resolveExternalQuarantine({ quarantineId: q.id, resolution: 'Reviewed against the source admin' }).catch((e) => e);
                      if (res?.ok) onChanged('Marked as reviewed.');
                      else onError(describeCommandError(res));
                    }}
                  >
                    Mark reviewed
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Person panel tab: the person's bookings in external sources (alias-resolved). */
export function ExternalBookingsPersonTab({ personId }: { personId: string }) {
  const [rows, setRows] = useState<ExtBookingDto[] | null>(null);
  const [hidden, setHidden] = useState({ withheld: 0, truncated: false, failed: 0 });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all((['live', 'test'] as const).map((environment) => fetchExternalBookings({ source: SOURCE, environment, person: personId }).catch(() => null)))
      .then((lists) => {
        if (!live) return;
        setRows(lists.flatMap((l) => l?.bookings ?? []));
        setHidden({
          withheld: lists.reduce((n, l) => n + (l?.withheld ?? 0), 0),
          truncated: lists.some((l) => l?.truncated),
          // A failed read is never shown as "no bookings".
          failed: lists.filter((l) => !l).length,
        });
      })
      .catch((e) => live && setError(describeCommandError(e)));
    return () => {
      live = false;
    };
  }, [personId]);
  if (error) return <p role="alert" className="text-sm text-[var(--crm-err-text)]">{error}</p>;
  if (!rows) return <p role="status" className={`text-sm ${muted}`}>Loading…</p>;
  const { withheld, truncated, failed } = hidden;
  const note = (withheld > 0 || truncated || failed > 0) && (
    <p role="status" className={`text-xs ${muted}`} data-testid="ext-person-coverage">
      {failed > 0 && (failed === 2 ? 'Bookings could not be loaded. ' : 'Some bookings could not be loaded, so this list may be incomplete. ')}
      {withheld > 0 &&
        `${rows.length ? `${withheld} more` : withheld} ${withheld === 1 ? 'booking is' : 'bookings are'} not shown because you cannot open the linked event. `}
      {truncated && 'Only the newest 500 bookings are listed.'}
    </p>
  );
  if (!rows.length) {
    return (
      <div className="flex flex-col gap-1">
        {note}
        {failed < 2 && withheld === 0 && <p className={`text-sm ${muted}`}>No {EXT_SOURCES[SOURCE].label} bookings for this person.</p>}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {note}
      <ul className="flex flex-col gap-2">
        {rows.map((b) => (
          <li key={`${b.environment}:${b.externalId}`} className="rounded-lg border border-[var(--crm-border)] p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link to={rebirthBookingPath(b.environment, b.externalId)} className="crm-link inline-flex min-h-11 items-center break-all">
                Open booking {b.externalId}
              </Link>
              <StatusBadge status={b.status} />
            </div>
            <p className={`mt-1 text-xs ${muted}`}>
              {b.places} {b.places === 1 ? 'place' : 'places'} · booked {fmtTime(b.srcCreatedAt)} · {EXT_ARRIVAL_LABELS[b.coordination.arrival]}
              {b.environment === 'test' ? ' · test data' : ''}
            </p>
            {b.money && (
              <p className="mt-1 text-xs tabular-nums">
                {b.money.amountsAvailable
                  ? `Paid ${money((b.money.capturedMinor ?? 0) - (b.money.refundedMinor ?? 0), b.money.currency, b.money.exponent)} of ${money(b.money.agreedMinor, b.money.currency, b.money.exponent)}` +
                    ((b.money.refundedMinor ?? 0) > 0 ? ` · ${money(b.money.refundedMinor, b.money.currency, b.money.exponent)} refunded` : '')
                  : 'Amounts not sent by the source'}
              </p>
            )}
            <div className="mt-1"><Indicators items={b.indicators} /></div>
            <ExternalBadge />
          </li>
        ))}
      </ul>
    </div>
  );
}
