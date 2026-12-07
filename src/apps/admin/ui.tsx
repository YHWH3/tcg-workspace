import { createContext, useContext, type ReactNode } from 'react';
import { cn } from '../../core/utils';

export interface AdminCenterContextValue {
  actorRole: 'owner' | 'admin';
  reauthValid: boolean;
  reauthExpiresAt: number | null;
  openReauthModal: (onSuccess?: () => void) => void;
  /** Runs an async action; if the server returns 403 reauth required, prompts for password and retries once. */
  runProtected: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
  refreshReauth: () => Promise<void>;
}

export const AdminCenterContext = createContext<AdminCenterContextValue | null>(null);

export function useAdminCenter(): AdminCenterContextValue {
  const ctx = useContext(AdminCenterContext);
  if (!ctx) throw new Error('useAdminCenter must be used inside AdminShell');
  return ctx;
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-col gap-3 border-b border-neutral-200/80 pb-4 sm:flex-row sm:items-end sm:justify-between dark:border-neutral-800">
      <div className="min-w-0">
        <h1 className="cg-title text-[26px] font-semibold tracking-tight text-neutral-900 dark:text-white">{title}</h1>
        {description && <p className="mt-1 text-[13px] text-neutral-500 dark:text-neutral-400">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

/** Loading state that keeps the section's heading on screen. Swapping the whole
 *  page for a bare spinner made the title vanish and reappear on every section
 *  switch, which read as a flicker. */
export function SectionLoading({ title, description }: { title: string; description?: string }) {
  return (
    <div aria-busy="true">
      <PageHeader title={title} description={description} />
      <p role="status" className="sr-only">
        Loading {title.toLowerCase()}…
      </p>
      <div className="space-y-3" aria-hidden="true">
        <div className="h-24 animate-pulse rounded-lg bg-neutral-200/70 dark:bg-neutral-800/60" />
        <div className="h-40 animate-pulse rounded-lg bg-neutral-200/70 dark:bg-neutral-800/60" />
      </div>
    </div>
  );
}

export function Card({
  title,
  subtitle,
  actions,
  children,
  className,
}: {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        'min-w-0 rounded-lg border border-neutral-200/90 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900/40',
        className,
      )}
    >
      {(title || actions) && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-neutral-900 dark:text-white">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function StatTile({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'default' | 'ok' | 'warn' | 'danger';
}) {
  return (
    <div className="py-1 lg:border-l lg:border-neutral-200/90 lg:pl-4 lg:first:border-l-0 lg:first:pl-0 dark:lg:border-neutral-800">
      <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">{label}</div>
      <div
        className={cn(
          'mt-1 text-2xl font-semibold tracking-tight tabular-nums',
          tone === 'ok' && 'text-emerald-700 dark:text-emerald-400',
          tone === 'warn' && 'text-amber-700 dark:text-amber-400',
          tone === 'danger' && 'text-red-700 dark:text-red-400',
          tone === 'default' && 'text-neutral-900 dark:text-white',
        )}
      >
        {value}
      </div>
      {hint && <div className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">{hint}</div>}
    </div>
  );
}

export function StatusBadge({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'ok' | 'warn' | 'danger' | 'info';
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap',
        tone === 'ok' && 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300',
        tone === 'warn' && 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
        tone === 'danger' && 'bg-red-100 text-red-800 dark:bg-red-950/70 dark:text-red-300',
        tone === 'info' && 'bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300',
        tone === 'neutral' && 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
      )}
    >
      {children}
    </span>
  );
}

export function fmtDateTime(ms: number | null | undefined): string {
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return new Date(ms).toISOString();
  }
}

export function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function RoleBadge({ role }: { role: string }) {
  const tone =
    role === 'owner'
      ? 'info'
      : role === 'admin'
        ? 'warn'
        : role === 'guest'
          ? 'neutral'
          : 'ok';
  const label =
    role === 'owner'
      ? 'Owner'
      : role === 'admin'
        ? 'Administrator'
        : role === 'guest'
          ? 'Guest'
          : 'Member';
  return <StatusBadge tone={tone}>{label}</StatusBadge>;
}

export function UserStatusBadge({ status }: { status: 'active' | 'suspended' | 'removed' }) {
  if (status === 'active') return <StatusBadge tone="ok">Active</StatusBadge>;
  if (status === 'suspended') return <StatusBadge tone="warn">Suspended</StatusBadge>;
  return <StatusBadge tone="danger">Removed</StatusBadge>;
}

export function EmptyNotice({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-neutral-200 px-4 py-6 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">
      {children}
    </div>
  );
}
