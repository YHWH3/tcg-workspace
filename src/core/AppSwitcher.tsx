import { loadApp, warmApps } from './appWarmup';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { Check, ChevronDown, KanbanSquare, ShieldCheck, Users } from 'lucide-react';
import { authStore } from './auth';
import { LAST_APP_STORAGE_KEY, useCrmStatus } from './crmStatus';
import { placePopover } from './popoverPosition';
import { useStore } from './store';
import { registerTourSurface } from './tour/surfaces';
import { cn } from './utils';

interface AppSwitcherProps {
  current: 'workspace' | 'crm' | 'admin';
  fallback?: ReactNode;
  compact?: boolean;
  onSelect?: () => void;
  className?: string;
}

const ALL_APPS = [
  {
    id: 'workspace' as const,
    label: 'Workspace',
    description: 'Pages, boards, tasks and team files',
    path: '/',
    icon: KanbanSquare,
  },
  {
    id: 'crm' as const,
    label: 'CRM',
    description: 'Contacts, access controls and operations',
    path: '/crm',
    icon: Users,
  },
  {
    id: 'admin' as const,
    label: 'Admin Center',
    description: 'Users, roles, security, integrations and audit',
    path: '/admin',
    icon: ShieldCheck,
  },
];

export function AppSwitcher({ current, fallback, compact = false, onSelect, className }: AppSwitcherProps) {
  const crm = useCrmStatus();
  const user = useStore(authStore).user;
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);

  const crmAvailable = Boolean(crm.data?.enabled && crm.data?.access);
  const isAdmin = Boolean(
    user && (user.workspaceRole === 'owner' || user.workspaceRole === 'admin' || user.role === 'admin'),
  );

  const visibleApps = useMemo(
    () =>
      ALL_APPS.filter((a) => {
        if (a.id === 'workspace') return true;
        if (a.id === 'crm') return crmAvailable || current === 'crm';
        if (a.id === 'admin') return isAdmin || current === 'admin';
        return false;
      }),
    [crmAvailable, isAdmin, current],
  );

  const currentIdx = Math.max(0, visibleApps.findIndex((a) => a.id === current));
  const [focusIndex, setFocusIndex] = useState<number>(currentIdx);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  const showSwitcher = visibleApps.length > 1;
  // Opened by the guided course: keep focus on the step card instead of the menu.
  const openedByTour = useRef(false);
  useEffect(
    () =>
      registerTourSurface('app-switcher', {
        open: () => { openedByTour.current = true; setOpen(true); },
        close: () => { openedByTour.current = false; setOpen(false); },
      }),
    [],
  );

  useEffect(() => {
    if (!showSwitcher && open) {
      setOpen(false);
    }
  }, [showSwitcher, open]);

  useEffect(() => {
    if (!open) return;

    const update = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const next = placePopover(
        rect,
        { width: menuRef.current?.offsetWidth ?? 272, height: menuRef.current?.offsetHeight ?? 144 },
        { width: window.innerWidth, height: window.innerHeight },
        'left',
      );
      setPos((prev) => (prev && prev.left === next.left && prev.top === next.top && prev.width === next.width ? prev : next));
    };
    update();
    window.addEventListener('resize', update);
    document.addEventListener('scroll', update, true);

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      if ((target as Element).closest?.('[data-tour-layer]')) return;
      setOpen(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as Element | null)?.closest?.('[data-tour-layer]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'Tab') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('resize', update);
      document.removeEventListener('scroll', update, true);
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !pos) return;
    const raf = requestAnimationFrame(() => {
      if (openedByTour.current) return;
      itemRefs.current[focusIndex]?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [open, pos, focusIndex]);

  if (!showSwitcher) {
    return <>{fallback ?? null}</>;
  }

  const openWithFocus = (index: number) => {
    setFocusIndex(index);
    setOpen(true);
  };

  const selectApp = (app: (typeof ALL_APPS)[number]) => {
    setOpen(false);
    if (app.id === 'workspace' || app.id === 'crm') {
      try {
        localStorage.setItem(LAST_APP_STORAGE_KEY, app.id);
      } catch {
        /* preference only */
      }
    }
    const go = () => {
      onSelect?.();
      navigate(app.path);
    };
    // Switching apps swaps a whole shell. Fetch the target's code first so the
    // current screen stays up until the new one can paint, instead of going
    // blank and then showing a spinner.
    if (app.id === 'workspace') go();
    else void loadApp(app.id).then(go);
  };

  const currentLabel = current === 'crm' ? 'CRM' : current === 'admin' ? 'Admin Center' : 'Workspace';
  const currentMonogram = current === 'crm' ? 'C' : current === 'admin' ? 'A' : 'W';

  return (
    <div className={cn('relative inline-flex max-w-full', className)}>
      <button
        ref={triggerRef}
        type="button"
        data-testid="app-switcher-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        // Intent to switch apps: start loading their chunks before the click lands.
        onPointerEnter={warmApps}
        onFocus={warmApps}
        onClick={() => (open ? setOpen(false) : openWithFocus(currentIdx))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openWithFocus(0);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            openWithFocus(visibleApps.length - 1);
          }
        }}
        className={cn(
          'inline-flex min-h-[44px] max-w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm font-semibold tracking-tight transition-colors focus-visible:outline-2 focus-visible:outline-offset-2',
          current === 'crm'
            ? 'text-[var(--crm-text)] hover:bg-[var(--crm-surface-2)] focus-visible:outline-[var(--crm-primary)]'
            : 'text-neutral-900 hover:bg-neutral-100 focus-visible:outline-neutral-500 dark:text-neutral-100 dark:hover:bg-neutral-800',
          compact && 'w-[44px] justify-center px-0',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-md text-[11px] font-bold',
            current === 'crm'
              ? 'cg-mark bg-[var(--crm-primary)] text-white dark:text-[#14161A]'
              : 'cg-mark bg-neutral-900 text-white dark:bg-white dark:text-neutral-900',
          )}
        >
          {currentMonogram}
        </span>
        {compact ? (
          <span className="sr-only">{currentLabel} — switch application</span>
        ) : (
          <>
            <span className="truncate">
              {currentLabel}
              <span className="sr-only"> — switch application</span>
            </span>
            <ChevronDown size={14} aria-hidden="true" className="shrink-0 opacity-70" />
          </>
        )}
      </button>

      {open &&
        pos &&
        createPortal(
          <div data-app={current === 'crm' ? 'crm' : undefined}>
            <div
              ref={menuRef}
              data-tour="app-switcher-menu"
              id={menuId}
              role="menu"
              aria-label="Switch application"
              data-testid="app-switcher-menu"
              style={{ position: 'fixed', left: pos.left, top: pos.top, minWidth: Math.max(pos.width, 264) }}
              className={cn(
                'z-50 max-w-[calc(100vw-16px)] rounded-xl border p-1.5 shadow-lg',
                current === 'crm'
                  ? 'border-[var(--crm-border)] bg-[var(--crm-surface)] text-[var(--crm-text)]'
                  : 'border-neutral-200 bg-white text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100',
              )}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  const next = (focusIndex + 1) % visibleApps.length;
                  setFocusIndex(next);
                  itemRefs.current[next]?.focus();
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  const next = (focusIndex - 1 + visibleApps.length) % visibleApps.length;
                  setFocusIndex(next);
                  itemRefs.current[next]?.focus();
                } else if (e.key === 'Home') {
                  e.preventDefault();
                  setFocusIndex(0);
                  itemRefs.current[0]?.focus();
                } else if (e.key === 'End') {
                  e.preventDefault();
                  const last = visibleApps.length - 1;
                  setFocusIndex(last);
                  itemRefs.current[last]?.focus();
                }
              }}
            >
              {visibleApps.map((app, idx) => {
                const active = app.id === current;
                const Icon = app.icon;
                return (
                  <button
                    key={app.id}
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    type="button"
                    role="menuitem"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => selectApp(app)}
                    className={cn(
                      'flex min-h-11 w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
                      current === 'crm'
                        ? active
                          ? 'bg-[var(--crm-surface-2)] focus-visible:outline-[var(--crm-primary)]'
                          : 'hover:bg-[var(--crm-surface-2)] focus-visible:outline-[var(--crm-primary)]'
                        : active
                          ? 'bg-neutral-100 focus-visible:outline-neutral-500 dark:bg-neutral-800'
                          : 'hover:bg-neutral-100 focus-visible:outline-neutral-500 dark:hover:bg-neutral-800',
                    )}
                  >
                    <Icon size={16} aria-hidden="true" className="mt-0.5 shrink-0 opacity-80" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-sm font-medium">
                        <span>{app.label}</span>
                        {active && (
                          <span
                            className={cn(
                              'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium',
                              current === 'crm'
                                ? 'cg-mark bg-[var(--crm-primary)] text-white dark:text-[#14161A]'
                                : 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900',
                            )}
                          >
                            <Check size={11} aria-hidden="true" />
                            <span>Current</span>
                          </span>
                        )}
                      </span>
                      <span
                        className={cn(
                          'mt-0.5 block text-xs',
                          current === 'crm'
                            ? 'text-[var(--crm-text-muted)]'
                            : 'text-neutral-600 dark:text-neutral-400',
                        )}
                      >
                        {app.description}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
