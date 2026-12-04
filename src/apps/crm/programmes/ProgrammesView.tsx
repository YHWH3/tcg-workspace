import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  ArrowLeft,
  Briefcase,
  ChevronRight,
  ExternalLink,
  FileCheck2,
  HandHeart,
  RefreshCw,
  SlidersHorizontal,
  Sprout,
  Ticket,
} from 'lucide-react';
import {
  CRM_PROGRAMMES,
  CRM_WORK_AREAS,
  type ProgrammeSummaryDto,
} from '../../../../shared/crm/programmes';
import type { CrmStatus } from '../../../../shared/crm/contracts';
import { useStore } from '../../../core/store';
import { onlineStore } from '../../../core/sync/engine';
import { cn } from '../../../core/utils';
import { describeCommandError, fetchProgrammes } from '../api';
import { useCrmDatabases } from '../hooks/useCrmDatabases';
import { crmPaletteVar } from '../components/StatusPill';

type Engines = ProgrammeSummaryDto['profile']['engines'];

/** Modules a programme actually runs, from its profile; only these are shown. */
function enabledModules(engines: Engines): { id: string; label: string; icon: typeof Ticket }[] {
  const out: { id: string; label: string; icon: typeof Ticket }[] = [];
  if (engines.applications) out.push({ id: 'applications', label: 'Applications', icon: FileCheck2 });
  if (engines.bookings) out.push({ id: 'bookings', label: 'Bookings', icon: Ticket });
  if (engines.opportunities.length) out.push({ id: 'opportunities', label: 'Opportunities', icon: Briefcase });
  if (engines.membership) out.push({ id: 'membership', label: 'Membership', icon: Sprout });
  if (engines.patrons) out.push({ id: 'patrons', label: 'Patrons', icon: HandHeart });
  return out;
}

/** A count is real only after the server answered; before that it is unknown, not zero. */
function Count({ value, known, applicable = true }: { value: number; known: boolean; applicable?: boolean }) {
  if (!applicable) return <span className="text-[var(--crm-text-subtle)]" title="Not used by this programme">—</span>;
  if (!known) return <span className="text-[var(--crm-text-subtle)]" title="Not loaded yet">…</span>;
  return <span className={cn('tabular-nums', value === 0 && 'text-[var(--crm-text-subtle)]')}>{value}</span>;
}

function NotConfigured() {
  return <span className="text-[var(--crm-text-subtle)] italic">Not configured</span>;
}

