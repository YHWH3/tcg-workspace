import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, api } from './api';
import { finishGoogleSignIn, signIn, signUp } from './auth';
import { APP_NAME } from './config';
import { Button, Field, Input, Spinner } from './ui';
import { cn } from './utils';

type Mode = 'login' | 'join';

const GOOGLE_ERRORS: Record<string, string> = {
  cancelled: 'Google sign-in was cancelled.',
  expired: 'This sign-in took too long or was opened in another browser. Try again.',
  not_allowed: "This Google account isn't approved for this workspace yet. Ask an administrator to add your Google email in Admin Center, or choose another account.",
  mfa: 'This account uses two-factor verification. Sign in with your username, password and code.',
  failed: 'Google sign-in could not be completed. Try again.',
};

export function AuthScreen() {
  const [status, setStatus] = useState<{ needsBootstrap: boolean; seatsUsed?: number; googleSignIn?: boolean } | null>(null);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    api<{ needsBootstrap: boolean; seatsUsed: number; googleSignIn?: boolean }>('/api/auth/status')
      .then(setStatus)
      .catch(() => setOffline(true));
  }, []);

  useEffect(() => {
    const url = new URL(location.href), result = url.searchParams.get('google');
    if (!result) return;
    // Strip the marker first so a reload never repeats a finished attempt.
    url.searchParams.delete('google');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    if (result !== 'ok') return setGoogleError(GOOGLE_ERRORS[result] ?? GOOGLE_ERRORS.failed);
    setFinishing(true);
    finishGoogleSignIn()
      .catch((e) => setGoogleError(e instanceof ApiError ? e.message : GOOGLE_ERRORS.failed))
      .finally(() => setFinishing(false));
  }, []);

  if (offline) {
    return (
      <Center>
        <Logo />
        <p className="text-sm font-medium">You're offline</p>
        <p className="max-w-60 text-center text-xs text-neutral-400">This device has no saved session. Connect to sign in.</p>
      </Center>
    );
  }
  if (!status || finishing) {
    return (
      <Center>
        <Spinner size={20} />
      </Center>
    );
  }
  if (status.needsBootstrap) return <BootstrapForm />;
  return <LoginJoin seatsUsed={status.seatsUsed ?? 0} google={status.googleSignIn === true} googleError={googleError} />;
}

function Center({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 p-6">
      {children}
    </div>
  );
}

function Logo() {
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-neutral-900 text-lg font-bold text-white dark:bg-white dark:text-neutral-900">
        {APP_NAME[0]}
      </div>
      <h1 className="text-lg font-semibold tracking-tight">{APP_NAME}</h1>
    </div>
  );
}

function FormShell({ children, onSubmit, error, busy, submitLabel }: { children: React.ReactNode; onSubmit: (e: FormEvent) => void; error: string | null; busy: boolean; submitLabel: string }) {
  return (
    <form aria-label={`${submitLabel} form`} onSubmit={onSubmit} className="anim-slide-up flex w-full max-w-80 flex-col gap-3.5">
      {children}
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600 dark:bg-red-950/40 dark:text-red-400">{error}</p>}
      <Button variant="primary" type="submit" disabled={busy} className="mt-1 h-10">
        {busy ? <Spinner size={15} /> : submitLabel}
      </Button>
    </form>
  );
}

function BootstrapForm() {
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <Center>
      <Logo />
      <div className="text-center">
        <p className="text-sm font-medium">Create your workspace</p>
        <p className="text-xs text-neutral-400">The first account becomes the admin.</p>
      </div>
      <FormShell
        submitLabel="Create workspace"
        busy={busy}
        error={error}
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await signUp({ username, name, password });
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Sign up failed');
            setBusy(false);
          }
        }}
      >
        <Field label="Your name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ada Lovelace" autoFocus required />
        </Field>
        <Field label="Username">
          <Input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="ada" autoComplete="username" required />
        </Field>
        <Field label="Password" hint="At least 8 characters">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required minLength={8} />
        </Field>
      </FormShell>
    </Center>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="h-4.5 w-4.5" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.9-6.9C35.9 2.4 30.5 0 24 0 14.6 0 6.5 5.4 2.6 13.2l8 6.2C12.4 13.7 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M47 24.6c0-1.6-.2-3.1-.4-4.6H24v9h12.9c-.6 3-2.3 5.5-4.8 7.2l7.7 6C44.4 38 47 32 47 24.6z" />
      <path fill="#FBBC05" d="M10.5 28.6a14.5 14.5 0 0 1 0-9.2l-8-6.2a24 24 0 0 0 0 21.6l8-6.2z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.2 1.5-4.9 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-9.9l-8 6.2C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}

