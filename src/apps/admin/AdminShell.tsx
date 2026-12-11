import { useDocumentTitle } from '../../core/documentTitle';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router';
import {
  Activity,
  Bot,
  Building2,
  FileSearch,
  HardDriveDownload,
  KeyRound,
  LayoutDashboard,
  Link2,
  Lock,
  MonitorSmartphone,
  PanelLeft,
  Plug,
  Shield,
  ShieldCheck,
  Users,
  UsersRound,
  Waypoints,
} from 'lucide-react';
import { AppSwitcher } from '../../core/AppSwitcher';
import { TourHost } from '../../core/tour/TourHost';
import { registerTourSurface } from '../../core/tour/surfaces';
import { authStore } from '../../core/auth';
import { toast } from '../../core/files';
import { useIsMobile } from '../../core/mobile';
import { useStore } from '../../core/store';
import { Button, Dialog, Field, Input, Sheet } from '../../core/ui';
import { cn } from '../../core/utils';
import { adminApi, isReauthRequired } from './api';
import '../brand/commonGround.css';
import { AiMcpSection, ConnectedAppsSection, IntegrationsSection } from './sections/AppsIntegrationsSection';
import { AuditSection, BackupRecoverySection, HealthSection, OrgSettingsSection } from './sections/AuditHealthOrgRecoverySection';
import { OverviewSection } from './sections/OverviewSection';
import { AccessSection, GroupsSection, RolesSection } from './sections/RolesGroupsAccessSection';
import { SecuritySection, SessionsSection } from './sections/SecuritySessionsSection';
import { UsersSection } from './sections/UsersSection';
import { AdminCenterContext, StatusBadge } from './ui';

const NAV_ITEMS = [
  { path: '', label: 'Overview', icon: LayoutDashboard, end: true },
  { path: 'users', label: 'Users', icon: Users },
  { path: 'roles', label: 'Roles and permissions', icon: Shield },
  { path: 'groups', label: 'Groups and teams', icon: UsersRound },
  { path: 'access', label: 'Workspace and programme access', icon: Waypoints },
  { path: 'security', label: 'Authentication and security', icon: KeyRound },
  { path: 'sessions', label: 'Active sessions', icon: MonitorSmartphone },
  { path: 'apps', label: 'Connected applications', icon: Link2 },
  { path: 'ai', label: 'AI and MCP access', icon: Bot },
  { path: 'integrations', label: 'Integrations', icon: Plug },
  { path: 'audit', label: 'Audit logs', icon: FileSearch },
  { path: 'health', label: 'System health', icon: Activity },
  { path: 'organisation', label: 'Organisation settings', icon: Building2 },
  { path: 'recovery', label: 'Backup and recovery', icon: HardDriveDownload },
];

