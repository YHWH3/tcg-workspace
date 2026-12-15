import { Hono } from 'hono';
import type { Context, Next } from 'hono';
import {
  canActorManageTargetRole,
  validatePasswordPolicy,
  type AdminEffectiveAccess,
  type AdminGroupDto,
  type AdminIntegrationDto,
  type AdminUserSummary,
  type AuthPolicyDto,
  type WorkspaceCanonicalRole,
} from '../shared/adminCenter';
import {
  CRM_CAPABILITIES,
  CRM_CAPABILITY_LABELS,
  isCrmCapability,
  type CrmCapability,
} from '../shared/crm/capabilities';
import { OWNER_PROTECTED_ERROR } from '../shared/crm/contracts';
import {
  inviteCode,
  loadAuthPolicy,
  MAX_USERS,
  requireAuth,
  type AuthUser,
  type Env,
} from './auth';
import { hashPassword, newSalt, verifyPassword } from './password';
import { revokeAllGrants } from './ratelimit';
import { pokeLive } from './sync';
import { generateTemporaryPassword } from './totp';
import { readSecretBinding } from './crm/adapters/types';
import { websiteAuthority, websiteIntakeHealth } from './websiteAuthority';
import { merchantWebhookConfigured } from './crm/merchantWebhooks';
import { extBookingsEnabled } from './crm/externalBookings';
import { isZohoProductionEnabled } from './crm/adapters/zohoMail';
import { ingestConfigured } from './websiteIngest';
import { googleKey } from './googleAccess';

type AdminCtx = Context<{
  Bindings: Env;
  Variables: { user: AuthUser; actorRole: 'owner' | 'admin' };
}>;

const USERNAME_RE = /^[a-z0-9_.-]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USER_COLORS = ['#e5484d', '#e93d82', '#8e4ec6', '#6e56cf', '#0091ff', '#12a594', '#30a46c', '#e5a000'];

export const adminCenterApi = new Hono<{
  Bindings: Env;
  Variables: { user: AuthUser; actorRole: 'owner' | 'admin' };
}>();

adminCenterApi.use('*', requireAuth);
adminCenterApi.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  await next();
});

/** Live server-side Admin Center authority gate (never trusts client state). */
adminCenterApi.use('*', async (c: AdminCtx, next: Next) => {
  const user = c.get('user');
  const row = await c.env.DB
    .prepare(
      `SELECT COALESCE(workspace_role, role) AS canonical_role
       FROM users
       WHERE id = ? AND disabled_at IS NULL AND deleted_at IS NULL`,
    )
    .bind(user.id)
    .first<{ canonical_role: string }>();
  if (!row || (row.canonical_role !== 'owner' && row.canonical_role !== 'admin')) {
    return c.json({ error: 'forbidden' }, 403);
  }
  c.set('actorRole', row.canonical_role);
  await next();
});

function adminFence(db: D1Database, user: AuthUser, ownerOnly = false): D1PreparedStatement {
  const roleCond = ownerOnly
    ? `COALESCE(u.workspace_role, u.role) = 'owner'`
    : `COALESCE(u.workspace_role, u.role) IN ('owner', 'admin')`;
  return db
    .prepare(
      `SELECT CASE WHEN EXISTS(
         SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.user_id = ? AND s.expires_at > ?
           AND u.disabled_at IS NULL AND u.deleted_at IS NULL AND ${roleCond}
       ) THEN 1 ELSE json_extract('{', '$') END`,
    )
    .bind(user.tokenHash, user.id, Date.now());
}

async function hasRecentReauth(db: D1Database, user: AuthUser): Promise<{ valid: boolean; expiresAt: number | null }> {
  const now = Date.now();
  const row = await db
    .prepare(`SELECT expires_at FROM admin_reauth WHERE token_hash = ? AND user_id = ? AND expires_at > ?`)
    .bind(user.tokenHash, user.id, now)
    .first<{ expires_at: number }>();
  return { valid: Boolean(row), expiresAt: row?.expires_at ?? null };
}

async function requireReauth(c: AdminCtx): Promise<Response | null> {
  const check = await hasRecentReauth(c.env.DB, c.get('user'));
  if (!check.valid) {
    return c.json(
      {
        error: 'reauth_required',
        message: 'Confirm your administrator password before performing this sensitive action.',
      },
      403,
    );
  }
  return null;
}