function LoginJoin({ seatsUsed, google, googleError }: { seatsUsed: number; google: boolean; googleError: string | null }) {
  const [leaving, setLeaving] = useState(false);
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [mfaStep, setMfaStep] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') {
        await signIn({
          username,
          password,
          ...(mfaStep && !useRecovery && totpCode.trim() ? { totpCode: totpCode.trim() } : {}),
          ...(mfaStep && useRecovery && recoveryCode.trim() ? { recoveryCode: recoveryCode.trim() } : {}),
        });
      } else {
        await signUp({ username, name, password, inviteCode });
      }
    } catch (err) {
      if (err instanceof ApiError && (err.body as { mfaRequired?: boolean } | null)?.mfaRequired) {
        setMfaStep(true);
        setError(mfaStep ? err.message : null);
        setBusy(false);
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed');
      setBusy(false);
    }
  };

  return (
    <Center>
      <Logo />
      <div className="flex rounded-xl bg-neutral-100 p-1 dark:bg-neutral-800">
        {(['login', 'join'] as const).map((m) => (
          <button
            key={m}
            onClick={() => {
              setMode(m);
              setMfaStep(false);
              setError(null);
            }}
            className={cn(
              'rounded-lg px-4 py-1.5 text-sm font-medium transition-all',
              mode === m ? 'bg-white text-neutral-900 shadow-sm dark:bg-neutral-900 dark:text-white' : 'text-neutral-500',
            )}
          >
            {m === 'login' ? 'Sign in' : 'Join with invite'}
          </button>
        ))}
      </div>
      {mode === 'login' && !mfaStep && (google || googleError) && (
        <div className="flex w-full max-w-80 flex-col gap-3.5">
          {googleError && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600 dark:bg-red-950/40 dark:text-red-400">{googleError}</p>
          )}
          {google && (
            <>
              <Button
                variant="secondary"
                className="h-10"
                disabled={leaving}
                onClick={() => {
                  setLeaving(true);
                  location.assign('/api/auth/google/start');
                }}
              >
                {leaving ? <Spinner size={15} /> : <GoogleMark />} Continue with Google
              </Button>
              <p className="text-center text-xs text-neutral-500 dark:text-neutral-400">or use your workspace password</p>
            </>
          )}
        </div>
      )}
      <FormShell submitLabel={mode === 'login' ? (mfaStep ? 'Verify & sign in' : 'Sign in') : 'Join workspace'} busy={busy} error={error} onSubmit={submit}>
        {mode === 'join' && (
          <Field label="Invite code">
            <Input value={inviteCode} onChange={(e) => setInviteCode(e.target.value.toUpperCase())} placeholder="XXXXXX99" autoFocus required className="tracking-widest" />
          </Field>
        )}
        {mode === 'join' && (
          <Field label="Your name">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ada Lovelace" required />
          </Field>
        )}
        <Field label="Username">
          <Input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="ada" autoComplete="username" autoFocus={mode === 'login' && !mfaStep} required />
        </Field>
        <Field label="Password">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'join' ? 8 : undefined} />
        </Field>
        {mode === 'login' && mfaStep && (
          <div className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-800 dark:bg-neutral-900/60">
            {!useRecovery ? (
              <Field label="Authenticator code" hint="Enter the 6-digit code from your authenticator app.">
                <Input
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="123456"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  required
                />
              </Field>
            ) : (
              <Field label="Recovery code" hint="Enter one of your single-use recovery codes.">
                <Input
                  value={recoveryCode}
                  onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                  placeholder="XXXX-XXXX"
                  autoFocus
                  required
                />
              </Field>
            )}
            <button
              type="button"
              onClick={() => {
                setUseRecovery((v) => !v);
                setError(null);
              }}
              className="text-xs font-medium text-neutral-600 underline hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-200"
            >
              {useRecovery ? 'Use authenticator code instead' : 'Use a recovery code instead'}
            </button>
          </div>
        )}
        {mode === 'join' && <p className="text-center text-xs text-neutral-400">{7 - seatsUsed} of 7 seats remaining</p>}
      </FormShell>
    </Center>
  );
}
