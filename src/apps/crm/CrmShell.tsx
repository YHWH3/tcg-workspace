import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  ChartColumn,
  Briefcase,
  Building2,
  CalendarCheck2,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  Compass,
  FileCheck2,
  Home,
  IndianRupee,
  Lock,
  MessageSquare,
  Monitor,
  Moon,
  MoreHorizontal,
  GraduationCap,
  RefreshCw,
  Search,
  Settings,
  Sprout,
  Sun,
  Ticket,
  Users,
} from 'lucide-react';
import { AppSwitcher } from '../../core/AppSwitcher';
import { authStore } from '../../core/auth';
import { canManageCrmAccess, refreshCrmStatus, useCrmStatus } from '../../core/crmStatus';
import { sendHere } from '../../core/live';
import { useLayoutMode } from '../../core/mobile';
import { useStore } from '../../core/store';
import { onlineStore } from '../../core/sync/engine';
import { useTheme, type Theme } from '../../core/theme';
import { CommandPalette, paletteStore } from '../../core/search';
import { Avatar, Sheet } from '../../core/ui';
import { cn } from '../../core/utils';
import { CrmRoutes } from './routes';
import '../brand/commonGround.css';
import './crm.css';
import { TourHost } from '../../core/tour/TourHost';
import { registerTourSurface } from '../../core/tour/surfaces';

function CrmThemeControls({ compact = false }: { compact?: boolean }) {
  const [theme, setTheme] = useTheme();
  const opts: { value: Theme; label: string; icon: typeof Sun }[] = [
    { value: 'light', label: 'Light theme', icon: Sun },
    { value: 'system', label: 'System theme', icon: Monitor },
    { value: 'dark', label: 'Dark theme', icon: Moon },
  ];

  if (compact) {
    const next: Theme = theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light';
    const current = opts.find((o) => o.value === theme) ?? opts[1];
    const Icon = current.icon;
    return (
      <button
        type="button"
        onClick={() => setTheme(next)}
        aria-label={`Theme: ${theme}. Switch to ${next}`}
        className="crm-icon-btn"
      >
        <Icon size={17} aria-hidden="true" />
      </button>
    );
  }

  return (
    <div className="flex items-center justify-between gap-2 pl-2.5">
      <span className="text-[13px] text-[var(--crm-text-muted)]">Theme</span>
      <div
        role="group"
        aria-label="Theme"
        className="flex rounded-md bg-[var(--crm-surface-2)] p-0.5"
      >
        {opts.map((opt) => {
          const Icon = opt.icon;
          const active = theme === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => setTheme(opt.value)}
              aria-label={opt.label}
              aria-pressed={active}
              className={cn(
                'inline-flex h-6 w-7 items-center justify-center rounded transition-colors',
                active
                  ? 'bg-[var(--crm-surface)] text-[var(--crm-text)] shadow-xs'
                  : 'text-[var(--crm-text-muted)] hover:text-[var(--crm-text)]',
              )}
            >
              <Icon size={14} aria-hidden="true" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function CrmNavLink({
  item,
  compact,
}: {
  item: { to: string; label: string; icon: typeof Home; end: boolean };
  compact: boolean;
}) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      end={item.end}
      data-tour={`crm-nav:${item.to}`}
      title={compact ? item.label : undefined}
      className={({ isActive }) =>
        cn(
          'crm-nav-item',
          compact && 'justify-center px-0',
          isActive && 'is-active',
        )
      }
    >
      <Icon size={16} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
      <span className={compact ? 'sr-only' : 'truncate'}>{item.label}</span>
    </NavLink>
  );
}

function CrmStateView({
  icon,
  title,
  body,
  action,
  busy = false,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  action?: React.ReactNode;
  busy?: boolean;
}) {
  return (
    <main
      id="crm-main"
      aria-busy={busy}
      className="flex flex-1 items-center justify-center px-4 py-10"
    >
      <section className="crm-panel w-full max-w-md p-6">
        <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--crm-surface-2)] text-[var(--crm-text)]">
          {icon}
        </div>
        <h1 className="text-lg font-semibold leading-tight">{title}</h1>
        <p role="status" className="mt-2 text-sm text-[var(--crm-text-muted)]">
          {body}
        </p>
        {action && <div className="mt-5 flex flex-wrap gap-2">{action}</div>}
      </section>
    </main>
  );
}