export default function AdminShell() {
  const user = useStore(authStore).user;
  const mobile = useIsMobile();
  const location = useLocation();
  const currentNav =
    NAV_ITEMS.find((item) => item.path !== '' && location.pathname.startsWith(`/admin/${item.path}`)) ?? NAV_ITEMS[0];
  useDocumentTitle(currentNav.path === '' ? 'Overview' : currentNav.label, 'Admin Center');
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => registerTourSurface('admin-drawer', { open: () => setDrawerOpen(true), close: () => setDrawerOpen(false) }), []);

  const isAuthorized = Boolean(
    user && (user.workspaceRole === 'owner' || user.workspaceRole === 'admin' || user.role === 'admin'),
  );
  const actorRole: 'owner' | 'admin' = user?.workspaceRole === 'owner' ? 'owner' : 'admin';

  const [reauthValid, setReauthValid] = useState(false);
  const [reauthExpiresAt, setReauthExpiresAt] = useState<number | null>(null);
  const [reauthOpen, setReauthOpen] = useState(false);
  const [reauthPassword, setReauthPassword] = useState('');
  const [reauthBusy, setReauthBusy] = useState(false);
  const [reauthError, setReauthError] = useState<string | null>(null);
  const pendingRetryRef = useRef<(() => void) | null>(null);

  const refreshReauth = useCallback(async () => {
    if (!isAuthorized) return;
    try {
      const res = await adminApi.reauthStatus();
      setReauthValid(res.valid);
      setReauthExpiresAt(res.expiresAt);
    } catch {
      setReauthValid(false);
      setReauthExpiresAt(null);
    }
  }, [isAuthorized]);

  useEffect(() => {
    void refreshReauth();
  }, [refreshReauth]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  const openReauthModal = useCallback((onSuccess?: () => void) => {
    pendingRetryRef.current = onSuccess ?? null;
    setReauthPassword('');
    setReauthError(null);
    setReauthOpen(true);
  }, []);

  const runProtected = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await fn();
      } catch (err) {
        if (!isReauthRequired(err)) throw err;
        return new Promise<T | undefined>((resolve, reject) => {
          openReauthModal(() => {
            void fn().then(resolve).catch(reject);
          });
        });
      }
    },
    [openReauthModal],
  );

  const submitReauth = async (e: FormEvent) => {
    e.preventDefault();
    setReauthBusy(true);
    setReauthError(null);
    try {
      const res = await adminApi.reauth(reauthPassword);
      setReauthValid(true);
      setReauthExpiresAt(res.expiresAt);
      setReauthOpen(false);
      setReauthPassword('');
      toast('Administrator session verified for sensitive changes');
      const retry = pendingRetryRef.current;
      pendingRetryRef.current = null;
      retry?.();
    } catch (err) {
      setReauthError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setReauthBusy(false);
    }
  };

  if (!isAuthorized) {
    return (
      <div data-app="admin" className="flex min-h-screen items-center justify-center bg-neutral-50 p-6 dark:bg-neutral-950">
        <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-6 text-center shadow-sm dark:border-neutral-800 dark:bg-neutral-900">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-neutral-900 text-white dark:bg-white dark:text-neutral-900">
            <ShieldCheck size={20} />
          </div>
          <h1 className="text-base font-semibold text-neutral-900 dark:text-white">Administrator access required</h1>
          <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
            The Common Ground Admin Center is available only to authorised Workspace Owners and Administrators.
          </p>
          <div className="mt-5 flex justify-center">
            <Link
              to="/"
              className="inline-flex min-h-10 items-center rounded-lg bg-neutral-900 px-4 text-sm font-medium text-white dark:bg-white dark:text-neutral-900"
            >
              Return to Workspace
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const navContent = (onNavigate?: () => void) => (
    <div className="flex h-full flex-col bg-stone-50 dark:bg-neutral-900/40">
      <div className="flex items-center justify-between gap-2 border-b border-neutral-200/70 px-3 py-3 dark:border-neutral-800">
        <AppSwitcher current="admin" onSelect={onNavigate} />
      </div>
      <nav aria-label="Admin Center" className="flex-1 space-y-0.5 overflow-y-auto px-2 py-3">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const target = item.path ? `/admin/${item.path}` : '/admin';
          return (
            <NavLink
              key={item.path || 'overview'}
              to={target}
              end={item.end}
              data-tour={`admin-nav:${target}`}
              onClick={onNavigate}
              className={({ isActive }) =>
                cn(
                  'flex min-h-8 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors pointer-coarse:min-h-11',
                  isActive
                    ? 'bg-neutral-900/[0.07] font-medium text-neutral-900 dark:bg-white/10 dark:text-white'
                    : 'text-neutral-600 hover:bg-neutral-900/[0.04] hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-white/5 dark:hover:text-white',
                )
              }
            >
              <Icon size={15} strokeWidth={1.8} className="shrink-0 opacity-80" aria-hidden="true" />
              <span className="truncate">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>
      <div className="border-t border-neutral-200/70 p-3 dark:border-neutral-800">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="truncate font-medium text-neutral-700 dark:text-neutral-300">@{user?.username}</span>
          <StatusBadge tone={actorRole === 'owner' ? 'info' : 'warn'}>
            {actorRole === 'owner' ? 'Owner' : 'Admin'}
          </StatusBadge>
        </div>
        <button
          type="button"
          onClick={() => openReauthModal()}
          data-tour="admin-verify"
          className="mt-2 flex min-h-9 w-full items-center justify-between rounded-lg border border-neutral-200 bg-white px-2.5 text-xs text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
        >
          <span className="flex items-center gap-1.5">
            <Lock size={12} aria-hidden="true" />
            {reauthValid ? 'Elevated verified' : 'Verify password'}
          </span>
          <span className={cn('h-2 w-2 rounded-full', reauthValid ? 'bg-emerald-500' : 'bg-amber-500')} />
        </button>
        <Link to="/guide" onClick={onNavigate} data-tour="guide-link" className="mt-2 flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-950/40 pointer-coarse:min-h-11">
          Guided course
        </Link>
      </div>
    </div>
  );

  return (
    <AdminCenterContext.Provider
      value={{
        actorRole,
        reauthValid,
        reauthExpiresAt,
        openReauthModal,
        runProtected,
        refreshReauth,
      }}
    >
      <div data-app="admin" className="vv-fit flex min-h-screen bg-white text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
        {!mobile && (
          <aside className="w-60 shrink-0 border-r border-neutral-200/80 dark:border-neutral-800">
            {navContent()}
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          {mobile && (
            <header className="pt-safe sticky top-0 z-30 flex min-h-13 items-center justify-between gap-2 border-b border-neutral-200/80 bg-white/95 px-3 backdrop-blur dark:border-neutral-800 dark:bg-neutral-950/95">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                data-tour="admin-menu-button"
                aria-label="Open Admin Center navigation"
                className="flex h-11 w-11 items-center justify-center rounded-lg text-neutral-600 dark:text-neutral-300"
              >
                <PanelLeft size={20} />
              </button>
              <span className="truncate text-sm font-semibold tracking-tight">TCG Admin Center</span>
              <button
                type="button"
                onClick={() => openReauthModal()}
                aria-label="Verify administrator password"
                className="flex h-11 w-11 items-center justify-center rounded-lg text-neutral-600 dark:text-neutral-300"
              >
                <Lock size={17} className={reauthValid ? 'text-emerald-600 dark:text-emerald-400' : undefined} />
              </button>
            </header>
          )}

          {!mobile && (
            <header className="flex h-12 shrink-0 items-center border-b border-neutral-200/80 px-5 text-[13px] dark:border-neutral-800">
              <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5">
                <Link to="/admin" className="inline-flex min-h-8 items-center text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white">
                  Admin Center
                </Link>
                {currentNav && currentNav.path !== '' && (
                  <>
                    <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-600">/</span>
                    <span aria-current="page" className="truncate font-medium">{currentNav.label}</span>
                  </>
                )}
              </nav>
            </header>
          )}
          <main className="min-w-0 flex-1 overflow-y-auto px-5 py-6 md:px-8 md:py-7">
            <div className="mx-auto w-full max-w-6xl">
              <Routes>
                <Route index element={<OverviewSection />} />
                <Route path="users" element={<UsersSection />} />
                <Route path="roles" element={<RolesSection />} />
                <Route path="groups" element={<GroupsSection />} />
                <Route path="access" element={<AccessSection />} />
                <Route path="security" element={<SecuritySection />} />
                <Route path="sessions" element={<SessionsSection />} />
                <Route path="apps" element={<ConnectedAppsSection />} />
                <Route path="ai" element={<AiMcpSection />} />
                <Route path="integrations" element={<IntegrationsSection />} />
                <Route path="audit" element={<AuditSection />} />
                <Route path="health" element={<HealthSection />} />
                <Route path="organisation" element={<OrgSettingsSection />} />
                <Route path="recovery" element={<BackupRecoverySection />} />
                <Route path="*" element={<Navigate to="/admin" replace />} />
              </Routes>
            </div>
          </main>
        </div>

        <TourHost />
        {drawerOpen && (
          <Sheet side="left" onClose={() => setDrawerOpen(false)}>
            {navContent(() => setDrawerOpen(false))}
          </Sheet>
        )}

        {reauthOpen && (
          <Dialog
            title="Confirm administrator password"
            onClose={() => {
              setReauthOpen(false);
              pendingRetryRef.current = null;
            }}
          >
            <form onSubmit={submitReauth} className="space-y-3">
              <p className="text-xs text-neutral-600 dark:text-neutral-400">
                Sensitive administrative changes (user creation, role changes, password resets, removals, capability grants, policy updates, and OAuth revocations) require fresh password verification.
              </p>
              <Field label={`Password for @${user?.username}`}>
                <Input
                  type="password"
                  value={reauthPassword}
                  onChange={(e) => setReauthPassword(e.target.value)}
                  autoComplete="current-password"
                  autoFocus
                  required
                />
              </Field>
              {reauthError && (
                <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                  {reauthError}
                </p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setReauthOpen(false);
                    pendingRetryRef.current = null;
                  }}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={reauthBusy}>
                  {reauthBusy ? 'Verifying…' : 'Verify & continue'}
                </Button>
              </div>
            </form>
          </Dialog>
        )}
      </div>
    </AdminCenterContext.Provider>
  );
}
