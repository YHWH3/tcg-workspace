import type {
  AdminEffectiveAccess,
  AdminGroupDto,
  AdminIntegrationDto,
  AdminUserSummary,
  AuthPolicyDto,
  WorkspaceCanonicalRole,
} from '../../../shared/adminCenter';
import type { CrmCapability } from '../../../shared/crm/capabilities';
import { api, ApiError } from '../../core/api';

export function isReauthRequired(err: unknown): boolean {
  return err instanceof ApiError && err.status === 403 && /reauth|administrator password/i.test(err.message);
}

export interface AdminOverviewData {
  actorRole: 'owner' | 'admin';
  seatsTotal: number;
  users: {
    total: number;
    active: number;
    suspended: number;
    removed: number;
    owners: number;
    admins: number;
    pendingPasswordChanges: number;
  };
  pendingInvites: number;
  activeSessions: number;
  connectedApps: number;
  groupsCount: number;
  integrationFailures: string[];
  syncHealth: {
    zoho: { state: string; lastPollAt: number | null; lastError: string | null };
    rebirth: { state: string; lastReceivedAt: number | null; quarantine: number };
    razorpayWebhook: { configured: boolean; appliedCount: number; conflictCount: number; enabledSince: number | null };
  };
  storage: {
    recordsTotal: number;
    conversationsTotal: number;
    messagesTotal: number;
    fileBytes: number;
    fileQuotaMb: number;
  };
  pendingActions: Array<{ id: string; severity: 'info' | 'warn'; title: string; route: string }>;
  recentAudit: Array<{
    id: string;
    action: string;
    actorId: string;
    actorUsername: string;
    targetUserId: string | null;
    detail: string;
    createdAt: number;
  }>;
}

