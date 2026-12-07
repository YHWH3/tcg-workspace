import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation, type RouteObject } from 'react-router';
import { AiReview, AiUndo, AiWorkspace } from './core/AiWorkspace';
import { AssistantPage } from './core/assistant/AssistantPanel';
import { AccessBarrier } from './core/AccessBarrier';
import { preloadable, registerAppWarmup, warmApps, warmAppsWhenIdle } from './core/appWarmup';
import { authStore } from './core/auth';
import { AuthScreen } from './core/authscreen';
import { GuestJoin } from './core/GuestJoin';
import { stripNotionPrefix } from './core/notionPath';
import { PasswordChangeGate } from './core/PasswordChangeGate';
import { SettingsPage } from './core/settings';
import { Shell } from './core/shell';
import { SpaceHome } from './core/SpaceHome';
import { useStore } from './core/store';
import { Spinner } from './core/ui';
import { modules } from './modules';
import { FormView } from './public/FormView';
import { PublicCanvas } from './public/PublicCanvas';
import { PublicView } from './public/PublicView';

const GuideHub = lazy(() => import('./core/tour/GuideHub'));

// The CRM and Admin shells are separate chunks. They are `preloadable` rather
// than `lazy` so that, once warmed (idle, hover or app switcher), the first
// switch renders at once instead of flashing a fallback (see core/appWarmup).
const crmShell = preloadable(() => import('./apps/crm/CrmShell'));
const adminShell = preloadable(() => import('./apps/admin/AdminShell'));
registerAppWarmup('crm', crmShell.preload);
registerAppWarmup('admin', adminShell.preload);

function CrmShellRoute() {
  const { default: Shell } = crmShell.read();
  return <Shell />;
}
function AdminShellRoute() {
  const { default: Shell } = adminShell.read();
  return <Shell />;
}

/** Spinner that only appears if the wait is long enough to notice. A flash of
 *  spinner on a 100 ms load reads as flicker; a stable blank for that long does
 *  not. The container is always present so the layout never jumps. */
function Loading({ delay = 200 }: { delay?: number }) {
  const [show, setShow] = useState(delay <= 0);
  useEffect(() => {
    if (delay <= 0) return;
    const t = window.setTimeout(() => setShow(true), delay);
    return () => window.clearTimeout(t);
  }, [delay]);
  return (
    <div className="flex h-full items-center justify-center" aria-busy="true">
      {show && <Spinner size={20} />}
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { status, user } = useStore(authStore);
  if (status === 'loading') return <Loading />;
  if (status === 'unauthed') return <AuthScreen />;
  if (user?.mustChangePassword) return <PasswordChangeGate />;
  return (
    <AccessBarrier>
      <WarmApps />
      {children}
    </AccessBarrier>
  );
}

/** Once the session is usable and the browser is idle, load the other apps. */
function WarmApps() {
  useEffect(() => {
    const cancelIdle = warmAppsWhenIdle();
    // Intent to open another app: pointer over, focus or press on a link to it.
    const onIntent = (e: Event) => {
      const href = (e.target as Element | null)?.closest?.('a[href]')?.getAttribute('href') ?? '';
      if (/^\/(crm|admin)(\/|\?|#|$)/.test(href)) warmApps();
    };
    const events = ['pointerover', 'pointerdown', 'focusin'] as const;
    for (const ev of events) document.addEventListener(ev, onIntent, { passive: true });
    return () => {
      cancelIdle();
      for (const ev of events) document.removeEventListener(ev, onIntent);
    };
  }, []);
  return null;
}

/** `/notion/...` (the website's redirect) → the same route at the app root. */
function NotionPrefix() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={{ pathname: stripNotionPrefix(pathname), search, hash }} replace />;
}

export const routes: RouteObject[] = [
  { path: 'join/:token', element: <GuestJoin /> },
  // Public share links live entirely outside the auth shell — no sync engine,
  // no login redirect.
  { path: 's/canvas/:token', element: <PublicCanvas /> },
  { path: 's/:token', element: <PublicView /> },
  { path: 's/:token/:pageId', element: <PublicView /> },
  { path: 'f/:token', element: <FormView /> },
  { path: 'notion', element: <NotionPrefix /> },
  { path: 'notion/*', element: <NotionPrefix /> },
  {
    element: (
      <RequireAuth>
        <Shell />
      </RequireAuth>
    ),
    children: [
      ...modules.flatMap((m) => m.routes),
      { path: 'ai', element: <AiWorkspace /> },
      { path: 'ai/chat', element: <AssistantPage /> },
      { path: 'ai/chat/:conversationId', element: <AssistantPage /> },
      { path: 'ai/review/:previewId', element: <AiReview /> },
      { path: 'ai/undo/:changesetId', element: <AiUndo /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'guide', element: <Suspense fallback={<Loading />}><GuideHub /></Suspense> },
      { path: 'spaces/:spaceId', element: <SpaceHome /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
  {
    path: 'crm/*',
    element: (
      <RequireAuth>
        <Suspense fallback={<Loading />}>
          <CrmShellRoute />
        </Suspense>
      </RequireAuth>
    ),
  },
  {
    path: 'admin/*',
    element: (
      <RequireAuth>
        <Suspense fallback={<Loading />}>
          <AdminShellRoute />
        </Suspense>
      </RequireAuth>
    ),
  },
];
