import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, CloudOff, Copy, Link2, RefreshCw, XCircle } from 'lucide-react';
import type { CrmStatus } from '../../../../shared/crm/contracts';
import { formatMinorMoney } from '../../../../shared/crm/operations';
import {
  PAYMENT_REVIEW_LABELS,
  type CrmPaymentAccountDto,
  type CrmPaymentLinkDto,
  type CrmPaymentReviewDto,
  type NativePaymentsResponse,
  type PaymentAccountMode,
  type PaymentLinkState,
} from '../../../../shared/crm/payments';
import { authStore } from '../../../core/auth';
import { useLayoutMode } from '../../../core/mobile';
import { useStore } from '../../../core/store';
import { onlineStore } from '../../../core/sync/engine';
import { AdaptiveDialog } from '../../../core/ui';
import {
  applyUnmatchedPayment,
  cancelPaymentLink,
  createPaymentLink,
  describePaymentError,
  fetchNativePayments,
  isIdentityChangedError,
  processPaymentsNow,
  recoverPaymentLink,
  resolvePaymentReview,
} from '../api';

/*
 * P5B native payment links, provider evidence and the reconciliation queue (crm-p5b-v1 §9).
 * Links are copied by staff and never sent automatically. Simulated, provider-test and provider-live data are always
 * labelled; nothing here infers payment from redirects or customer claims.
 */

export const LINK_STATE_TEXT: Record<PaymentLinkState, string> = {
  creating: 'Creating',
  issued: 'Open',
  partially_paid: 'Part paid',
  paid: 'Paid',
  cancelling: 'Closing',
  cancelled: 'Cancelled',
  expired: 'Expired',
  failed: 'Not created',
};

export function modeLabel(mode: PaymentAccountMode): string {
  return mode === 'simulated' ? 'Simulated' : mode === 'test' ? 'Provider test' : mode === 'live' ? 'Provider live' : 'Disabled';
}

function ModeBadge({ mode }: { mode: PaymentAccountMode }) {
  return (
    <span
      className="rounded-full border border-[var(--crm-border)] px-2 py-0.5 inline-block text-xs font-medium first-letter:uppercase"
      data-testid="payment-mode-badge"
    >
      {modeLabel(mode)}
    </span>
  );
}

function StateBadge({ link }: { link: CrmPaymentLinkDto }) {
  return (
    <span className="rounded-full bg-[var(--crm-surface-2)] px-2 py-0.5 inline-block text-xs font-medium first-letter:uppercase">
      {LINK_STATE_TEXT[link.state]}
      {link.outcomeUnknown ? ' · outcome unknown' : ''}
    </span>
  );
}

function useCanRecord(status: CrmStatus): boolean {
  return status.owner || status.capabilities.some((c) => c.capability === 'crm.finance.record');
}

async function copyLink(url: string, setNotice: (s: string) => void) {
  try {
    await navigator.clipboard.writeText(url);
    setNotice('Link copied. Share it with the payer yourself; nothing is sent automatically.');
  } catch {
    setNotice('Copy failed. Select the link text and copy it manually.');
  }
}

