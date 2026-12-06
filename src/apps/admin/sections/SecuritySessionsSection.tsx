import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Copy, KeyRound, ShieldCheck, Trash2 } from 'lucide-react';
import type { AuthPolicyDto } from '../../../../shared/adminCenter';
import { toast } from '../../../core/files';
import { Button, Field, Input, Spinner } from '../../../core/ui';
import { adminApi } from '../api';
import { Card, EmptyNotice, fmtDateTime, PageHeader, RoleBadge, StatusBadge, useAdminCenter, SectionLoading } from '../ui';

export function SecuritySection() {
  const { runProtected } = useAdminCenter();
  const [policy, setPolicy] = useState<AuthPolicyDto | null>(null);
  const [mfaEnrolledUsers, setMfaEnrolledUsers] = useState(0);
  const [throttles, setThrottles] = useState(0);
  const [myMfa, setMyMfa] = useState<{ enabled: boolean; enabledAt: number | null; remainingRecoveryCodes: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Own password change
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);

  // MFA enrollment
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disablePw, setDisablePw] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pol, mfa] = await Promise.all([adminApi.authPolicy(), adminApi.mfaStatus()]);
      setPolicy(pol.policy);
      setMfaEnrolledUsers(pol.mfaEnrolledUsers);
      setThrottles(pol.activeLoginThrottleEntries);
      setMyMfa(mfa);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to load security policy', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const savePolicy = async (e: FormEvent) => {
    e.preventDefault();
    if (!policy) return;
    setSavingPolicy(true);
    try {
      const res = await runProtected(() => adminApi.updateAuthPolicy(policy));
      if (res) {
        setPolicy(res.policy);
        toast('Authentication policy updated');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save policy', 'error');
    } finally {
      setSavingPolicy(false);
    }
  };

  const changeOwnPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (newPw !== confirmPw) {
      toast('New passwords do not match', 'error');
      return;
    }
    setPwBusy(true);
    try {
      await adminApi.changeOwnPassword(curPw, newPw);
      setCurPw('');
      setNewPw('');
      setConfirmPw('');
      toast('Password updated and other sessions signed out');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not change password', 'error');
    } finally {
      setPwBusy(false);
    }
  };

  const beginMfa = async () => {
    setMfaBusy(true);
    try {
      setMfaSetup(await adminApi.mfaSetup());
      setRecoveryCodes(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not start authenticator setup', 'error');
    } finally {
      setMfaBusy(false);
    }
  };

  const confirmMfa = async (e: FormEvent) => {
    e.preventDefault();
    setMfaBusy(true);
    try {
      const res = await adminApi.mfaEnable(totpCode.trim());
      setRecoveryCodes(res.recoveryCodes);
      setMfaSetup(null);
      setTotpCode('');
      toast('Authenticator two-factor sign-in enabled');
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Invalid authenticator code', 'error');
    } finally {
      setMfaBusy(false);
    }
  };

  const disableMfa = async (e: FormEvent) => {
    e.preventDefault();
    setMfaBusy(true);
    try {
      await adminApi.mfaDisable(disablePw);
      setDisablePw('');
      setRecoveryCodes(null);
      toast('Two-factor sign-in disabled');
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not disable MFA', 'error');
    } finally {
      setMfaBusy(false);
    }
  };

  if (loading && !policy) return <SectionLoading title="Authentication and security" description="Password policy, session lifetime, login protection, personal password update, and optional TOTP authenticator MFA." />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Authentication and security"
        description="Password policy, session lifetime, login protection, personal password update, and optional TOTP authenticator MFA."
      />

      {policy && (
        <Card
          title="Workspace authentication policy"
          subtitle={`${mfaEnrolledUsers} MFA-enrolled user(s) · ${throttles} active login throttle window(s). Saving requires administrator password confirmation.`}
        >
          <form onSubmit={savePolicy} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Minimum password length">
                <Input
                  type="number"
                  min={8}
                  max={64}
                  value={policy.minPasswordLength}
                  onChange={(e) => setPolicy({ ...policy, minPasswordLength: Number(e.target.value) || 12 })}
                />
              </Field>
              <Field label="Temp password expiry (hours)">
                <Input
                  type="number"
                  min={1}
                  max={168}
                  value={policy.tempPasswordTtlHours}
                  onChange={(e) => setPolicy({ ...policy, tempPasswordTtlHours: Number(e.target.value) || 24 })}
                />
              </Field>
              <Field label="Max failed attempts">
                <Input
                  type="number"
                  min={3}
                  max={20}
                  value={policy.maxFailedAttempts}
                  onChange={(e) => setPolicy({ ...policy, maxFailedAttempts: Number(e.target.value) || 5 })}
                />
              </Field>
              <Field label="Re-auth window (minutes)">
                <Input
                  type="number"
                  min={5}
                  max={60}
                  value={policy.reauthWindowMinutes}
                  onChange={(e) => setPolicy({ ...policy, reauthWindowMinutes: Number(e.target.value) || 15 })}
                />
              </Field>
            </div>
            <div className="flex flex-wrap gap-4 text-xs text-neutral-700 dark:text-neutral-300">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={policy.requireMixedCase}
                  onChange={(e) => setPolicy({ ...policy, requireMixedCase: e.target.checked })}
                />
                Require upper &amp; lowercase letters
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={policy.requireNumber}
                  onChange={(e) => setPolicy({ ...policy, requireNumber: e.target.checked })}
                />
                Require a number
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={policy.requireSymbol}
                  onChange={(e) => setPolicy({ ...policy, requireSymbol: e.target.checked })}
                />
                Require a symbol
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={policy.mfaMode === 'recommended'}
                  onChange={(e) => setPolicy({ ...policy, mfaMode: e.target.checked ? 'recommended' : 'optional' })}
                />
                Recommend authenticator MFA for owners &amp; admins
              </label>
            </div>
            <div className="flex justify-end">
              <Button type="submit" variant="primary" size="sm" disabled={savingPolicy}>
                {savingPolicy ? 'Saving…' : 'Save authentication policy'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Change your own password" subtitle="Immediately rotates your password and revokes other browser sessions.">
          <form onSubmit={changeOwnPassword} className="space-y-3">
            <Field label="Current password">
              <Input type="password" value={curPw} onChange={(e) => setCurPw(e.target.value)} autoComplete="current-password" required />
            </Field>
            <Field label="New password" hint="At least 12 characters with mixed case and a digit.">
              <Input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" required minLength={12} />
            </Field>
            <Field label="Confirm new password">
              <Input type="password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} autoComplete="new-password" required minLength={12} />
            </Field>
            <div className="flex justify-end">
              <Button type="submit" variant="primary" size="sm" disabled={pwBusy}>
                <KeyRound size={14} /> {pwBusy ? 'Updating…' : 'Update password'}
              </Button>
            </div>
          </form>
        </Card>

        <Card
          title="Two-factor authentication (TOTP)"
          subtitle="Optional standards-based authenticator app protection with single-use recovery codes."
          actions={
            <StatusBadge tone={myMfa?.enabled ? 'ok' : 'neutral'}>
              {myMfa?.enabled ? 'Enabled' : 'Not enrolled'}
            </StatusBadge>
          }
        >
          {myMfa?.enabled ? (
            <div className="space-y-3 text-sm">
              <p className="text-xs text-neutral-600 dark:text-neutral-400">
                Enabled on {fmtDateTime(myMfa.enabledAt)} · {myMfa.remainingRecoveryCodes} unused recovery code(s) remaining.
              </p>
              <form onSubmit={disableMfa} className="space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
                <Field label="Disable MFA (confirm your password)">
                  <Input type="password" value={disablePw} onChange={(e) => setDisablePw(e.target.value)} autoComplete="current-password" required />
                </Field>
                <Button type="submit" variant="danger" size="sm" disabled={mfaBusy}>
                  Disable two-factor authentication
                </Button>
              </form>
            </div>
          ) : mfaSetup ? (
            <form onSubmit={confirmMfa} className="space-y-3 text-xs">
              <p className="text-neutral-600 dark:text-neutral-300">
                Add this secret key to your authenticator app (1Password, Apple Passwords, Bitwarden, Google Authenticator, or Authy), then enter the 6-digit code to activate.
              </p>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-neutral-50 p-2.5 dark:border-neutral-700 dark:bg-neutral-800">
                <code className="break-all font-mono text-xs font-semibold">{mfaSetup.secret}</code>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard.writeText(mfaSetup.secret);
                    toast('Authenticator key copied');
                  }}
                >
                  <Copy size={13} /> Copy
                </Button>
              </div>
              <Field label="6-digit verification code">
                <Input value={totpCode} onChange={(e) => setTotpCode(e.target.value)} placeholder="123456" inputMode="numeric" required />
              </Field>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" size="sm" onClick={() => setMfaSetup(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={mfaBusy}>
                  Verify &amp; enable MFA
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-3 text-xs text-neutral-600 dark:text-neutral-400">
              <p>
                Authenticator-app MFA is optional and uses built-in Web Crypto TOTP with zero third-party SMS costs. Enabling it will never lock out other admins.
              </p>
              <Button variant="secondary" size="sm" onClick={() => void beginMfa()} disabled={mfaBusy}>
                <ShieldCheck size={14} /> Set up authenticator app
              </Button>
            </div>
          )}

          {recoveryCodes && (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <div className="font-semibold">Save these one-time recovery codes now</div>
              <p className="mt-0.5 opacity-90">They will not be displayed again after you leave this page.</p>
              <div className="mt-2 grid grid-cols-2 gap-1.5 font-mono">
                {recoveryCodes.map((c) => (
                  <code key={c} className="rounded bg-white/80 px-2 py-1 text-center dark:bg-neutral-900/80">
                    {c}
                  </code>
                ))}
              </div>
              <Button
                variant="secondary"
                size="sm"
                className="mt-2"
                onClick={() => {
                  void navigator.clipboard.writeText(recoveryCodes.join('\n'));
                  toast('Recovery codes copied');
                }}
              >
                <Copy size={13} /> Copy all codes
              </Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

export function SessionsSection() {
  const { runProtected } = useAdminCenter();
  const [sessions, setSessions] = useState<Awaited<ReturnType<typeof adminApi.listSessions>>['sessions']>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.listSessions();
      setSessions(res.sessions);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to load sessions', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const revokeOne = async (id: string) => {
    try {
      const res = await runProtected(() => adminApi.revokeSession(id));
      if (!res) return;
      toast('Session revoked');
      void load();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not revoke session', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Active sessions"
        description="Inspect active browser and device sessions across all accounts and revoke sessions immediately."
      />

      <Card>
        {loading && sessions.length === 0 ? (
          <div className="flex justify-center py-10">
            <Spinner size={18} />
          </div>
        ) : sessions.length === 0 ? (
          <EmptyNotice>No active sessions found.</EmptyNotice>
        ) : (
          <div className="divide-y divide-neutral-100 text-sm dark:divide-neutral-800">
            {sessions.map((s) => (
              <div key={s.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-neutral-900 dark:text-white">{s.userName}</span>
                    <span className="text-xs text-neutral-500">@{s.username}</span>
                    <RoleBadge role={s.workspaceRole} />
                    {s.current && <StatusBadge tone="ok">Current session</StatusBadge>}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-neutral-500">
                    <span>Device: {s.device}</span>
                    <span>Signed in: {fmtDateTime(s.createdAt)}</span>
                    <span>Last seen: {fmtDateTime(s.lastSeenAt)}</span>
                    <span>Expires: {fmtDateTime(s.expiresAt)}</span>
                  </div>
                </div>
                <Button variant="secondary" size="sm" disabled={s.current} onClick={() => void revokeOne(s.id)}>
                  <Trash2 size={13} /> {s.current ? 'This session' : 'Revoke'}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
