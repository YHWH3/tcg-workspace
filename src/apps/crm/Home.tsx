import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertCircle,
  BellOff,
  CalendarClock,
  CalendarPlus,
  ChevronRight,
  ClipboardCheck,
  Inbox,
  RefreshCw,
  Repeat,
  Ticket,
  UserRoundX,
} from 'lucide-react';
import { CRM_CAPABILITIES } from '../../../shared/crm/capabilities';
import type { CrmStatus } from '../../../shared/crm/contracts';
import type { HomeSummaryResponse, HomeWorkItemDto } from '../../../shared/crm/programmes';
import { PERMISSION_PROTOCOL } from '../../../shared/protocol';
import { accessClientStore } from '../../core/accessClient';
import { authStore } from '../../core/auth';
import { canManageCrmAccess } from '../../core/crmStatus';
import { useStore } from '../../core/store';
import { onlineStore } from '../../core/sync/engine';
import { AdaptiveDialog } from '../../core/ui';
import { cn } from '../../core/utils';
import { fetchCrmHome } from './api';
import { RebirthFollowUps } from './bookings/RebirthFollowUps';
import { QuickActivityComposer } from './components/QuickActivityComposer';

type Tone = 'err' | 'warn' | 'info' | 'neutral';

interface AttentionGroup {
  id: string;
  title: string;
  hint: string;
  icon: typeof Inbox;
  items: HomeWorkItemDto[];
  empty?: string;
}