export default function CrmShell() {
  const crm = useCrmStatus();
  const user = useStore(authStore).user;
  const online = useStore(onlineStore);
  const layout = useLayoutMode();
  const { pathname } = useLocation();
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => registerTourSurface('crm-more', { open: () => setMoreOpen(true), close: () => setMoreOpen(false) }), []);

  // Presence path privacy (SC-9): never broadcast /crm/* paths over LiveRoom while
  // Workspace permissions may be off.
  useEffect(() => {
    sendHere('/');
  }, [pathname]);

  // ⌘K opens the shared Workspace search palette from inside CRM too.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        paletteStore.set(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const effectiveCollapsed = layout === 'medium' ? !railCollapsed : railCollapsed;
  const isOffline = !online || crm.offline;

  // Loading skeleton (never leave the user staring at a blank shell).
  if ((crm.status === 'idle' || crm.status === 'loading') && !crm.data) {
    return (
      <div data-app="crm" className="vv-fit flex min-h-0 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-[var(--crm-border)] bg-[var(--crm-surface)] px-4">
          <div className="crm-skeleton h-6 w-28" />
          <div className="crm-skeleton h-8 w-8 rounded-full" />
        </header>
        <main id="crm-main" aria-busy="true" className="mx-auto w-full max-w-4xl flex-1 p-6">
          <p role="status" className="sr-only">
            Checking CRM access…
          </p>
          <div className="crm-skeleton h-8 w-52" />
          <div className="crm-skeleton mt-3 h-4 w-72" />
          <div className="crm-skeleton mt-6 h-40 w-full rounded-xl" />
        </main>
      </div>
    );
  }

  if (crm.status === 'offline' && !crm.data) {
    return (
      <div data-app="crm" className="vv-fit flex min-h-0 flex-col">
        <CrmStateView
          icon={<CloudOff size={20} aria-hidden="true" />}
          title="You're offline"
          body="Reconnect to verify your CRM access before opening CRM pages."
          action={
            <>
              <button
                type="button"
                className="crm-btn-primary"
                onClick={() => void refreshCrmStatus({ force: true })}
              >
                <RefreshCw size={15} aria-hidden="true" />
                <span>Retry</span>
              </button>
              <Link to="/" className="crm-btn-secondary">
                <ArrowLeft size={15} aria-hidden="true" />
                <span>Return to Workspace</span>
              </Link>
            </>
          }
        />
      </div>
    );
  }

  if (crm.status === 'error' && !crm.data) {
    return (
      <div data-app="crm" className="vv-fit flex min-h-0 flex-col">
        <CrmStateView
          icon={<AlertTriangle size={20} aria-hidden="true" />}
          title="Couldn't check CRM access"
          body={crm.error ?? 'The server did not return your CRM access status. Retry when connected.'}
          action={
            <>
              <button
                type="button"
                className="crm-btn-primary"
                onClick={() => void refreshCrmStatus({ force: true })}
              >
                <RefreshCw size={15} aria-hidden="true" />
                <span>Retry</span>
              </button>
              <Link to="/" className="crm-btn-secondary">
                <ArrowLeft size={15} aria-hidden="true" />
                <span>Return to Workspace</span>
              </Link>
            </>
          }
        />
      </div>
    );
  }

  if (!crm.data || !crm.data.enabled || !crm.data.access) {
    const disabledApp = crm.data && !crm.data.enabled;
    return (
      <div data-app="crm" className="vv-fit flex min-h-0 flex-col">
        <CrmStateView
          icon={<Lock size={20} aria-hidden="true" />}
          title="You don't have access to this"
          body={
            disabledApp
              ? 'The CRM is not enabled on this workspace. You can continue using Workspace.'
              : 'Ask the workspace owner (or an admin with Manage capabilities) to grant you Open the CRM.'
          }
          action={
            <>
              <Link to="/" className="crm-btn-primary">
                <ArrowLeft size={15} aria-hidden="true" />
                <span>Return to Workspace</span>
              </Link>
              <button
                type="button"
                className="crm-btn-secondary"
                onClick={() => void refreshCrmStatus({ force: true })}
              >
                <RefreshCw size={15} aria-hidden="true" />
                <span>Check again</span>
              </button>
            </>
          }
        />
      </div>
    );
  }

  const status = crm.data;
  const canManage = canManageCrmAccess(status);
  const canConfigureAny = status.owner || status.capabilities.some((c) => c.capability === 'crm.configure');
  const canReadFinance =
    status.owner ||
    status.capabilities.some(
      (c) => c.capability === 'crm.finance.read' || c.capability === 'crm.finance.record',
    );

  const settingsItem = canManage
    ? { to: '/crm/settings/access', label: 'Settings', icon: Settings, end: false }
    : canConfigureAny
      ? { to: '/crm/settings/programmes', label: 'Settings', icon: Settings, end: false }
      : { to: '/crm/settings/facts', label: 'Knowledge', icon: Compass, end: false };

  // Grouped like Workspace: daily work first, then relationships, operations, insight.
  const navGroups: { label: string | null; items: { to: string; label: string; icon: typeof Home; end: boolean }[] }[] = [
    {
      label: null,
      items: [
        { to: '/crm', label: 'Home', icon: Home, end: true },
        { to: '/crm/conversations', label: 'Inbox', icon: MessageSquare, end: false },
        { to: '/crm/activities', label: 'Activities', icon: CalendarCheck2, end: false },
      ],
    },
    {
      label: 'Relationships',
      items: [
        { to: '/crm/people', label: 'People', icon: Users, end: false },
        { to: '/crm/organisations', label: 'Organisations', icon: Building2, end: false },
        { to: '/crm/memberships', label: 'Memberships', icon: Sprout, end: false },
        { to: '/crm/patrons', label: 'Patrons', icon: Award, end: false },
      ],
    },
    {
      label: 'Programmes',
      items: [
        { to: '/crm/programmes', label: 'Programmes', icon: Compass, end: false },
        { to: '/crm/applications', label: 'Applications', icon: FileCheck2, end: false },
        { to: '/crm/bookings', label: 'Bookings', icon: Ticket, end: false },
        { to: '/crm/pipelines', label: 'Pipelines', icon: Briefcase, end: false },
      ],
    },
    {
      label: 'Insight',
      items: [
        ...(canReadFinance ? [{ to: '/crm/money', label: 'Money', icon: IndianRupee, end: false }] : []),
        { to: '/crm/reports', label: 'Reports', icon: ChartColumn, end: false },
      ],
    },
  ];
  const compactNavItems = [
    { to: '/crm', label: 'Home', icon: Home, end: true },
    { to: '/crm/conversations', label: 'Inbox', icon: MessageSquare, end: false },
    { to: '/crm/people', label: 'People', icon: Users, end: false },
    ...(canManage
      ? [{ to: '/crm/settings/access', label: 'Settings', icon: Settings, end: false }]
      : canConfigureAny
        ? [{ to: '/crm/settings/programmes', label: 'Settings', icon: Settings, end: false }]
        : []),
  ];

  const routeLabel = pathname.startsWith('/crm/settings/channels')
    ? 'Channels & delivery'
    : pathname.startsWith('/crm/settings/facts')
      ? 'Verified knowledge'
    : pathname.startsWith('/crm/settings/automations')
      ? 'Automation recipes'
      : pathname.startsWith('/crm/settings/programmes')
        ? 'Programme profiles'
        : pathname.startsWith('/crm/settings')
          ? 'Accounts & capabilities'
          : pathname.startsWith('/crm/conversations')
            ? 'Conversations'
            : pathname.startsWith('/crm/people')
              ? 'People'
              : pathname.startsWith('/crm/organisations')
                ? 'Organisations'
                : pathname.startsWith('/crm/programmes')
                  ? 'Programmes'
                  : pathname.startsWith('/crm/applications')
                    ? 'Applications'
                    : pathname.startsWith('/crm/bookings')
                      ? 'Bookings'
                      : pathname.startsWith('/crm/money')
                        ? 'Money'
                        : pathname.startsWith('/crm/memberships')
                          ? 'Common Roots Memberships'
                          : pathname.startsWith('/crm/activities')
                            ? 'Activities'
                            : pathname.startsWith('/crm/pipelines')
                              ? 'Pipelines'
                              : pathname.startsWith('/crm/reports')
                                ? 'Reports'
                                : pathname.startsWith('/crm/patrons')
                                ? 'Patrons'
                                : 'Home';
  const showSideRail = layout !== 'compact';
  const compactRail = layout === 'medium' ? effectiveCollapsed : railCollapsed;

  return (
    <div data-app="crm" className="vv-fit px-safe relative flex min-h-0 flex-col overflow-hidden">
      <a href="#crm-main" className="crm-skip-link">
        Skip to content
      </a>

      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {showSideRail && (
          <aside
            aria-label="CRM sidebar"
            className={cn(
              'flex shrink-0 flex-col border-r border-[var(--crm-border)] bg-[var(--crm-sidebar)] transition-[width] duration-150',
              compactRail ? 'w-[56px]' : 'w-60',
            )}
          >
            <div data-tour="crm-app-switcher" className={cn('flex items-center gap-1 pb-1 pt-3', compactRail ? 'flex-col px-2' : 'justify-between pl-3 pr-2')}>
              <AppSwitcher current="crm" compact={compactRail} />
              <button
                type="button"
                data-tour="crm-collapse"
                onClick={() => setRailCollapsed((v) => !v)}
                aria-label={compactRail ? 'Expand sidebar' : 'Collapse sidebar'}
                aria-expanded={!compactRail}
                className="crm-icon-btn"
              >
                {compactRail ? <ChevronRight size={15} aria-hidden="true" /> : <ChevronLeft size={15} aria-hidden="true" />}
              </button>
            </div>

            <div className={cn('py-2', compactRail ? 'px-2' : 'px-2')}>
              <button
                type="button"
                data-tour="crm-search"
                onClick={() => paletteStore.set(true)}
                aria-label={compactRail ? 'Search' : undefined}
                aria-keyshortcuts="Meta+K Control+K"
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-md border border-[var(--crm-border)] bg-[var(--crm-surface)] text-[13px] text-[var(--crm-text-muted)] transition-colors hover:border-[var(--crm-border-strong)] hover:text-[var(--crm-text)]',
                  compactRail ? 'min-h-8 justify-center px-0' : 'min-h-8 px-2.5',
                )}
              >
                <Search size={14} aria-hidden="true" />
                {!compactRail && (
                  <>
                    <span className="flex-1 text-left">Search</span>
                    <kbd aria-hidden="true" className="font-sans text-[10px] text-[var(--crm-text-subtle)]">⌘K</kbd>
                  </>
                )}
              </button>
            </div>

            <nav aria-label="CRM navigation" className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2">
              {navGroups.map((group, gi) =>
                group.items.length === 0 ? null : (
                  <div key={group.label ?? gi} className={gi > 0 ? 'mt-4' : ''}>
                    {group.label && !compactRail && (
                      <p className="px-2.5 pb-1 text-xs font-medium text-[var(--crm-text-subtle)]">
                        {group.label}
                      </p>
                    )}
                    {group.label && compactRail && <div aria-hidden="true" className="mx-2 mb-2 border-t border-[var(--crm-border)]" />}
                    <div className="flex flex-col gap-px">
                      {group.items.map((item) => (
                        <CrmNavLink key={item.to} item={item} compact={compactRail} />
                      ))}
                    </div>
                  </div>
                ),
              )}
            </nav>

            <div className="flex flex-col gap-1 border-t border-[var(--crm-border)] p-2">
              <CrmNavLink item={settingsItem} compact={compactRail} />
              <Link to="/guide" data-tour="guide-link" title={compactRail ? 'Guided course' : undefined} className={cn('crm-nav-item', compactRail && 'justify-center px-0')}>
                <GraduationCap size={16} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
                <span className={compactRail ? 'sr-only' : 'truncate'}>Guided course</span>
              </Link>
              <div data-tour="crm-theme">
              {compactRail ? (
                <div className="flex justify-center">
                  <CrmThemeControls compact />
                </div>
              ) : (
                <CrmThemeControls />
              )}
              </div>
            </div>
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          {layout === 'compact' ? (
            <header className="pt-safe flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--crm-border)] bg-[var(--crm-surface)] px-3 py-1">
              <div data-tour="crm-app-switcher" className="min-w-0"><AppSwitcher current="crm" className="min-w-0" /></div>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" aria-label="Search" data-tour="crm-search" onClick={() => paletteStore.set(true)} className="crm-icon-btn">
                  <Search size={17} aria-hidden="true" />
                </button>
                <span data-tour="crm-theme"><CrmThemeControls compact /></span>
                {user && <Avatar name={user.name} color={user.color} size={28} />}
              </div>
            </header>
          ) : (
            <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[var(--crm-border)] bg-[var(--crm-surface)] px-5">
              <nav aria-label="Breadcrumb" data-tour="crm-breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13px]">
                <Link to="/crm" className="inline-flex min-h-8 items-center text-[var(--crm-text-muted)] hover:text-[var(--crm-text)]">CRM</Link>
                <span aria-hidden="true" className="text-[var(--crm-text-subtle)]">/</span>
                <span aria-current="page" className="truncate font-medium">{routeLabel}</span>
              </nav>

              <div className="flex shrink-0 items-center gap-2">
                {isOffline && (
                  <span className="crm-chip" data-tone="warn">
                    <CloudOff size={12} aria-hidden="true" />
                    <span>Offline</span>
                  </span>
                )}
                {user && (
                  <div className="flex items-center gap-2" title={user.name}>
                    <Avatar name={user.name} color={user.color} size={24} />
                    <span className="sr-only">{user.name}</span>
                  </div>
                )}
              </div>
            </header>
          )}

          {isOffline && (
            <div
              role="status"
              className="flex flex-wrap items-center gap-2 border-b px-4 py-2 text-xs font-medium"
              style={{
                backgroundColor: 'var(--crm-warn-bg)',
                color: 'var(--crm-warn-text)',
                borderColor: 'var(--crm-warn-border)',
              }}
            >
              <CloudOff size={14} aria-hidden="true" />
              <span>
                Offline: edits will sync; bookings, payments and messages will wait. Capability changes need a connection.
              </span>
            </div>
          )}

          <main id="crm-main" tabIndex={-1} className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
            <CrmRoutes status={status} />
          </main>

          {layout === 'compact' && (
            <nav
              aria-label="CRM navigation"
              data-tour="crm-tab-bar"
              className="pb-safe flex shrink-0 items-stretch border-t border-[var(--crm-border)] bg-[var(--crm-surface)]"
            >
              {compactNavItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    data-tour={`crm-tab:${item.to}`}
                    className={({ isActive }) =>
                      cn(
                        'flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-medium transition-colors',
                        isActive
                          ? 'text-[var(--crm-text)] font-semibold'
                          : 'text-[var(--crm-text-muted)]',
                      )
                    }
                  >
                    <Icon size={18} aria-hidden="true" />
                    <span className="truncate max-w-full">{item.label}</span>
                  </NavLink>
                );
              })}
              <button
                type="button"
                aria-label="More CRM sections"
                data-tour="crm-more"
                onClick={() => setMoreOpen(true)}
                className="flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-medium text-[var(--crm-text-muted)]"
              >
                <MoreHorizontal size={18} aria-hidden="true" />
                <span className="truncate max-w-full">More</span>
              </button>
            </nav>
          )}
          <CommandPalette />
          <TourHost />
          {moreOpen && (
            <Sheet side="bottom" onClose={() => setMoreOpen(false)} label="More CRM sections">
              <div data-app="crm" className="max-h-[75vh] space-y-1 overflow-y-auto bg-[var(--crm-surface)] p-4 text-[var(--crm-text)]">
                {[...navGroups, { label: null, items: [settingsItem] }].map((group, gi) =>
                  group.items.length === 0 ? null : (
                    <div key={group.label ?? `g${gi}`} className={gi > 0 ? 'pt-3' : ''}>
                      {group.label && (
                        <p className="px-3 pb-1 text-xs font-medium text-[var(--crm-text-subtle)]">{group.label}</p>
                      )}
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        return (
                          <Link
                            key={item.to}
                            to={item.to}
                            data-tour={`crm-more:${item.to}`}
                            onClick={() => setMoreOpen(false)}
                            className="flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-[var(--crm-surface-2)]"
                          >
                            <Icon size={16} strokeWidth={1.8} aria-hidden="true" />
                            <span>{item.label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  ),
                )}
                <Link to="/guide" data-tour="guide-link" onClick={() => setMoreOpen(false)} className="mt-3 flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-[var(--crm-surface-2)]">
                  <GraduationCap size={16} strokeWidth={1.8} aria-hidden="true" />
                  <span>Guided course</span>
                </Link>
              </div>
            </Sheet>
          )}
        </div>
      </div>
    </div>
  );
}