export const adminApi = {
  reauthStatus: () => api<{ valid: boolean; expiresAt: number | null; actorRole: 'owner' | 'admin' }>('/api/admin-center/reauth-status'),
  reauth: (password: string) => api<{ ok: true; valid: true; expiresAt: number }>('/api/admin-center/reauth', { method: 'POST', body: { password } }),
  overview: () => api<AdminOverviewData>('/api/admin-center/overview'),

  listUsers: (params?: { q?: string; role?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.role && params.role !== 'all') qs.set('role', params.role);
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    const s = qs.toString();
    return api<{ users: AdminUserSummary[]; seatsTotal: number }>(`/api/admin-center/users${s ? `?${s}` : ''}`);
  },
  createUser: (input: {
    username: string;
    name: string;
    email?: string | null;
    workspaceRole: WorkspaceCanonicalRole;
    requirePasswordChange?: boolean;
    tempPasswordTtlHours?: number;
    signIn?: 'google' | 'password';
  }) =>
    api<{
      ok: true;
      user: AdminUserSummary;
      /** Null for Google-only accounts: there is no password to hand over. */
      temporaryPassword: string | null;
      tempPasswordExpiresAt: number | null;
      mustChangePassword: boolean;
    }>('/api/admin-center/users', { method: 'POST', body: input }),
  updateUser: (id: string, patch: { name?: string; email?: string | null; workspaceRole?: WorkspaceCanonicalRole }) =>
    api<{ ok: true; user: AdminUserSummary }>(`/api/admin-center/users/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),
  resetPassword: (id: string, opts?: { requirePasswordChange?: boolean; tempPasswordTtlHours?: number }) =>
    api<{
      ok: true;
      userId: string;
      username: string;
      temporaryPassword: string;
      tempPasswordExpiresAt: number | null;
      mustChangePassword: boolean;
    }>(`/api/admin-center/users/${encodeURIComponent(id)}/reset-password`, { method: 'POST', body: opts ?? {} }),
  setUserStatus: (id: string, action: 'suspend' | 'activate') =>
    api<{ ok: true; user: AdminUserSummary }>(`/api/admin-center/users/${encodeURIComponent(id)}/status`, { method: 'POST', body: { action } }),
  removeUser: (id: string, input: { reassignToUserId?: string | null; reason?: string }) =>
    api<{ ok: true; removed: true; recordsPreserved: true; reassignedTo: string | null; tasksReassigned: number }>(
      `/api/admin-center/users/${encodeURIComponent(id)}/remove`,
      { method: 'POST', body: input },
    ),
  effectiveAccess: (id: string) => api<AdminEffectiveAccess>(`/api/admin-center/users/${encodeURIComponent(id)}/effective-access`),
  grantCapability: (id: string, capability: CrmCapability, scope = '*') =>
    api<{ ok: true }>(`/api/admin-center/users/${encodeURIComponent(id)}/capabilities`, {
      method: 'POST',
      body: { capability, scope },
    }),
  revokeCapability: (id: string, capability: CrmCapability, scope = '*') =>
    api<{ ok: true }>(
      `/api/admin-center/users/${encodeURIComponent(id)}/capabilities?capability=${encodeURIComponent(capability)}&scope=${encodeURIComponent(scope)}`,
      { method: 'DELETE' },
    ),

  roles: () =>
    api<{
      roles: Array<{
        id: string;
        name: string;
        description: string;
        holders: number;
        canAccessAdminCenter: boolean;
        implicitFinance: boolean;
      }>;
      capabilities: Array<{
        capability: CrmCapability;
        label: string;
        description: string;
        sensitive: boolean;
        explicitHolders: number;
        totalEffectiveHolders: number;
      }>;
    }>('/api/admin-center/roles'),

  listGroups: () => api<{ groups: AdminGroupDto[] }>('/api/admin-center/groups'),
  createGroup: (input: { name: string; description?: string; kind: 'team' | 'programme' | 'governance'; programmeSlug?: string | null }) =>
    api<{ ok: true; id: string }>('/api/admin-center/groups', { method: 'POST', body: input }),
  deleteGroup: (id: string) => api<{ ok: true }>(`/api/admin-center/groups/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  addGroupMember: (groupId: string, userId: string, role: 'lead' | 'member') =>
    api<{ ok: true }>(`/api/admin-center/groups/${encodeURIComponent(groupId)}/members`, { method: 'POST', body: { userId, role } }),
  removeGroupMember: (groupId: string, userId: string) =>
    api<{ ok: true }>(`/api/admin-center/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}`, { method: 'DELETE' }),

  spacesAccess: () =>
    api<{
      permissionsActive: boolean;
      generation: number;
      spaces: Array<{
        id: string;
        name: string;
        defaultAccess: string;
        guestDirectoryRestricted: boolean;
        members: Array<{ userId: string; username: string; name: string; role: string; access: string }>;
      }>;
      programmes: Array<{ slug: string; name: string; workArea: string | null; active: boolean }>;
    }>('/api/admin-center/spaces-access'),
  setSpaceMember: (input: { spaceId: string; userId: string; role: 'owner' | 'editor' | 'commenter' | 'viewer'; access: 'allow' | 'deny' }) =>
    api<{ ok: true }>('/api/admin-center/spaces-access/members', { method: 'POST', body: input }),

  authPolicy: () =>
    api<{ policy: AuthPolicyDto; mfaEnrolledUsers: number; activeLoginThrottleEntries: number }>('/api/admin-center/auth-policy'),
  updateAuthPolicy: (patch: Partial<AuthPolicyDto>) =>
    api<{ ok: true; policy: AuthPolicyDto }>('/api/admin-center/auth-policy', { method: 'PUT', body: patch }),

  mfaStatus: () => api<{ enabled: boolean; enabledAt: number | null; remainingRecoveryCodes: number }>('/api/me/mfa'),
  mfaSetup: () => api<{ secret: string; otpauthUri: string }>('/api/me/mfa/setup', { method: 'POST' }),
  mfaEnable: (code: string) => api<{ ok: true; recoveryCodes: string[] }>('/api/me/mfa/enable', { method: 'POST', body: { code } }),
  mfaDisable: (password: string) => api<{ ok: true }>('/api/me/mfa/disable', { method: 'POST', body: { password } }),
  changeOwnPassword: (current: string, next: string) =>
    api<{ ok: true }>('/api/me/password', { method: 'POST', body: { current, next } }),

  listSessions: () =>
    api<{
      sessions: Array<{
        id: string;
        userId: string;
        username: string;
        userName: string;
        workspaceRole: WorkspaceCanonicalRole;
        device: string;
        createdAt: number;
        lastSeenAt: number;
        expiresAt: number;
        current: boolean;
      }>;
    }>('/api/admin-center/sessions'),
  revokeSession: (id: string) => api<{ ok: true }>(`/api/admin-center/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  revokeUserSessions: (userId: string) =>
    api<{ ok: true }>(`/api/admin-center/users/${encodeURIComponent(userId)}/revoke-sessions`, { method: 'POST' }),

  listInvites: () =>
    api<{
      invites: Array<{
        code: string;
        created_at: number;
        created_by_username: string | null;
        used_by: string | null;
        used_at: number | null;
        used_by_username: string | null;
        used_by_name: string | null;
      }>;
    }>('/api/admin-center/invites'),
  createInvite: () => api<{ ok: true; code: string }>('/api/admin-center/invites', { method: 'POST' }),
  revokeInvite: (code: string) => api<{ ok: true }>(`/api/admin-center/invites/${encodeURIComponent(code)}`, { method: 'DELETE' }),

  connectedApps: () =>
    api<{
      grants: Array<{
        id: string;
        userId: string;
        username: string;
        userName: string;
        clientName: string;
        createdAt: number;
        spaces: string[];
      }>;
      aiPolicy: {
        provider: string;
        hostedInferenceDisabled: boolean;
        mcpEndpoint: string;
        oauthDiscovery: string;
        resourceMetadata: string;
        approvalModel: string;
      };
    }>('/api/admin-center/connected-apps'),
  revokeGrant: (grantId: string, userId: string) =>
    api<{ ok: true }>(`/api/admin-center/connected-apps/${encodeURIComponent(grantId)}?userId=${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    }),

  integrations: () => api<{ integrations: AdminIntegrationDto[]; zohoAccountId: string | null }>('/api/admin-center/integrations'),
  pollZohoNow: (accountId: string) =>
    api<{ ok: boolean; result?: { ingested: number; duplicatesSkipped: number; healthState: string }; error?: string }>(
      '/api/crm/commands/channel.poll_now',
      { method: 'POST', body: { requestId: `ac_poll_${Date.now().toString(36)}`, input: { accountId, limit: 8 } } },
    ),

  audit: (params?: { q?: string; action?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.action) qs.set('action', params.action);
    const s = qs.toString();
    return api<{
      entries: Array<{
        id: string;
        source: string;
        action: string;
        actorId: string;
        actorUsername: string;
        targetUserId: string | null;
        targetUsername: string | null;
        before: string;
        after: string;
        createdAt: number;
      }>;
    }>(`/api/admin-center/audit${s ? `?${s}` : ''}`);
  },

  systemHealth: () =>
    api<{
      runtime: Record<string, unknown>;
      storage: { fileBytes: number; fileChunks: number; collections: Array<{ collection: string; cnt: number }> };
      crm: Record<string, number>;
    }>('/api/admin-center/system-health'),

  orgSettings: () =>
    api<{
      settings: { timezone: string; currency: string; weekStart: number; notifyTitles: boolean; updatedAt: number | null };
      retentionDefaults: {
        decision: string;
        inactiveRelationshipsMonths: number;
        sensitiveScreeningPostProgrammeDays: number;
        rebirthQuarantinePurgeDays: number;
      };
    }>('/api/admin-center/org-settings'),
  updateOrgSettings: (patch: { timezone: string; currency: string; weekStart: number; notifyTitles: boolean }) =>
    api<{ ok: true }>('/api/admin-center/org-settings', { method: 'PATCH', body: patch }),

  backupRecovery: () =>
    api<{
      owners: Array<{ id: string; username: string; name: string; email: string | null; lastLoginAt: number | null; passwordChangedAt: number | null; mfaEnabled: boolean }>;
      counts: Record<string, number>;
      recoveryCheckpoints: Array<{ label: string; location: string; bookmark: string }>;
      runbookPath: string;
    }>('/api/admin-center/backup-recovery'),
};
