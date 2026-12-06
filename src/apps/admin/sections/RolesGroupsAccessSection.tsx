import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Plus, Trash2, UserPlus } from 'lucide-react';
import type { AdminEffectiveAccess, AdminGroupDto, AdminUserSummary } from '../../../../shared/adminCenter';
import type { CrmCapability } from '../../../../shared/crm/capabilities';
import { toast } from '../../../core/files';
import { Button, Dialog, Field, Input, Spinner } from '../../../core/ui';
import { adminApi } from '../api';
import { Card, EmptyNotice, PageHeader, RoleBadge, StatusBadge, useAdminCenter, SectionLoading } from '../ui';

export function RolesSection() {
  const { actorRole, runProtected } = useAdminCenter();
  const [rolesData, setRolesData] = useState<Awaited<ReturnType<typeof adminApi.roles>> | null>(null);
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [access, setAccess] = useState<AdminEffectiveAccess | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [r, u] = await Promise.all([adminApi.roles(), adminApi.listUsers({ status: 'active' })]);
      setRolesData(r);
      setUsers(u.users);
      setSelectedUserId((prev) => prev || u.users[0]?.id || '');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to load roles', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadUserAccess = useCallback(async (uid: string) => {
    if (!uid) {
      setAccess(null);
      return;
    }
    try {
      setAccess(await adminApi.effectiveAccess(uid));
    } catch {
      setAccess(null);
    }
  }, []);

  useEffect(() => {
    if (selectedUserId) void loadUserAccess(selectedUserId);
  }, [selectedUserId, loadUserAccess]);

  const toggleCapability = async (cap: CrmCapability, hasExplicit: boolean) => {
    if (!selectedUserId) return;
    try {
      const res = await runProtected(() =>
        hasExplicit ? adminApi.revokeCapability(selectedUserId, cap, '*') : adminApi.grantCapability(selectedUserId, cap, '*'),
      );
      if (!res) return;
      toast(hasExplicit ? `Revoked ${cap}` : `Granted ${cap}`);
      await Promise.all([load(), loadUserAccess(selectedUserId)]);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Capability update failed', 'error');
    }
  };

  if (loading && !rolesData) return <SectionLoading title="Roles and permissions" description="Workspace role boundaries and explicit CRM capabilities. Administrator roles never auto-grant finance or restricted capabilities." />;

  const selectedUser = users.find((u) => u.id === selectedUserId) ?? null;
  const explicitSet = new Set(
    (access?.capabilities ?? []).filter((c) => c.held && !c.implicitOwner).map((c) => c.capability),
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Roles and permissions"
        description="Workspace role boundaries and explicit CRM capabilities. Administrator roles never auto-grant finance or restricted capabilities."
      />

      <div className="grid gap-3 md:grid-cols-2">
        {(rolesData?.roles ?? []).map((r) => (
          <Card key={r.id}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <RoleBadge role={r.id} />
                  <span className="text-xs text-neutral-500">
                    {r.holders} account{r.holders === 1 ? '' : 's'}
                  </span>
                </div>
                <p className="mt-2 text-xs text-neutral-600 dark:text-neutral-300">{r.description}</p>
              </div>
              <div className="flex flex-col items-end gap-1">
                <StatusBadge tone={r.canAccessAdminCenter ? 'info' : 'neutral'}>
                  {r.canAccessAdminCenter ? 'Admin Center' : 'Standard'}
                </StatusBadge>
                <StatusBadge tone={r.implicitFinance ? 'warn' : 'ok'}>
                  {r.implicitFinance ? 'Implicit finance' : 'Explicit finance only'}
                </StatusBadge>
              </div>
            </div>
          </Card>
        ))}
      </div>

      <Card
        title="CRM capability assignments"
        subtitle="Select a user to inspect or adjust explicit CRM capabilities. Sensitive finance, export, and capability-management grants require password confirmation."
        actions={
          <select
            aria-label="Select user for capability management"
            value={selectedUserId}
            onChange={(e) => setSelectedUserId(e.target.value)}
            className="min-h-10 rounded-lg border border-neutral-200 bg-white px-3 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          >
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} (@{u.username}) · {u.workspaceRole}
              </option>
            ))}
          </select>
        }
      >
        {selectedUser?.workspaceRole === 'owner' && (
          <p className="mb-3 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
            @{selectedUser.username} is a Workspace Owner and implicitly holds all 13 CRM capabilities. Explicit grants below remain useful if this account is ever downgraded.
          </p>
        )}
        <div className="divide-y divide-neutral-100 text-sm dark:divide-neutral-800">
          {(rolesData?.capabilities ?? []).map((c) => {
            const hasExplicit = explicitSet.has(c.capability);
            const ownerOnlyCap = c.capability === 'crm.capabilities.manage';
            const disabled = ownerOnlyCap && actorRole !== 'owner';
            return (
              <div key={c.capability} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-neutral-900 dark:text-white">{c.label}</span>
                    <code className="text-[11px] text-neutral-500">{c.capability}</code>
                    {c.sensitive && <StatusBadge tone="warn">Sensitive</StatusBadge>}
                  </div>
                  <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                    {c.description} · {c.totalEffectiveHolders} effective holder{c.totalEffectiveHolders === 1 ? '' : 's'}
                  </p>
                </div>
                {selectedUser && (
                  <div className="flex shrink-0 items-center gap-2">
                    {selectedUser.workspaceRole === 'owner' && !hasExplicit && (
                      <StatusBadge tone="info">Implicit (Owner)</StatusBadge>
                    )}
                    <Button
                      variant={hasExplicit ? 'secondary' : 'primary'}
                      size="sm"
                      disabled={disabled}
                      onClick={() => void toggleCapability(c.capability, hasExplicit)}
                    >
                      {hasExplicit ? 'Revoke grant' : 'Grant'}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}

export function GroupsSection() {
  const [groups, setGroups] = useState<AdminGroupDto[]>([]);
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [memberPicker, setMemberPicker] = useState<{ groupId: string; userId: string; role: 'lead' | 'member' } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [gRes, uRes] = await Promise.all([adminApi.listGroups(), adminApi.listUsers({ status: 'active' })]);
      setGroups(gRes.groups);
      setUsers(uRes.users);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to load groups', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDelete = async (g: AdminGroupDto) => {
    try {
      await adminApi.deleteGroup(g.id);
      toast(`Deleted group "${g.name}"`);
      void load();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Delete failed', 'error');
    }
  };

  const handleAddMember = async (e: FormEvent) => {
    e.preventDefault();
    if (!memberPicker || !memberPicker.userId) return;
    try {
      await adminApi.addGroupMember(memberPicker.groupId, memberPicker.userId, memberPicker.role);
      toast('Member added to group');
      setMemberPicker(null);
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not add member', 'error');
    }
  };

  const handleRemoveMember = async (groupId: string, userId: string) => {
    try {
      await adminApi.removeGroupMember(groupId, userId);
      toast('Member removed');
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not remove member', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Groups and teams"
        description="Organise operational teams, programme cohorts, and governance groups for clear responsibility mapping."
        actions={
          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus size={14} /> Create group
          </Button>
        }
      />

      {loading && groups.length === 0 ? (
        <div className="flex justify-center py-12">
          <Spinner size={18} />
        </div>
      ) : groups.length === 0 ? (
        <EmptyNotice>No groups configured yet. Create a team or programme group to organise collaborators.</EmptyNotice>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {groups.map((g) => (
            <Card
              key={g.id}
              title={g.name}
              subtitle={g.description || `${g.kind} group`}
              actions={
                <>
                  <StatusBadge tone="info">{g.kind}</StatusBadge>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setMemberPicker({ groupId: g.id, userId: users[0]?.id ?? '', role: 'member' })}
                  >
                    <UserPlus size={13} /> Add
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => void handleDelete(g)} aria-label={`Delete ${g.name}`}>
                    <Trash2 size={13} />
                  </Button>
                </>
              }
            >
              {g.members.length === 0 ? (
                <p className="text-xs text-neutral-500">No members assigned yet.</p>
              ) : (
                <ul className="divide-y divide-neutral-100 text-xs dark:divide-neutral-800">
                  {g.members.map((m) => (
                    <li key={m.userId} className="flex items-center justify-between py-2">
                      <div>
                        <span className="font-medium text-neutral-900 dark:text-white">{m.name}</span>{' '}
                        <span className="text-neutral-500">@{m.username}</span>{' '}
                        <StatusBadge tone={m.role === 'lead' ? 'info' : 'neutral'}>{m.role}</StatusBadge>
                      </div>
                      <Button variant="ghost" size="sm" onClick={() => void handleRemoveMember(g.id, m.userId)}>
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ))}
        </div>
      )}

      {createOpen && (
        <CreateGroupDialog
          onClose={() => setCreateOpen(false)}
          onCreated={() => {
            setCreateOpen(false);
            void load();
          }}
        />
      )}

      {memberPicker && (
        <Dialog title="Add group member" onClose={() => setMemberPicker(null)}>
          <form onSubmit={handleAddMember} className="space-y-3">
            <Field label="User">
              <select
                value={memberPicker.userId}
                onChange={(e) => setMemberPicker({ ...memberPicker, userId: e.target.value })}
                className="min-h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm dark:border-neutral-700 dark:bg-neutral-900"
              >
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} (@{u.username})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Group role">
              <select
                value={memberPicker.role}
                onChange={(e) => setMemberPicker({ ...memberPicker, role: e.target.value as 'lead' | 'member' })}
                className="min-h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm dark:border-neutral-700 dark:bg-neutral-900"
              >
                <option value="member">Member</option>
                <option value="lead">Lead</option>
              </select>
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => setMemberPicker(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm">
                Add member
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}

function CreateGroupDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [kind, setKind] = useState<'team' | 'programme' | 'governance'>('team');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi.createGroup({ name: name.trim(), description: description.trim(), kind });
      toast(`Created group "${name.trim()}"`);
      onCreated();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to create group', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Create group" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Group name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Rebirth Operations" required autoFocus />
        </Field>
        <Field label="Kind">
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as 'team' | 'programme' | 'governance')}
            className="min-h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          >
            <option value="team">Team</option>
            <option value="programme">Programme</option>
            <option value="governance">Governance</option>
          </select>
        </Field>
        <Field label="Description">
          <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Coordinators managing Rebirth editions and guests" />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={busy}>
            {busy ? 'Creating…' : 'Create group'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function AccessSection() {
  const { runProtected } = useAdminCenter();
  const [data, setData] = useState<Awaited<ReturnType<typeof adminApi.spacesAccess>> | null>(null);
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [assigning, setAssigning] = useState<{
    spaceId: string;
    spaceName: string;
    userId: string;
    role: 'owner' | 'editor' | 'commenter' | 'viewer';
    access: 'allow' | 'deny';
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, u] = await Promise.all([adminApi.spacesAccess(), adminApi.listUsers({ status: 'active' })]);
      setData(s);
      setUsers(u.users);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to load access matrix', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submitMember = async (e: FormEvent) => {
    e.preventDefault();
    if (!assigning || !assigning.userId) return;
    try {
      const res = await runProtected(() =>
        adminApi.setSpaceMember({
          spaceId: assigning.spaceId,
          userId: assigning.userId,
          role: assigning.role,
          access: assigning.access,
        }),
      );
      if (!res) return;
      toast(`Updated membership for ${assigning.spaceName}`);
      setAssigning(null);
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update membership', 'error');
    }
  };

  if (loading && !data) return <SectionLoading title="Workspace and programme access" description="Inspect and manage space-level roles and view registered TCG programmes." />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Workspace and programme access"
        description={`Inspect and manage space-level roles and view registered TCG programmes (permissions ${data?.permissionsActive ? 'active' : 'standard'}, generation ${data?.generation ?? 1}).`}
      />

      <Card title="Workspace spaces" subtitle="Space membership grants and explicit allow/deny overrides.">
        {(data?.spaces ?? []).length === 0 ? (
          <EmptyNotice>No spaces configured.</EmptyNotice>
        ) : (
          <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
            {(data?.spaces ?? []).map((sp) => (
              <div key={sp.id} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-neutral-900 dark:text-white">{sp.name}</span>
                      <StatusBadge tone="neutral">Default: {sp.defaultAccess}</StatusBadge>
                      {sp.guestDirectoryRestricted && <StatusBadge tone="warn">Guest-restricted</StatusBadge>}
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setAssigning({
                        spaceId: sp.id,
                        spaceName: sp.name,
                        userId: users[0]?.id ?? '',
                        role: 'editor',
                        access: 'allow',
                      })
                    }
                  >
                    Assign member
                  </Button>
                </div>
                {sp.members.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {sp.members.map((m) => (
                      <StatusBadge key={m.userId} tone={m.access === 'deny' ? 'danger' : 'ok'}>
                        @{m.username}: {m.role} ({m.access})
                      </StatusBadge>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title={`TCG Programmes (${data?.programmes.length ?? 0})`} subtitle="Canonical programme registry linked across CRM events, bookings, and conversations.">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(data?.programmes ?? []).map((p) => (
            <div key={p.slug} className="flex items-center justify-between rounded-lg border border-neutral-200/80 px-3 py-2 text-xs dark:border-neutral-800">
              <div className="min-w-0">
                <div className="truncate font-medium text-neutral-900 dark:text-white">{p.name}</div>
                <div className="truncate text-neutral-500">{p.workArea || p.slug}</div>
              </div>
              <StatusBadge tone={p.active ? 'ok' : 'neutral'}>{p.active ? 'Active' : 'Inactive'}</StatusBadge>
            </div>
          ))}
        </div>
      </Card>

      {assigning && (
        <Dialog title={`Assign member · ${assigning.spaceName}`} onClose={() => setAssigning(null)}>
          <form onSubmit={submitMember} className="space-y-3">
            <Field label="User">
              <select
                value={assigning.userId}
                onChange={(e) => setAssigning({ ...assigning, userId: e.target.value })}
                className="min-h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm dark:border-neutral-700 dark:bg-neutral-900"
              >
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} (@{u.username})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Space role">
              <select
                value={assigning.role}
                onChange={(e) => setAssigning({ ...assigning, role: e.target.value as 'owner' | 'editor' | 'commenter' | 'viewer' })}
                className="min-h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm dark:border-neutral-700 dark:bg-neutral-900"
              >
                <option value="owner">Owner</option>
                <option value="editor">Editor</option>
                <option value="commenter">Commenter</option>
                <option value="viewer">Viewer</option>
              </select>
            </Field>
            <Field label="Access rule">
              <select
                value={assigning.access}
                onChange={(e) => setAssigning({ ...assigning, access: e.target.value as 'allow' | 'deny' })}
                className="min-h-10 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm dark:border-neutral-700 dark:bg-neutral-900"
              >
                <option value="allow">Allow</option>
                <option value="deny">Deny</option>
              </select>
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => setAssigning(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm">
                Save access
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
