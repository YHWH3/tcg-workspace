import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Download, RefreshCw, Search } from 'lucide-react';
import { toast } from '../../../core/files';
import { Button, Field, Input, Spinner } from '../../../core/ui';
import { adminApi } from '../api';
import { Card, EmptyNotice, fmtBytes, fmtDateTime, PageHeader, StatTile, StatusBadge, useAdminCenter, SectionLoading } from '../ui';

export function AuditSection() {
  const [entries, setEntries] = useState<Awaited<ReturnType<typeof adminApi.audit>>['entries']>([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.audit({ q: q.trim() || undefined });
      setEntries(res.entries);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to load audit logs', 'error');
    } finally {
      setLoading(false);
    }
  }, [q]);

  // Debounce typing in the filters, but never delay the first load: waiting 150 ms before even
  // requesting data only prolonged the skeleton on every visit.
  const loadedOnce = useRef(false);
  useEffect(() => {
    if (!loadedOnce.current) {
      loadedOnce.current = true;
      void load();
      return;
    }
    const t = setTimeout(() => void load(), 150);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit logs"
        description="Unified immutable trail of user management, password resets, MFA events, role changes, CRM capability changes, and policy updates."
        actions={
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
            Refresh
          </Button>
        }
      />

      <Card>
        <div className="relative mb-4">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter by action, username, or details…"
            className="pl-8"
            aria-label="Filter audit logs"
          />
        </div>

        {loading && entries.length === 0 ? (
          <div className="flex justify-center py-12">
            <Spinner size={18} />
          </div>
        ) : entries.length === 0 ? (
          <EmptyNotice>No matching audit events found.</EmptyNotice>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-neutral-200 text-neutral-500 dark:border-neutral-800">
                  <th className="py-2 pr-3 font-medium">Time</th>
                  <th className="py-2 pr-3 font-medium">Source</th>
                  <th className="py-2 pr-3 font-medium">Action</th>
                  <th className="py-2 pr-3 font-medium">Actor</th>
                  <th className="py-2 pr-3 font-medium">Target</th>
                  <th className="py-2 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {entries.map((e) => (
                  <tr key={`${e.source}-${e.id}`} className="align-top">
                    <td className="py-2.5 pr-3 whitespace-nowrap text-neutral-500">{fmtDateTime(e.createdAt)}</td>
                    <td className="py-2.5 pr-3">
                      <StatusBadge tone={e.source === 'crm_capability' ? 'info' : 'neutral'}>
                        {e.source === 'crm_capability' ? 'CRM' : 'Access'}
                      </StatusBadge>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] font-medium text-neutral-900 dark:text-white">{e.action}</td>
                    <td className="py-2.5 pr-3 text-neutral-700 dark:text-neutral-300">@{e.actorUsername}</td>
                    <td className="py-2.5 pr-3 text-neutral-700 dark:text-neutral-300">
                      {e.targetUsername ? `@${e.targetUsername}` : '—'}
                    </td>
                    <td className="py-2.5 font-mono text-[11px] text-neutral-500 max-w-xs break-all">
                      {e.after !== '{}' ? e.after : e.before}
                    </td>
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

export function HealthSection() {
  const [data, setData] = useState<Awaited<ReturnType<typeof adminApi.systemHealth>> | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await adminApi.systemHealth());
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to load system health', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) return <SectionLoading title="System health" description="Runtime configuration flags, D1 database migrations, record volumes, CRM telemetry, and file storage usage." />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="System health"
        description="Runtime configuration flags, D1 database migrations, record volumes, CRM telemetry, and file storage usage."
        actions={
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
            Refresh
          </Button>
        }
      />

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="Applied D1 migrations" value={Number(data.runtime.migrationsApplied ?? 0)} tone="ok" />
            <StatTile
              label="File storage"
              value={fmtBytes(data.storage.fileBytes)}
              hint={`${data.storage.fileChunks} chunks · quota ${String(data.runtime.fileQuotaMb)} MB`}
            />
            <StatTile
              label="CRM endpoints & bookings"
              value={data.crm.endpoints ?? 0}
              hint={`${data.crm.rebirth_bookings ?? 0} Rebirth bookings · ${data.crm.rebirth_quarantine ?? 0} quarantined`}
            />
            <StatTile
              label="Merchant evidence"
              value={data.crm.merchant_evidence ?? 0}
              hint={`${data.crm.conversations ?? 0} conversations · ${data.crm.messages ?? 0} msgs · ${data.crm.ledger_entries ?? 0} ledger`}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Runtime feature posture" subtitle="Live Worker environment flags (non-secret).">
              <dl className="divide-y divide-neutral-100 text-xs dark:divide-neutral-800">
                {Object.entries(data.runtime).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between gap-2 py-2">
                    <dt className="font-mono text-neutral-500">{k}</dt>
                    <dd className="font-mono font-medium text-neutral-900 dark:text-white">{String(v)}</dd>
                  </div>
                ))}
              </dl>
            </Card>

            <Card title="Workspace collection volumes" subtitle="Live D1 record counts per synced collection.">
              <dl className="divide-y divide-neutral-100 text-xs dark:divide-neutral-800">
                {data.storage.collections.map((c) => (
                  <div key={c.collection} className="flex items-center justify-between py-2">
                    <dt className="font-mono text-neutral-600 dark:text-neutral-300">{c.collection}</dt>
                    <dd className="font-semibold tabular-nums text-neutral-900 dark:text-white">{c.cnt.toLocaleString()}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

export function OrgSettingsSection() {
  const { runProtected } = useAdminCenter();
  const [settings, setSettings] = useState({ timezone: 'Asia/Kolkata', currency: 'INR', weekStart: 1, notifyTitles: false });
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [retention, setRetention] = useState<Awaited<ReturnType<typeof adminApi.orgSettings>>['retentionDefaults'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.orgSettings();
      setSettings({
        timezone: res.settings.timezone,
        currency: res.settings.currency,
        weekStart: res.settings.weekStart,
        notifyTitles: res.settings.notifyTitles,
      });
      setUpdatedAt(res.settings.updatedAt);
      setRetention(res.retentionDefaults);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to load organisation settings', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await runProtected(() => adminApi.updateOrgSettings(settings));
      if (res) {
        toast('Organisation settings saved');
        void load();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading && !retention) return <SectionLoading title="Organisation settings" description="Regional defaults, notification privacy, and accepted A-32 data retention baseline for The Common Ground." />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Organisation settings"
        description="Regional defaults, notification privacy, and accepted A-32 data retention baseline for The Common Ground."
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Regional & notification defaults" subtitle={`Last updated: ${fmtDateTime(updatedAt)}`}>
          <form onSubmit={save} className="space-y-3">
            <Field label="Timezone (IANA)">
              <Input value={settings.timezone} onChange={(e) => setSettings({ ...settings, timezone: e.target.value })} required />
            </Field>
            <Field label="Default currency">
              <Input value={settings.currency} onChange={(e) => setSettings({ ...settings, currency: e.target.value.toUpperCase() })} maxLength={3} required />
            </Field>
            <Field label="Week starts on">
              <select
                value={settings.weekStart}
                onChange={(e) => setSettings({ ...settings, weekStart: Number(e.target.value) })}
                className="min-h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm dark:border-neutral-700 dark:bg-neutral-900"
              >
                <option value={1}>Monday</option>
                <option value={0}>Sunday</option>
              </select>
            </Field>
            <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300">
              <input
                type="checkbox"
                checked={settings.notifyTitles}
                onChange={(e) => setSettings({ ...settings, notifyTitles: e.target.checked })}
              />
              Include page/task titles in email &amp; push notifications
            </label>
            <div className="flex justify-end pt-1">
              <Button type="submit" variant="primary" size="sm" disabled={saving}>
                {saving ? 'Saving…' : 'Save organisation settings'}
              </Button>
            </div>
          </form>
        </Card>

        {retention && (
          <Card title="Data retention posture" subtitle={retention.decision}>
            <dl className="divide-y divide-neutral-100 text-xs dark:divide-neutral-800">
              <div className="flex justify-between py-2.5">
                <dt className="text-neutral-500">Inactive relationships archive review</dt>
                <dd className="font-medium text-neutral-900 dark:text-white">{retention.inactiveRelationshipsMonths} months</dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-neutral-500">Sensitive screening post-programme purge</dt>
                <dd className="font-medium text-neutral-900 dark:text-white">{retention.sensitiveScreeningPostProgrammeDays} days</dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-neutral-500">Rebirth quarantine purge window</dt>
                <dd className="font-medium text-neutral-900 dark:text-white">{retention.rebirthQuarantinePurgeDays} days</dd>
              </div>
            </dl>
          </Card>
        )}
      </div>
    </div>
  );
}

export function BackupRecoverySection() {
  const [data, setData] = useState<Awaited<ReturnType<typeof adminApi.backupRecovery>> | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void adminApi
      .backupRecovery()
      .then(setData)
      .catch((e) => toast(e instanceof Error ? e.message : 'Failed to load recovery details', 'error'))
      .finally(() => setLoading(false));
  }, []);

  const downloadSnapshot = async () => {
    try {
      const [health, org, roles, integrations] = await Promise.all([
        adminApi.systemHealth(),
        adminApi.orgSettings(),
        adminApi.roles(),
        adminApi.integrations(),
      ]);
      const payload = {
        exportedAt: new Date().toISOString(),
        note: 'Non-secret configuration & health snapshot for The Common Ground Workspace and CRM.',
        health,
        org,
        roles,
        integrations: integrations.integrations,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tcg-admin-config-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast('Configuration snapshot downloaded');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Export failed', 'error');
    }
  };

  if (loading && !data) return <SectionLoading title="Backup and recovery" description="Owner recovery readiness, Cloudflare D1 Time Travel checkpoints, and secret-free configuration export." />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Backup and recovery"
        description="Owner recovery readiness, Cloudflare D1 Time Travel checkpoints, and secret-free configuration export."
        actions={
          <Button variant="secondary" size="sm" onClick={() => void downloadSnapshot()}>
            <Download size={14} /> Export config snapshot (JSON)
          </Button>
        }
      />

      {data && (
        <>
          <Card title="Active Workspace Owners" subtitle="Last-owner lockout protection guarantees at least one active owner always remains.">
            <div className="divide-y divide-neutral-100 text-xs dark:divide-neutral-800">
              {data.owners.map((o) => (
                <div key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <span className="font-semibold text-neutral-900 dark:text-white">{o.name}</span>{' '}
                    <span className="text-neutral-500">@{o.username}</span>
                    {o.email && <span className="ml-2 text-neutral-500">{o.email}</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-neutral-500">
                    <span>Last sign-in: {fmtDateTime(o.lastLoginAt)}</span>
                    <StatusBadge tone={o.mfaEnabled ? 'ok' : 'neutral'}>{o.mfaEnabled ? 'MFA on' : 'MFA off'}</StatusBadge>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card title="Recorded D1 recovery checkpoints" subtitle={`Full operational recovery runbook: ${data.runbookPath}`}>
            <div className="space-y-2.5 text-xs">
              {data.recoveryCheckpoints.map((cp) => (
                <div key={cp.label} className="rounded-lg border border-neutral-200/80 p-3 dark:border-neutral-800">
                  <div className="font-semibold text-neutral-900 dark:text-white">{cp.label}</div>
                  <div className="mt-0.5 text-neutral-500">{cp.location}</div>
                  <code className="mt-1 block break-all font-mono text-[11px] text-neutral-700 dark:text-neutral-300">
                    {cp.bookmark}
                  </code>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