function auditStmt(
  db: D1Database,
  actorId: string,
  action: string,
  targetUserId: string | null,
  beforeObj: Record<string, unknown>,
  afterObj: Record<string, unknown>,
  now = Date.now(),
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO access_audit (id, actor_id, space_id, target_user_id, action, before_json, after_json, generation, created_at)
       SELECT ?, ?, 'space-core', ?, ?, ?, ?, generation, ? FROM access_state WHERE id = 1`,
    )
    .bind(crypto.randomUUID(), actorId, targetUserId, action, JSON.stringify(beforeObj), JSON.stringify(afterObj), now);
}

async function runFencedBatch(db: D1Database, stmts: D1PreparedStatement[]): Promise<boolean> {
  try {
    await db.batch(stmts);
    return true;
  } catch (err) {
    if (/malformed JSON/i.test(String(err))) return false;
    throw err;
  }
}

interface RawUserRow {
  id: string;
  username: string;
  name: string;
  email: string | null;
  color: string;
  role: 'admin' | 'member';
  workspace_role: WorkspaceCanonicalRole;
  disabled_at: number | null;
  deleted_at: number | null;
  must_change_password: number;
  temp_password_expires_at: number | null;
  password_changed_at: number | null;
  last_login_at: number | null;
  created_at: number;
  mfa_enabled: number | null;
  active_sessions: number;
  crm_caps_count: number;
  groups_count: number;
}

function mapUserSummary(r: RawUserRow): AdminUserSummary {
  const status: AdminUserSummary['status'] = r.deleted_at !== null
    ? 'removed'
    : r.disabled_at !== null
      ? 'suspended'
      : 'active';
  return {
    id: r.id,
    username: r.username,
    name: r.name,
    email: r.email ?? null,
    color: r.color,
    role: r.role,
    workspaceRole: r.workspace_role,
    status,
    disabledAt: r.disabled_at,
    deletedAt: r.deleted_at,
    mustChangePassword: r.must_change_password === 1,
    tempPasswordExpiresAt: r.temp_password_expires_at,
    passwordChangedAt: r.password_changed_at,
    lastLoginAt: r.last_login_at,
    mfaEnabled: Boolean(r.mfa_enabled),
    createdAt: r.created_at,
    activeSessions: Number(r.active_sessions ?? 0),
    crmCapabilitiesCount:
      r.workspace_role === 'owner' ? CRM_CAPABILITIES.length : Number(r.crm_caps_count ?? 0),
    groupsCount: Number(r.groups_count ?? 0),
  };
}

const USER_SUMMARY_SELECT = `
  SELECT u.id, u.username, u.name, u.email, u.color, u.role,
         COALESCE(u.workspace_role, u.role) AS workspace_role,
         u.disabled_at, u.deleted_at,
         COALESCE(u.must_change_password, 0) AS must_change_password,
         u.temp_password_expires_at, u.password_changed_at, u.last_login_at, u.created_at,
         (SELECT enabled_at IS NOT NULL FROM user_mfa m WHERE m.user_id = u.id) AS mfa_enabled,
         (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS active_sessions,
         (SELECT COUNT(*) FROM crm_capability_grants g WHERE g.user_id = u.id) AS crm_caps_count,
         (SELECT COUNT(*) FROM admin_group_members gm WHERE gm.user_id = u.id) AS groups_count
  FROM users u
`;

async function listUserOAuthGrants(env: Env, userId: string): Promise<Array<{ id: string; clientName: string; createdAt: number; spaces: string[] }>> {
  const out: Array<{ id: string; clientName: string; createdAt: number; spaces: string[] }> = [];
  try {
    const listed = await env.OAUTH_PROVIDER.listUserGrants(userId);
    const items = listed?.items ?? [];
    const connRows = await env.DB
      .prepare(`SELECT grant_id, spaces_json FROM ai_connections WHERE user_id = ? AND revoked_at IS NULL`)
      .bind(userId)
      .all<{ grant_id: string; spaces_json: string }>();
    const spaceMap = new Map<string, string[]>();
    for (const r of connRows.results) {
      try {
        const arr = JSON.parse(r.spaces_json);
        if (Array.isArray(arr)) spaceMap.set(r.grant_id, arr.filter((x): x is string => typeof x === 'string'));
      } catch {
        /* ignore */
      }
    }
    for (const item of items) {
      const props = (item as unknown as { props?: { clientName?: string } }).props;
      out.push({
        id: item.id,
        clientName: props?.clientName || item.clientId || 'OAuth Client',
        createdAt: item.createdAt ? item.createdAt * 1000 : Date.now(),
        spaces: spaceMap.get(item.id) ?? ['space-core'],
      });
    }
  } catch {
    /* OAUTH_PROVIDER may be absent in isolated unit tests */
  }
  return out;
}

/* ---------- 1. Re-authentication for sensitive administrative actions ---------- */

adminCenterApi.get('/reauth-status', async (c) => {
  const status = await hasRecentReauth(c.env.DB, c.get('user'));
  return c.json({ ...status, actorRole: c.get('actorRole') });
});

adminCenterApi.post('/reauth', async (c) => {
  const body = await c.req.json<{ password?: string }>().catch(() => null);
  if (!body?.password) return c.json({ error: 'Password is required' }, 400);
  const user = c.get('user');
  const row = await c.env.DB
    .prepare(`SELECT password_hash, salt FROM users WHERE id = ? AND disabled_at IS NULL AND deleted_at IS NULL`)
    .bind(user.id)
    .first<{ password_hash: string; salt: string }>();
  if (!row || !(await verifyPassword(body.password, row.salt, row.password_hash))) {
    return c.json({ error: 'Incorrect administrator password' }, 403);
  }
  const policy = await loadAuthPolicy(c.env.DB);
  const now = Date.now();
  const expiresAt = now + policy.reauthWindowMinutes * 60_000;
  await c.env.DB.batch([
    c.env.DB
      .prepare(
        `INSERT INTO admin_reauth (token_hash, user_id, verified_at, expires_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(token_hash) DO UPDATE SET verified_at = excluded.verified_at, expires_at = excluded.expires_at`,
      )
      .bind(user.tokenHash, user.id, now, expiresAt),
    auditStmt(c.env.DB, user.id, 'admin.reauth', user.id, {}, { windowMinutes: policy.reauthWindowMinutes }, now),
  ]);
  return c.json({ ok: true, valid: true, expiresAt });
});

/* ---------- 2. Administration Dashboard Overview ---------- */

adminCenterApi.get('/overview', async (c) => {
  const now = Date.now();
  const [
    userCounts,
    invitesCount,
    sessionsCount,
    zohoAccount,
    rebirthSource,
    quarantineCount,
    webhookState,
    recordsStats,
    recentAudit,
    groupsCount,
  ] = await Promise.all([
    c.env.DB
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN disabled_at IS NULL AND deleted_at IS NULL THEN 1 ELSE 0 END) AS active,
           SUM(CASE WHEN disabled_at IS NOT NULL AND deleted_at IS NULL THEN 1 ELSE 0 END) AS suspended,
           SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END) AS removed,
           SUM(CASE WHEN disabled_at IS NULL AND deleted_at IS NULL AND COALESCE(workspace_role, role) = 'owner' THEN 1 ELSE 0 END) AS owners,
           SUM(CASE WHEN disabled_at IS NULL AND deleted_at IS NULL AND COALESCE(workspace_role, role) IN ('owner','admin') THEN 1 ELSE 0 END) AS admins,
           SUM(CASE WHEN disabled_at IS NULL AND deleted_at IS NULL AND COALESCE(must_change_password, 0) = 1 THEN 1 ELSE 0 END) AS pending_password_changes
         FROM users`,
      )
      .first<Record<string, number>>(),
    c.env.DB
      .prepare(`SELECT COUNT(*) AS n FROM invites WHERE used_by IS NULL`)
      .first<{ n: number }>(),
    c.env.DB
      .prepare(`SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?`)
      .bind(now)
      .first<{ n: number }>(),
    c.env.DB
      .prepare(`SELECT id, health_state, last_poll_at, last_error FROM crm_channel_accounts WHERE provider = 'email_zoho' LIMIT 1`)
      .first<{ id: string; health_state: string; last_poll_at: number | null; last_error: string | null }>()
      .catch(() => null),
    c.env.DB
      .prepare(`SELECT state, last_received_at, last_applied_at, last_outcome FROM crm_ext_sources WHERE source_system = 'rebirth-booking' AND environment = 'live' LIMIT 1`)
      .first<{ state: string; last_received_at: number | null; last_applied_at: number | null; last_outcome: string | null }>()
      .catch(() => null),
    c.env.DB
      .prepare(`SELECT COUNT(*) AS n FROM crm_ext_quarantine`)
      .first<{ n: number }>()
      .catch(() => ({ n: 0 })),
    c.env.DB
      .prepare(`SELECT enabled_since, last_received_at, applied_count, conflict_count FROM crm_merchant_webhook_state WHERE mode = 'live' LIMIT 1`)
      .first<{ enabled_since: number | null; last_received_at: number | null; applied_count: number; conflict_count: number }>()
      .catch(() => null),
    c.env.DB
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM records) AS records_total,
           (SELECT COUNT(*) FROM crm_conversations) AS conversations_total,
           (SELECT COUNT(*) FROM crm_messages) AS messages_total,
           (SELECT COALESCE(SUM(size), 0) FROM file_blobs) AS file_bytes`,
      )
      .first<{ records_total: number; conversations_total: number; messages_total: number; file_bytes: number }>()
      .catch(() => ({ records_total: 0, conversations_total: 0, messages_total: 0, file_bytes: 0 })),
    c.env.DB
      .prepare(
        `SELECT a.id, a.action, a.actor_id, u.username AS actor_username, a.target_user_id, a.after_json, a.created_at
         FROM access_audit a
         LEFT JOIN users u ON u.id = a.actor_id
         ORDER BY a.created_at DESC
         LIMIT 12`,
      )
      .all<{ id: string; action: string; actor_id: string; actor_username: string | null; target_user_id: string | null; after_json: string; created_at: number }>(),
    c.env.DB
      .prepare(`SELECT COUNT(*) AS n FROM admin_groups`)
      .first<{ n: number }>()
      .catch(() => ({ n: 0 })),
  ]);

  const userRows = await c.env.DB
    .prepare(`SELECT id FROM users WHERE deleted_at IS NULL`)
    .all<{ id: string }>();
  let totalOAuthGrants = 0;
  for (const ur of userRows.results) {
    totalOAuthGrants += (await listUserOAuthGrants(c.env, ur.id)).length;
  }

  const integrationFailures: string[] = [];
  if (zohoAccount && (zohoAccount.health_state === 'error' || zohoAccount.health_state === 'degraded')) {
    integrationFailures.push(`Zoho Mail India: ${zohoAccount.last_error || zohoAccount.health_state}`);
  }
  if ((quarantineCount?.n ?? 0) > 0) {
    integrationFailures.push(`Rebirth quarantine: ${quarantineCount!.n} unresolved item(s)`);
  }
  if ((webhookState?.conflict_count ?? 0) > 0) {
    integrationFailures.push(`Razorpay webhook conflicts: ${webhookState!.conflict_count} flagged`);
  }

  const pendingActions: Array<{ id: string; severity: 'info' | 'warn'; title: string; route: string }> = [];
  if ((userCounts?.pending_password_changes ?? 0) > 0) {
    pendingActions.push({
      id: 'pending_pw',
      severity: 'warn',
      title: `${userCounts!.pending_password_changes} user(s) must change temporary password at next sign-in`,
      route: '/admin/users',
    });
  }
  if ((invitesCount?.n ?? 0) > 0) {
    pendingActions.push({
      id: 'pending_invites',
      severity: 'info',
      title: `${invitesCount!.n} unused workspace invite code(s) active`,
      route: '/admin/users',
    });
  }
  if (webhookState && webhookState.applied_count === 0) {
    pendingActions.push({
      id: 'rz_first_event',
      severity: 'info',
      title: 'Razorpay Live observation webhook armed; awaiting first genuine live event',
      route: '/admin/integrations',
    });
  }

  return c.json({
    actorRole: c.get('actorRole'),
    seatsTotal: MAX_USERS,
    users: {
      total: Number(userCounts?.total ?? 0),
      active: Number(userCounts?.active ?? 0),
      suspended: Number(userCounts?.suspended ?? 0),
      removed: Number(userCounts?.removed ?? 0),
      owners: Number(userCounts?.owners ?? 0),
      admins: Number(userCounts?.admins ?? 0),
      pendingPasswordChanges: Number(userCounts?.pending_password_changes ?? 0),
    },
    pendingInvites: Number(invitesCount?.n ?? 0),
    activeSessions: Number(sessionsCount?.n ?? 0),
    connectedApps: totalOAuthGrants,
    groupsCount: Number(groupsCount?.n ?? 0),
    integrationFailures,
    syncHealth: {
      zoho: zohoAccount
        ? { state: zohoAccount.health_state, lastPollAt: zohoAccount.last_poll_at, lastError: zohoAccount.last_error }
        : { state: 'not_configured', lastPollAt: null, lastError: null },
      rebirth: rebirthSource
        ? { state: rebirthSource.state, lastReceivedAt: rebirthSource.last_received_at, quarantine: Number(quarantineCount?.n ?? 0) }
        : { state: 'inactive', lastReceivedAt: null, quarantine: 0 },
      razorpayWebhook: webhookState
        ? { configured: Boolean(c.env.CRM_MERCHANT_WEBHOOK_SECRET), appliedCount: webhookState.applied_count, conflictCount: webhookState.conflict_count, enabledSince: webhookState.enabled_since }
        : { configured: Boolean(c.env.CRM_MERCHANT_WEBHOOK_SECRET), appliedCount: 0, conflictCount: 0, enabledSince: null },
    },
    storage: {
      recordsTotal: Number(recordsStats?.records_total ?? 0),
      conversationsTotal: Number(recordsStats?.conversations_total ?? 0),
      messagesTotal: Number(recordsStats?.messages_total ?? 0),
      fileBytes: Number(recordsStats?.file_bytes ?? 0),
      fileQuotaMb: Number(c.env.FILE_QUOTA_MB ?? 450),
    },
    pendingActions,
    recentAudit: recentAudit.results.map((r) => ({
      id: r.id,
      action: r.action,
      actorId: r.actor_id,
      actorUsername: r.actor_username ?? r.actor_id,
      targetUserId: r.target_user_id,
      detail: r.after_json,
      createdAt: r.created_at,
    })),
  });
});

/* ---------- 3. User Management ---------- */

/**
 * An account email is also its Google sign-in address, so one address may
 * belong to one account only (Gmail dots ignored, as Gmail does).
 */
async function emailInUse(db: D1Database, email: string, exceptId: string | null): Promise<boolean> {
  const { results } = await db
    .prepare(`SELECT id, email FROM users WHERE deleted_at IS NULL AND email IS NOT NULL`)
    .all<{ id: string; email: string }>();
  const key = googleKey(email);
  return results.some((r) => r.id !== exceptId && googleKey(r.email) === key);
}
const EMAIL_TAKEN = 'This email is already used by another person. Each Google account can sign in to one person only.';
/**
 * A removed account keeps its row (and history), but not its address: the
 * address is released in the same batch that gives it to someone, so a
 * teammate who was removed can be added back with the same Gmail.
 */
const releaseRemovedEmail = (db: D1Database, email: string) =>
  db.prepare(`UPDATE users SET email = NULL, email_verified_at = NULL WHERE deleted_at IS NOT NULL AND email = ? COLLATE NOCASE`).bind(email);


adminCenterApi.get('/users', async (c) => {
  const q = (c.req.query('q') ?? '').trim().toLowerCase();
  const roleFilter = (c.req.query('role') ?? '').trim().toLowerCase();
  const statusFilter = (c.req.query('status') ?? '').trim().toLowerCase();
  const now = Date.now();

  const { results } = await c.env.DB
    .prepare(`${USER_SUMMARY_SELECT} ORDER BY u.created_at ASC`)
    .bind(now)
    .all<RawUserRow>();

  let users = results.map(mapUserSummary);
  if (q) {
    users = users.filter(
      (u) =>
        u.username.toLowerCase().includes(q) ||
        u.name.toLowerCase().includes(q) ||
        (u.email ?? '').toLowerCase().includes(q),
    );
  }
  if (roleFilter && roleFilter !== 'all') {
    users = users.filter((u) => u.workspaceRole === roleFilter);
  }
  if (statusFilter && statusFilter !== 'all') {
    users = users.filter((u) => u.status === statusFilter);
  }
  return c.json({ users, seatsTotal: MAX_USERS });
});

adminCenterApi.post('/users', async (c) => {
  const body = await c.req
    .json<{
      username?: string;
      name?: string;
      email?: string | null;
      workspaceRole?: WorkspaceCanonicalRole;
      temporaryPassword?: string;
      requirePasswordChange?: boolean;
      tempPasswordTtlHours?: number;
      /** 'google': they sign in with Google only; no password is shown or required. */
      signIn?: 'google' | 'password';
    }>()
    .catch(() => null);
  if (!body) return c.json({ error: 'Invalid request body' }, 400);

  const username = (body.username ?? '').trim().toLowerCase();
  const name = (body.name ?? '').trim() || username;
  const emailRaw = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const email = emailRaw ? emailRaw : null;
  const targetRole: WorkspaceCanonicalRole = body.workspaceRole ?? 'member';

  if (!USERNAME_RE.test(username)) {
    return c.json({ error: 'Username must be 3–32 characters (a-z, 0-9, _, ., -)' }, 400);
  }
  if (name.length > 80) return c.json({ error: 'Display name must be 80 characters or fewer' }, 400);
  if (email && !EMAIL_RE.test(email)) return c.json({ error: 'Enter a valid email address' }, 400);
  const googleOnly = body.signIn === 'google';
  if (googleOnly && !email) return c.json({ error: 'Enter the Google email this person will sign in with' }, 400);
  if (email && (await emailInUse(c.env.DB, email, null))) return c.json({ error: EMAIL_TAKEN }, 409);
  if (!['owner', 'admin', 'member', 'guest'].includes(targetRole)) {
    return c.json({ error: 'Invalid workspace role' }, 400);
  }

  const actor = c.get('user');
  const actorRole = c.get('actorRole');
  if (!canActorManageTargetRole(actorRole, targetRole, targetRole)) {
    return c.json({ error: 'Only an existing owner can create another owner account' }, 403);
  }
  if (targetRole === 'owner' || targetRole === 'admin') {
    const blocked = await requireReauth(c);
    if (blocked) return blocked;
  }

  const activeCount = await c.env.DB
    .prepare(`SELECT COUNT(*) AS n FROM users WHERE disabled_at IS NULL AND deleted_at IS NULL`)
    .first<{ n: number }>();
  if ((activeCount?.n ?? 0) >= MAX_USERS) {
    return c.json({ error: `Workspace seat limit reached (${MAX_USERS} active accounts)` }, 409);
  }

  const existing = await c.env.DB
    .prepare(`SELECT id FROM users WHERE username = ?`)
    .bind(username)
    .first<{ id: string }>();
  if (existing) return c.json({ error: 'Username is already in use' }, 409);

  const policy = await loadAuthPolicy(c.env.DB);
  // Google-only accounts get a long random password nobody is told.
  const tempPassword = (googleOnly ? '' : body.temporaryPassword?.trim()) || generateTemporaryPassword(Math.max(googleOnly ? 40 : 16, policy.minPasswordLength));
  const pwCheck = validatePasswordPolicy(tempPassword, policy);
  if (!pwCheck.ok) return c.json({ error: pwCheck.error }, 400);

  const requireChange = !googleOnly && body.requirePasswordChange !== false;
  const ttlHours = Math.max(1, Math.min(168, Number(body.tempPasswordTtlHours ?? policy.tempPasswordTtlHours) || 24));
  const now = Date.now();
  const tempExpiresAt = requireChange ? now + ttlHours * 3600_000 : null;

  const id = crypto.randomUUID();
  const salt = newSalt();
  const hash = await hashPassword(tempPassword, Uint8Array.from(atob(salt), (ch) => ch.charCodeAt(0)));
  const legacyRole: 'admin' | 'member' = targetRole === 'owner' || targetRole === 'admin' ? 'admin' : 'member';
  const color = USER_COLORS[(activeCount?.n ?? 0) % USER_COLORS.length]!;

  // Note: Creating an admin NEVER auto-grants finance, restricted-data, or capability-management CRM capabilities!
  const spaceRole = targetRole === 'owner' ? 'owner' : targetRole === 'guest' ? 'viewer' : 'editor';
  const committed = await runFencedBatch(c.env.DB, [
    adminFence(c.env.DB, actor, targetRole === 'owner'),
    c.env.DB
      .prepare(
        `SELECT CASE WHEN (SELECT COUNT(*) FROM users WHERE disabled_at IS NULL AND deleted_at IS NULL) < ?
         THEN 1 ELSE json_extract('{', '$') END`,
      )
      .bind(MAX_USERS),
    ...(email ? [releaseRemovedEmail(c.env.DB, email)] : []),
    c.env.DB
      .prepare(
        `INSERT INTO users
           (id, username, name, email, password_hash, salt, role, workspace_role, color,
            must_change_password, temp_password_expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        username,
        name,
        email,
        hash,
        salt,
        legacyRole,
        targetRole,
        color,
        requireChange ? 1 : 0,
        tempExpiresAt,
        now,
      ),
    c.env.DB
      .prepare(
        `INSERT OR IGNORE INTO space_members (space_id, user_id, role, access, updated_at)
         VALUES ('space-core', ?, ?, 'allow', ?)`,
      )
      .bind(id, spaceRole, now),
    auditStmt(
      c.env.DB,
      actor.id,
      'admin.user_create',
      id,
      {},
      { username, workspaceRole: targetRole, requireChange, tempExpiresAt, signIn: googleOnly ? 'google' : 'password' },
      now,
    ),
  ]);

  if (!committed) return c.json({ error: 'Seat limit or administrator authority changed; refresh and retry' }, 409);

  const createdRow = await c.env.DB
    .prepare(`${USER_SUMMARY_SELECT} WHERE u.id = ?`)
    .bind(now, id)
    .first<RawUserRow>();
  pokeLive(c.env, c.executionCtx);

  return c.json(
    {
      ok: true,
      user: createdRow ? mapUserSummary(createdRow) : null,
      temporaryPassword: googleOnly ? null : tempPassword,
      tempPasswordExpiresAt: tempExpiresAt,
      mustChangePassword: requireChange,
    },
    201,
  );
});

