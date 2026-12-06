import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Copy, ExternalLink, RefreshCw, Trash2 } from 'lucide-react';
import type { AdminIntegrationDto } from '../../../../shared/adminCenter';
import { toast } from '../../../core/files';
import { Button, Spinner } from '../../../core/ui';
import { adminApi } from '../api';
import { Card, EmptyNotice, fmtDateTime, PageHeader, StatusBadge, useAdminCenter, SectionLoading } from '../ui';

export function ConnectedAppsSection() {
  const { runProtected } = useAdminCenter();
  const [data, setData] = useState<Awaited<ReturnType<typeof adminApi.connectedApps>> | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await adminApi.connectedApps());
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to load connected apps', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const revoke = async (grantId: string, userId: string, clientName: string) => {
    try {
      const res = await runProtected(() => adminApi.revokeGrant(grantId, userId));
      if (!res) return;
      toast(`Revoked ${clientName}`);
      void load();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Revoke failed', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Connected applications"
        description="OAuth 2.1 and MCP clients authorised against this workspace. Revocation requires password confirmation."
      />

      <Card title="Authorised OAuth grants" subtitle="Active client grants persisted in OAUTH_KV across workspace users.">
        {loading && !data ? (
          <div className="flex justify-center py-10">
            <Spinner size={18} />
          </div>
        ) : (data?.grants ?? []).length === 0 ? (
          <EmptyNotice>No OAuth applications are currently connected.</EmptyNotice>
        ) : (
          <div className="divide-y divide-neutral-100 text-sm dark:divide-neutral-800">
            {(data?.grants ?? []).map((g) => (
              <div key={g.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-neutral-900 dark:text-white">{g.clientName}</span>
                    <StatusBadge tone="ok">Authorised</StatusBadge>
                    <span className="text-xs text-neutral-500">@{g.username} ({g.userName})</span>
                  </div>
                  <div className="mt-1 text-xs text-neutral-500">
                    Grant ID: <code>{g.id}</code> · Connected: {fmtDateTime(g.createdAt)} · Spaces:{' '}
                    {g.spaces.length ? g.spaces.join(', ') : 'User-scoped workspace & CRM reads'}
                  </div>
                </div>
                <Button variant="danger" size="sm" onClick={() => void revoke(g.id, g.userId, g.clientName)}>
                  <Trash2 size={13} /> Revoke
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

export function AiMcpSection() {
  const [data, setData] = useState<Awaited<ReturnType<typeof adminApi.connectedApps>> | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void adminApi
      .connectedApps()
      .then(setData)
      .catch((e) => toast(e instanceof Error ? e.message : 'Failed to load AI/MCP status', 'error'))
      .finally(() => setLoading(false));
  }, []);

  const copy = (value: string, label: string) => {
    void navigator.clipboard.writeText(value);
    toast(`${label} copied`);
  };

  if (loading && !data) return <SectionLoading title="AI and MCP access" description="Unified Model Context Protocol (MCP) connector posture, hosted inference status, and human-approval governance." />;

  const ai = data?.aiPolicy;

  return (
    <div className="space-y-5">
      <PageHeader
        title="AI and MCP access"
        description="Unified Model Context Protocol (MCP) connector posture, hosted inference status, and human-approval governance."
      />

      {ai && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Unified MCP Connector" subtitle="Streamable-HTTP MCP server protected by OAuth 2.1 + PKCE + Dynamic Client Registration.">
            <dl className="space-y-3 text-xs">
              <div>
                <dt className="font-medium text-neutral-500">MCP Endpoint</dt>
                <dd className="mt-1 flex items-center justify-between gap-2 rounded-lg bg-neutral-50 px-2.5 py-2 font-mono dark:bg-neutral-800">
                  <span className="truncate">{ai.mcpEndpoint}</span>
                  <Button variant="ghost" size="sm" aria-label="Copy connector address" title="Copy connector address" onClick={() => copy(ai.mcpEndpoint, 'MCP endpoint')}>
                    <Copy size={13} />
                  </Button>
                </dd>
              </div>
              <div>
                <dt className="font-medium text-neutral-500">OAuth Authorization Server Discovery</dt>
                <dd className="mt-1 break-all font-mono text-neutral-700 dark:text-neutral-300">{ai.oauthDiscovery}</dd>
              </div>
              <div>
                <dt className="font-medium text-neutral-500">Protected Resource Metadata</dt>
                <dd className="mt-1 break-all font-mono text-neutral-700 dark:text-neutral-300">{ai.resourceMetadata}</dd>
              </div>
            </dl>
          </Card>

          <Card title="Governance & Inference Controls" subtitle="Safety boundaries enforced on every AI and MCP tool invocation.">
            <div className="space-y-2.5 text-xs text-neutral-700 dark:text-neutral-300">
              <div className="flex items-center justify-between">
                <span>Hosted LLM Inference (`AI_PROVIDER`)</span>
                <StatusBadge tone={ai.hostedInferenceDisabled ? 'info' : 'ok'}>
                  {ai.provider} ({ai.hostedInferenceDisabled ? 'Zero-cost disabled' : 'Enabled'})
                </StatusBadge>
              </div>
              <div className="flex items-center justify-between">
                <span>Active AI Client Grants</span>
                <StatusBadge tone="ok">{data?.grants.length ?? 0} connected</StatusBadge>
              </div>
              <p className="rounded-lg border border-neutral-200/80 bg-neutral-50/80 p-3 dark:border-neutral-800 dark:bg-neutral-800/40">
                {ai.approvalModel}
              </p>
              <Link to="/admin/apps" className="inline-block font-medium text-neutral-900 underline dark:text-white">
                Manage or revoke OAuth client grants →
              </Link>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

export function IntegrationsSection() {
  const [items, setItems] = useState<AdminIntegrationDto[]>([]);
  const [zohoAccountId, setZohoAccountId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [polling, setPolling] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.integrations();
      setItems(res.integrations);
      setZohoAccountId(res.zohoAccountId);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to load integrations', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const pollZoho = async () => {
    if (!zohoAccountId) return;
    setPolling(true);
    try {
      const res = await adminApi.pollZohoNow(zohoAccountId);
      if (res.ok) {
        toast(`Zoho polled: ${res.result?.ingested ?? 0} ingested, ${res.result?.duplicatesSkipped ?? 0} skipped`);
        void load();
      } else {
        toast(res.error ?? 'Zoho poll reported an issue', 'error');
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Zoho poll failed', 'error');
    } finally {
      setPolling(false);
    }
  };

  const toneOf = (status: AdminIntegrationDto['status']) => {
    if (status === 'connected' || status === 'armed') return 'ok';
    if (status === 'degraded' || status === 'error') return 'danger';
    if (status === 'deferred') return 'info';
    return 'neutral';
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Integrations"
        description="Operational status, ownership, historical coverage notes, and secret-binding presence across every connected TCG service. Secret values are never displayed."
        actions={
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
            Refresh
          </Button>
        }
      />

      {loading && items.length === 0 ? (
        <div className="flex justify-center py-16">
          <Spinner size={20} />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {items.map((item) => {
            const statusText =
              item.status === 'connected'
                ? 'Connected'
                : item.status === 'armed'
                  ? 'Armed'
                  : item.status === 'degraded'
                    ? 'Degraded'
                    : item.status === 'error'
                      ? 'Error'
                      : item.status === 'deferred'
                        ? 'Deferred'
                        : 'Disabled';
            return (
              <Card
                key={item.id}
                title={item.name}
                subtitle={item.purpose}
                actions={<StatusBadge tone={toneOf(item.status)}>{statusText}</StatusBadge>}
              >
                <dl className="space-y-2 text-xs">
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-neutral-500">Connected account / target</dt>
                    <dd className="text-right font-medium text-neutral-900 dark:text-white">{item.connectedAccount}</dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-neutral-500">Sync direction</dt>
                    <dd className="text-right text-neutral-800 dark:text-neutral-200">{item.syncDirection}</dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-neutral-500">Last activity</dt>
                    <dd className="text-right text-neutral-800 dark:text-neutral-200">{fmtDateTime(item.lastActivityAt)}</dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-neutral-500">Permissions / scope</dt>
                    <dd className="text-right text-neutral-700 dark:text-neutral-300">{item.grantedPermissions}</dd>
                  </div>
                </dl>

                {item.historicalCoverage && (
                  <p className="mt-3 rounded-lg border border-neutral-200/80 bg-neutral-50/80 px-2.5 py-2 text-xs text-neutral-700 dark:border-neutral-800 dark:bg-neutral-800/40 dark:text-neutral-300">
                    <strong>Coverage note:</strong> {item.historicalCoverage}
                  </p>
                )}

                {item.lastError && (
                  <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                    <strong>Last error:</strong> {item.lastError}
                  </p>
                )}

                {item.credentialBindings.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {item.credentialBindings.map((sb) => (
                      <StatusBadge key={sb.name} tone={sb.bound ? 'ok' : 'neutral'}>
                        {sb.name}: {sb.bound ? 'bound' : 'unset'}
                      </StatusBadge>
                    ))}
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-neutral-100 pt-3 dark:border-neutral-800">
                  {item.id === 'zoho-mail' && zohoAccountId && (
                    <Button variant="secondary" size="sm" onClick={() => void pollZoho()} disabled={polling}>
                      <RefreshCw size={13} className={polling ? 'animate-spin' : undefined} />
                      {polling ? 'Polling…' : 'Poll Zoho now'}
                    </Button>
                  )}
                  {item.internalRoute && (
                    <Link
                      to={item.internalRoute}
                      className="inline-flex min-h-9 items-center rounded-lg border border-neutral-200 px-3 text-xs font-medium text-neutral-800 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
                    >
                      Open in app
                    </Link>
                  )}
                  {item.adminUrl && (
                    <a
                      href={item.adminUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-white"
                    >
                      External console <ExternalLink size={12} />
                    </a>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
