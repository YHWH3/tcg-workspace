import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Copy, Check, KeyRound, Plus, Search, Shield, Trash2, UserCheck, UserMinus, UserPlus, UserX } from 'lucide-react';
import type { AdminEffectiveAccess, AdminUserSummary, WorkspaceCanonicalRole } from '../../../../shared/adminCenter';
import { authStore } from '../../../core/auth';
import { toast } from '../../../core/files';
import { useStore } from '../../../core/store';
import { Avatar, Button, Dialog, Field, Input, Spinner } from '../../../core/ui';
import { adminApi } from '../api';
import { Card, EmptyNotice, fmtDateTime, PageHeader, RoleBadge, StatusBadge, useAdminCenter, UserStatusBadge } from '../ui';

export function UsersSection() {
  const { actorRole, runProtected } = useAdminCenter();
  const me = useStore(authStore).user;
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [seatsTotal, setSeatsTotal] = useState(7);
  const [invites, setInvites] = useState<
    Array<{
      code: string;
      created_at: number;
      created_by_username: string | null;
      used_by: string | null;
      used_at: number | null;
      used_by_username: string | null;
      used_by_name: string | null;
    }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [editUser, setEditUser] = useState<AdminUserSummary | null>(null);
  const [removeTarget, setRemoveTarget] = useState<AdminUserSummary | null>(null);
  const [inspectTarget, setInspectTarget] = useState<AdminEffectiveAccess | null>(null);
  const [tempCreds, setTempCreds] = useState<{
    username: string;
    temporaryPassword: string;
    expiresAt: number | null;
    mustChange: boolean;
  } | null>(null);
  const [copiedTemp, setCopiedTemp] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [uRes, invRes] = await Promise.all([
        adminApi.listUsers({ q: q.trim() || undefined, role: roleFilter, status: statusFilter }),
        adminApi.listInvites(),
      ]);
      setUsers(uRes.users);
      setSeatsTotal(uRes.seatsTotal);
      setInvites(invRes.invites);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }, [q, roleFilter, statusFilter]);

  // Debounce typing in the filters, but never delay the first load: waiting 120 ms before even
  // requesting data only prolonged the skeleton on every visit.
  const loadedOnce = useRef(false);
  useEffect(() => {
    if (!loadedOnce.current) {
      loadedOnce.current = true;
      void load();
      return;
    }
    const t = setTimeout(() => void load(), 120);
    return () => clearTimeout(t);
  }, [load]);

  const handleResetPassword = async (u: AdminUserSummary) => {
    try {
      const res = await runProtected(() => adminApi.resetPassword(u.id, { requirePasswordChange: true, tempPasswordTtlHours: 24 }));
      if (!res) return;
      setCopiedTemp(false);
      setTempCreds({
        username: res.username,
        temporaryPassword: res.temporaryPassword,
        expiresAt: res.tempPasswordExpiresAt,
        mustChange: res.mustChangePassword,
      });
      toast(`Temporary password issued for @${u.username}`);
      void load();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Password reset failed', 'error');
    }
  };

  const handleToggleStatus = async (u: AdminUserSummary) => {
    const action = u.status === 'active' ? 'suspend' : 'activate';
    try {
      const res = await runProtected(() => adminApi.setUserStatus(u.id, action));
      if (!res) return;
      toast(action === 'suspend' ? `@${u.username} suspended and signed out` : `@${u.username} restored`);
      void load();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not update status', 'error');
    }
  };

  const handleRevokeSessions = async (u: AdminUserSummary) => {
    try {
      const res = await runProtected(() => adminApi.revokeUserSessions(u.id));
      if (!res) return;
      toast(`Revoked active sessions for @${u.username}`);
      void load();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not revoke sessions', 'error');
    }
  };

  const handleInspect = async (u: AdminUserSummary) => {
    try {
      setInspectTarget(await adminApi.effectiveAccess(u.id));
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not inspect permissions', 'error');
    }
  };

  const handleCreateInvite = async () => {
    try {
      const res = await adminApi.createInvite();
      toast(`Invite code ${res.code} created`);
      void load();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not create invite', 'error');
    }
  };

  const handleRevokeInvite = async (code: string) => {
    try {
      await adminApi.revokeInvite(code);
      toast(`Invite ${code} revoked`);
      void load();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not revoke invite', 'error');
    }
  };

  const copyTemporaryPassword = async () => {
    if (!tempCreds) return;
    try {
      await navigator.clipboard.writeText(tempCreds.temporaryPassword);
      setCopiedTemp(true);
      toast('Temporary password copied');
    } catch {
      toast('Could not copy automatically — select and copy manually', 'error');
    }
  };

  const activeUsers = users.filter((u) => u.status === 'active');

  return (
    <div className="space-y-5">
      <PageHeader
        title="Users"
        description={`Create, invite, suspend, reset passwords, inspect effective permissions, and safely remove accounts (${activeUsers.length} of ${seatsTotal} active seats).`}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => void handleCreateInvite()}>
              <Plus size={14} /> New invite code
            </Button>
            <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
              <UserPlus size={14} /> Add person
            </Button>
          </>
        }
      />

      <Card>
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name, username, or email…"
              className="pl-8"
              aria-label="Search users"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Filter by role"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="min-h-8 rounded-md border border-neutral-200 bg-white px-2.5 text-[13px] pointer-coarse:min-h-11 dark:border-neutral-700 dark:bg-neutral-900"
            >
              <option value="all">All roles</option>
              <option value="owner">Owner</option>
              <option value="admin">Administrator</option>
              <option value="member">Member</option>
              <option value="guest">Guest</option>
            </select>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="min-h-8 rounded-md border border-neutral-200 bg-white px-2.5 text-[13px] pointer-coarse:min-h-11 dark:border-neutral-700 dark:bg-neutral-900"
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="removed">Removed</option>
            </select>
          </div>
        </div>

        {error && (
          <div role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        )}

        {loading && users.length === 0 ? (
          <div className="flex justify-center py-10">
            <Spinner size={18} />
          </div>
        ) : users.length === 0 ? (
          <EmptyNotice>No user accounts match the current filters.</EmptyNotice>
        ) : (
          <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
            {users.map((u) => {
              const isSelf = me?.id === u.id;
              const canManageTarget = actorRole === 'owner' || (u.workspaceRole !== 'owner' && u.workspaceRole !== 'admin');
              return (
                <div key={u.id} className="flex flex-col gap-3 py-3.5 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <Avatar name={u.name} color={u.color} size={34} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-neutral-900 dark:text-white">{u.name}</span>
                        <span className="text-xs text-neutral-500">@{u.username}</span>
                        {isSelf && <StatusBadge tone="info">You</StatusBadge>}
                        <RoleBadge role={u.workspaceRole} />
                        <UserStatusBadge status={u.status} />
                        {u.email && /@(gmail|googlemail)\.com$/i.test(u.email) && u.status === 'active' && !u.mfaEnabled && <StatusBadge tone="ok">Google sign-in</StatusBadge>}
                        {u.mfaEnabled && <StatusBadge tone="ok">MFA</StatusBadge>}
                        {u.mustChangePassword && <StatusBadge tone="warn">Password change required</StatusBadge>}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                        <span>{u.email || 'No email set (cannot use Google sign-in)'}</span>
                        <span>Last sign-in: {fmtDateTime(u.lastLoginAt)}</span>
                        <span>{u.activeSessions} session{u.activeSessions === 1 ? '' : 's'}</span>
                        <span>{u.crmCapabilitiesCount} CRM cap{u.crmCapabilitiesCount === 1 ? '' : 's'}</span>
                        <span>{u.groupsCount} group{u.groupsCount === 1 ? '' : 's'}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button variant="secondary" size="sm" onClick={() => void handleInspect(u)}>
                      <Shield size={13} /> Access
                    </Button>
                    {u.status !== 'removed' && canManageTarget && (
                      <>
                        <Button variant="secondary" size="sm" onClick={() => setEditUser(u)}>
                          Edit
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => void handleResetPassword(u)}>
                          <KeyRound size={13} /> Reset password
                        </Button>
                        {!isSelf && (
                          <Button variant="secondary" size="sm" onClick={() => void handleToggleStatus(u)}>
                            {u.status === 'active' ? (
                              <>
                                <UserX size={13} /> Suspend
                              </>
                            ) : (
                              <>
                                <UserCheck size={13} /> Restore
                              </>
                            )}
                          </Button>
                        )}
                        {u.activeSessions > 0 && !isSelf && (
                          <Button variant="ghost" size="sm" onClick={() => void handleRevokeSessions(u)}>
                            Revoke sessions
                          </Button>
                        )}
                        {!isSelf && (
                          <Button variant="danger" size="sm" onClick={() => setRemoveTarget(u)}>
                            <UserMinus size={13} /> Remove
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Hidden until the first load settles: before it, "No invitation codes issued yet" was false, and the
          card sat above the fold only to be pushed away when the user list arrived (layout shift on phones). */}
      <div className={loading && users.length === 0 ? 'invisible' : undefined}>
        <Card title="Workspace invitations" subtitle="Single-use invite codes for onboarding additional team members.">
          {invites.length === 0 ? (
            <EmptyNotice>No invitation codes issued yet.</EmptyNotice>
          ) : (
            <div className="divide-y divide-neutral-100 text-sm dark:divide-neutral-800">
              {invites.map((inv) => (
                <div key={inv.code} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="rounded bg-neutral-100 px-2 py-0.5 font-mono text-xs font-semibold dark:bg-neutral-800">
                      {inv.code}
                    </code>
                    {inv.used_by ? (
                      <StatusBadge tone="neutral">
                        Used by @{inv.used_by_username ?? inv.used_by} ({fmtDateTime(inv.used_at)})
                      </StatusBadge>
                    ) : (
                      <StatusBadge tone="ok">Active</StatusBadge>
                    )}
                    <span className="text-xs text-neutral-500">Created {fmtDateTime(inv.created_at)}</span>
                  </div>
                  {!inv.used_by && (
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          void navigator.clipboard.writeText(inv.code);
                          toast(`Copied invite ${inv.code}`);
                        }}
                      >
                        <Copy size={13} /> Copy
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => void handleRevokeInvite(inv.code)}>
                        <Trash2 size={13} /> Revoke
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {createOpen && (
        <CreateUserDialog
          actorRole={actorRole}
          onClose={() => setCreateOpen(false)}
          onCreated={(res) => {
            setCreateOpen(false);
            setCopiedTemp(false);
            if (res.temporaryPassword === null) {
              toast(`${res.user.name} can now sign in with Google using ${res.user.email}`);
              void load();
              return;
            }
            setTempCreds({
              username: res.user.username,
              temporaryPassword: res.temporaryPassword,
              expiresAt: res.tempPasswordExpiresAt,
              mustChange: res.mustChangePassword,
            });
            void load();
          }}
        />
      )}

      {editUser && (
        <EditUserDialog
          actorRole={actorRole}
          user={editUser}
          onClose={() => setEditUser(null)}
          onSaved={() => {
            setEditUser(null);
            void load();
          }}
        />
      )}

      {removeTarget && (
        <RemoveUserDialog
          user={removeTarget}
          candidates={activeUsers.filter((u) => u.id !== removeTarget.id)}
          onClose={() => setRemoveTarget(null)}
          onRemoved={() => {
            setRemoveTarget(null);
            void load();
          }}
        />
      )}

      {inspectTarget && (
        <Dialog title={`Effective access · @${inspectTarget.user.username}`} onClose={() => setInspectTarget(null)}>
          <div className="max-h-[70vh] space-y-4 overflow-y-auto pr-1 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <RoleBadge role={inspectTarget.user.workspaceRole} />
              <UserStatusBadge status={inspectTarget.user.status} />
              <StatusBadge tone={inspectTarget.user.mfaEnabled ? 'ok' : 'neutral'}>
                {inspectTarget.user.mfaEnabled ? 'MFA enabled' : 'MFA off'}
              </StatusBadge>
            </div>
            <div>
              <h3 className="text-xs font-semibold text-neutral-500">
                CRM capabilities ({inspectTarget.capabilities.filter((c) => c.held).length})
              </h3>
              {inspectTarget.capabilities.filter((c) => c.held).length === 0 ? (
                <p className="mt-1 text-xs text-neutral-500">No CRM capabilities granted.</p>
              ) : (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {inspectTarget.capabilities
                    .filter((c) => c.held)
                    .map((c) => (
                      <StatusBadge key={c.capability} tone={c.implicitOwner ? 'info' : 'ok'}>
                        {c.capability} ({c.implicitOwner ? 'owner' : (c.scope ?? '*')})
                      </StatusBadge>
                    ))}
                </div>
              )}
              <p className="mt-1.5 text-xs text-neutral-500">
                What this person can do in the CRM is granted in{' '}
                <Link to="/crm/settings/access" className="underline underline-offset-2 hover:text-neutral-900 dark:hover:text-white">
                  CRM → Settings → Access
                </Link>
                , not on this page.
              </p>
            </div>
            <div>
              <h3 className="text-xs font-semibold text-neutral-500">Spaces ({inspectTarget.spaces.length})</h3>
              {inspectTarget.spaces.length === 0 ? (
                <p className="mt-1 text-xs text-neutral-500">Default workspace access only.</p>
              ) : (
                <ul className="mt-1 space-y-1 text-xs">
                  {inspectTarget.spaces.map((s) => (
                    <li key={s.spaceId} className="flex items-center justify-between rounded bg-neutral-50 px-2.5 py-1.5 dark:bg-neutral-800/70">
                      <span>{s.spaceName}</span>
                      <span className="font-mono text-neutral-500">{s.role} · {s.access}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h3 className="text-xs font-semibold text-neutral-500">Groups ({inspectTarget.groups.length})</h3>
              {inspectTarget.groups.length === 0 ? (
                <p className="mt-1 text-xs text-neutral-500">Not a member of any administrative group.</p>
              ) : (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {inspectTarget.groups.map((g) => (
                    <StatusBadge key={g.id} tone="neutral">
                      {g.name} ({g.role})
                    </StatusBadge>
                  ))}
                </div>
              )}
            </div>
            <div>
              <h3 className="text-xs font-semibold text-neutral-500">
                Sessions ({inspectTarget.sessions.length}) &amp; Connected Apps ({inspectTarget.oauthGrants.length})
              </h3>
              <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
                {inspectTarget.sessions.length} active session(s), {inspectTarget.oauthGrants.length} OAuth/MCP grant(s).
              </p>
            </div>
          </div>
          <div className="mt-4 flex justify-end">
            <Button variant="secondary" size="sm" onClick={() => setInspectTarget(null)}>
              Close
            </Button>
          </div>
        </Dialog>
      )}

      {tempCreds && (
        <Dialog title="One-time temporary password" onClose={() => setTempCreds(null)}>
          <div className="space-y-3 text-sm">
            <p className="text-neutral-600 dark:text-neutral-300">
              Share this temporary password privately with <strong>@{tempCreds.username}</strong>. It is shown once and is never stored in plain text.
            </p>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-700 dark:bg-neutral-800">
              <code className="break-all font-mono text-sm font-semibold text-neutral-900 dark:text-white">
                {tempCreds.temporaryPassword}
              </code>
              <Button variant="secondary" size="sm" onClick={() => void copyTemporaryPassword()}>
                {copiedTemp ? <Check size={14} /> : <Copy size={14} />}
                {copiedTemp ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <ul className="space-y-1 text-xs text-neutral-500 dark:text-neutral-400">
              <li>Password change required on next sign-in: <strong>{tempCreds.mustChange ? 'Yes' : 'No'}</strong></li>
              <li>Expires: <strong>{fmtDateTime(tempCreds.expiresAt)}</strong></li>
            </ul>
            <div className="flex justify-end pt-2">
              <Button variant="primary" size="sm" onClick={() => setTempCreds(null)}>
                Done
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function CreateUserDialog({
  actorRole,
  onClose,
  onCreated,
}: {
  actorRole: 'owner' | 'admin';
  onClose: () => void;
  onCreated: (res: Awaited<ReturnType<typeof adminApi.createUser>>) => void;
}) {
  const { runProtected } = useAdminCenter();
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [workspaceRole, setWorkspaceRole] = useState<WorkspaceCanonicalRole>('member');
  const [requirePasswordChange, setRequirePasswordChange] = useState(true);
  const [ttlHours, setTtlHours] = useState(24);
  const [signIn, setSignIn] = useState<'google' | 'password'>('google');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const google = signIn === 'google';
  // Suggest a username from the email until one is typed.
  const [usernameTouched, setUsernameTouched] = useState(false);
  const suggested = email.trim().toLowerCase().split('@')[0].replace(/[^a-z0-9_.-]/g, '').slice(0, 32);
  const effectiveUsername = usernameTouched ? username : username || suggested;
  const notGoogleMail = google && /@/.test(email) && !/@(gmail|googlemail)\.com\s*$/i.test(email);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await runProtected(() =>
        adminApi.createUser({
          username: effectiveUsername.trim().toLowerCase(),
          name: name.trim(),
          email: email.trim() || null,
          workspaceRole,
          requirePasswordChange,
          tempPasswordTtlHours: ttlHours,
          signIn,
        }),
      );
      if (res) onCreated(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Add a person" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <fieldset className="grid grid-cols-2 gap-2" aria-label="How they sign in">
          {([['google', 'Google', 'Recommended. No password to share.'], ['password', 'Password', 'You hand over a temporary password.']] as const).map(([value, label, hint]) => (
            <label
              key={value}
              className={`flex min-h-11 cursor-pointer flex-col gap-0.5 rounded-lg border p-2.5 text-xs transition-colors ${signIn === value ? 'border-neutral-900 bg-neutral-50 dark:border-white dark:bg-neutral-800' : 'border-neutral-200 dark:border-neutral-700'}`}
            >
              <span className="flex items-center gap-2 text-sm font-medium text-neutral-900 dark:text-white">
                <input type="radio" name="sign-in" value={value} checked={signIn === value} onChange={() => setSignIn(value)} />
                {label}
              </span>
              <span className="text-neutral-500 dark:text-neutral-400">{hint}</span>
            </label>
          ))}
        </fieldset>
        <Field label="Full name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Asha Menon" required autoFocus />
        </Field>
        <Field
          label={google ? 'Google email' : 'Email (optional)'}
          hint={google ? 'They press “Continue with Google” and choose this account. Only this address can sign in as them.' : 'Adding an email also lets them use Google sign-in later.'}
        >
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="asha@gmail.com" required={google} autoComplete="off" />
        </Field>
        {notGoogleMail && (
          <p role="note" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
            This is not a Gmail address. It works only if it is a Google Workspace account. If unsure, use their Gmail.
          </p>
        )}
        <Field label="Username" hint="Shown as @name in the workspace. 3–32 lowercase letters, digits, dots, underscores or hyphens.">
          <Input
            value={effectiveUsername}
            onChange={(e) => {
              setUsernameTouched(true);
              setUsername(e.target.value);
            }}
            placeholder="asha"
            required
          />
        </Field>
        <Field label="Workspace role" hint="Administrators do not automatically receive finance or restricted CRM capabilities.">
          <select
            value={workspaceRole}
            onChange={(e) => setWorkspaceRole(e.target.value as WorkspaceCanonicalRole)}
            className="min-h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          >
            {actorRole === 'owner' && <option value="owner">Owner</option>}
            {actorRole === 'owner' && <option value="admin">Administrator</option>}
            <option value="member">Member</option>
            <option value="guest">Guest</option>
          </select>
        </Field>
        {!google && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-200 p-3 text-xs dark:border-neutral-800">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={requirePasswordChange}
              onChange={(e) => setRequirePasswordChange(e.target.checked)}
            />
            <span>Require password change on first sign-in</span>
          </label>
          <label className="flex items-center gap-1.5">
            <span>Expires (hours):</span>
            <input
              type="number"
              min={1}
              max={168}
              value={ttlHours}
              onChange={(e) => setTtlHours(Number(e.target.value) || 24)}
              className="w-16 rounded border border-neutral-200 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-900"
            />
          </label>
        </div>}
        {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={busy}>
            {busy ? 'Adding…' : google ? 'Add and allow Google sign-in' : 'Add & generate password'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function EditUserDialog({
  actorRole,
  user,
  onClose,
  onSaved,
}: {
  actorRole: 'owner' | 'admin';
  user: AdminUserSummary;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { runProtected } = useAdminCenter();
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email ?? '');
  const [workspaceRole, setWorkspaceRole] = useState<WorkspaceCanonicalRole>(user.workspaceRole);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await runProtected(() =>
        adminApi.updateUser(user.id, {
          name: name.trim(),
          email: email.trim() || null,
          workspaceRole,
        }),
      );
      if (res) {
        toast(`Updated @${user.username}`);
        onSaved();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={`Edit @${user.username}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Full name">
          <Input value={name} onChange={(e) => setName(e.target.value)} required />
        </Field>
        <Field label="Email (also their Google sign-in)" hint="Only this Google account can sign in as them: a Gmail address, or a Google Workspace one. Changing it asks for your password.">
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@gmail.com" />
        </Field>
        <Field label="Workspace role">
          <select
            value={workspaceRole}
            onChange={(e) => setWorkspaceRole(e.target.value as WorkspaceCanonicalRole)}
            className="min-h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          >
            {actorRole === 'owner' && <option value="owner">Owner</option>}
            {actorRole === 'owner' && <option value="admin">Administrator</option>}
            <option value="member">Member</option>
            <option value="guest">Guest</option>
          </select>
        </Field>
        {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={busy}>
            {busy ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RemoveUserDialog({
  user,
  candidates,
  onClose,
  onRemoved,
}: {
  user: AdminUserSummary;
  candidates: AdminUserSummary[];
  onClose: () => void;
  onRemoved: () => void;
}) {
  const { runProtected } = useAdminCenter();
  const [reassignTo, setReassignTo] = useState(candidates[0]?.id ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await runProtected(() =>
        adminApi.removeUser(user.id, {
          reassignToUserId: reassignTo || null,
          reason: reason.trim() || undefined,
        }),
      );
      if (res) {
        toast(`Removed @${user.username}; records preserved (${res.tasksReassigned} task(s) reassigned)`);
        onRemoved();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Removal failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={`Safely remove @${user.username}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3 text-sm">
        <p className="text-neutral-600 dark:text-neutral-300">
          This permanently disables sign-in, revokes active sessions, OAuth grants, space memberships and explicit CRM capabilities, while{' '}
          <strong>preserving all historical Workspace pages, CRM records, conversations, financial ledger entries, and audit logs</strong>.
        </p>
        <Field label="Reassign open tasks, conversations & Rebirth coordination to">
          <select
            value={reassignTo}
            onChange={(e) => setReassignTo(e.target.value)}
            className="min-h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          >
            <option value="">Leave unassigned</option>
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} (@{c.username})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Audit reason (optional)">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Offboarding or role transition" />
        </Field>
        {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" size="sm" disabled={busy}>
            {busy ? 'Removing…' : 'Confirm safe removal'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