adminCenterApi.patch('/users/:id', async (c) => {
  const targetId = c.req.param('id')!;
  const actor = c.get('user');
  const actorRole = c.get('actorRole');
  const body = await c.req
    .json<{ name?: string; email?: string | null; workspaceRole?: WorkspaceCanonicalRole }>()
    .catch(() => null);
  if (!body) return c.json({ error: 'Invalid request body' }, 400);

  const target = await c.env.DB
    .prepare(
      `SELECT id, username, name, email, COALESCE(workspace_role, role) AS workspace_role, disabled_at, deleted_at
       FROM users WHERE id = ?`,
    )
    .bind(targetId)
    .first<{
      id: string;
      username: string;
      name: string;
      email: string | null;
      workspace_role: WorkspaceCanonicalRole;
      disabled_at: number | null;
      deleted_at: number | null;
    }>();
  if (!target) return c.json({ error: 'User not found' }, 404);
  if (target.deleted_at !== null) return c.json({ error: 'Removed accounts cannot be edited' }, 409);

  const nextRole = body.workspaceRole;
  if (nextRole !== undefined) {
    if (!['owner', 'admin', 'member', 'guest'].includes(nextRole)) {
      return c.json({ error: 'Invalid workspace role' }, 400);
    }
    if (!canActorManageTargetRole(actorRole, target.workspace_role, nextRole)) {
      return c.json({ error: OWNER_PROTECTED_ERROR }, 403);
    }
    if (targetId === actor.id && nextRole !== target.workspace_role) {
      return c.json({ error: 'You cannot change your own role to prevent accidental lockout' }, 400);
    }
    const blocked = await requireReauth(c);
    if (blocked) return blocked;
  } else if (target.workspace_role === 'owner' && actorRole !== 'owner') {
    return c.json({ error: OWNER_PROTECTED_ERROR }, 403);
  }

  const nextName = typeof body.name === 'string' ? body.name.trim() : target.name;
  if (!nextName || nextName.length > 80) return c.json({ error: 'Display name must be 1–80 characters' }, 400);

  let nextEmail = target.email;
  if (body.email !== undefined) {
    const cleaned = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (cleaned && !EMAIL_RE.test(cleaned)) return c.json({ error: 'Invalid email address' }, 400);
    nextEmail = cleaned || null;
  }
  if ((nextEmail ?? '') !== (target.email ?? '')) {
    if (nextEmail && (await emailInUse(c.env.DB, nextEmail, targetId))) return c.json({ error: EMAIL_TAKEN }, 409);
    // The email is a sign-in identity: a new address can sign in as this
    // person, so it needs the same confirmation as a password reset.
    if (nextRole === undefined) {
      const blocked = await requireReauth(c);
      if (blocked) return blocked;
    }
  }

  const effectiveRole = nextRole ?? target.workspace_role;
  const legacyRole: 'admin' | 'member' = effectiveRole === 'owner' || effectiveRole === 'admin' ? 'admin' : 'member';
  const now = Date.now();
  const demotingOwner = target.workspace_role === 'owner' && effectiveRole !== 'owner';

  const stmts: D1PreparedStatement[] = [
    adminFence(c.env.DB, actor, target.workspace_role === 'owner' || effectiveRole === 'owner'),
  ];
  if (demotingOwner) {
    stmts.push(
      c.env.DB.prepare(
        `SELECT CASE WHEN (SELECT COUNT(*) FROM users WHERE disabled_at IS NULL AND deleted_at IS NULL AND COALESCE(workspace_role, role) = 'owner') > 1
         THEN 1 ELSE json_extract('{', '$') END`,
      ),
    );
  }
  if (nextEmail && nextEmail !== (target.email ?? '').toLowerCase()) stmts.push(releaseRemovedEmail(c.env.DB, nextEmail));
  stmts.push(
    c.env.DB
      .prepare(`UPDATE users SET name = ?, email = ?, role = ?, workspace_role = ? WHERE id = ? AND deleted_at IS NULL`)
      .bind(nextName, nextEmail, legacyRole, effectiveRole, targetId),
    auditStmt(
      c.env.DB,
      actor.id,
      'admin.user_update',
      targetId,
      { name: target.name, email: target.email, workspaceRole: target.workspace_role },
      { name: nextName, email: nextEmail, workspaceRole: effectiveRole },
      now,
    ),
  );

  const committed = await runFencedBatch(c.env.DB, stmts);
  if (!committed) return c.json({ error: 'Cannot demote the last active owner or authority changed' }, 409);

  const updated = await c.env.DB
    .prepare(`${USER_SUMMARY_SELECT} WHERE u.id = ?`)
    .bind(now, targetId)
    .first<RawUserRow>();
  pokeLive(c.env, c.executionCtx);
  return c.json({ ok: true, user: updated ? mapUserSummary(updated) : null });
});