export function ProgrammesView({ status }: { status: CrmStatus }) {
  const { slug } = useParams();
  const navigate = useNavigate();
  const isOffline = !useStore(onlineStore);
  const { programsDb } = useCrmDatabases();
  const canConfigureAny = status.owner || status.capabilities.some((c) => c.capability === 'crm.configure');

  const [programmes, setProgrammes] = useState<ProgrammeSummaryDto[]>(() =>
    CRM_PROGRAMMES.map((p) => ({
      slug: p.slug,
      name: p.name,
      area: p.area,
      recordId: null,
      rev: 0,
      updatedAt: null,
      updatedBy: null,
      canConfigure: status.owner,
      profile: p.defaultProfile,
      counts: { applications: 0, opportunities: 0, events: 0, people: 0 },
    })),
  );
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [partial, setPartial] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadProgrammes = useCallback(async () => {
    if (isOffline) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchProgrammes();
      setProgrammes(res.programmes);
      setPartial(res.partial);
      setLoaded(true);
    } catch (err) {
      setError(describeCommandError(err));
    } finally {
      setLoading(false);
    }
  }, [isOffline]);

  useEffect(() => {
    void loadProgrammes();
  }, [loadProgrammes]);

  const byArea = useMemo(
    () => CRM_WORK_AREAS.map((area) => ({ ...area, items: programmes.filter((p) => p.area === area.id) })),
    [programmes],
  );
  const selected = slug ? programmes.find((p) => p.slug === slug) ?? null : null;

  if (selected) {
    return (
      <ProgrammeOverview
        prog={selected}
        known={loaded}
        programsDbId={programsDb?.id ?? null}
        onBack={() => navigate('/crm/programmes')}
      />
    );
  }

  const configuredCount = programmes.filter((p) => p.rev > 0).length;

  return (
    <div className="crm-page crm-page-wide">
      <header className="flex flex-wrap items-end justify-between gap-4 pb-6">
        <div className="min-w-0">
          <h1 className="crm-h1">Programmes</h1>
          <p className="mt-1 text-[13px] text-[var(--crm-text-muted)]">
            {programmes.length} programmes across {CRM_WORK_AREAS.length} work areas ·{' '}
            {loaded ? `${configuredCount} with a configured profile` : 'loading live counts…'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading || isOffline}
            onClick={() => void loadProgrammes()}
            aria-label="Refresh"
            className="crm-icon-btn"
          >
            <RefreshCw size={14} aria-hidden="true" className={loading ? 'animate-spin' : ''} />
          </button>
          {canConfigureAny && (
            <Link to="/crm/settings/programmes" className="crm-btn-secondary">
              <SlidersHorizontal size={14} aria-hidden="true" />
              <span>Configure profiles</span>
            </Link>
          )}
        </div>
      </header>

      {partial && (
        <p role="status" className="mb-4 text-xs text-[var(--crm-text-muted)]">
          Live counts are capped at recent records; totals may exclude older archived entries.
        </p>
      )}
      {error && (
        <div role="alert" className="mb-4 rounded-md border px-3 py-2 text-xs" style={{ backgroundColor: 'var(--crm-err-bg)', color: 'var(--crm-err-text)', borderColor: 'var(--crm-err-border)' }}>
          {error}
        </div>
      )}

      <div className="space-y-6 md:hidden">
        {byArea.map((group) => (
          <section key={group.id} aria-labelledby={`marea-${group.id}`}>
            <h2 id={`marea-${group.id}`} className="crm-label mb-1">{group.label}</h2>
            <ul className="crm-rows border-t border-[var(--crm-border)]">
              {group.items.map((prog) => {
                const mods = enabledModules(prog.profile.engines);
                return (
                  <li key={prog.slug} className="border-b border-[var(--crm-border)]">
                    <Link to={`/crm/programmes/${prog.slug}`} className="flex min-h-11 items-center gap-3 py-2.5">
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{prog.name}</span>
                        <span className="block truncate text-xs text-[var(--crm-text-muted)]">
                          {mods.length ? mods.map((m) => m.label).join(' · ') : 'Relationships only'}
                          {prog.rev === 0 ? ' · default profile' : ''}
                        </span>
                      </span>
                      <ChevronRight size={14} aria-hidden="true" className="text-[var(--crm-text-subtle)]" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      <div className="crm-table-wrap hidden !rounded-lg md:block">
        <table className="crm-table">
          <thead>
            <tr>
              <th scope="col" className="w-[34%]">Programme</th>
              <th scope="col">Runs</th>
              <th scope="col" className="text-right">Applications</th>
              <th scope="col" className="text-right">Opportunities</th>
              <th scope="col" className="text-right">Events</th>
              <th scope="col" className="text-right">People</th>
              <th scope="col">Response target</th>
              <th scope="col"><span className="sr-only">Open</span></th>
            </tr>
          </thead>
          {byArea.map((group, gi) => (
            <tbody key={group.id} aria-labelledby={`area-${group.id}`}>
              <tr>
                <th
                  scope="rowgroup"
                  colSpan={8}
                  id={`area-${group.id}`}
                  className={cn('!bg-[var(--crm-sidebar)] !py-2', gi > 0 && 'border-t border-[var(--crm-border)]')}
                >
                  <span className="text-[13px] font-semibold text-[var(--crm-text)]">{group.label}</span>
                  <span className="ml-2 font-normal text-[var(--crm-text-subtle)]">{group.description}</span>
                </th>
              </tr>
              {group.items.map((prog) => {
                const e = prog.profile.engines;
                const mods = enabledModules(e);
                return (
                  <tr key={prog.slug} className="cursor-pointer" onClick={() => navigate(`/crm/programmes/${prog.slug}`)}>
                    <td>
                      <Link
                        to={`/crm/programmes/${prog.slug}`}
                        className="font-medium hover:underline"
                        onClick={(ev) => ev.stopPropagation()}
                      >
                        {prog.name}
                      </Link>
                      {prog.rev === 0 && <span className="ml-2 text-xs text-[var(--crm-text-subtle)]">default profile</span>}
                    </td>
                    <td>
                      {mods.length ? (
                        <span className="flex flex-wrap gap-1">
                          {mods.map((m) => (
                            <span key={m.id} className="crm-chip">
                              <m.icon size={11} aria-hidden="true" />
                              {m.label}
                            </span>
                          ))}
                        </span>
                      ) : (
                        <span className="text-xs text-[var(--crm-text-subtle)]">Relationships only</span>
                      )}
                    </td>
                    <td className="text-right"><Count value={prog.counts.applications} known={loaded} applicable={e.applications} /></td>
                    <td className="text-right"><Count value={prog.counts.opportunities} known={loaded} applicable={e.opportunities.length > 0} /></td>
                    <td className="text-right"><Count value={prog.counts.events} known={loaded} applicable={e.bookings} /></td>
                    <td className="text-right"><Count value={prog.counts.people} known={loaded} /></td>
                    <td className="text-xs">
                      {prog.profile.responseTargetDays !== null ? `${prog.profile.responseTargetDays} days` : <NotConfigured />}
                    </td>
                    <td className="w-8 text-[var(--crm-text-subtle)]">
                      <ChevronRight size={14} aria-hidden="true" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
      <p className="mt-3 text-xs text-[var(--crm-text-subtle)]">
        “—” means the programme does not use that module. Fees, eligibility and response targets stay “Not configured” until set; nothing is assumed.
      </p>
    </div>
  );
}

function ProgrammeOverview({
  prog,
  known,
  programsDbId,
  onBack,
}: {
  prog: ProgrammeSummaryDto;
  known: boolean;
  programsDbId: string | null;
  onBack: () => void;
}) {
  const area = CRM_WORK_AREAS.find((a) => a.id === prog.area);
  const e = prog.profile.engines;
  const mods = enabledModules(e);
  const policies = prog.profile.policies;
  const q = `programme=${encodeURIComponent(prog.slug)}`;

  const figures: { label: string; value: number; applicable: boolean; to?: string }[] = [
    { label: 'Applications', value: prog.counts.applications, applicable: e.applications, to: `/crm/applications?${q}` },
    { label: 'Opportunities', value: prog.counts.opportunities, applicable: e.opportunities.length > 0, to: `/crm/pipelines?${q}` },
    { label: 'Events', value: prog.counts.events, applicable: e.bookings, to: `/crm/bookings?${q}` },
    { label: 'Linked people', value: prog.counts.people, applicable: true, to: '/crm/people' },
  ].filter((f) => f.applicable);

  const workLinks: { label: string; hint: string; to: string; icon: typeof Ticket }[] = [
    ...(e.applications ? [{ label: 'Applications', hint: 'Review and decide', to: `/crm/applications?${q}`, icon: FileCheck2 }] : []),
    ...(e.bookings ? [{ label: 'Bookings and editions', hint: 'Seats, holds and participants', to: `/crm/bookings?${q}`, icon: Ticket }] : []),
    ...(e.opportunities.length ? [{ label: 'Opportunities', hint: e.opportunities.join(', '), to: `/crm/pipelines?${q}`, icon: Briefcase }] : []),
    ...(e.membership ? [{ label: 'Memberships', hint: 'Renewals and status', to: '/crm/memberships', icon: Sprout }] : []),
    ...(e.patrons ? [{ label: 'Patrons', hint: 'Read-only website mirror', to: '/crm/patrons', icon: HandHeart }] : []),
  ];

  return (
    <div className="crm-page crm-page-narrow">
      <button type="button" onClick={onBack} className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-[var(--crm-text-muted)] hover:text-[var(--crm-text)]">
        <ArrowLeft size={14} aria-hidden="true" />
        Programmes
      </button>

      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--crm-border)] pb-5">
        <div className="min-w-0">
          <p className="text-[13px] text-[var(--crm-text-muted)]">{area?.label ?? prog.area}</p>
          <h1 className="crm-h1 mt-0.5">{prog.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {mods.map((m) => (
              <span key={m.id} className="crm-chip">
                <m.icon size={11} aria-hidden="true" />
                {m.label}
              </span>
            ))}
            <span className="crm-chip" data-tone={prog.rev > 0 ? 'ok' : undefined}>
              {prog.rev > 0 ? 'Profile configured' : 'Default profile'}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {prog.canConfigure && (
            <Link to={`/crm/settings/programmes?slug=${encodeURIComponent(prog.slug)}`} className="crm-btn-secondary">
              <SlidersHorizontal size={14} aria-hidden="true" />
              <span>Edit profile</span>
            </Link>
          )}
          {prog.recordId && programsDbId && (
            <Link to={`/boards/${programsDbId}/tasks/${prog.recordId}`} className="crm-btn-secondary">
              <ExternalLink size={14} aria-hidden="true" />
              <span>Open in Workspace</span>
            </Link>
          )}
        </div>
      </header>

      <dl className="grid grid-cols-2 gap-px overflow-hidden border-b border-[var(--crm-border)] sm:grid-cols-4">
        {figures.map((f) => (
          <div key={f.label} className="py-4 pr-4">
            <dt className="text-xs text-[var(--crm-text-muted)]">{f.label}</dt>
            <dd className="mt-1 text-xl font-semibold tracking-tight">
              <Count value={f.value} known={known} />
            </dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-x-10 gap-y-8 pt-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-labelledby="prog-work">
          <h2 id="prog-work" className="crm-label mb-2">Work</h2>
          {workLinks.length ? (
            <ul className="crm-rows">
              {workLinks.map((w) => (
                <li key={w.label}>
                  <Link to={w.to} className="crm-row group">
                    <w.icon size={15} strokeWidth={1.8} aria-hidden="true" className="shrink-0 text-[var(--crm-text-muted)]" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{w.label}</span>
                      <span className="block truncate text-xs text-[var(--crm-text-muted)]">{w.hint}</span>
                    </span>
                    <ChevronRight size={14} aria-hidden="true" className="text-[var(--crm-text-subtle)]" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-[var(--crm-text-muted)]">
              This programme tracks relationships only; no applications, bookings or pipelines are enabled.
            </p>
          )}
        </section>

        <section aria-labelledby="prog-policies">
          <h2 id="prog-policies" className="crm-label mb-2">Verified programme facts</h2>
          <dl className="crm-rows text-[13px]">
            {[
              ['Response target', prog.profile.responseTargetDays !== null ? `${prog.profile.responseTargetDays} days` : null],
              ['Fees', policies.feeSummary],
              ['Eligibility', policies.eligibilityCriteria],
              ['Duration', policies.durationSummary],
              ['Benefits', policies.benefitsSummary],
            ].map(([label, value]) => (
              <div key={label as string} className="flex gap-4 border-b border-[var(--crm-border)] py-2.5">
                <dt className="w-32 shrink-0 text-[var(--crm-text-muted)]">{label}</dt>
                <dd className="min-w-0 break-words">{value ?? <NotConfigured />}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs text-[var(--crm-text-subtle)]">Only owner-set values appear here. Unset policies are never inferred.</p>
        </section>

        {e.applications && prog.profile.applicationStages.length > 0 && (
          <section aria-labelledby="prog-stages" className="md:col-span-2">
            <h2 id="prog-stages" className="crm-label mb-2">Application stages</h2>
            <ol className="flex flex-wrap items-center gap-1.5 text-xs">
              {prog.profile.applicationStages.map((st, i) => (
                <li key={st.id} className="flex items-center gap-1.5">
                  <span className="crm-chip">
                    <span className="crm-dot" style={{ backgroundColor: crmPaletteVar(st.color) }} aria-hidden="true" />
                    {st.label}
                  </span>
                  {i < prog.profile.applicationStages.length - 1 && <ChevronRight size={12} aria-hidden="true" className="text-[var(--crm-text-subtle)]" />}
                </li>
              ))}
            </ol>
          </section>
        )}

        {e.bookings && (
          <section aria-labelledby="prog-booking" className="md:col-span-2">
            <h2 id="prog-booking" className="crm-label mb-2">Booking defaults</h2>
            <dl className="grid gap-x-8 text-[13px] sm:grid-cols-2">
              {[
                ['Hold duration', prog.profile.bookingDefaults.holdMinutes !== null ? `${prog.profile.bookingDefaults.holdMinutes} minutes` : null],
                ['Screening required', prog.profile.bookingDefaults.requiresScreening ? 'Yes' : 'No'],
                ['Confirm before payment', prog.profile.bookingDefaults.confirmBeforePayment ? 'Yes' : 'No'],
                ['Price policy', prog.profile.bookingDefaults.pricePolicyNote],
              ].map(([label, value]) => (
                <div key={label as string} className="flex gap-4 border-b border-[var(--crm-border)] py-2.5">
                  <dt className="w-40 shrink-0 text-[var(--crm-text-muted)]">{label}</dt>
                  <dd className="min-w-0 break-words">{value ?? <NotConfigured />}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
      </div>
    </div>
  );
}
