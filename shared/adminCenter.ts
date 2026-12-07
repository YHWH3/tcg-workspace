import type { CrmCapability } from './crm/capabilities';

export type WorkspaceCanonicalRole = 'owner' | 'admin' | 'member' | 'guest';

export interface AuthPolicyDto {
  minPasswordLength: number;
  requireMixedCase: boolean;
  requireNumber: boolean;
  requireSymbol: boolean;
  tempPasswordTtlHours: number;
  maxFailedAttempts: number;
  lockoutMinutes: number;
  reauthWindowMinutes: number;
  mfaMode: 'optional' | 'recommended';
  updatedBy: string | null;
  updatedAt: number | null;
}

export const DEFAULT_AUTH_POLICY: AuthPolicyDto = {
  minPasswordLength: 12,
  requireMixedCase: true,
  requireNumber: true,
  requireSymbol: false,
  tempPasswordTtlHours: 24,
  maxFailedAttempts: 5,
  lockoutMinutes: 15,
  reauthWindowMinutes: 15,
  mfaMode: 'optional',
  updatedBy: null,
  updatedAt: null,
};

/** Validates a candidate password against the active workspace authentication policy. */
export function validatePasswordPolicy(
  password: string,
  policy: Pick<AuthPolicyDto, 'minPasswordLength' | 'requireMixedCase' | 'requireNumber' | 'requireSymbol'>,
): { ok: true } | { ok: false; error: string } {
  const minLen = Math.max(8, Math.min(64, policy.minPasswordLength));
  if (password.length < minLen) {
    return { ok: false, error: `Password must be at least ${minLen} characters` };
  }
  if (password.length > 256) {
    return { ok: false, error: 'Password must be at most 256 characters' };
  }
  if (policy.requireMixedCase && (!/[a-z]/.test(password) || !/[A-Z]/.test(password))) {
    return { ok: false, error: 'Password must include both uppercase and lowercase letters' };
  }
  if (policy.requireNumber && !/\d/.test(password)) {
    return { ok: false, error: 'Password must include at least one number' };
  }
  if (policy.requireSymbol && !/[^A-Za-z0-9]/.test(password)) {
    return { ok: false, error: 'Password must include at least one symbol' };
  }
  return { ok: true };
}

/** Pure privilege-escalation guard: non-owners can never modify owners or assign the owner role. */
export function canActorManageTargetRole(
  actorRole: WorkspaceCanonicalRole,
  targetCurrentRole: WorkspaceCanonicalRole,
  targetNextRole?: WorkspaceCanonicalRole,
): boolean {
  if (actorRole !== 'owner' && actorRole !== 'admin') return false;
  if (actorRole === 'owner') return true;
  if (targetCurrentRole === 'owner') return false;
  if (targetNextRole === 'owner') return false;
  return true;
}

/** Capabilities that must NEVER be auto-granted merely because a user holds an admin role. */
export const SENSITIVE_EXPLICIT_CAPABILITIES: readonly CrmCapability[] = [
  'crm.finance.read',
  'crm.finance.record',
  'crm.refund.approve',
  'crm.restricted.read',
  'crm.capabilities.manage',
];

export interface AdminUserSummary {
  id: string;
  username: string;
  name: string;
  email: string | null;
  color: string;
  role: 'admin' | 'member';
  workspaceRole: WorkspaceCanonicalRole;
  status: 'active' | 'suspended' | 'removed';
  disabledAt: number | null;
  deletedAt: number | null;
  mustChangePassword: boolean;
  tempPasswordExpiresAt: number | null;
  passwordChangedAt: number | null;
  lastLoginAt: number | null;
  mfaEnabled: boolean;
  createdAt: number;
  activeSessions: number;
  crmCapabilitiesCount: number;
  groupsCount: number;
}

export interface AdminEffectiveAccess {
  user: AdminUserSummary;
  spacesEnabled: boolean;
  spaces: Array<{ spaceId: string; spaceName: string; role: string; access: string }>;
  groups: Array<{ id: string; name: string; kind: string; role: string; programmeSlug: string | null }>;
  capabilities: Array<{
    capability: CrmCapability;
    label: string;
    description: string;
    sensitive: boolean;
    held: boolean;
    implicitOwner: boolean;
    scope: string | null;
    grantedBy: string | null;
    grantedAt: number | null;
  }>;
  sessions: Array<{ id: string; device: string; createdAt: number; lastSeenAt: number; expiresAt: number }>;
  oauthGrants: Array<{ id: string; clientName: string; createdAt: number; spaces: string[] }>;
  recentAudit: Array<{ id: string; action: string; actorId: string; createdAt: number; detail: string }>;
}

export interface AdminGroupDto {
  id: string;
  name: string;
  description: string;
  kind: 'team' | 'programme' | 'governance';
  programmeSlug: string | null;
  createdAt: number;
  updatedAt: number;
  members: Array<{ userId: string; username: string; name: string; role: 'lead' | 'member'; addedAt: number }>;
}

export interface AdminIntegrationDto {
  id: string;
  name: string;
  category: 'core' | 'website' | 'bookings' | 'payments' | 'communications' | 'ai' | 'infrastructure';
  status: 'connected' | 'armed' | 'degraded' | 'error' | 'disabled' | 'deferred';
  connectedAccount: string;
  purpose: string;
  syncDirection: string;
  lastActivityAt: number | null;
  lastError: string | null;
  historicalCoverage: string;
  grantedPermissions: string;
  credentialBindings: Array<{ name: string; bound: boolean }>;
  adminUrl: string | null;
  internalRoute: string | null;
  supportedActions: Array<{ id: string; label: string; kind: 'poll_zoho' | 'open_route' | 'open_external' }>;
}