/** Shared data hook: in memory only, keyed by account; hidden offline (never cached by the service worker). */
function useNativePayments(filter: { objectType?: 'booking' | 'membership'; objectId?: string } | null, enabled: boolean) {
  const isOffline = !useStore(onlineStore);
  const uid = useStore(authStore).user?.id ?? null;
  const [data, setData] = useState<NativePaymentsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const key = filter ? `${filter.objectType}:${filter.objectId}` : 'all';
  useEffect(() => {
    setData(null);
    setError(null);
  }, [uid, key]);
  const load = useCallback(async () => {
    if (isOffline || !enabled) return;
    setLoading(true);
    setError(null);
    try {
      setData(await fetchNativePayments(filter ?? undefined));
    } catch (err) {
      if (!isIdentityChangedError(err)) setError(describePaymentError(err));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOffline, enabled, key]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, loading, load, isOffline };
}

function CoverageNote({ data }: { data: NativePaymentsResponse }) {
  const parts: string[] = [];
  for (const [name, c] of Object.entries(data.coverage)) {
    if (c.withheld > 0) parts.push(`${c.withheld} ${name === 'providerPayments' ? 'payments' : name === 'providerRefunds' ? 'refunds' : name} hidden by your access`);
    if (c.truncated) parts.push(`${name === 'providerPayments' ? 'payments' : name === 'providerRefunds' ? 'refunds' : name}: newest ${c.limit} shown`);
  }
  if (data.pendingEvents > 0) parts.push(`${data.pendingEvents} provider event${data.pendingEvents === 1 ? '' : 's'} waiting to be applied`);
  if (data.oldestPendingEventAt != null) parts.push(`oldest received ${new Date(data.oldestPendingEventAt).toLocaleString()}`);
  if (parts.length === 0) return null;
  return (
    <p role="status" className="text-[11px] text-[var(--crm-text-muted)]" data-testid="native-payments-coverage">
      Partial view: {parts.join(' · ')}.
    </p>
  );
}

/* ---------- Per-object block (Bookings and Memberships detail) ---------- */

export function ObjectPaymentLinks({
  status,
  objectType,
  objectId,
  currency,
}: {
  status: CrmStatus;
  objectType: 'booking' | 'membership';
  objectId: string;
  currency: string | null;
}) {
  const canRead = status.owner || status.capabilities.some((c) => c.capability === 'crm.finance.read' || c.capability === 'crm.finance.record');
  const canRecord = useCanRecord(status);
  const { data, error, loading, load, isOffline } = useNativePayments({ objectType, objectId }, canRead);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [accountId, setAccountId] = useState('');
  if (!canRead) return null;
  const active = (data?.accounts ?? []).filter((a) => a.transportAvailable);
  const openLink = data?.links.find((l) => ['creating', 'issued', 'partially_paid', 'cancelling'].includes(l.state)) ?? null;
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = (await fn()) as { ok: boolean };
      if (!res.ok) setNotice(describePaymentError(res));
      await load();
    } catch (err) {
      setNotice(describePaymentError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label="Payment link" className="crm-panel space-y-2 p-3 text-xs" data-testid="object-payment-links">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 font-semibold">
          <Link2 size={14} aria-hidden="true" /> Payment link
        </h3>
        {loading && <span className="text-[11px] text-[var(--crm-text-muted)]">Loading…</span>}
      </div>
      {isOffline && <p className="text-[var(--crm-text-muted)]">Payment links need a connection.</p>}
      {error && <p role="alert" className="text-[var(--crm-err-text)]">{error}</p>}
      {data && !openLink && data.links.length === 0 && <p className="text-[var(--crm-text-muted)]">No payment link yet.</p>}
      {data?.links.slice(0, 3).map((l) => (
        <div key={l.id} className="flex flex-wrap items-center gap-2" data-testid="object-payment-link-row">
          <StateBadge link={l} />
          <ModeBadge mode={l.mode} />
          <span className="crm-tabular font-semibold">{formatMinorMoney(l.amountMinor, l.currency)}</span>
          {l.receivedMinor > 0 && <span className="text-[var(--crm-text-muted)]">received {formatMinorMoney(l.receivedMinor, l.currency)}</span>}
          {l.shortUrl && (
            <button type="button" className="crm-btn-secondary min-h-11" onClick={() => void copyLink(l.shortUrl!, setNotice)}>
              <Copy size={13} aria-hidden="true" /> Copy link
            </button>
          )}
        </div>
      ))}
      {data && data.reviews.some((r) => r.status === 'open') && (
        <p className="flex items-center gap-1 text-[var(--crm-warn-text)]">
          <AlertTriangle size={13} aria-hidden="true" /> {data.reviews.filter((r) => r.status === 'open').length} payment question(s) need review in Money.
        </p>
      )}
      {data && canRecord && !openLink && !isOffline && (
        active.length === 0 ? (
          <p className="text-[var(--crm-text-muted)]">No active payment account. Provider transport stays off until the owner approves activation.</p>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <label className="block space-y-1">
              <span className="font-medium">Account</span>
              <select className="crm-select min-h-11" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">Choose…</option>
                {active.map((a) => (
                  <option key={a.id} value={a.id}>{a.label} ({modeLabel(a.mode)})</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="crm-btn-primary min-h-11"
              disabled={busy || !accountId || !currency}
              onClick={() => void run(() => createPaymentLink({ accountId, objectType, objectId, currency: currency ?? 'INR', acceptPartial: false }))}
            >
              Create link for the outstanding amount
            </button>
          </div>
        )
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}

/* ---------- Money tab ---------- */

export function NativePaymentsPanel({ status }: { status: CrmStatus }) {
  const layout = useLayoutMode();
  const canRecord = useCanRecord(status);
  const { data, error, loading, load, isOffline } = useNativePayments(null, true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [resolving, setResolving] = useState<{ review: CrmPaymentReviewDto; outcome: 'resolved' | 'dismissed' | 'apply' } | null>(null);
  const [note, setNote] = useState('');
  const [applyTo, setApplyTo] = useState<{ type: 'booking' | 'membership'; id: string }>({ type: 'booking', id: '' });

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = (await fn()) as { ok: boolean };
      setNotice(res.ok ? done ?? 'Done.' : describePaymentError(res));
      await load();
    } catch (err) {
      setNotice(describePaymentError(err));
    } finally {
      setBusy(false);
    }
  };

  const openReviews = data?.reviews.filter((r) => r.status === 'open') ?? [];

  return (
    <section aria-label="Payment links and reconciliation" className="space-y-4" data-testid="native-payments-panel">
      <div className="crm-panel flex flex-wrap items-start justify-between gap-3 p-4 text-xs">
        <div className="space-y-1">
          <p className="font-semibold">Payment links are copied and shared by staff; nothing is sent automatically.</p>
          <p className="text-[var(--crm-text-muted)]">
            Payments count only from verified provider events or manual receipts. Gateway fees are shown separately; bank
            settlements are not recorded yet. International or unverified payments stay on hold.
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="crm-btn-secondary min-h-11" disabled={loading || isOffline} onClick={() => void load()}>
            <RefreshCw size={14} aria-hidden="true" /> Refresh
          </button>
          {canRecord && (
            <button
              type="button"
              className="crm-btn-secondary min-h-11"
              disabled={busy || isOffline}
              onClick={() => void run(() => processPaymentsNow(), 'Recovery pass finished.')}
            >
              Process waiting events
            </button>
          )}
        </div>
      </div>
      {isOffline && (
        <div role="status" className="flex items-center gap-2 text-xs text-[var(--crm-warn-text)]">
          <CloudOff size={14} aria-hidden="true" /> Offline: payment links and provider evidence need a connection.
        </div>
      )}
      {error && <div role="alert" className="text-xs text-[var(--crm-err-text)]">{error}</div>}
      {notice && <div role="status" className="crm-panel px-4 py-3 text-xs font-medium">{notice}</div>}
      {data && <CoverageNote data={data} />}

      {data && (
        <section aria-label="Payment accounts" className="space-y-2" data-testid="payment-accounts">
          <h2 className="text-sm font-semibold">Payment accounts</h2>
          {data.accounts.length === 0 ? (
            <p className="crm-panel p-4 text-xs text-[var(--crm-text-muted)]">
              No payment account configured. Manual receipts remain available.
            </p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {data.accounts.map((a: CrmPaymentAccountDto) => (
                <li key={a.id} className="crm-panel space-y-1 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{a.label}</span>
                    <ModeBadge mode={a.mode} />
                  </div>
                  <p className="text-[var(--crm-text-muted)]">
                    {a.transportAvailable ? 'Connected in this environment' : 'Transport off (activation not approved here)'} ·{' '}
                    {a.webhookSecretConfigured ? 'webhook secret bound' : 'no webhook secret'}
                    {a.allowPartial ? ' · partial collection allowed' : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {data && (
        <section aria-label="Reconciliation queue" className="space-y-2" data-testid="payment-review-queue">
          <h2 className="text-sm font-semibold">Needs review ({openReviews.length})</h2>
          {openReviews.length === 0 ? (
            <p className="crm-panel flex items-center gap-2 p-4 text-xs text-[var(--crm-text-muted)]">
              <CheckCircle2 size={14} aria-hidden="true" /> Nothing waiting for review.
            </p>
          ) : (
            <ul className="space-y-2">
              {openReviews.map((r) => (
                <li key={r.id} className="crm-panel space-y-1.5 p-3 text-xs" data-testid="payment-review-item">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle size={13} aria-hidden="true" /> {PAYMENT_REVIEW_LABELS[r.kind]}
                    </span>
                    {r.amountMinor !== null && r.currency && (
                      <span className="crm-tabular font-semibold">{formatMinorMoney(r.amountMinor, r.currency)}</span>
                    )}
                  </div>
                  <p className="text-[var(--crm-text-muted)]">
                    {r.objectType ? `${r.objectType} ` : 'No booking or membership linked '}
                    {r.objectId && <span className="font-mono" data-ux-random-id="true">{r.objectId}</span>}
                    {r.providerPaymentId && <> · payment <span className="font-mono" data-ux-random-id="true">{r.providerPaymentId}</span></>}
                    {r.providerRefundId && <> · refund <span className="font-mono" data-ux-random-id="true">{r.providerRefundId}</span></>}
                  </p>
                  {canRecord && (
                    <div className="flex flex-wrap gap-2">
                      {r.kind === 'unmatched_payment' && (
                        <button type="button" className="crm-btn-primary min-h-11" disabled={busy || isOffline} onClick={() => { setNote(''); setResolving({ review: r, outcome: 'apply' }); }}>
                          Apply to a booking or membership
                        </button>
                      )}
                      <button type="button" className="crm-btn-secondary min-h-11" disabled={busy || isOffline} onClick={() => { setNote(''); setResolving({ review: r, outcome: 'resolved' }); }}>
                        Mark resolved
                      </button>
                      <button type="button" className="crm-btn-secondary min-h-11" disabled={busy || isOffline} onClick={() => { setNote(''); setResolving({ review: r, outcome: 'dismissed' }); }}>
                        Dismiss
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {data && (
        <section aria-label="Payment links" className="space-y-2" data-testid="payment-links">
          <h2 className="text-sm font-semibold">Payment links</h2>
          {data.links.length === 0 ? (
            <p className="crm-panel p-4 text-xs text-[var(--crm-text-muted)]">No payment links yet. Create one from a booking or membership.</p>
          ) : (
            <ul className="space-y-2">
              {data.links.map((l) => (
                <li key={l.id} className={`crm-panel p-3 text-xs ${layout === 'compact' ? 'space-y-1.5' : 'flex flex-wrap items-center justify-between gap-3'}`} data-testid="payment-link-item">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StateBadge link={l} />
                      <ModeBadge mode={l.mode} />
                      <span className="crm-tabular font-semibold">{formatMinorMoney(l.amountMinor, l.currency)}</span>
                    </div>
                    <p className="text-[var(--crm-text-muted)]">
                      {l.objectType} <span className="font-mono" data-ux-random-id="true">{l.objectId}</span> · received{' '}
                      {formatMinorMoney(l.receivedMinor, l.currency)} · expires {new Date(l.expiresAt).toLocaleDateString()}
                    </p>
                  </div>
                  {canRecord && (
                    <div className="flex flex-wrap gap-2">
                      {l.shortUrl && (
                        <button type="button" className="crm-btn-secondary min-h-11" onClick={() => void copyLink(l.shortUrl!, setNotice)}>
                          <Copy size={13} aria-hidden="true" /> Copy link
                        </button>
                      )}
                      {(l.state === 'creating' || l.state === 'cancelling') && (
                        <button type="button" className="crm-btn-secondary min-h-11" disabled={busy || isOffline} onClick={() => void run(() => recoverPaymentLink({ linkId: l.id }), 'Checked with the provider.')}>
                          <RefreshCw size={13} aria-hidden="true" /> Check with provider
                        </button>
                      )}
                      {(l.state === 'creating' || l.state === 'issued' || l.state === 'partially_paid') && (
                        <button type="button" className="crm-btn-danger min-h-11" disabled={busy || isOffline} onClick={() => void run(() => cancelPaymentLink({ linkId: l.id, expectedRev: l.rev }), 'Cancellation requested.')}>
                          <XCircle size={13} aria-hidden="true" /> Cancel link
                        </button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {data && (
        <section aria-label="Provider payments and refunds" className="space-y-2" data-testid="provider-evidence">
          <h2 className="text-sm font-semibold">Provider payments and refunds</h2>
          {data.providerPayments.length === 0 && data.providerRefunds.length === 0 ? (
            <p className="crm-panel p-4 text-xs text-[var(--crm-text-muted)]">No provider evidence yet.</p>
          ) : (
            <ul className="space-y-2">
              {data.providerPayments.map((p) => (
                <li key={p.id} className="crm-panel flex flex-wrap items-center justify-between gap-2 p-3 text-xs" data-testid="provider-payment-item">
                  <span>
                    <ModeBadge mode={p.mode} /> Payment <span className="font-mono" data-ux-random-id="true">{p.providerPaymentId}</span>
                    {p.international ? ' · international' : p.international === null ? ' · residency unknown' : ''}
                  </span>
                  <span className="crm-tabular">
                    <strong>{formatMinorMoney(p.amountMinor, p.currency)}</strong>
                    {p.feeMinor !== null && <> · gateway fee {formatMinorMoney(p.feeMinor + (p.taxMinor ?? 0), p.currency)}</>}
                    {' · '}
                    {p.disposition === 'ledger' ? 'Recorded' : 'Held for review'}
                  </span>
                </li>
              ))}
              {data.providerRefunds.map((f) => (
                <li key={f.id} className="crm-panel flex flex-wrap items-center justify-between gap-2 p-3 text-xs" data-testid="provider-refund-item">
                  <span>
                    Refund <span className="font-mono" data-ux-random-id="true">{f.providerRefundId}</span> · {f.status}
                  </span>
                  <span className="crm-tabular">
                    <strong>{formatMinorMoney(f.amountMinor, f.currency)}</strong> · {f.ledgerEntryId ? 'Recorded against an approved refund' : 'Not yet recorded'}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[11px] text-[var(--crm-text-muted)]">Bank settlements: not recorded in this version.</p>
        </section>
      )}

      {resolving && (
        <AdaptiveDialog
          title={resolving.outcome === 'apply' ? 'Apply payment to a booking or membership' : resolving.outcome === 'resolved' ? 'Mark review resolved' : 'Dismiss review'}
          onClose={() => setResolving(null)}
        >
          <form
            data-app="crm"
            className="space-y-3 p-1 text-xs"
            onSubmit={(e) => {
              e.preventDefault();
              const r = resolving.review;
              setResolving(null);
              void run(
                () =>
                  resolving.outcome === 'apply'
                    ? applyUnmatchedPayment({ reviewId: r.id, objectType: applyTo.type, objectId: applyTo.id.trim(), note, expectedRev: r.rev })
                    : resolvePaymentReview({ reviewId: r.id, outcome: resolving.outcome, note, expectedRev: r.rev }),
                resolving.outcome === 'apply' ? 'Payment recorded once against the chosen item.' : 'Review closed. No money was moved.',
              );
            }}
          >
            <p className="text-[var(--crm-text-muted)]">
              {resolving.outcome === 'apply'
                ? 'The verified provider payment is recorded once in the ledger for the item you choose.'
                : 'Closing a review never records, refunds or moves money.'}
            </p>
            {resolving.outcome === 'apply' && (
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="font-medium">Item type</span>
                  <select className="crm-select min-h-11" value={applyTo.type} onChange={(e) => setApplyTo({ ...applyTo, type: e.target.value as 'booking' | 'membership' })}>
                    <option value="booking">Booking</option>
                    <option value="membership">Membership</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="font-medium">Item ID</span>
                  <input className="crm-input min-h-11" required value={applyTo.id} onChange={(e) => setApplyTo({ ...applyTo, id: e.target.value })} />
                </label>
              </div>
            )}
            <label className="block space-y-1">
              <span className="font-medium">Note (required)</span>
              <textarea className="crm-input min-h-20" required minLength={3} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className="crm-btn-secondary min-h-11" onClick={() => setResolving(null)}>Cancel</button>
              <button type="submit" className="crm-btn-primary min-h-11" disabled={busy}>Confirm</button>
            </div>
          </form>
        </AdaptiveDialog>
      )}
    </section>
  );
}