function greeting(now: Date): string {
  const h = now.getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

const DAY = 86_400_000;

/** "Overdue 3 days", "Due today", "2 h ago" — short, scannable relative time. */
function whenLabel(item: HomeWorkItemDto, now: number): { text: string; tone: Tone } {
  if (item.kind === 'hold_expiring' && item.dueTs) {
    const minutes = Math.ceil((item.dueTs - now) / 60_000);
    if (minutes <= 0) return { text: 'Check hold', tone: 'err' };
    return { text: minutes < 60 ? `${minutes} min left` : `${Math.floor(minutes / 60)} h ${minutes % 60} min left`, tone: 'err' };
  }
  if (item.kind === 'followup_overdue' && item.dueTs) {
    const days = Math.max(1, Math.round((now - item.dueTs) / DAY));
    return { text: `Overdue ${days} day${days === 1 ? '' : 's'}`, tone: 'err' };
  }
  if (item.kind === 'followup_due') {
    if (!item.dueTs) return { text: 'Due', tone: 'warn' };
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const days = Math.floor((item.dueTs - startOfToday.getTime()) / DAY);
    if (days <= 0) return { text: 'Due today', tone: 'warn' };
    if (days === 1) return { text: 'Due tomorrow', tone: 'neutral' };
    return { text: `Due in ${days} days`, tone: 'neutral' };
  }
  const ts = item.dueTs ?? item.updatedTs;
  if (!ts) return { text: '', tone: 'neutral' };
  const diff = now - ts;
  if (diff < 0) {
    const days = Math.round(-diff / DAY);
    return { text: days <= 0 ? 'Today' : `In ${days} day${days === 1 ? '' : 's'}`, tone: 'neutral' };
  }
  const mins = Math.round(diff / 60_000);
  if (mins < 60) return { text: `${Math.max(1, mins)} min ago`, tone: 'neutral' };
  const hours = Math.round(mins / 60);
  if (hours < 24) return { text: `${hours} h ago`, tone: item.kind === 'conversation_unanswered' && hours >= 12 ? 'warn' : 'neutral' };
  const days = Math.round(hours / 24);
  return { text: `${days} day${days === 1 ? '' : 's'} ago`, tone: item.kind === 'conversation_unanswered' ? 'warn' : 'neutral' };
}

function AttentionRow({ item, now }: { item: HomeWorkItemDto; now: number }) {
  const when = whenLabel(item, now);
  return (
    <li>
      <Link to={item.route} className="crm-row group">
        <span className="crm-dot" data-tone={item.urgency === 'high' ? 'err' : item.urgency === 'normal' ? 'warn' : undefined} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-[var(--crm-text)]">{item.title}</span>
          <span className="block truncate text-xs text-[var(--crm-text-muted)]">
            {item.triage === 'uncertain' ? 'Possibly automated · ' : ''}
            {item.subtitle}
          </span>
        </span>
        {when.text && (
          <span
            className={cn(
              'shrink-0 text-xs tabular-nums',
              when.tone === 'err' ? 'font-medium text-[var(--crm-err-text)]' : when.tone === 'warn' ? 'text-[var(--crm-warn-text)]' : 'text-[var(--crm-text-subtle)]',
            )}
          >
            {when.text}
          </span>
        )}
        <ChevronRight size={14} aria-hidden="true" className="shrink-0 text-[var(--crm-text-subtle)] opacity-0 transition-opacity group-hover:opacity-100" />
      </Link>
    </li>
  );
}

function AttentionSection({ group, now, limit = 6 }: { group: AttentionGroup; now: number; limit?: number }) {
  const [expanded, setExpanded] = useState(false);
  const Icon = group.icon;
  const shown = expanded ? group.items : group.items.slice(0, limit);
  return (
    <section aria-labelledby={`home-${group.id}`} className="min-w-0">
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <h3 id={`home-${group.id}`} className="flex items-center gap-2 text-[13px] font-semibold">
          <Icon size={14} strokeWidth={1.9} aria-hidden="true" className="text-[var(--crm-text-muted)]" />
          {group.title}
          <span className="crm-count">{group.items.length}</span>
        </h3>
        <span className="hidden truncate text-xs text-[var(--crm-text-subtle)] sm:block">{group.hint}</span>
      </div>
      <ul className="crm-rows">
        {shown.map((item) => (
          <AttentionRow key={item.id} item={item} now={now} />
        ))}
      </ul>
      {group.items.length > limit && (
        <button type="button" onClick={() => setExpanded((v) => !v)} className="mt-1.5 min-h-11 px-2 text-xs font-medium text-[var(--crm-text-muted)] hover:text-[var(--crm-text)]">
          {expanded ? 'Show fewer' : `Show all ${group.items.length}`}
        </button>
      )}
    </section>
  );
}

function GlanceRow({ label, value, to, tone }: { label: string; value: number | string; to: string; tone?: Tone }) {
  return (
    <li>
      <Link to={to} className="flex min-h-9 items-center justify-between gap-3 rounded-md px-2 text-[13px] hover:bg-[var(--crm-surface-2)]">
        <span className="text-[var(--crm-text-muted)]">{label}</span>
        <span
          className={cn(
            'tabular-nums font-medium',
            tone === 'err' && 'text-[var(--crm-err-text)]',
            tone === 'warn' && 'text-[var(--crm-warn-text)]',
          )}
        >
          {value}
        </span>
      </Link>
    </li>
  );
}

export function CrmHome({ status }: { status: CrmStatus }) {
  const user = useStore(authStore).user;
  const access = useStore(accessClientStore);
  const isOffline = !useStore(onlineStore);
  const canManage = canManageCrmAccess(status);
  const firstName = user?.name?.trim().split(/\s+/)[0] || 'there';

  const [home, setHome] = useState<HomeSummaryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const generation = useRef(0);
  const [refreshKey, setRefreshKey] = useState(0);

  const loadHome = useCallback(async () => {
    if (isOffline) return;
    const request = ++generation.current;
    setRefreshKey(request);
    setLoading(true);
    setLoadFailed(false);
    try {
      const work = await fetchCrmHome();
      if (request !== generation.current) return;
      setHome(work);
      setNow(Date.now());
    } catch {
      if (request === generation.current) setLoadFailed(true);
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [isOffline]);

  useEffect(() => {
    void loadHome();
    return () => { generation.current += 1; };
  }, [loadHome]);

  useEffect(() => {
    if (!home?.today.some((item) => item.kind === 'hold_expiring')) return;
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [home]);

  // Group by operational significance, not by data source.
  const groups = useMemo<AttentionGroup[]>(() => {
    if (!home) return [];
    const seen = new Set<string>();
    const all = [...home.today, ...home.shared, ...home.thisWeek].filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
    const sharedIds = new Set(home.shared.map((i) => i.id));
    const pick = (pred: (i: HomeWorkItemDto) => boolean) => all.filter(pred);
    const isConv = (i: HomeWorkItemDto) => i.kind === 'conversation_unanswered';
    const isFollow = (k: HomeWorkItemDto['kind']) => k === 'followup_overdue' || k === 'followup_due';
    const list: AttentionGroup[] = [
      { id: 'bookings', title: 'Bookings needing action', hint: 'Paid without a seat and expiring holds', icon: Ticket, items: pick((i) => i.kind === 'paid_without_seat').concat(pick((i) => i.kind === 'hold_expiring')) },
      { id: 'replies', title: 'Awaiting your reply', hint: 'Conversations assigned to you', icon: Inbox, items: pick((i) => isConv(i) && !sharedIds.has(i.id)) },
      { id: 'enquiries', title: 'New conversations', hint: 'Unassigned; nobody has picked these up yet', icon: UserRoundX, items: pick((i) => isConv(i) && sharedIds.has(i.id)) },
      { id: 'overdue', title: 'Overdue follow-ups', hint: 'Past their due date', icon: AlertCircle, items: pick((i) => i.kind === 'followup_overdue') },
      { id: 'reviews', title: 'Approvals and reviews', hint: 'Waiting on a decision', icon: ClipboardCheck, items: pick((i) => i.kind === 'approval_pending' || i.kind === 'application_ageing') },
      { id: 'due', title: 'Due soon', hint: 'Follow-ups due today and this week', icon: CalendarClock, items: pick((i) => i.kind === 'followup_due') },
      { id: 'renewals', title: 'Membership renewals', hint: 'Renewals coming due', icon: Repeat, items: pick((i) => i.kind === 'membership_renewal_due') },
    ];
    // Anything unclassified still surfaces rather than disappearing.
    const placed = new Set(list.flatMap((g) => g.items.map((i) => i.id)));
    const rest = all.filter((i) => !placed.has(i.id) && i.kind !== 'recent_record' && !isFollow(i.kind));
    if (rest.length) list.push({ id: 'other', title: 'Other items', hint: 'Needs a look', icon: ClipboardCheck, items: rest });
    return list.filter((g) => g.items.length > 0);
  }, [home]);

  const notifications = home?.notifications ?? [];
  const attentionTotal = groups.reduce((n, g) => n + g.items.length, 0);
  const today = new Date(now);
  const dateLine = today.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="crm-page crm-page-wide">
      <header className="flex flex-wrap items-center justify-between gap-4 pb-7">
        <div className="min-w-0">
          <p className="text-[13px] text-[var(--crm-text-muted)]">
            <time dateTime={today.toISOString().slice(0, 10)}>{dateLine}</time>
          </p>
          <h1 className="crm-h1 mt-0.5" data-crm-greeting>
            {greeting(today)}, {firstName}
          </h1>
          <p className="mt-1 text-[13px] text-[var(--crm-text-muted)]" role="status">
            {!home
              ? isOffline
                ? 'Offline. Reconnect to load your work.'
                : loadFailed
                  ? 'Could not load your work.'
                  : 'Loading your work…'
              : isOffline || loadFailed
                ? 'Showing the last loaded work list.'
              : home.partial
                ? `Showing ${attentionTotal} item${attentionTotal === 1 ? '' : 's'} from a partial work list.`
              : attentionTotal === 0
                ? 'Nothing needs your attention right now.'
                : `${attentionTotal} item${attentionTotal === 1 ? ' needs' : 's need'} attention`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading || isOffline}
            onClick={() => void loadHome()}
            aria-label="Refresh My work"
            className="crm-icon-btn"
          >
            <RefreshCw size={14} aria-hidden="true" className={loading ? 'animate-spin' : ''} />
          </button>
          <Link to="/crm/conversations" className="crm-btn-secondary">
            <Inbox size={14} aria-hidden="true" />
            <span>Open inbox</span>
          </Link>
          <button type="button" onClick={() => setComposerOpen(true)} className="crm-btn-primary">
            <CalendarPlus size={14} aria-hidden="true" />
            <span>Log activity</span>
          </button>
        </div>
      </header>

      {isOffline && (
        <p role="status" className="mb-6 rounded-md border border-[var(--crm-warn-border)] bg-[var(--crm-warn-bg)] px-3 py-2 text-xs text-[var(--crm-warn-text)]">
          Offline: local databases stay browsable, while live approvals and server My Work counters update when reconnected.
        </p>
      )}

      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 space-y-8" aria-labelledby="crm-my-work-title">
          <h2 id="crm-my-work-title" className="sr-only">
            My work
          </h2>
          {home?.partial && (
            <p className="text-xs text-[var(--crm-text-muted)]">
              Some items may be missing. Open the relevant section to review its full list.
            </p>
          )}

          {!home && !loadFailed && !isOffline && (
            <div className="space-y-3" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className="space-y-2">
                  <div className="crm-skeleton h-4 w-40" />
                  <div className="crm-skeleton h-10 w-full" />
                  <div className="crm-skeleton h-10 w-full" />
                </div>
              ))}
            </div>
          )}

          {loadFailed && (
            <div className="flex items-center gap-3 rounded-md border border-[var(--crm-border)] px-4 py-3 text-[13px]">
              <AlertCircle size={15} aria-hidden="true" className="text-[var(--crm-err-text)]" />
              <span className="flex-1">Your work could not be loaded.</span>
              <button type="button" className="crm-btn-secondary" onClick={() => void loadHome()}>
                Retry
              </button>
            </div>
          )}

          {home && !home.partial && !loadFailed && !isOffline && groups.length === 0 && (
            <div className="rounded-md border border-dashed border-[var(--crm-border-strong)] px-6 py-10 text-center">
              <p className="text-sm font-medium">You're all caught up</p>
              <p className="mx-auto mt-1 max-w-sm text-[13px] text-[var(--crm-text-muted)]">
                Replies, follow-ups, reviews and booking actions appear here when they need you.
              </p>
            </div>
          )}

          {groups.map((g) => (
            <AttentionSection key={g.id} group={g} now={now} />
          ))}

          {notifications.length > 0 && (
            <details className="group/notes min-w-0">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-[13px] font-semibold text-[var(--crm-text-muted)] hover:text-[var(--crm-text)]">
                <BellOff size={14} strokeWidth={1.9} aria-hidden="true" />
                Automated notifications
                <span className="crm-count">{notifications.length}</span>
                <span className="font-normal text-[var(--crm-text-subtle)]">· not counted as awaiting reply</span>
                <ChevronRight size={14} aria-hidden="true" className="transition-transform group-open/notes:rotate-90" />
              </summary>
              <p className="mt-1.5 text-xs text-[var(--crm-text-muted)]">
                Sign-in alerts, receipts and provider messages. They stay open in the Inbox; check any that look misclassified.
              </p>
              <ul className="crm-rows mt-2">
                {notifications.map((item) => (
                  <AttentionRow key={item.id} item={item} now={now} />
                ))}
              </ul>
            </details>
          )}
        </div>

        {/* While the work list loads, keep the column's slot but hide it: on a phone this aside sits under
            a placeholder far shorter than the real list, so showing it made it jump off-screen on arrival. */}
        <aside className={`min-w-0 space-y-8${!home && !loadFailed && !isOffline ? ' invisible' : ''}`} aria-label="Summary" aria-busy={!home && !loadFailed && !isOffline ? true : undefined}>
          {home && (
            <section aria-labelledby="home-glance">
              <h2 id="home-glance" className="crm-label mb-1.5 px-2">
                At a glance
              </h2>
              <ul>
                <GlanceRow label="Pending approvals" value={home.counts.pendingApprovals} to="/crm/applications" tone={home.counts.pendingApprovals ? 'warn' : undefined} />
                <GlanceRow label="Ageing applications" value={home.counts.ageingApplications} to="/crm/applications" tone={home.counts.ageingApplications ? 'warn' : undefined} />
                <GlanceRow label="Due follow-ups" value={home.counts.dueFollowUps} to="/crm/activities" />
                <GlanceRow label="Awaiting reply" value={home.counts.unansweredConversations} to="/crm/conversations?filter=needs_reply" />
                <GlanceRow label="Unassigned conversations" value={home.counts.unassignedConversations} to="/crm/conversations?filter=unassigned" />
                <GlanceRow label="Unassigned follow-ups" value={home.counts.unassignedFollowUps} to="/crm/activities" />
                <GlanceRow label="Booking alerts shown" value={groups.find((group) => group.id === 'bookings')?.items.length ?? 0} to="/crm/bookings" />
              </ul>
            </section>
          )}

          {status.externalBookings && (refreshKey > 0 || isOffline) && <RebirthFollowUps key={refreshKey} />}

          {home && home.recently.length > 0 && (
            <section aria-labelledby="home-recent">
              <h2 id="home-recent" className="crm-label mb-1.5 px-2">
                Recently updated
              </h2>
              <ul>
                {home.recently.slice(0, 6).map((item) => (
                  <li key={item.id}>
                    <Link to={item.route} className="flex min-h-9 flex-col justify-center rounded-md px-2 py-1 hover:bg-[var(--crm-surface-2)]">
                      <span className="truncate text-[13px] font-medium">{item.title}</span>
                      <span className="truncate text-xs text-[var(--crm-text-muted)]">{item.subtitle}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby="crm-capabilities-summary" className="px-2">
            <h2 id="crm-capabilities-summary" className="crm-label mb-1.5">
              Your CRM access
            </h2>
            <p className="text-[13px] text-[var(--crm-text-muted)]">
              {status.owner ? 'Owner' : 'Member'} · <span className="tabular-nums">{new Set(status.capabilities.map((grant) => grant.capability)).size} of {CRM_CAPABILITIES.length} enabled</span>
            </p>
            {canManage && (
              <Link to="/crm/settings/access" className="crm-link mt-1 inline-flex min-h-11 items-center text-[13px]">
                Manage accounts and capabilities
              </Link>
            )}
          </section>

          <details className="px-2 text-[13px]">
            <summary className="cursor-pointer text-[var(--crm-text-muted)] hover:text-[var(--crm-text)]">CRM privacy and retention</summary>
            <div className="mt-2 space-y-2 text-xs leading-relaxed text-[var(--crm-text-muted)]">
              {access.status === 'ready' && access.manifest?.userId === user?.id ? (
                <p>
                  {access.manifest?.protocol === PERMISSION_PROTOCOL
                    ? 'Workspace access controls govern who can read synced relationship records.'
                    : 'Workspace permissions are off. Every signed-in Workspace account can read synced relationship records.'}
                </p>
              ) : (
                <p>Current Workspace permissions could not be verified. When they are off, every signed-in Workspace account can read synced relationship records.</p>
              )}
              <p>Use the protected CRM sections for sensitive screening and payment evidence. Access to those sections requires the appropriate CRM capability.</p>
              <p>We keep relationship and participation information while it serves an organisational purpose. We first review inactive relationships after 24 months and sensitive screening information 90 days after the relevant programme ends. Documented needs, legal holds, disputes and outstanding obligations can require longer retention.</p>
              <p>Contact the CRM owner through the organisation’s existing contact channel to request an authorised export, correction or reviewed erasure.</p>
            </div>
          </details>
        </aside>
      </div>

      {composerOpen && (
        <AdaptiveDialog title="Log CRM activity" onClose={() => setComposerOpen(false)}>
          <div data-app="crm">
            <QuickActivityComposer
              onCreated={() => {
                setComposerOpen(false);
                void loadHome();
              }}
              onCancel={() => setComposerOpen(false)}
            />
          </div>
        </AdaptiveDialog>
      )}
    </div>
  );
}