adminCenterApi.post('/users/:id/reset-password', async (c) => {
  const blocked = await requireReauth(c);
  if (blocked) return blocked;

  const targetId = c.req.param('id')!;
  const actor = c.get('user');
  const actorRole = c.get('actorRole');
  const body: { requirePasswordChange?: boolean; tempPasswordTtlHours?: number } = await c.req
    .json<{ requirePasswordChange?: boolean; tempPasswordTtlHours?: number }>()
    .catch(() => ({}));

  const target = await c.env.DB
    .prepare(`SELECT id, username, COALESCE(workspace_role, role) AS workspace_role, deleted_at FROM users WHERE id = ?`)
    .bind(targetId)
    .first<{ id: string; username: string; workspace_role: WorkspaceCanonicalRole; deleted_at: number | null }>();
  if (!target || target.deleted_at !== null) return c.json({ error: 'User not found' }, 404);
  if (!canActorManageTargetRole(actorRole, target.workspace_role)) {
    return c.json({ error: OWNER_PROTECTED_ERROR }, 403);
  }

  const policy = await loadAuthPolicy(c.env.DB);
  const tempPassword = generateTemporaryPassword(Math.max(16, policy.minPasswordLength));
  const salt = newSalt();
  const hash = await hashPassword(tempPassword, Uint8Array.from(atob(salt), (ch) => ch.charCodeAt(0)));
  const requireChange = body.requirePasswordChange !== false;
  const ttlHours = Math.max(1, Math.min(168, Number(body.tempPasswordTtlHours ?? policy.tempPasswordTtlHours) || 24));
  const now = Date.now();
  const tempExpiresAt = requireChange ? now + ttlHours * 3600_000 : null;

  const stmts: D1PreparedStatement[] = [
    adminFence(c.env.DB, actor, target.workspace_role === 'owner'),
    c.env.DB
      .prepare(
        `UPDATE users
         SET password_hash = ?, salt = ?, must_change_password = ?, temp_password_expires_at = ?
         WHERE id = ? AND deleted_at IS NULL`,
      )
      .bind(hash, salt, requireChange ? 1 : 0, tempExpiresAt, targetId),
    // Revoke target's sessions (preserve actor's own current session if owner resets self)
    targetId === actor.id
      ? c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ? AND token_hash != ?`).bind(targetId, actor.tokenHash)
      : c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(targetId),
    auditStmt(
      c.env.DB,
      actor.id,
      'admin.password_reset',
      targetId,
      {},
      { username: target.username, mustChangePassword: requireChange, tempExpiresAt },
      now,
    ),
  ];

  const committed = await runFencedBatch(c.env.DB, stmts);
  if (!committed) return c.json({ error: 'Administrator authority changed; refresh and retry' }, 409);

  if (targetId !== actor.id) {
    try {
      await revokeAllGrants(c.env, targetId, true);
    } catch {
      /* best-effort grant cleanup */
    }
  }
  pokeLive(c.env, c.executionCtx);

  return c.json({
    ok: true,
    userId: targetId,
    username: target.username,
    temporaryPassword: tempPassword,
    tempPasswordExpiresAt: tempExpiresAt,
    mustChangePassword: requireChange,
  });
});

adminCenterApi.post('/users/:id/status', async (c) => {
  const targetId = c.req.param('id')!;
  const actor = c.get('user');
  const actorRole = c.get('actorRole');
  const body = await c.req.json<{ action?: 'suspend' | 'activate' }>().catch(() => null);
  if (!body || (body.action !== 'suspend' && body.action !== 'activate')) {
    return c.json({ error: 'Specify action: suspend or activate' }, 400);
  }

  const target = await c.env.DB
    .prepare(`SELECT id, username, COALESCE(workspace_role, role) AS workspace_role, disabled_at, deleted_at FROM users WHERE id = ?`)
    .bind(targetId)
    .first<{ id: string; username: string; workspace_role: WorkspaceCanonicalRole; disabled_at: number | null; deleted_at: number | null }>();
  if (!target || target.deleted_at !== null) return c.json({ error: 'User not found' }, 404);
  if (!canActorManageTargetRole(actorRole, target.workspace_role)) {
    return c.json({ error: OWNER_PROTECTED_ERROR }, 403);
  }
  if (body.action === 'suspend' && targetId === actor.id) {
    return c.json({ error: 'You cannot suspend your own account' }, 400);
  }

  const now = Date.now();
  if (body.action === 'suspend') {
    const stmts: D1PreparedStatement[] = [
      adminFence(c.env.DB, actor, target.workspace_role === 'owner'),
    ];
    if (target.workspace_role === 'owner') {
      stmts.push(
        c.env.DB.prepare(
          `SELECT CASE WHEN (SELECT COUNT(*) FROM users WHERE disabled_at IS NULL AND deleted_at IS NULL AND COALESCE(workspace_role, role) = 'owner') > 1
           THEN 1 ELSE json_extract('{', '$') END`,
        ),
      );
    }
    stmts.push(
      c.env.DB.prepare(`UPDATE users SET disabled_at = COALESCE(disabled_at, ?) WHERE id = ?`).bind(now, targetId),
      c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(targetId),
      c.env.DB.prepare(`UPDATE ai_connections SET revoked_at = ?, version = version + 1 WHERE user_id = ? AND revoked_at IS NULL`).bind(now, targetId),
      c.env.DB.prepare(`DELETE FROM crm_capability_grants WHERE user_id = ?`).bind(targetId),
      auditStmt(c.env.DB, actor.id, 'admin.user_suspend', targetId, { status: 'active' }, { status: 'suspended' }, now),
    );
    const committed = await runFencedBatch(c.env.DB, stmts);
    if (!committed) return c.json({ error: 'Cannot suspend the last active owner or authority changed' }, 409);
    try {
      await revokeAllGrants(c.env, targetId, true);
    } catch {
      /* ignore */
    }
  } else {
    const activeCount = await c.env.DB
      .prepare(`SELECT COUNT(*) AS n FROM users WHERE disabled_at IS NULL AND deleted_at IS NULL`)
      .first<{ n: number }>();
    if (target.disabled_at !== null && (activeCount?.n ?? 0) >= MAX_USERS) {
      return c.json({ error: `All ${MAX_USERS} active seats are occupied. Free a seat before activating.` }, 409);
    }
    const committed = await runFencedBatch(c.env.DB, [
      adminFence(c.env.DB, actor, target.workspace_role === 'owner'),
      c.env.DB.prepare(`UPDATE users SET disabled_at = NULL WHERE id = ? AND deleted_at IS NULL`).bind(targetId),
      auditStmt(c.env.DB, actor.id, 'admin.user_activate', targetId, { status: 'suspended' }, { status: 'active' }, now),
    ]);
    if (!committed) return c.json({ error: 'Authority or seat capacity changed' }, 409);
  }

  const updated = await c.env.DB
    .prepare(`${USER_SUMMARY_SELECT} WHERE u.id = ?`)
    .bind(now, targetId)
    .first<RawUserRow>();
  pokeLive(c.env, c.executionCtx);
  return c.json({ ok: true, user: updated ? mapUserSummary(updated) : null });
});

adminCenterApi.post('/users/:id/remove', async (c) => {
  const blocked = await requireReauth(c);
  if (blocked) return blocked;

  const targetId = c.req.param('id')!;
  const actor = c.get('user');
  const actorRole = c.get('actorRole');
  const body: { reassignToUserId?: string | null; reason?: string } = await c.req
    .json<{ reassignToUserId?: string | null; reason?: string }>()
    .catch(() => ({}));

  if (targetId === actor.id) return c.json({ error: 'You cannot remove your own account' }, 400);

  const target = await c.env.DB
    .prepare(`SELECT id, username, COALESCE(workspace_role, role) AS workspace_role, deleted_at FROM users WHERE id = ?`)
    .bind(targetId)
    .first<{ id: string; username: string; workspace_role: WorkspaceCanonicalRole; deleted_at: number | null }>();
  if (!target || target.deleted_at !== null) return c.json({ error: 'User not found' }, 404);
  if (!canActorManageTargetRole(actorRole, target.workspace_role)) {
    return c.json({ error: OWNER_PROTECTED_ERROR }, 403);
  }

  let reassignTo: string | null = null;
  if (body.reassignToUserId) {
    const dest = await c.env.DB
      .prepare(`SELECT id FROM users WHERE id = ? AND disabled_at IS NULL AND deleted_at IS NULL`)
      .bind(body.reassignToUserId)
      .first<{ id: string }>();
    if (!dest) return c.json({ error: 'Reassignment target must be an active user' }, 400);
    reassignTo = dest.id;
  }

  const now = Date.now();
  const stmts: D1PreparedStatement[] = [
    adminFence(c.env.DB, actor, target.workspace_role === 'owner'),
  ];
  if (target.workspace_role === 'owner') {
    stmts.push(
      c.env.DB.prepare(
        `SELECT CASE WHEN (SELECT COUNT(*) FROM users WHERE disabled_at IS NULL AND deleted_at IS NULL AND COALESCE(workspace_role, role) = 'owner') > 1
         THEN 1 ELSE json_extract('{', '$') END`,
      ),
    );
  }

  // Reassign CRM conversations & Rebirth coordination assignments when requested; preserve all records!
  if (reassignTo) {
    stmts.push(
      c.env.DB
        .prepare(`UPDATE crm_conversations SET assignee_id = ?, updated_at = ? WHERE assignee_id = ?`)
        .bind(reassignTo, now, targetId),
      c.env.DB
        .prepare(`UPDATE crm_ext_coordination SET assignee_id = ?, updated_by = ?, updated_at = ? WHERE assignee_id = ?`)
        .bind(reassignTo, actor.id, now, targetId),
    );
  } else {
    stmts.push(
      c.env.DB
        .prepare(`UPDATE crm_conversations SET assignee_id = NULL, updated_at = ? WHERE assignee_id = ?`)
        .bind(now, targetId),
      c.env.DB
        .prepare(`UPDATE crm_ext_coordination SET assignee_id = NULL, updated_by = ?, updated_at = ? WHERE assignee_id = ?`)
        .bind(actor.id, now, targetId),
    );
  }

  // Soft-remove user while preserving every Workspace & CRM record authored by them
  stmts.push(
    c.env.DB
      .prepare(`UPDATE users SET disabled_at = COALESCE(disabled_at, ?), deleted_at = ? WHERE id = ?`)
      .bind(now, now, targetId),
    c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(targetId),
    c.env.DB.prepare(`DELETE FROM admin_group_members WHERE user_id = ?`).bind(targetId),
    c.env.DB.prepare(`DELETE FROM crm_capability_grants WHERE user_id = ?`).bind(targetId),
    c.env.DB.prepare(`UPDATE ai_connections SET revoked_at = ?, version = version + 1 WHERE user_id = ? AND revoked_at IS NULL`).bind(now, targetId),
    auditStmt(
      c.env.DB,
      actor.id,
      'admin.user_remove',
      targetId,
      { username: target.username, workspaceRole: target.workspace_role },
      { removed: true, recordsPreserved: true, reassignedTo: reassignTo, reason: (body.reason ?? '').slice(0, 200) },
      now,
    ),
  );

  const committed = await runFencedBatch(c.env.DB, stmts);
  if (!committed) return c.json({ error: 'Cannot remove the last active owner or authority changed' }, 409);

  // Also reassign open Workspace tasks assigned to the departing user (preserving record history)
  let tasksReassigned = 0;
  const assignedTasks = await c.env.DB
    .prepare(
      `SELECT id, data, field_ts FROM records
       WHERE collection = 'tasks'
         AND json_extract(data, '$.assigneeId') = ?
         AND COALESCE(json_extract(data, '$.deleted'), 0) != 1
       LIMIT 100`,
    )
    .bind(targetId)
    .all<{ id: string; data: string; field_ts: string }>();
  if (assignedTasks.results.length > 0) {
    const taskStmts: D1PreparedStatement[] = [];
    for (const row of assignedTasks.results) {
      try {
        const data = JSON.parse(row.data) as Record<string, unknown>;
        const fts = JSON.parse(row.field_ts) as Record<string, number>;
        data.assigneeId = reassignTo;
        data.updatedAt = now;
        fts.assigneeId = now;
        fts.updatedAt = now;
        taskStmts.push(
          c.env.DB
            .prepare(`UPDATE records SET data = ?, field_ts = ?, seq = seq + 1, updated_by = ?, updated_at = ? WHERE id = ?`)
            .bind(JSON.stringify(data), JSON.stringify(fts), actor.id, now, row.id),
        );
        tasksReassigned += 1;
      } catch {
        /* ignore malformed row */
      }
    }
    if (taskStmts.length) await c.env.DB.batch(taskStmts);
  }

  try {
    await revokeAllGrants(c.env, targetId, true);
  } catch {
    /* ignore */
  }
  pokeLive(c.env, c.executionCtx);
  return c.json({ ok: true, removed: true, recordsPreserved: true, reassignedTo: reassignTo, tasksReassigned });
});

/* ---------- 4. Effective Permissions & CRM Capabilities ---------- */

adminCenterApi.get('/users/:id/effective-access', async (c) => {
  const targetId = c.req.param('id')!;
  const now = Date.now();
  const row = await c.env.DB
    .prepare(`${USER_SUMMARY_SELECT} WHERE u.id = ?`)
    .bind(now, targetId)
    .first<RawUserRow>();
  if (!row) return c.json({ error: 'User not found' }, 404);
  const user = mapUserSummary(row);

  const [accessState, spacesRows, groupsRows, grantsRows, sessionsRows, auditRows, oauthGrants] = await Promise.all([
    c.env.DB.prepare(`SELECT enabled FROM access_state WHERE id = 1`).first<{ enabled: number }>(),
    c.env.DB
      .prepare(
        `SELECT s.id AS space_id, s.name AS space_name,
                COALESCE(m.role, CASE WHEN ? = 'owner' THEN 'owner' ELSE 'member' END) AS role,
                COALESCE(m.access, CASE WHEN s.default_access = 'members' THEN 'default' ELSE 'none' END) AS access
         FROM spaces s
         LEFT JOIN space_members m ON m.space_id = s.id AND m.user_id = ?
         ORDER BY s.id`,
      )
      .bind(user.workspaceRole, targetId)
      .all<{ space_id: string; space_name: string; role: string; access: string }>(),
    c.env.DB
      .prepare(
        `SELECT g.id, g.name, g.kind, gm.role, g.programme_slug
         FROM admin_group_members gm
         JOIN admin_groups g ON g.id = gm.group_id
         WHERE gm.user_id = ?
         ORDER BY g.name`,
      )
      .bind(targetId)
      .all<{ id: string; name: string; kind: string; role: string; programme_slug: string | null }>(),
    c.env.DB
      .prepare(`SELECT capability, scope, granted_by, granted_at FROM crm_capability_grants WHERE user_id = ?`)
      .bind(targetId)
      .all<{ capability: string; scope: string; granted_by: string; granted_at: number }>(),
    c.env.DB
      .prepare(`SELECT id, device_label, created_at, COALESCE(last_seen_at, created_at) AS last_seen_at, expires_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 25`)
      .bind(targetId, now)
      .all<{ id: string; device_label: string; created_at: number; last_seen_at: number; expires_at: number }>(),
    c.env.DB
      .prepare(`SELECT id, action, actor_id, after_json, created_at FROM access_audit WHERE target_user_id = ? OR actor_id = ? ORDER BY created_at DESC LIMIT 15`)
      .bind(targetId, targetId)
      .all<{ id: string; action: string; actor_id: string; after_json: string; created_at: number }>(),
    listUserOAuthGrants(c.env, targetId),
  ]);

  const grantMap = new Map(grantsRows.results.map((g) => [g.capability, g]));
  const isOwner = user.workspaceRole === 'owner' && user.status === 'active';
  const capabilities = CRM_CAPABILITIES.map((cap) => {
    const meta = CRM_CAPABILITY_LABELS[cap];
    const g = grantMap.get(cap);
    return {
      capability: cap,
      label: meta.label,
      description: meta.description,
      sensitive: meta.sensitive,
      held: isOwner || Boolean(g),
      implicitOwner: isOwner && !g,
      scope: isOwner ? '*' : (g?.scope ?? null),
      grantedBy: g?.granted_by ?? null,
      grantedAt: g?.granted_at ?? null,
    };
  });

  const payload: AdminEffectiveAccess = {
    user,
    spacesEnabled: Boolean(accessState?.enabled),
    spaces: spacesRows.results.map((s) => ({
      spaceId: s.space_id,
      spaceName: s.space_name,
      role: s.role,
      access: s.access,
    })),
    groups: groupsRows.results.map((g) => ({
      id: g.id,
      name: g.name,
      kind: g.kind,
      role: g.role,
      programmeSlug: g.programme_slug,
    })),
    capabilities,
    sessions: sessionsRows.results.map((s) => ({
      id: s.id,
      device: s.device_label,
      createdAt: s.created_at,
      lastSeenAt: s.last_seen_at,
      expiresAt: s.expires_at,
    })),
    oauthGrants,
    recentAudit: auditRows.results.map((a) => ({
      id: a.id,
      action: a.action,
      actorId: a.actor_id,
      createdAt: a.created_at,
      detail: a.after_json,
    })),
  };
  return c.json(payload);
});

adminCenterApi.post('/users/:id/capabilities', async (c) => {
  const targetId = c.req.param('id')!;
  const actor = c.get('user');
  const actorRole = c.get('actorRole');
  const body = await c.req
    .json<{ capability?: string; scope?: string; reason?: string }>()
    .catch(() => null);
  if (!body?.capability || !isCrmCapability(body.capability)) {
    return c.json({ error: 'Invalid CRM capability' }, 400);
  }
  const cap: CrmCapability = body.capability;
  const scope = (body.scope ?? '*').trim() || '*';
  const meta = CRM_CAPABILITY_LABELS[cap];

  // Server-side non-escalation checks
  if (cap === 'crm.capabilities.manage' && actorRole !== 'owner') {
    return c.json({ error: 'Only an owner can grant crm.capabilities.manage' }, 403);
  }
  if (actorRole !== 'owner') {
    const holdsMgr = await c.env.DB
      .prepare(`SELECT 1 FROM crm_capability_grants WHERE user_id = ? AND capability = 'crm.capabilities.manage'`)
      .bind(actor.id)
      .first();
    if (!holdsMgr) {
      return c.json({ error: 'Requires owner role or explicit crm.capabilities.manage capability' }, 403);
    }
  }
  if (meta.sensitive) {
    const blocked = await requireReauth(c);
    if (blocked) return blocked;
  }

  const target = await c.env.DB
    .prepare(`SELECT id, COALESCE(workspace_role, role) AS workspace_role, disabled_at, deleted_at FROM users WHERE id = ?`)
    .bind(targetId)
    .first<{ id: string; workspace_role: WorkspaceCanonicalRole; disabled_at: number | null; deleted_at: number | null }>();
  if (!target || target.deleted_at !== null || target.disabled_at !== null) {
    return c.json({ error: 'Target user must be an active account' }, 404);
  }
  if (target.workspace_role === 'owner') {
    return c.json({ error: 'Owner already holds all capabilities implicitly' }, 400);
  }
  if (cap === 'crm.capabilities.manage' && target.workspace_role !== 'admin') {
    return c.json({ error: 'crm.capabilities.manage can only be granted to administrators' }, 400);
  }

  const now = Date.now();
  const committed = await runFencedBatch(c.env.DB, [
    adminFence(c.env.DB, actor, cap === 'crm.capabilities.manage'),
    c.env.DB
      .prepare(
        `INSERT INTO crm_capability_grants (user_id, capability, scope, granted_by, granted_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, capability, scope) DO UPDATE SET granted_by = excluded.granted_by, granted_at = excluded.granted_at`,
      )
      .bind(targetId, cap, scope, actor.id, now),
    c.env.DB
      .prepare(
        `INSERT INTO crm_capability_audit (id, actor_id, target_user_id, action, capability, scope, before_json, after_json, reason, request_id, created_at)
         VALUES (?, ?, ?, 'grant', ?, ?, '{"held":false}', '{"held":true}', ?, ?, ?)`,
      )
      .bind(crypto.randomUUID(), actor.id, targetId, cap, scope, (body.reason ?? 'admin_center_grant').slice(0, 200), `ac_grant_${crypto.randomUUID()}`, now),
    auditStmt(c.env.DB, actor.id, 'crm.capability_grant', targetId, { capability: cap, held: false }, { capability: cap, scope, held: true }, now),
  ]);
  if (!committed) return c.json({ error: 'Administrator authority changed' }, 409);
  pokeLive(c.env, c.executionCtx);
  return c.json({ ok: true, capability: cap, scope });
});

adminCenterApi.delete('/users/:id/capabilities', async (c) => {
  const targetId = c.req.param('id')!;
  const actor = c.get('user');
  const actorRole = c.get('actorRole');
  const capParam = c.req.query('capability') ?? '';
  const scope = (c.req.query('scope') ?? '*').trim() || '*';
  if (!isCrmCapability(capParam)) return c.json({ error: 'Invalid CRM capability' }, 400);

  if (capParam === 'crm.capabilities.manage' && actorRole !== 'owner') {
    return c.json({ error: 'Only an owner can revoke crm.capabilities.manage' }, 403);
  }
  if (actorRole !== 'owner') {
    const holdsMgr = await c.env.DB
      .prepare(`SELECT 1 FROM crm_capability_grants WHERE user_id = ? AND capability = 'crm.capabilities.manage'`)
      .bind(actor.id)
      .first();
    if (!holdsMgr) return c.json({ error: 'Requires owner role or crm.capabilities.manage' }, 403);
  }

  const now = Date.now();
  const committed = await runFencedBatch(c.env.DB, [
    adminFence(c.env.DB, actor, capParam === 'crm.capabilities.manage'),
    c.env.DB
      .prepare(`DELETE FROM crm_capability_grants WHERE user_id = ? AND capability = ? AND scope = ?`)
      .bind(targetId, capParam, scope),
    c.env.DB
      .prepare(
        `INSERT INTO crm_capability_audit (id, actor_id, target_user_id, action, capability, scope, before_json, after_json, reason, request_id, created_at)
         VALUES (?, ?, ?, 'revoke', ?, ?, '{"held":true}', '{"held":false}', 'admin_center_revoke', ?, ?)`,
      )
      .bind(crypto.randomUUID(), actor.id, targetId, capParam, scope, `ac_revoke_${crypto.randomUUID()}`, now),
    auditStmt(c.env.DB, actor.id, 'crm.capability_revoke', targetId, { capability: capParam, held: true }, { capability: capParam, scope, held: false }, now),
  ]);
  if (!committed) return c.json({ error: 'Administrator authority changed' }, 409);
  pokeLive(c.env, c.executionCtx);
  return c.json({ ok: true });
});

adminCenterApi.get('/roles', async (c) => {
  const [roleCounts, capCounts] = await Promise.all([
    c.env.DB
      .prepare(
        `SELECT COALESCE(workspace_role, role) AS role, COUNT(*) AS cnt
         FROM users WHERE disabled_at IS NULL AND deleted_at IS NULL
         GROUP BY COALESCE(workspace_role, role)`,
      )
      .all<{ role: string; cnt: number }>(),
    c.env.DB
      .prepare(`SELECT capability, COUNT(*) AS cnt FROM crm_capability_grants GROUP BY capability`)
      .all<{ capability: string; cnt: number }>(),
  ]);
  const rMap = new Map(roleCounts.results.map((r) => [r.role, Number(r.cnt)]));
  const cMap = new Map(capCounts.results.map((r) => [r.capability, Number(r.cnt)]));
  const ownerCount = rMap.get('owner') ?? 0;

  return c.json({
    roles: [
      {
        id: 'owner',
        name: 'Owner',
        description: 'Full Workspace, CRM, Admin Center, capability delegation, finance, and recovery authority. Cannot be removed while last active owner.',
        holders: ownerCount,
        canAccessAdminCenter: true,
        implicitFinance: true,
      },
      {
        id: 'admin',
        name: 'Administrator',
        description: 'Manages users, invitations, groups, sessions, and non-owner workspace settings. Does NOT implicitly receive finance, restricted notes, or capability-management rights.',
        holders: rMap.get('admin') ?? 0,
        canAccessAdminCenter: true,
        implicitFinance: false,
      },
      {
        id: 'member',
        name: 'Member',
        description: 'Standard collaborator in authorised Workspace spaces and explicitly granted CRM capabilities.',
        holders: rMap.get('member') ?? 0,
        canAccessAdminCenter: false,
        implicitFinance: false,
      },
      {
        id: 'guest',
        name: 'Guest',
        description: 'Scoped external collaborator restricted to explicitly invited spaces; no directory or admin access.',
        holders: rMap.get('guest') ?? 0,
        canAccessAdminCenter: false,
        implicitFinance: false,
      },
    ],
    capabilities: CRM_CAPABILITIES.map((cap) => ({
      capability: cap,
      ...CRM_CAPABILITY_LABELS[cap],
      explicitHolders: cMap.get(cap) ?? 0,
      totalEffectiveHolders: ownerCount + (cMap.get(cap) ?? 0),
    })),
  });
});

/* ---------- 5. Groups and Teams ---------- */

adminCenterApi.get('/groups', async (c) => {
  const [groupsRes, membersRes] = await Promise.all([
    c.env.DB
      .prepare(`SELECT id, name, description, kind, programme_slug, created_at, updated_at FROM admin_groups ORDER BY name ASC`)
      .all<{ id: string; name: string; description: string; kind: 'team' | 'programme' | 'governance'; programme_slug: string | null; created_at: number; updated_at: number }>(),
    c.env.DB
      .prepare(
        `SELECT gm.group_id, gm.user_id, gm.role, gm.added_at, u.username, u.name
         FROM admin_group_members gm
         JOIN users u ON u.id = gm.user_id
         WHERE u.deleted_at IS NULL
         ORDER BY u.name ASC`,
      )
      .all<{ group_id: string; user_id: string; role: 'lead' | 'member'; added_at: number; username: string; name: string }>(),
  ]);
  const byGroup = new Map<string, AdminGroupDto['members']>();
  for (const m of membersRes.results) {
    const arr = byGroup.get(m.group_id) ?? [];
    arr.push({ userId: m.user_id, username: m.username, name: m.name, role: m.role, addedAt: m.added_at });
    byGroup.set(m.group_id, arr);
  }
  const groups: AdminGroupDto[] = groupsRes.results.map((g) => ({
    id: g.id,
    name: g.name,
    description: g.description,
    kind: g.kind,
    programmeSlug: g.programme_slug,
    createdAt: g.created_at,
    updatedAt: g.updated_at,
    members: byGroup.get(g.id) ?? [],
  }));
  return c.json({ groups });
});

adminCenterApi.post('/groups', async (c) => {
  const body = await c.req
    .json<{ name?: string; description?: string; kind?: 'team' | 'programme' | 'governance'; programmeSlug?: string | null }>()
    .catch(() => null);
  const name = (body?.name ?? '').trim();
  if (!name || name.length > 80) return c.json({ error: 'Group name must be 1–80 characters' }, 400);
  const kind = body?.kind && ['team', 'programme', 'governance'].includes(body.kind) ? body.kind : 'team';
  const description = (body?.description ?? '').trim().slice(0, 300);
  const programmeSlug = body?.programmeSlug?.trim() || null;
  const id = `grp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const now = Date.now();
  const actor = c.get('user');
  try {
    const ok = await runFencedBatch(c.env.DB, [
      adminFence(c.env.DB, actor),
      c.env.DB
        .prepare(`INSERT INTO admin_groups (id, name, description, kind, programme_slug, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, name, description, kind, programmeSlug, actor.id, now, now),
      auditStmt(c.env.DB, actor.id, 'admin.group_create', null, {}, { id, name, kind, programmeSlug }, now),
    ]);
    if (!ok) return c.json({ error: 'Authority changed' }, 409);
  } catch {
    return c.json({ error: 'A group with that name already exists' }, 409);
  }
  return c.json({ ok: true, id }, 201);
});

adminCenterApi.delete('/groups/:id', async (c) => {
  const id = c.req.param('id')!;
  const actor = c.get('user');
  const now = Date.now();
  const ok = await runFencedBatch(c.env.DB, [
    adminFence(c.env.DB, actor),
    c.env.DB.prepare(`DELETE FROM admin_groups WHERE id = ?`).bind(id),
    auditStmt(c.env.DB, actor.id, 'admin.group_delete', null, { id }, { deleted: true }, now),
  ]);
  if (!ok) return c.json({ error: 'Authority changed' }, 409);
  return c.json({ ok: true });
});

adminCenterApi.post('/groups/:id/members', async (c) => {
  const groupId = c.req.param('id')!;
  const body = await c.req.json<{ userId?: string; role?: 'lead' | 'member' }>().catch(() => null);
  if (!body?.userId) return c.json({ error: 'userId is required' }, 400);
  const role = body.role === 'lead' ? 'lead' : 'member';
  const actor = c.get('user');
  const now = Date.now();
  const ok = await runFencedBatch(c.env.DB, [
    adminFence(c.env.DB, actor),
    c.env.DB
      .prepare(
        `INSERT INTO admin_group_members (group_id, user_id, role, added_by, added_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(group_id, user_id) DO UPDATE SET role = excluded.role`,
      )
      .bind(groupId, body.userId, role, actor.id, now),
    auditStmt(c.env.DB, actor.id, 'admin.group_member_add', body.userId, {}, { groupId, role }, now),
  ]);
  if (!ok) return c.json({ error: 'Authority changed' }, 409);
  return c.json({ ok: true });
});

adminCenterApi.delete('/groups/:id/members/:userId', async (c) => {
  const groupId = c.req.param('id')!;
  const userId = c.req.param('userId')!;
  const actor = c.get('user');
  const now = Date.now();
  const ok = await runFencedBatch(c.env.DB, [
    adminFence(c.env.DB, actor),
    c.env.DB.prepare(`DELETE FROM admin_group_members WHERE group_id = ? AND user_id = ?`).bind(groupId, userId),
    auditStmt(c.env.DB, actor.id, 'admin.group_member_remove', userId, { groupId }, { removed: true }, now),
  ]);
  if (!ok) return c.json({ error: 'Authority changed' }, 409);
  return c.json({ ok: true });
});

/* ---------- 6. Workspace & Programme Access ---------- */

adminCenterApi.get('/spaces-access', async (c) => {
  const [accessState, spaces, members, programmes] = await Promise.all([
    c.env.DB.prepare(`SELECT enabled, generation FROM access_state WHERE id = 1`).first<{ enabled: number; generation: number }>(),
    c.env.DB.prepare(`SELECT id, name, default_access, guest_directory_restricted, created_at FROM spaces ORDER BY id`).all<{
      id: string;
      name: string;
      default_access: string;
      guest_directory_restricted: number;
      created_at: number;
    }>(),
    c.env.DB
      .prepare(
        `SELECT sm.space_id, sm.user_id, sm.role, sm.access, u.username, u.name
         FROM space_members sm JOIN users u ON u.id = sm.user_id WHERE u.deleted_at IS NULL`,
      )
      .all<{ space_id: string; user_id: string; role: string; access: string; username: string; name: string }>(),
    c.env.DB
      .prepare(`SELECT slug, display_name, work_area, active FROM crm_programme_profiles ORDER BY display_name ASC`)
      .all<{ slug: string; display_name: string; work_area: string | null; active: number }>()
      .catch(() => ({ results: [] })),
  ]);

  return c.json({
    permissionsActive: Boolean(accessState?.enabled),
    generation: accessState?.generation ?? 1,
    spaces: spaces.results.map((s) => ({
      id: s.id,
      name: s.name,
      defaultAccess: s.default_access,
      guestDirectoryRestricted: Boolean(s.guest_directory_restricted),
      members: members.results
        .filter((m) => m.space_id === s.id)
        .map((m) => ({ userId: m.user_id, username: m.username, name: m.name, role: m.role, access: m.access })),
    })),
    programmes: programmes.results.map((p) => ({
      slug: p.slug,
      name: p.display_name,
      workArea: p.work_area,
      active: p.active === 1,
    })),
  });
});

adminCenterApi.post('/spaces-access/members', async (c) => {
  const body = await c.req
    .json<{ spaceId?: string; userId?: string; role?: 'owner' | 'editor' | 'commenter' | 'viewer'; access?: 'allow' | 'deny' }>()
    .catch(() => null);
  if (!body?.spaceId || !body?.userId || !['owner', 'editor', 'commenter', 'viewer'].includes(body.role ?? '')) {
    return c.json({ error: 'Invalid space membership request' }, 400);
  }
  const access = body.access === 'deny' ? 'deny' : 'allow';
  const actor = c.get('user');
  const now = Date.now();
  const ok = await runFencedBatch(c.env.DB, [
    adminFence(c.env.DB, actor),
    c.env.DB
      .prepare(
        `INSERT INTO space_members (space_id, user_id, role, access, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(space_id, user_id) DO UPDATE SET role = excluded.role, access = excluded.access, updated_at = excluded.updated_at`,
      )
      .bind(body.spaceId, body.userId, body.role, access, now),
    auditStmt(c.env.DB, actor.id, 'admin.space_member_update', body.userId, {}, { spaceId: body.spaceId, role: body.role, access }, now),
  ]);
  if (!ok) return c.json({ error: 'Authority changed' }, 409);
  return c.json({ ok: true });
});

/* ---------- 7. Authentication & Security Policy ---------- */

adminCenterApi.get('/auth-policy', async (c) => {
  const [policy, mfaStats, failedCount] = await Promise.all([
    loadAuthPolicy(c.env.DB),
    c.env.DB
      .prepare(`SELECT COUNT(*) AS enrolled FROM user_mfa WHERE enabled_at IS NOT NULL`)
      .first<{ enrolled: number }>(),
    c.env.DB
      .prepare(`SELECT COUNT(*) AS cnt FROM rate_limits WHERE key LIKE 'login:%'`)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 })),
  ]);
  return c.json({
    policy,
    mfaEnrolledUsers: Number(mfaStats?.enrolled ?? 0),
    activeLoginThrottleEntries: Number(failedCount?.cnt ?? 0),
  });
});

adminCenterApi.put('/auth-policy', async (c) => {
  const blocked = await requireReauth(c);
  if (blocked) return blocked;
  const body = await c.req.json<Partial<AuthPolicyDto>>().catch(() => null);
  if (!body) return c.json({ error: 'Invalid policy body' }, 400);

  const cur = await loadAuthPolicy(c.env.DB);
  const next: AuthPolicyDto = {
    minPasswordLength: Math.max(8, Math.min(32, Math.floor(Number(body.minPasswordLength ?? cur.minPasswordLength) || 12))),
    requireMixedCase: body.requireMixedCase !== undefined ? Boolean(body.requireMixedCase) : cur.requireMixedCase,
    requireNumber: body.requireNumber !== undefined ? Boolean(body.requireNumber) : cur.requireNumber,
    requireSymbol: body.requireSymbol !== undefined ? Boolean(body.requireSymbol) : cur.requireSymbol,
    tempPasswordTtlHours: Math.max(1, Math.min(168, Math.floor(Number(body.tempPasswordTtlHours ?? cur.tempPasswordTtlHours) || 24))),
    maxFailedAttempts: Math.max(3, Math.min(20, Math.floor(Number(body.maxFailedAttempts ?? cur.maxFailedAttempts) || 5))),
    lockoutMinutes: Math.max(5, Math.min(120, Math.floor(Number(body.lockoutMinutes ?? cur.lockoutMinutes) || 15))),
    reauthWindowMinutes: Math.max(5, Math.min(60, Math.floor(Number(body.reauthWindowMinutes ?? cur.reauthWindowMinutes) || 15))),
    mfaMode: body.mfaMode === 'recommended' ? 'recommended' : 'optional',
    updatedBy: c.get('user').id,
    updatedAt: Date.now(),
  };

  const actor = c.get('user');
  const now = next.updatedAt!;
  const ok = await runFencedBatch(c.env.DB, [
    adminFence(c.env.DB, actor, c.get('actorRole') === 'owner' ? false : false),
    c.env.DB
      .prepare(
        `INSERT INTO auth_policy
           (id, min_password_length, require_mixed_case, require_number, require_symbol,
            temp_password_ttl_hours, max_failed_attempts, lockout_minutes, reauth_window_minutes,
            mfa_mode, updated_by, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           min_password_length = excluded.min_password_length,
           require_mixed_case = excluded.require_mixed_case,
           require_number = excluded.require_number,
           require_symbol = excluded.require_symbol,
           temp_password_ttl_hours = excluded.temp_password_ttl_hours,
           max_failed_attempts = excluded.max_failed_attempts,
           lockout_minutes = excluded.lockout_minutes,
           reauth_window_minutes = excluded.reauth_window_minutes,
           mfa_mode = excluded.mfa_mode,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`,
      )
      .bind(
        next.minPasswordLength,
        next.requireMixedCase ? 1 : 0,
        next.requireNumber ? 1 : 0,
        next.requireSymbol ? 1 : 0,
        next.tempPasswordTtlHours,
        next.maxFailedAttempts,
        next.lockoutMinutes,
        next.reauthWindowMinutes,
        next.mfaMode,
        actor.id,
        now,
      ),
    auditStmt(c.env.DB, actor.id, 'admin.auth_policy_update', null, cur as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>, now),
  ]);
  if (!ok) return c.json({ error: 'Authority changed' }, 409);
  return c.json({ ok: true, policy: next });
});

/* ---------- 8. Active Sessions & Invitations ---------- */

adminCenterApi.get('/sessions', async (c) => {
  const now = Date.now();
  const actor = c.get('user');
  const { results } = await c.env.DB
    .prepare(
      `SELECT s.id, s.user_id, s.device_label, s.created_at,
              COALESCE(s.last_seen_at, s.created_at) AS last_seen_at,
              s.expires_at,
              (s.token_hash = ?) AS is_current,
              u.username, u.name, COALESCE(u.workspace_role, u.role) AS workspace_role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.expires_at > ?
       ORDER BY last_seen_at DESC
       LIMIT 100`,
    )
    .bind(actor.tokenHash, now)
    .all<{
      id: string;
      user_id: string;
      device_label: string;
      created_at: number;
      last_seen_at: number;
      expires_at: number;
      is_current: number;
      username: string;
      name: string;
      workspace_role: WorkspaceCanonicalRole;
    }>();
  return c.json({
    sessions: results.map((s) => ({
      id: s.id,
      userId: s.user_id,
      username: s.username,
      userName: s.name,
      workspaceRole: s.workspace_role,
      device: s.device_label,
      createdAt: s.created_at,
      lastSeenAt: s.last_seen_at,
      expiresAt: s.expires_at,
      current: s.is_current === 1,
    })),
  });
});

adminCenterApi.delete('/sessions/:id', async (c) => {
  const sessionId = c.req.param('id')!;
  const actor = c.get('user');
  const actorRole = c.get('actorRole');
  const target = await c.env.DB
    .prepare(
      `SELECT s.id, s.user_id, s.token_hash, COALESCE(u.workspace_role, u.role) AS workspace_role
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
    )
    .bind(sessionId)
    .first<{ id: string; user_id: string; token_hash: string; workspace_role: WorkspaceCanonicalRole }>();
  if (!target) return c.json({ error: 'Session not found' }, 404);
  if (target.user_id !== actor.id && !canActorManageTargetRole(actorRole, target.workspace_role)) {
    return c.json({ error: OWNER_PROTECTED_ERROR }, 403);
  }
  const now = Date.now();
  const ok = await runFencedBatch(c.env.DB, [
    adminFence(c.env.DB, actor, target.workspace_role === 'owner' && target.user_id !== actor.id),
    c.env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(sessionId),
    auditStmt(c.env.DB, actor.id, 'admin.session_revoke', target.user_id, { sessionId }, { revoked: true }, now),
  ]);
  if (!ok) return c.json({ error: 'Authority changed' }, 409);
  return c.json({ ok: true });
});

adminCenterApi.post('/users/:id/revoke-sessions', async (c) => {
  const targetId = c.req.param('id')!;
  const actor = c.get('user');
  const actorRole = c.get('actorRole');
  const target = await c.env.DB
    .prepare(`SELECT id, COALESCE(workspace_role, role) AS workspace_role FROM users WHERE id = ?`)
    .bind(targetId)
    .first<{ id: string; workspace_role: WorkspaceCanonicalRole }>();
  if (!target) return c.json({ error: 'User not found' }, 404);
  if (targetId !== actor.id && !canActorManageTargetRole(actorRole, target.workspace_role)) {
    return c.json({ error: OWNER_PROTECTED_ERROR }, 403);
  }
  const now = Date.now();
  const delStmt = targetId === actor.id
    ? c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ? AND token_hash != ?`).bind(targetId, actor.tokenHash)
    : c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(targetId);
  const ok = await runFencedBatch(c.env.DB, [
    adminFence(c.env.DB, actor, target.workspace_role === 'owner' && targetId !== actor.id),
    delStmt,
    auditStmt(c.env.DB, actor.id, 'admin.sessions_revoke_all', targetId, {}, { scope: targetId === actor.id ? 'others' : 'all' }, now),
  ]);
  if (!ok) return c.json({ error: 'Authority changed' }, 409);
  return c.json({ ok: true });
});

adminCenterApi.get('/invites', async (c) => {
  const { results } = await c.env.DB
    .prepare(
      `SELECT i.code, i.created_at, i.created_by, c_u.username AS created_by_username,
              i.used_by, i.used_at, u.username AS used_by_username, u.name AS used_by_name
       FROM invites i
       LEFT JOIN users c_u ON c_u.id = i.created_by
       LEFT JOIN users u ON u.id = i.used_by
       ORDER BY i.created_at DESC LIMIT 100`,
    )
    .all();
  return c.json({ invites: results });
});

adminCenterApi.post('/invites', async (c) => {
  const code = inviteCode();
  const actor = c.get('user');
  const now = Date.now();
  const ok = await runFencedBatch(c.env.DB, [
    adminFence(c.env.DB, actor),
    c.env.DB.prepare(`INSERT INTO invites (code, created_by, created_at) VALUES (?, ?, ?)`).bind(code, actor.id, now),
    auditStmt(c.env.DB, actor.id, 'admin.invite_create', null, {}, { code }, now),
  ]);
  if (!ok) return c.json({ error: 'Authority changed' }, 409);
  return c.json({ ok: true, code }, 201);
});

adminCenterApi.delete('/invites/:code', async (c) => {
  const code = c.req.param('code')!;
  const actor = c.get('user');
  const now = Date.now();
  const ok = await runFencedBatch(c.env.DB, [
    adminFence(c.env.DB, actor),
    c.env.DB.prepare(`DELETE FROM invites WHERE code = ? AND used_by IS NULL`).bind(code),
    auditStmt(c.env.DB, actor.id, 'admin.invite_revoke', null, { code }, { revoked: true }, now),
  ]);
  if (!ok) return c.json({ error: 'Authority changed' }, 409);
  return c.json({ ok: true });
});

/* ---------- 9. Connected Applications & AI / MCP Access ---------- */

adminCenterApi.get('/connected-apps', async (c) => {
  const usersRes = await c.env.DB
    .prepare(`SELECT id, username, name, COALESCE(workspace_role, role) AS workspace_role FROM users WHERE deleted_at IS NULL`)
    .all<{ id: string; username: string; name: string; workspace_role: WorkspaceCanonicalRole }>();
  const grants: Array<{
    id: string;
    userId: string;
    username: string;
    userName: string;
    clientName: string;
    createdAt: number;
    spaces: string[];
  }> = [];
  for (const u of usersRes.results) {
    const userGrants = await listUserOAuthGrants(c.env, u.id);
    for (const g of userGrants) {
      grants.push({
        id: g.id,
        userId: u.id,
        username: u.username,
        userName: u.name,
        clientName: g.clientName,
        createdAt: g.createdAt,
        spaces: g.spaces,
      });
    }
  }
  const origin = new URL(c.req.url).origin;
  return c.json({
    grants,
    aiPolicy: {
      provider: c.env.AI_PROVIDER ?? 'none',
      hostedInferenceDisabled: (c.env.AI_PROVIDER ?? 'none') === 'none',
      mcpEndpoint: `${origin}/mcp`,
      oauthDiscovery: `${origin}/.well-known/oauth-authorization-server`,
      resourceMetadata: `${origin}/.well-known/oauth-protected-resource/mcp`,
      approvalModel: 'Human approval required for all consequential AI writes; visitor/external data treated as untrusted.',
    },
  });
});

adminCenterApi.delete('/connected-apps/:grantId', async (c) => {
  const blocked = await requireReauth(c);
  if (blocked) return blocked;
  const grantId = c.req.param('grantId')!;
  const targetUserId = c.req.query('userId') ?? c.get('user').id;
  const actor = c.get('user');
  const actorRole = c.get('actorRole');

  const target = await c.env.DB
    .prepare(`SELECT id, COALESCE(workspace_role, role) AS workspace_role FROM users WHERE id = ?`)
    .bind(targetUserId)
    .first<{ id: string; workspace_role: WorkspaceCanonicalRole }>();
  if (!target) return c.json({ error: 'User not found' }, 404);
  if (targetUserId !== actor.id && !canActorManageTargetRole(actorRole, target.workspace_role)) {
    return c.json({ error: OWNER_PROTECTED_ERROR }, 403);
  }
  try {
    await c.env.OAUTH_PROVIDER.revokeGrant(grantId, targetUserId);
  } catch {
    return c.json({ error: 'Grant not found or already revoked' }, 404);
  }
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE ai_connections SET revoked_at = ?, version = version + 1 WHERE grant_id = ?`).bind(now, grantId),
    auditStmt(c.env.DB, actor.id, 'admin.oauth_grant_revoke', targetUserId, { grantId }, { revoked: true }, now),
  ]);
  return c.json({ ok: true });
});

/* ---------- 10. Consolidated Integrations & Connected Services ---------- */

adminCenterApi.get('/integrations', async (c) => {
  const origin = new URL(c.req.url).origin;
  const [stats, websiteGrant] = await Promise.all([
    c.env.DB.batch([
      c.env.DB.prepare(`SELECT id, external_id, active, health_state, last_poll_at, last_error, secret_name
        FROM crm_channel_accounts WHERE provider = 'email_zoho' AND mode='production'
        ORDER BY active DESC, updated_at DESC, id LIMIT 1`),
      c.env.DB.prepare(`SELECT state, last_received_at, last_outcome FROM crm_ext_sources
        WHERE source_system='rebirth-booking' AND environment='live'`),
      c.env.DB.prepare(`SELECT
        (SELECT count(*) FROM crm_ext_bookings WHERE source_system='rebirth-booking' AND environment='live') bookings,
        (SELECT count(*) FROM crm_ext_attendees WHERE source_system='rebirth-booking' AND environment='live') attendees,
        (SELECT count(*) FROM crm_ext_quarantine WHERE source_system='rebirth-booking' AND environment='live' AND state='open') unresolved,
        (SELECT count(*) FROM crm_ext_bookings WHERE source_system='rebirth-booking' AND environment='live' AND status='confirmed' AND person_id IS NULL) unlinked,
        (SELECT count(*) FROM crm_ext_payments WHERE source_system='rebirth-booking' AND environment='live') payments,
        (SELECT count(*) FROM website_ingest WHERE state='accepted') accepted,
        (SELECT max(updated_at) FROM website_ingest WHERE state='accepted') website_last,
        (SELECT count(DISTINCT record_id) FROM website_ingest WHERE state='accepted' AND event LIKE 'patron.%') patrons,
        (SELECT max(updated_at) FROM website_ingest WHERE state='accepted' AND event LIKE 'patron.%') patron_last,
        (SELECT count(*) FROM crm_merchant_evidence WHERE kind='payment' AND mode='live') merchant_payments,
        (SELECT count(*) FROM crm_merchant_payment_links WHERE mode='live') links,
        (SELECT count(*) FROM crm_merchant_evidence WHERE mode='live' AND kind='settlement' AND currency='XXX') missing_currency,
        (SELECT count(*) FROM crm_merchant_settlement_associations WHERE mode='live') associations`),
      c.env.DB.prepare(`SELECT account_id, last_received_at, applied_count, conflict_count, mismatch_count
        FROM crm_merchant_webhook_state WHERE mode='live'`),
      c.env.DB.prepare(`SELECT e.channel_account_id, m.direction, COUNT(DISTINCT m.id) AS n
        FROM crm_inbound_events e JOIN crm_messages m ON e.message_id=m.id
        WHERE e.state='processed' AND e.channel='email' AND m.channel='email'
        GROUP BY e.channel_account_id, m.direction`),
    ]),
    websiteAuthority(c.env),
  ]);
  const zohoAcc = stats[0].results[0] as {
    id: string; external_id: string; active: number; health_state: string; last_poll_at: number | null;
    last_error: string | null; secret_name: string | null;
  } | undefined;
  const rebirthSrc = stats[1].results[0] as { state: string; last_received_at: number | null; last_outcome: string | null } | undefined;
  const totals = stats[2].results[0] as Record<string, number>;
  const webhookState = stats[3].results[0] as {
    account_id: string; last_received_at: number | null; applied_count: number; conflict_count: number; mismatch_count: number;
  } | undefined;
  const mailCounts = stats[4].results as { channel_account_id: string; direction: string; n: number }[];
  const mailCount = (direction: string) => mailCounts.find(row =>
    row.channel_account_id === zohoAcc?.id && row.direction === direction)?.n ?? 0;
  const website = websiteIntakeHealth(ingestConfigured(c.env), !!websiteGrant);
  const merchant = merchantWebhookConfigured(c.env, 'live');
  const accountMismatch = Boolean(webhookState && merchant.accountId !== webhookState.account_id);
  const webhookError = accountMismatch ? 'The configured account differs from the observed merchant.'
    : webhookState?.conflict_count ? `${webhookState.conflict_count} conflicting deliveries need review.`
    : webhookState?.mismatch_count ? `${webhookState.mismatch_count} deliveries had a different merchant account.` : null;
  const zohoActive = isZohoProductionEnabled(c.env) && !!zohoAcc?.active;
  const pollLate = zohoActive && (!zohoAcc.last_poll_at || Date.now() - zohoAcc.last_poll_at > 45 * 60_000);
  const rebirthActive = extBookingsEnabled(c.env) && !!readSecretBinding(c.env, 'EXT_BOOKINGS_REBIRTH_LIVE_TOKEN');
  const rebirthError = totals.unresolved ? `${totals.unresolved} unresolved quarantines` : null;

  const integrations: AdminIntegrationDto[] = [
    {
      id: 'website',
      name: 'The Common Ground Website & Form Relay',
      category: 'website',
      status: website.status,
      connectedAccount: 'thecommongroundindia@gmail.com (tcg-form-relay)',
      purpose: 'Signed delivery of website contact, volunteer, internship, collaboration, and patron enquiries into Website inbox.',
      syncDirection: 'Inbound push (HMAC-SHA256 + 1-minute retry sweep)',
      lastActivityAt: totals.website_last,
      lastError: website.lastError,
      historicalCoverage: `${totals.accepted} accepted website deliveries. Earlier recovered enquiries are visible in Forms.`,
      grantedPermissions: 'Write Website inbox & People matches via owner-sponsored website_ingest_grant (space-core).',
      credentialBindings: [{ name: 'WEBSITE_INGEST_SECRET', bound: Boolean(readSecretBinding(c.env, 'WEBSITE_INGEST_SECRET')) }],
      adminUrl: 'https://dash.cloudflare.com/fb7a0c9c2a3a9e4eebb2bfc2b0707545',
      internalRoute: '/forms/responses',
      supportedActions: [
        { id: 'open_apps', label: 'Open Website enquiries', kind: 'open_route' },
        { id: 'open_cf', label: 'Cloudflare TCG', kind: 'open_external' },
      ],
    },
    {
      id: 'rebirth',
      name: 'Rebirth Booking System',
      category: 'bookings',
      status: !rebirthActive || rebirthSrc?.state === 'paused' ? 'disabled' : rebirthError ? 'degraded' : rebirthSrc?.last_received_at ? 'connected' : 'armed',
      connectedAccount: 'bookings.thecommonground.living (tcg-booking-live)',
      purpose: 'Read-only copy of bookings, attendees, capacity and payment evidence from Rebirth.',
      syncDirection: 'Inbound push every 2 minutes (1-59/2 * * * *)',
      lastActivityAt: rebirthSrc?.last_received_at ?? null,
      lastError: rebirthError,
      historicalCoverage: `${totals.bookings} bookings · ${totals.attendees} attendees · ${totals.payments} payments. ${totals.unlinked} confirmed bookings need a People link. Counts reflect records received by Workspace.`,
      grantedPermissions: 'Read-only import to server-only crm_ext_* tables; zero CRM ledger or native allocation writes.',
      credentialBindings: [{ name: 'EXT_BOOKINGS_REBIRTH_LIVE_TOKEN', bound: Boolean(readSecretBinding(c.env, 'EXT_BOOKINGS_REBIRTH_LIVE_TOKEN')) }],
      adminUrl: 'https://bookings.thecommonground.living/admin',
      internalRoute: '/crm/bookings/external',
      supportedActions: [
        { id: 'open_rebirth', label: 'Open Rebirth bookings', kind: 'open_route' },
        { id: 'open_rebirth_admin', label: 'Rebirth Admin', kind: 'open_external' },
      ],
    },
    {
      id: 'patron',
      name: 'Patron Lifecycle & Checkout',
      category: 'bookings',
      status: website.status === 'connected' ? (totals.patrons ? 'connected' : 'armed') : website.status,
      connectedAccount: 'Website form relay',
      purpose: 'Patron applications, lifecycle changes and matched payment references.',
      syncDirection: 'Signed inbound lifecycle events (checkout currently OFF)',
      lastActivityAt: totals.patron_last,
      lastError: website.lastError,
      historicalCoverage: `${totals.patrons} Patron applications received. Public checkout is controlled separately on the website.`,
      grantedPermissions: 'Read-only mirror in CRM Patrons; checkout secrets intentionally unbound until separate launch approval.',
      credentialBindings: [{ name: 'WEBSITE_INGEST_SECRET', bound: Boolean(readSecretBinding(c.env, 'WEBSITE_INGEST_SECRET')) }],
      adminUrl: 'https://dash.cloudflare.com/fb7a0c9c2a3a9e4eebb2bfc2b0707545',
      internalRoute: '/crm/patrons',
      supportedActions: [{ id: 'open_patrons', label: 'Open Patrons view', kind: 'open_route' }],
    },
    {
      id: 'razorpay',
      name: 'Razorpay Live Merchant Evidence',
      category: 'payments',
      status: !merchant.configured ? 'disabled' : webhookError ? 'degraded' : webhookState?.applied_count ? 'connected' : 'armed',
      connectedAccount: merchant.accountId ?? 'No live account configured',
      purpose: 'Observation-only Live Mode merchant visibility (18 signed webhook events + 7-report protected CSV supplement). Strictly separate from CRM ledger and Rebirth webhook.',
      syncDirection: 'Inbound push webhook (POST /api/crm/merchant-webhooks/live) + owner CSV import',
      lastActivityAt: webhookState?.last_received_at ?? null,
      lastError: webhookError,
      historicalCoverage: `${webhookState?.applied_count ?? 0} deliveries applied · ${totals.merchant_payments} live payment attempts · ${totals.links} links · ${totals.associations} settlement associations. ${totals.missing_currency} settlements lack currency evidence. Bank credits require a matching statement.`,
      grantedPermissions: 'Owner-only read/import; zero Basic Live API keys; CRM_PAYMENT_TRANSPORT disabled under O-32.',
      credentialBindings: [
        { name: 'CRM_MERCHANT_WEBHOOK_SECRET', bound: Boolean(readSecretBinding(c.env, 'CRM_MERCHANT_WEBHOOK_SECRET')) },
        { name: 'CRM_MERCHANT_EVIDENCE_KEYS (refused for Live)', bound: Boolean(readSecretBinding(c.env, 'CRM_MERCHANT_EVIDENCE_KEYS')) },
      ],
      adminUrl: 'https://dashboard.razorpay.com/',
      internalRoute: '/crm/money',
      supportedActions: [
        { id: 'open_money', label: 'Open Money & Evidence', kind: 'open_route' },
        { id: 'open_rz', label: 'Razorpay Dashboard', kind: 'open_external' },
      ],
    },
    {
      id: 'zoho_mail',
      name: 'Zoho Mail India (Read-Only Sync)',
      category: 'communications',
      status: !zohoActive ? 'disabled' : zohoAcc.health_state === 'error' ? 'error' : pollLate || zohoAcc.health_state !== 'connected' ? 'degraded' : 'connected',
      connectedAccount: zohoAcc?.external_id ?? 'contact@thecommonground.living',
      purpose: 'Read-only Inbox + Sent synchronisation into CRM Conversations with RFC 5322 threading and exact People matching.',
      syncDirection: 'Inbound pull every 15 minutes (*/15 * * * *) via mail.zoho.in + 50-minute OAUTH_KV token cache',
      lastActivityAt: zohoAcc?.last_poll_at ?? null,
      lastError: zohoAcc?.last_error ?? (pollLate ? 'No successful poll in the last 45 minutes.' : null),
      historicalCoverage: `${mailCount('inbound')} received · ${mailCount('outbound')} sent messages imported. Older Inbox history is partial. Counts reflect this mailbox only.`,
      grantedPermissions: 'Least-privilege .READ scopes only (ZohoMail.accounts.READ, folders.READ, messages.READ); outbound sending double-blocked.',
      credentialBindings: [{ name: 'CRM_ZOHO_MAIL_OAUTH', bound: Boolean(readSecretBinding(c.env, 'CRM_ZOHO_MAIL_OAUTH')) }],
      adminUrl: 'https://mail.zoho.in/',
      internalRoute: '/crm/settings/channels',
      supportedActions: [
        ...(zohoAcc ? [{ id: 'poll_zoho', label: 'Poll Zoho now', kind: 'poll_zoho' as const }] : []),
        { id: 'open_channels', label: 'Channel settings', kind: 'open_route' },
        { id: 'open_zoho', label: 'Open Zoho Mail', kind: 'open_external' },
      ],
    },
    {
      id: 'ai_mcp',
      name: 'Unified AI & MCP Endpoint',
      category: 'ai',
      status: 'connected',
      connectedAccount: `${origin}/mcp (OAuth 2.1 + PKCE)`,
      purpose: 'Scoped access to Workspace, CRM, Rebirth, Website, Conversations and the owner’s merchant summary.',
      syncDirection: 'On-demand scoped Streamable-HTTP MCP (AI_PROVIDER=none — zero paid hosted inference)',
      lastActivityAt: null,
      lastError: null,
      historicalCoverage: 'Live read-through against current Workspace & CRM authority with per-user ReadGate and capability checks.',
      grantedPermissions: 'Per-grant space scope in OAUTH_KV; consequential writes require human preview approval.',
      credentialBindings: [{ name: 'OAUTH_KV', bound: Boolean(c.env.OAUTH_KV) }],
      adminUrl: null,
      internalRoute: '/admin/ai',
      supportedActions: [{ id: 'open_ai', label: 'Manage AI & MCP', kind: 'open_route' }],
    },
    {
      id: 'canara_bank',
      name: 'Canara Bank Statement Reconciliation',
      category: 'payments',
      status: 'deferred',
      connectedAccount: 'Canara Bank (T+2 Razorpay settlement account)',
      purpose: 'Owner-only stateless bank statement credit preview against observed Razorpay settlements.',
      syncDirection: 'Manual owner statement upload (deferred)',
      lastActivityAt: null,
      lastError: null,
      historicalCoverage: 'Intentionally deferred by owner; preview endpoint preserved without storing bank credentials.',
      grantedPermissions: 'Owner-only stateless preview; zero bank credentials or ledger auto-posting.',
      credentialBindings: [],
      adminUrl: null,
      internalRoute: '/crm/money',
      supportedActions: [{ id: 'open_money_bank', label: 'Open Money', kind: 'open_route' }],
    },
    {
      id: 'cloudflare',
      name: 'Cloudflare Infrastructure & DNS',
      category: 'infrastructure',
      status: 'connected',
      connectedAccount: 'paulsameasow@gmail.com (Workspace) & thecommongroundindia@gmail.com (TCG / DNS)',
      purpose: 'Hosts the application, databases, connection storage, live updates and domain records.',
      syncDirection: 'Cloudflare Free runtime & scheduled triggers',
      lastActivityAt: null,
      lastError: null,
      historicalCoverage: 'See System health for applied Workspace migrations. The website manages its own databases.',
      grantedPermissions: 'Managed directly in Cloudflare Dashboard and Wrangler OAuth (no Cloudflare API keys stored inside the app).',
      credentialBindings: [],
      adminUrl: 'https://dash.cloudflare.com/',
      internalRoute: '/admin/health',
      supportedActions: [{ id: 'open_cf_dash', label: 'Cloudflare Dashboard', kind: 'open_external' }],
    },
  ];

  return c.json({ integrations, zohoAccountId: zohoAcc?.id ?? null });
});

/* ---------- 11. Unified Audit Logs ---------- */

adminCenterApi.get('/audit', async (c) => {
  const actionFilter = (c.req.query('action') ?? '').trim().toLowerCase();
  const q = (c.req.query('q') ?? '').trim().toLowerCase();
  const limit = Math.min(200, Math.max(10, Number(c.req.query('limit') ?? 80) || 80));

  const [accessRows, capRows] = await Promise.all([
    c.env.DB
      .prepare(
        `SELECT a.id, 'access' AS source, a.action, a.actor_id, au.username AS actor_username,
                a.target_user_id, tu.username AS target_username, a.before_json, a.after_json, a.created_at
         FROM access_audit a
         LEFT JOIN users au ON au.id = a.actor_id
         LEFT JOIN users tu ON tu.id = a.target_user_id
         ORDER BY a.created_at DESC
         LIMIT ?`,
      )
      .bind(limit)
      .all<{
        id: string;
        source: string;
        action: string;
        actor_id: string;
        actor_username: string | null;
        target_user_id: string | null;
        target_username: string | null;
        before_json: string;
        after_json: string;
        created_at: number;
      }>(),
    c.env.DB
      .prepare(
        `SELECT a.id, 'crm_capability' AS source, ('crm.' || a.action || ':' || a.capability) AS action,
                a.actor_id, au.username AS actor_username,
                a.target_user_id, tu.username AS target_username,
                a.before_json, a.after_json, a.created_at
         FROM crm_capability_audit a
         LEFT JOIN users au ON au.id = a.actor_id
         LEFT JOIN users tu ON tu.id = a.target_user_id
         ORDER BY a.created_at DESC
         LIMIT ?`,
      )
      .bind(limit)
      .all<{
        id: string;
        source: string;
        action: string;
        actor_id: string;
        actor_username: string | null;
        target_user_id: string | null;
        target_username: string | null;
        before_json: string;
        after_json: string;
        created_at: number;
      }>()
      .catch(() => ({ results: [] })),
  ]);

  let entries = [...accessRows.results, ...capRows.results]
    .sort((a, b) => b.created_at - a.created_at)
    .slice(0, limit)
    .map((r) => ({
      id: r.id,
      source: r.source,
      action: r.action,
      actorId: r.actor_id,
      actorUsername: r.actor_username ?? r.actor_id,
      targetUserId: r.target_user_id,
      targetUsername: r.target_username ?? r.target_user_id,
      before: r.before_json,
      after: r.after_json,
      createdAt: r.created_at,
    }));

  if (actionFilter) {
    entries = entries.filter((e) => e.action.toLowerCase().includes(actionFilter));
  }
  if (q) {
    entries = entries.filter(
      (e) =>
        e.action.toLowerCase().includes(q) ||
        e.actorUsername.toLowerCase().includes(q) ||
        (e.targetUsername ?? '').toLowerCase().includes(q) ||
        e.after.toLowerCase().includes(q),
    );
  }
  return c.json({ entries });
});

/* ---------- 12. System Health ---------- */

adminCenterApi.get('/system-health', async (c) => {
  const [collections, crmCounts, fileBytes, migrationsCount] = await Promise.all([
    c.env.DB
      .prepare(`SELECT collection, COUNT(*) AS cnt FROM records GROUP BY collection ORDER BY cnt DESC`)
      .all<{ collection: string; cnt: number }>(),
    c.env.DB
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM crm_conversations) AS conversations,
           (SELECT COUNT(*) FROM crm_messages) AS messages,
           (SELECT COUNT(*) FROM crm_endpoints WHERE retired_at IS NULL) AS endpoints,
           (SELECT COUNT(*) FROM crm_ext_bookings) AS rebirth_bookings,
           (SELECT COUNT(*) FROM crm_ext_quarantine) AS rebirth_quarantine,
           (SELECT COUNT(*) FROM crm_merchant_evidence) AS merchant_evidence,
           (SELECT COUNT(*) FROM crm_ledger_entries) AS ledger_entries`,
      )
      .first<Record<string, number>>()
      .catch(() => ({})),
    c.env.DB
      .prepare(`SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS chunks FROM file_blobs`)
      .first<{ bytes: number; chunks: number }>()
      .catch(() => ({ bytes: 0, chunks: 0 })),
    c.env.DB
      .prepare(`SELECT COUNT(*) AS n FROM d1_migrations`)
      .first<{ n: number }>()
      .catch(() => ({ n: 0 })),
  ]);

  return c.json({
    runtime: {
      aiProvider: c.env.AI_PROVIDER ?? 'none',
      fileStorage: c.env.FILE_STORAGE ?? 'd1',
      fileQuotaMb: Number(c.env.FILE_QUOTA_MB ?? 450),
      crmEnabled: c.env.CRM_ENABLED === 'true' || c.env.CRM_ENABLED === '1',
      extBookingsEnabled: c.env.EXT_BOOKINGS_ENABLED === 'true' || c.env.EXT_BOOKINGS_ENABLED === '1',
      websiteIngestEnabled: c.env.WEBSITE_INGEST_ENABLED === 'true' || c.env.WEBSITE_INGEST_ENABLED === '1',
      zohoMailEnabled: c.env.CRM_ZOHO_MAIL_ENABLED === 'true' || c.env.CRM_ZOHO_MAIL_ENABLED === '1',
      nativePaymentTransport: c.env.CRM_PAYMENT_TRANSPORT ?? 'disabled',
      migrationsApplied: Number(migrationsCount?.n ?? 0),
    },
    storage: {
      fileBytes: Number(fileBytes?.bytes ?? 0),
      fileChunks: Number(fileBytes?.chunks ?? 0),
      collections: collections.results,
    },
    crm: crmCounts ?? {},
  });
});

/* ---------- 13. Organisation Settings ---------- */

adminCenterApi.get('/org-settings', async (c) => {
  const row = await c.env.DB
    .prepare(`SELECT timezone, currency, week_start, notify_titles, updated_at FROM workspace_settings WHERE id = 1`)
    .first<{ timezone: string; currency: string; week_start: number; notify_titles: number; updated_at: number | null }>()
    .catch(() => null);
  return c.json({
    settings: {
      timezone: row?.timezone ?? 'Asia/Kolkata',
      currency: row?.currency ?? 'INR',
      weekStart: row?.week_start ?? 1,
      notifyTitles: row ? row.notify_titles === 1 : true,
      updatedAt: row?.updated_at ?? null,
    },
    retentionDefaults: {
      decision: 'A-32',
      inactiveRelationshipsMonths: 24,
      sensitiveScreeningPostProgrammeDays: 90,
      rebirthQuarantinePurgeDays: 30,
    },
  });
});

adminCenterApi.patch('/org-settings', async (c) => {
  const body = await c.req
    .json<{ timezone?: string; currency?: string; weekStart?: number; notifyTitles?: boolean }>()
    .catch(() => null);
  if (!body) return c.json({ error: 'Invalid settings payload' }, 400);
  const timezone = (body.timezone ?? 'Asia/Kolkata').trim();
  const currency = (body.currency ?? 'INR').trim().toUpperCase();
  const weekStart = Math.max(0, Math.min(6, Math.floor(Number(body.weekStart ?? 1))));
  const notifyTitles = body.notifyTitles !== false ? 1 : 0;
  if (!/^[A-Z]{3}$/.test(currency)) return c.json({ error: 'Currency must be a 3-letter ISO code' }, 400);
  if (!timezone || timezone.length > 64) return c.json({ error: 'Invalid timezone' }, 400);

  const actor = c.get('user');
  const now = Date.now();
  const ok = await runFencedBatch(c.env.DB, [
    adminFence(c.env.DB, actor),
    c.env.DB
      .prepare(
        `INSERT INTO workspace_settings (id, timezone, currency, week_start, notify_titles, updated_at)
         VALUES (1, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           timezone = excluded.timezone,
           currency = excluded.currency,
           week_start = excluded.week_start,
           notify_titles = excluded.notify_titles,
           updated_at = excluded.updated_at`,
      )
      .bind(timezone, currency, weekStart, notifyTitles, now),
    auditStmt(c.env.DB, actor.id, 'admin.org_settings_update', null, {}, { timezone, currency, weekStart, notifyTitles: notifyTitles === 1 }, now),
  ]);
  if (!ok) return c.json({ error: 'Authority changed' }, 409);
  return c.json({ ok: true, settings: { timezone, currency, weekStart, notifyTitles: notifyTitles === 1, updatedAt: now } });
});

/* ---------- 14. Backup & Recovery ---------- */

adminCenterApi.get('/backup-recovery', async (c) => {
  const [owners, counts] = await Promise.all([
    c.env.DB
      .prepare(
        `SELECT id, username, name, email, last_login_at, password_changed_at,
                (SELECT enabled_at IS NOT NULL FROM user_mfa m WHERE m.user_id = users.id) AS mfa_enabled
         FROM users
         WHERE COALESCE(workspace_role, role) = 'owner' AND disabled_at IS NULL AND deleted_at IS NULL`,
      )
      .all<{ id: string; username: string; name: string; email: string | null; last_login_at: number | null; password_changed_at: number | null; mfa_enabled: number | null }>(),
    c.env.DB
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM records) AS records,
           (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL) AS users,
           (SELECT COUNT(*) FROM crm_conversations) AS conversations,
           (SELECT COUNT(*) FROM crm_ext_bookings) AS rebirth_bookings,
           (SELECT COUNT(*) FROM crm_merchant_evidence) AS merchant_evidence`,
      )
      .first<Record<string, number>>()
      .catch(() => ({})),
  ]);

  return c.json({
    owners: owners.results.map((o) => ({
      id: o.id,
      username: o.username,
      name: o.name,
      email: o.email,
      lastLoginAt: o.last_login_at,
      passwordChangedAt: o.password_changed_at,
      mfaEnabled: Boolean(o.mfa_enabled),
    })),
    counts: counts ?? {},
    recoveryCheckpoints: [
      {
        label: 'Workspace pre-cutover SQL backup (3 Dec 2026)',
        location: '.artifacts/production-readiness/cutover-20261203/workspace-pre-cutover.sql (chmod 600, owner-only)',
        bookmark: '00000122-00000000-00005136-c18c3003b5898e2d9883beac557e0e75',
      },
      {
        label: 'Rebirth pre-cutover SQL backup (3 Dec 2026)',
        location: '.artifacts/production-readiness/cutover-20261203/rebirth-pre-cutover.sql (chmod 600, owner-only)',
        bookmark: '00000183-00000028-00005136-696c88a8dd18b748f0ccdf9cf84c6079',
      },
      {
        label: 'Pre-migration 0063 D1 Time Travel checkpoint (4 Dec 2026)',
        location: 'Cloudflare D1 workspace-db (before Admin Center schema migration 0063)',
        bookmark: '00000178-00000040-00005137-1be1ae3c4766ee412e50ce92e724ec11',
      },
      {
        label: 'Owner credential recovery store',
        location: 'macOS Keychain ("TCG Workspace Owner (commongroundadmin)") + Cloudflare D1 Time Travel',
        bookmark: '00000178-00000000-00005137-34719eaaa7807145e382cfb0381b048c',
      },
    ],
    runbookPath: 'docs/releases/production-operational-runbook.md',
  });
});
