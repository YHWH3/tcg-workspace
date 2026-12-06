import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, ArrowRight, RefreshCw } from 'lucide-react';
import { Button } from '../../../core/ui';
import { adminApi, type AdminOverviewData } from '../api';
import { Card, EmptyNotice, fmtBytes, fmtDateTime, PageHeader, StatTile, StatusBadge, SectionLoading } from '../ui';

export function OverviewSection() {
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await adminApi.overview());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load overview');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading && !data) return <SectionLoading title="Overview" description="Centralised status across users, roles, sessions, connected services, storage, and administrative audit." />;

  if (error || !data) {
    return (
      <div className="space-y-3">
        <PageHeader title="Overview" description="Centralised operational summary for The Common Ground Workspace and CRM." />
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {error ?? 'Failed to load overview.'}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Overview"
        description="Centralised status across users, roles, sessions, connected services, storage, and administrative audit."
        actions={
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
            Refresh
          </Button>
        }
      />

      {data.integrationFailures.length > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/90 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="font-semibold">Integration attention needed</div>
            <ul className="list-disc pl-4 text-xs">
              {data.integrationFailures.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <Link
            to="/admin/integrations"
            className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg bg-amber-900/10 px-3 text-xs font-medium hover:bg-amber-900/20"
          >
            Inspect <ArrowRight size={13} />
          </Link>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="Active users"
          value={`${data.users.active} / ${data.seatsTotal}`}
          hint={`${data.users.owners} owner · ${data.users.admins} admin · ${data.users.suspended} suspended`}
          tone="ok"
        />
        <StatTile
          label="Active sessions"
          value={data.activeSessions}
          hint={`${data.pendingInvites} unused invite${data.pendingInvites === 1 ? '' : 's'}`}
        />
        <StatTile
          label="Connected apps"
          value={data.connectedApps}
          hint={`${data.groupsCount} group${data.groupsCount === 1 ? '' : 's'} configured`}
        />
        <StatTile
          label="Records & storage"
          value={data.storage.recordsTotal.toLocaleString()}
          hint={`${fmtBytes(data.storage.fileBytes)} / ${data.storage.fileQuotaMb} MB · ${data.storage.conversationsTotal} threads`}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Connected service health"
          subtitle="Live operational telemetry from Zoho Mail, Rebirth bookings, and Razorpay webhook observation."
          actions={
            <Link to="/admin/integrations" className="text-xs font-medium text-neutral-700 underline hover:text-neutral-900 dark:text-neutral-300">
              All integrations
            </Link>
          }
        >
          <div className="divide-y divide-neutral-100 text-sm dark:divide-neutral-800">
            <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div>
                <div className="font-medium text-neutral-900 dark:text-white">Zoho Mail India</div>
                <div className="text-xs text-neutral-500">
                  Last poll: {fmtDateTime(data.syncHealth.zoho.lastPollAt)}
                </div>
              </div>
              <StatusBadge
                tone={
                  data.syncHealth.zoho.state === 'connected'
                    ? 'ok'
                    : data.syncHealth.zoho.state === 'not_configured'
                      ? 'neutral'
                      : 'warn'
                }
              >
                {data.syncHealth.zoho.state}
              </StatusBadge>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div>
                <div className="font-medium text-neutral-900 dark:text-white">Rebirth Bookings Sync</div>
                <div className="text-xs text-neutral-500">
                  Last sync: {fmtDateTime(data.syncHealth.rebirth.lastReceivedAt)} · {data.syncHealth.rebirth.quarantine} quarantined
                </div>
              </div>
              <StatusBadge tone={data.syncHealth.rebirth.state === 'connected' ? 'ok' : 'neutral'}>
                {data.syncHealth.rebirth.state}
              </StatusBadge>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div>
                <div className="font-medium text-neutral-900 dark:text-white">Razorpay Live Observation Webhook</div>
                <div className="text-xs text-neutral-500">
                  {data.syncHealth.razorpayWebhook.appliedCount} applied · {data.syncHealth.razorpayWebhook.conflictCount} conflicts · armed{' '}
                  {fmtDateTime(data.syncHealth.razorpayWebhook.enabledSince)}
                </div>
              </div>
              <StatusBadge tone={data.syncHealth.razorpayWebhook.configured ? 'ok' : 'neutral'}>
                {data.syncHealth.razorpayWebhook.configured ? 'Armed' : 'Off'}
              </StatusBadge>
            </div>
          </div>
        </Card>

        <Card title="Pending administrative actions" subtitle="Reviewable operational items and quick shortcuts.">
          {data.pendingActions.length === 0 ? (
            <EmptyNotice>No urgent administrative actions pending.</EmptyNotice>
          ) : (
            <ul className="space-y-2">
              {data.pendingActions.map((a) => (
                <li
                  key={a.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200/80 px-3 py-2.5 text-sm dark:border-neutral-800"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <StatusBadge tone={a.severity === 'warn' ? 'warn' : 'info'}>
                      {a.severity === 'warn' ? 'Attention' : 'Info'}
                    </StatusBadge>
                    <span className="truncate text-neutral-800 dark:text-neutral-200">{a.title}</span>
                  </div>
                  <Link
                    to={a.route}
                    className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-neutral-700 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-white"
                  >
                    Open <ArrowRight size={12} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card
        title="Recent administrative & security events"
        subtitle="Latest entries from the immutable administrative audit trail."
        actions={
          <Link to="/admin/audit" className="text-xs font-medium text-neutral-700 underline hover:text-neutral-900 dark:text-neutral-300">
            Full audit log
          </Link>
        }
      >
        {data.recentAudit.length === 0 ? (
          <EmptyNotice>No recent audit events recorded.</EmptyNotice>
        ) : (
          <div className="overflow-x-auto" role="region" aria-label="Recent audit events" tabIndex={0}>
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead>
                <tr className="border-b border-neutral-200 text-neutral-500 dark:border-neutral-800">
                  <th className="py-2 pr-3 font-medium">Action</th>
                  <th className="py-2 pr-3 font-medium">Actor</th>
                  <th className="py-2 pr-3 font-medium">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
                {data.recentAudit.map((row) => (
                  <tr key={row.id}>
                    <td className="py-2 pr-3 font-mono text-[11px] text-neutral-900 dark:text-neutral-100">{row.action}</td>
                    <td className="py-2 pr-3 text-neutral-600 dark:text-neutral-300">@{row.actorUsername}</td>
                    <td className="py-2 pr-3 text-neutral-500 whitespace-nowrap">{fmtDateTime(row.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
