import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../worker/auth';
import { crmApi } from '../worker/crm';
import { crmPaymentWebhooksApi } from '../worker/crm/paymentWebhooks';
import { executeLinkCreate, nativePaymentRecoveryPending, processPaymentEvent, recoverNativePayments } from '../worker/crm/payments';
import { D1BudgetExhausted, d1BudgetRemaining, withD1Budget } from '../worker/d1budget';
import { runScheduled, SCHEDULED_PHASE_COUNT } from '../worker/reminders';
import { mkdirSync, writeFileSync } from 'node:fs';
import { openAuditFixture, ctx, type AuditFixture } from './audit-fixture';
import { normalizeProviderEvent as normalize } from '../shared/crm/payments';

/*
 * P5B (crm-p5b-v1) native payments against real D1 (Miniflare) with the simulated, local-test-only provider.
 * Fictional records only; no network; no provider credentials.
 */

let fx: AuditFixture | undefined;
afterEach(async () => {
  vi.unstubAllGlobals();
  await fx?.dispose();
  fx = undefined;
});

const SIM_ACCOUNT = 'acc_simFixture01';
const WH_SECRET = 'whsec-fixture-0123456789';
let seq = 0;
const rid = (p: string) => `${p}_${String(++seq).padStart(6, '0')}`;

async function open(extra: Partial<Env> = {}) {
  fx = await openAuditFixture(
    [
      { id: 'owner1', role: 'admin' },
      { id: 'fin1', role: 'member' },
      { id: 'fin2', role: 'member' },
      { id: 'approver1', role: 'member' },
      { id: 'coord1', role: 'member' },
    ],
    { CRM_ENABLED: '1', WORKSPACE_ENV: 'local-test', CRM_PAY_SIM_WEBHOOK: WH_SECRET, ...extra } as Partial<Env>,
  );
  const now = Date.now();
  await fx.db.batch([
    fx.db.prepare(`UPDATE users SET workspace_role = CASE id WHEN 'owner1' THEN 'owner' ELSE 'member' END`),
    fx.db.prepare(
      `INSERT INTO crm_capability_grants (user_id, capability, scope, granted_by, granted_at) VALUES
       ('fin1','crm.access','*','owner1',1), ('fin1','crm.finance.read','*','owner1',1), ('fin1','crm.finance.record','*','owner1',1),
       ('fin2','crm.access','*','owner1',1), ('fin2','crm.finance.read','*','owner1',1), ('fin2','crm.finance.record','*','owner1',1),
       ('approver1','crm.access','*','owner1',1), ('approver1','crm.finance.read','*','owner1',1), ('approver1','crm.refund.approve','*','owner1',1),
       ('coord1','crm.access','*','owner1',1)`,
    ),
    fx.db
      .prepare(
        `INSERT INTO records (id, collection, data, field_ts, seq, updated_at, space_id) VALUES
         ('ev_p5b', 'tasks', ?, '{}', 1, ?, 'space-core'),
         ('p_asha', 'tasks', ?, '{}', 1, ?, 'space-core'),
         ('p_ravi', 'tasks', ?, '{}', 1, ?, 'space-core'),
         ('p_mem', 'tasks', ?, '{}', 1, ?, 'space-core')`,
      )
      .bind(
        JSON.stringify({ boardId: 'db_events', title: 'Commons Lab (fictional)' }), now,
        JSON.stringify({ boardId: 'db_people', title: 'Asha Fictional' }), now,
        JSON.stringify({ boardId: 'db_people', title: 'Ravi Fictional' }), now,
        JSON.stringify({ boardId: 'db_people', title: 'Mira Fictional' }), now,
      ),
  ]);
}

async function call(path: string, actor: string, body?: unknown) {
  const res = await crmApi.request(
    path,
    {
      method: body !== undefined ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${fx!.token(actor)}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    },
    fx!.env,
    ctx,
  );
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}
const cmd = (name: string, actor: string, input: Record<string, unknown>, requestId = rid(name.replace(/\W/g, ''))) =>
  call(`/commands/${name}`, actor, { requestId, input });

async function account(behavior: string | null = 'ok', allowPartial = false): Promise<string> {
  const res = await cmd('payment_account.configure', 'owner1', {
    provider: 'simulated',
    label: 'Commons simulated',
    mode: 'simulated',
    providerAccountId: SIM_ACCOUNT,
    webhookSecretName: 'CRM_PAY_SIM_WEBHOOK',
    allowPartial,
    simulatedBehavior: behavior,
  });
  expect(res.json).toMatchObject({ ok: true });
  return res.json.result.account.id as string;
}
async function setBehavior(accountId: string, behavior: string) {
  const acc = await fx!.db.prepare(`SELECT rev FROM crm_payment_accounts WHERE id = ?`).bind(accountId).first<{ rev: number }>();
  const res = await cmd('payment_account.configure', 'owner1', {
    accountId, provider: 'simulated', label: 'Commons simulated', mode: 'simulated', providerAccountId: SIM_ACCOUNT,
    webhookSecretName: 'CRM_PAY_SIM_WEBHOOK', simulatedBehavior: behavior, expectedRev: acc!.rev,
  });
  expect(res.json).toMatchObject({ ok: true });
}

async function edition(capacity = 3, holdMinutes = 60): Promise<string> {
  const res = await cmd('edition.upsert', 'owner1', {
    eventRecordId: 'ev_p5b', programmeSlug: 'tribal-habitat-workshop', title: 'Commons Lab', capacity, holdMinutes,
    maxGroupSize: 2, confirmBeforePayment: false,
    priceOptions: [{ id: 'std', label: 'Standard', amountMinor: 100000, currency: 'INR', active: true }], state: 'open',
  });
  expect(res.json).toMatchObject({ ok: true });
  return res.json.result.edition.id as string;
}
async function heldBooking(editionId: string, person = 'p_asha', seats = 1): Promise<string> {
  const bk = await cmd('booking.request', 'coord1', { editionId, bookerPersonId: person, seats, priceOptionId: 'std' });
  expect(bk.json).toMatchObject({ ok: true });
  const id = bk.json.result.booking.id as string;
  expect((await cmd('booking.hold', 'coord1', { bookingId: id })).json).toMatchObject({ ok: true });
  return id;
}
async function createLink(accountId: string, bookingId: string, extra: Record<string, unknown> = {}) {
  return cmd('payment_link.create', 'fin1', { accountId, objectType: 'booking', objectId: bookingId, currency: 'INR', ...extra });
}
const plinkOf = async (linkId: string) =>
  (await fx!.db.prepare(`SELECT provider_link_id FROM crm_payment_links WHERE id = ?`).bind(linkId).first<{ provider_link_id: string }>())!
    .provider_link_id;

function captureBody(o: {
  event?: string; linkRef?: string | null; plink?: string | null; payId: string; amount: number; currency?: string;
  international?: boolean | null; account?: string; notesLink?: string | null;
}) {
  const payload: Record<string, unknown> = {
    payment: {
      entity: {
        id: o.payId, amount: o.amount, currency: o.currency ?? 'INR', status: 'captured', method: 'upi',
        ...(o.international === null ? {} : { international: o.international ?? false }),
        fee: 2360, tax: 360, created_at: 1764660000, order_id: null,
        // Razorpay's documented standard-link payload carries `notes: []` on the payment (notes are not reliably
        // copied from the link); notes are set only where a test exercises that path explicitly.
        notes: o.notesLink ? { crm_link: o.notesLink } : [],
      },
    },
  };
  if (o.linkRef !== null && o.plink !== null && (o.event ?? 'payment_link.paid').startsWith('payment_link')) {
    payload.payment_link = { entity: { id: o.plink, reference_id: o.linkRef, status: 'paid', amount: o.amount, currency: o.currency ?? 'INR' } };
  }
  return { entity: 'event', account_id: o.account ?? SIM_ACCOUNT, event: o.event ?? 'payment_link.paid', payload, created_at: 1764660001 };
}
function refundBody(o: { event: string; refundId: string; payId: string; amount: number; status?: string }) {
  return {
    entity: 'event', account_id: SIM_ACCOUNT, event: o.event, created_at: 1764660100,
    payload: { refund: { entity: { id: o.refundId, payment_id: o.payId, amount: o.amount, currency: 'INR', status: o.status ?? null, notes: {} } } },
  };
}
async function post(accountId: string, body: unknown, opts: { eventId?: string; secret?: string; raw?: string } = {}) {
  const raw = opts.raw ?? JSON.stringify(body);
  const sig = createHmac('sha256', opts.secret ?? WH_SECRET).update(raw).digest('hex');
  const res = await crmPaymentWebhooksApi.request(
    `/${accountId}`,
    { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': sig, ...(opts.eventId ? { 'x-razorpay-event-id': opts.eventId } : {}) }, body: raw },
    fx!.env,
    ctx,
  );
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}
const count = async (sql: string, ...args: unknown[]) =>
  Number((await fx!.db.prepare(sql).bind(...args).first<{ n: number }>())!.n);
const openReviews = async (kind: string) => count(`SELECT COUNT(*) AS n FROM crm_payment_reviews WHERE kind = ? AND status = 'open'`, kind);

describe('P5B native payment links (simulated provider)', () => {
  it('creates one human-authorised link at the authoritative outstanding amount and refuses a second payable link', async () => {
    await open();
    const acc = await account();
    const bk = await heldBooking(await edition());
    const res = await createLink(acc, bk);
    expect(res.json).toMatchObject({ ok: true, result: { link: { state: 'issued', amountMinor: 100000, currency: 'INR', provider: 'simulated' } } });
    expect(res.json.result.link.shortUrl).toMatch(/^https:\/\/pay\.simulated\.invalid\/plink_sim/);
    expect((await fx!.db.prepare(`SELECT state FROM crm_bookings WHERE id = ?`).bind(bk).first<{ state: string }>())!.state).toBe('awaiting_payment');

    const second = await createLink(acc, bk);
    expect(second.json).toMatchObject({ ok: false, error: 'stale', detail: { reason: 'open_link_exists' } });
    // Partial collection is not permitted by default; amounts above the outstanding never are.
    expect((await createLink(acc, await heldBooking(await edition(), 'p_ravi'), { amountMinor: 5000 })).json).toMatchObject({
      ok: false, detail: { reason: 'partial_collection_not_permitted' },
    });
    // Foreign currency stays blocked pending O-14 / C-03.
    expect((await createLink(acc, bk, { currency: 'USD' })).json).toMatchObject({ ok: false, detail: { reason: 'foreign_contribution_blocked_pending_policy' } });
    // Coordinators without finance capability cannot create links.
    expect((await cmd('payment_link.create', 'coord1', { accountId: acc, objectType: 'booking', objectId: bk, currency: 'INR' })).json).toMatchObject({ ok: false, error: 'forbidden' });
    // The database backstop: a concurrent second open link violates the partial unique index.
    const link = await fx!.db.prepare(`SELECT * FROM crm_payment_links WHERE object_id = ?`).bind(bk).first<Record<string, unknown>>();
    await expect(
      fx!.db
        .prepare(
          `INSERT INTO crm_payment_links (id, payment_request_id, account_id, object_type, object_id, person_id, amount_minor, currency, state, expires_at, rev, created_by, created_at, updated_at)
           VALUES ('cpl_dup', ?, ?, 'booking', ?, 'p_asha', 100000, 'INR', 'creating', ?, 1, 'fin1', 1, 1)`,
        )
        .bind(link!.payment_request_id, acc, bk, Date.now() + 60_000)
        .run(),
    ).rejects.toThrow();
  });

  it('records a verified capture in the ledger exactly once across replays, duplicate event types and concurrency', async () => {
    await open();
    const acc = await account();
    const bk = await heldBooking(await edition());
    const link = (await createLink(acc, bk)).json.result.link;
    const plink = await plinkOf(link.id);
    const body = captureBody({ linkRef: link.id, plink, payId: 'pay_FixtureAAA001', amount: 100000 });

    // Redirects, callbacks and client claims are never evidence: an unsigned or wrongly signed body is refused unstored.
    expect((await post(acc, body, { secret: 'wrong-secret' })).status).toBe(401);
    // A correctly signed body for another merchant account is answered 200 (so the provider never disables the
    // webhook) but is not stored as an event; it is surfaced for review.
    const mismatch = await post(acc, { ...body, account_id: 'acc_otherMerchant1' }, { eventId: 'evt_mismatch01' });
    expect(mismatch).toMatchObject({ status: 200, json: { accepted: false, error: 'account_mismatch' } });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_payment_events`)).toBe(0);
    expect(await openReviews('payment_identity_conflict')).toBe(1);

    const [a, b] = await Promise.all([post(acc, body, { eventId: 'evt_paid_000001' }), post(acc, body, { eventId: 'evt_paid_000001' })]);
    expect([a.status, b.status]).toEqual([200, 200]);
    // Same payment through a different event type (payment.captured) and a fresh event id.
    const captured = captureBody({ event: 'payment.captured', linkRef: null, plink: null, notesLink: link.id, payId: 'pay_FixtureAAA001', amount: 100000 });
    expect((await post(acc, captured, { eventId: 'evt_capt_000001' })).json).toMatchObject({ ok: true });

    expect(await count(`SELECT COUNT(*) AS n FROM crm_ledger_entries WHERE object_id = ? AND kind = 'receipt'`, bk)).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_provider_payments WHERE provider_payment_id = 'pay_FixtureAAA001'`)).toBe(1);
    const entry = await fx!.db.prepare(`SELECT * FROM crm_ledger_entries WHERE object_id = ?`).bind(bk).first<Record<string, unknown>>();
    expect(entry).toMatchObject({ evidence_kind: 'provider_event', evidence_ref: 'pay_FixtureAAA001', idempotency_key: 'provider:simulated:pay_FixtureAAA001', amount_minor: 100000 });
    const bkRow = await fx!.db.prepare(`SELECT state, payment_status FROM crm_bookings WHERE id = ?`).bind(bk).first<{ state: string; payment_status: string }>();
    // Paid, but confirmation (and its seat) stays a human decision.
    expect(bkRow).toEqual({ state: 'awaiting_payment', payment_status: 'paid' });
    expect((await call('/read/person/p_asha', 'fin1')).json.recentPaymentStatuses)
      .toEqual([{ id: bk, kind: 'booking', label: 'Commons Lab', status: 'paid' }]);
    expect((await call('/read/person/p_asha', 'coord1')).json).not.toHaveProperty('recentPaymentStatuses');
    expect(await fx!.db.prepare(`SELECT json_extract(data, '$._crm_payment_status') AS status FROM records WHERE id = 'p_asha'`).first())
      .toEqual({ status: null });
    const linkRow = await fx!.db.prepare(`SELECT state FROM crm_payment_links WHERE id = ?`).bind(link.id).first<{ state: string }>();
    expect(linkRow!.state).toBe('paid');
    const pp = await fx!.db.prepare(`SELECT fee_minor, tax_minor, international FROM crm_provider_payments`).first();
    expect(pp).toEqual({ fee_minor: 2360, tax_minor: 360, international: 0 });

    // Conflicting replay: the same event id with different content opens a review and changes nothing.
    const altered = captureBody({ linkRef: link.id, plink, payId: 'pay_FixtureAAA001', amount: 90000 });
    expect((await post(acc, altered, { eventId: 'evt_paid_000001' })).json).toMatchObject({ duplicate: true, conflicting: true });
    expect(await openReviews('conflicting_event')).toBe(1);
    // Conflicting payment identity under a new event id.
    expect((await post(acc, altered, { eventId: 'evt_paid_000099' })).json).toMatchObject({ ok: true });
    expect(await openReviews('payment_identity_conflict')).toBe(2);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ledger_entries WHERE object_id = ?`, bk)).toBe(1);
  });

  it('keeps manual and provider receipts from double-collecting and refuses hand-typed provider identifiers', async () => {
    await open();
    const acc = await account();
    const bk = await heldBooking(await edition());
    const link = (await createLink(acc, bk)).json.result.link;
    const manual = (ref: string) =>
      cmd('ledger.record_receipt', 'fin2', { objectType: 'booking', objectId: bk, amountMinor: 100000, currency: 'INR', evidenceKind: 'bank_reference', evidenceRef: ref });
    expect((await manual('UTR-P5B-1')).json).toMatchObject({ ok: false, detail: { reason: 'open_provider_link' } });
    expect((await manual('pay_FixtureHAND01')).json).toMatchObject({ ok: false, detail: { reason: 'provider_payment_reference' } });

    // After the link is cancelled, a real bank transfer can be recorded; a later capture on the closed link is real
    // money too and surfaces as an overpayment for review (never silently merged).
    expect((await cmd('payment_link.cancel', 'fin1', { linkId: link.id })).json).toMatchObject({ ok: true, result: { link: { state: 'cancelled' } } });
    expect((await manual('UTR-P5B-2')).json).toMatchObject({ ok: true });
    const plink = await plinkOf(link.id);
    await post(acc, captureBody({ linkRef: link.id, plink, payId: 'pay_FixtureLATE01', amount: 100000 }), { eventId: 'evt_late_000001' });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ledger_entries WHERE object_id = ? AND kind = 'receipt'`, bk)).toBe(2);
    expect(await openReviews('overpayment')).toBe(1);
    expect((await fx!.db.prepare(`SELECT payment_status FROM crm_bookings WHERE id = ?`).bind(bk).first<{ payment_status: string }>())!.payment_status).toBe('overpaid');
    // Collection stays paused while the overpayment is unresolved.
    expect((await createLink(acc, bk)).json).toMatchObject({ ok: false });
  });

  it('moves a capture after hold expiry to paid-without-seat review without allocating a seat', async () => {
    await open();
    const acc = await account();
    const ed = await edition(1, 60);
    const bk = await heldBooking(ed);
    const link = (await createLink(acc, bk)).json.result.link;
    const plink = await plinkOf(link.id);
    await fx!.db.prepare(`UPDATE crm_bookings SET hold_expires_at = ? WHERE id = ?`).bind(Date.now() - 1000, bk).run();
    await fx!.db.prepare(`UPDATE crm_allocations SET expires_at = ? WHERE booking_id = ?`).bind(Date.now() - 1000, bk).run();
    // Someone else takes the only place meanwhile.
    const other = await heldBooking(ed, 'p_ravi');
    expect(other).toBeTruthy();

    await post(acc, captureBody({ linkRef: link.id, plink, payId: 'pay_FixtureEXP001', amount: 100000 }), { eventId: 'evt_exp_000001' });
    const row = await fx!.db.prepare(`SELECT state, payment_status FROM crm_bookings WHERE id = ?`).bind(bk).first();
    expect(row).toEqual({ state: 'paid_without_seat', payment_status: 'paid' });
    expect(await openReviews('late_payment')).toBe(1);
    const seats = await count(
      `SELECT COALESCE(SUM(seats), 0) AS n FROM crm_allocations WHERE edition_id = ? AND released_at IS NULL AND (kind = 'confirmed' OR expires_at > ?)`,
      ed, Date.now(),
    );
    expect(seats).toBe(1); // only the other booking's hold; never oversold
  });

  it('holds unmatched, international and currency-mismatched captures for review without ledger effect', async () => {
    await open();
    const acc = await account();
    const bk = await heldBooking(await edition());
    const link = (await createLink(acc, bk)).json.result.link;
    const plink = await plinkOf(link.id);

    await post(acc, captureBody({ linkRef: link.id, plink, payId: 'pay_FixtureINTL01', amount: 100000, international: true }), { eventId: 'evt_intl_000001' });
    await post(acc, captureBody({ linkRef: link.id, plink, payId: 'pay_FixtureUNK001', amount: 100000, international: null }), { eventId: 'evt_unk_0000001' });
    expect(await openReviews('residency_unverified')).toBe(2);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ledger_entries`)).toBe(0);

    // A bare capture without a correlation identifier cannot resolve to a CRM link. It finishes immediately and
    // never becomes a CRM review or ledger entry.
    const foreignSystem = captureBody({ event: 'payment.captured', linkRef: null, plink: null, notesLink: null, payId: 'pay_FixtureOTHR01', amount: 100000 });
    expect((await post(acc, foreignSystem, { eventId: 'evt_othr_000001' })).json.outcome).toBe('payment_not_native');
    let t = Date.now();
    expect(await fx!.db.prepare(`SELECT state, attempts FROM crm_payment_events WHERE event_key = 'evt_othr_000001'`).first())
      .toEqual({ state: 'ignored', attempts: 1 });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_provider_payments WHERE provider_payment_id = 'pay_FixtureOTHR01'`)).toBe(0);

    // A capture carrying a CRM reference that matches no link: deferred, then an unmatched review for a person.
    const orphan = captureBody({ event: 'payment.captured', linkRef: null, plink: null, notesLink: 'cpl_unknownReference0001', payId: 'pay_FixtureORPH01', amount: 100000 });
    const r = await post(acc, orphan, { eventId: 'evt_orph_000001' });
    expect(r.json.outcome).toBe('awaiting_linkage');
    await post(acc, orphan, { eventId: 'evt_orph_000001' });
    expect(await fx!.db.prepare(`SELECT attempts FROM crm_payment_events WHERE event_key = 'evt_orph_000001'`).first())
      .toEqual({ attempts: 1 });
    const ev = await fx!.db.prepare(`SELECT id FROM crm_payment_events WHERE event_key = 'evt_orph_000001'`).first<{ id: string }>();
    for (let i = 0; i < 6; i++) await processPaymentEvent(fx!.env, ev!.id, (t += 3 * 60 * 60 * 1000));
    expect(await openReviews('unmatched_payment')).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ledger_entries`)).toBe(0);

    // A person links the domestic unmatched payment to the booking: recorded once, with the provider identity key.
    await cmd('payment_link.cancel', 'fin1', { linkId: link.id });
    const review = await fx!.db.prepare(`SELECT id FROM crm_payment_reviews WHERE kind = 'unmatched_payment'`).first<{ id: string }>();
    const applied = await cmd('payment_review.apply_unmatched', 'fin1', { reviewId: review!.id, objectType: 'booking', objectId: bk, note: 'Paid by phone; confirmed with payer' });
    expect(applied.json).toMatchObject({ ok: true, result: { paymentStatus: 'paid' } });
    const again = await cmd('payment_review.apply_unmatched', 'fin1', { reviewId: review!.id, objectType: 'booking', objectId: bk, note: 'again' });
    expect(again.json).toMatchObject({ ok: false });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ledger_entries WHERE idempotency_key = 'provider:simulated:pay_FixtureORPH01'`)).toBe(1);
    // Refund evidence for held (never recorded) international money can never reduce the ledger.
    await post(acc, refundBody({ event: 'refund.processed', refundId: 'rfnd_FixtureINTL1', payId: 'pay_FixtureINTL01', amount: 100000, status: 'processed' }), { eventId: 'evt_rf_intl_0001' });
    const rq = (await cmd('refund.request', 'fin1', { objectType: 'booking', objectId: bk, amountMinor: 100000, currency: 'INR', reason: 'Refunding the international payment (fictional)' })).json.result.refundRequest.id;
    await cmd('refund.decide', 'approver1', { refundRequestId: rq, decision: 'approve', note: 'ok' });
    expect((await cmd('refund.issue', 'fin1', { refundRequestId: rq, providerRefundId: 'rfnd_FixtureINTL1', evidenceRef: 'provider' })).json)
      .toMatchObject({ ok: false, detail: { reason: 'provider_refund_unknown_or_payment_not_recorded' } });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ledger_entries WHERE kind = 'refund'`)).toBe(0);
  });

  it('records a capture whose link event arrives after the bare capture event, once, and settles the link', async () => {
    await open();
    const acc = await account();
    const bk = await heldBooking(await edition());
    const link = (await createLink(acc, bk)).json.result.link;
    const bare = captureBody({ event: 'payment.captured', linkRef: null, plink: null, notesLink: null, payId: 'pay_FixtureLAGG01', amount: 100000 });
    expect((await post(acc, bare, { eventId: 'evt_lag_bare001' })).json.outcome).toBe('payment_not_native');
    await post(acc, captureBody({ linkRef: link.id, plink: await plinkOf(link.id), payId: 'pay_FixtureLAGG01', amount: 100000 }), { eventId: 'evt_lag_link001' });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ledger_entries WHERE object_id = ?`, bk)).toBe(1);
    expect((await fx!.db.prepare(`SELECT state FROM crm_payment_links WHERE id = ?`).bind(link.id).first<{ state: string }>())!.state).toBe('paid');
  });

  it('surfaces an intent that never reached the provider for a person instead of leaving it silent', async () => {
    await open();
    const acc = await account();
    const bk = await heldBooking(await edition());
    await fx!.db
      .prepare(`CREATE TRIGGER revoke_fin1b AFTER INSERT ON crm_payment_links BEGIN DELETE FROM crm_capability_grants WHERE user_id = 'fin1' AND capability = 'crm.finance.record'; END`)
      .run();
    await createLink(acc, bk);
    await recoverNativePayments(fx!.env, Date.now() + 20 * 60_000, 3);
    expect(await openReviews('stale_link')).toBe(1);
    // A second finance user cancels it locally (it never reached the provider).
    const linkId = (await fx!.db.prepare(`SELECT id FROM crm_payment_links WHERE object_id = ?`).bind(bk).first<{ id: string }>())!.id;
    expect((await cmd('payment_link.cancel', 'fin2', { linkId })).json).toMatchObject({ ok: true, result: { link: { state: 'cancelled' } } });
  });

  it('reconciles interrupted and ambiguous link creation instead of repeating it', async () => {
    await open();
    const acc = await account('timeout_after_create');
    const bk = await heldBooking(await edition());
    const res = await createLink(acc, bk);
    expect(res.json).toMatchObject({ ok: true, result: { link: { state: 'creating', outcomeUnknown: true, shortUrl: null } } });
    const linkId = res.json.result.link.id as string;
    expect(await openReviews('link_outcome_unknown')).toBe(1);
    // Manual receipts stay blocked while the outcome is unknown (the payer may hold a working link).
    expect((await cmd('ledger.record_receipt', 'fin2', { objectType: 'booking', objectId: bk, amountMinor: 1000, currency: 'INR', evidenceKind: 'cash_voucher', evidenceRef: 'CV-1' })).json)
      .toMatchObject({ ok: false, detail: { reason: 'open_provider_link' } });

    // Scheduled recovery only looks up by reference; the provider has it, so the link is confirmed.
    const later = Date.now() + 10 * 60_000;
    const summary = await recoverNativePayments(fx!.env, later, 3);
    expect(summary.links).toBe(1);
    const link = await fx!.db.prepare(`SELECT state, attempts, provider_link_id FROM crm_payment_links WHERE id = ?`).bind(linkId).first<Record<string, unknown>>();
    expect(link).toMatchObject({ state: 'issued', attempts: 2 });
    expect(await openReviews('link_outcome_unknown')).toBe(0);
  });

  it('never re-creates from scheduled recovery when the earlier attempt never reached the provider', async () => {
    await open();
    const acc = await account('timeout_before_create');
    const bk = await heldBooking(await edition());
    const linkId = (await createLink(acc, bk)).json.result.link.id as string;
    expect(await recoverNativePayments(fx!.env, Date.now() + 10 * 60_000, 3)).toMatchObject({ links: 1 });
    expect((await fx!.db.prepare(`SELECT state FROM crm_payment_links WHERE id = ?`).bind(linkId).first<{ state: string }>())!.state).toBe('creating');
    // A person retries once the provider recovers: lookup first (absent), then a single creation.
    await setBehavior(acc, 'ok');
    const rec = await cmd('payment_link.recover', 'fin1', { linkId });
    expect(rec.json).toMatchObject({ ok: true, result: { link: { state: 'issued' } } });
  });

  it('closes a definitely refused creation and its payment request', async () => {
    await open();
    const acc = await account('reject');
    const bk = await heldBooking(await edition());
    const res = await createLink(acc, bk);
    expect(res.json).toMatchObject({ ok: true, result: { link: { state: 'failed' } } });
    const req = await fx!.db.prepare(`SELECT state FROM crm_payment_requests WHERE id = ?`).bind(res.json.result.link.paymentRequestId).first<{ state: string }>();
    expect(req!.state).toBe('cancelled');
    // A replacement is allowed once nothing can collect.
    await setBehavior(acc, 'ok');
    expect((await createLink(acc, bk)).json).toMatchObject({ ok: true, result: { link: { state: 'issued' } } });
  });

  it('keeps a link cancelling when the provider refuses cancellation, until evidence settles it', async () => {
    await open();
    const acc = await account();
    const bk = await heldBooking(await edition());
    const link = (await createLink(acc, bk)).json.result.link;
    await setBehavior(acc, 'cancel_refused');
    const res = await cmd('payment_link.cancel', 'fin1', { linkId: link.id });
    expect(res.json).toMatchObject({ ok: true, result: { link: { state: 'cancelling' } } });
    expect(await openReviews('link_cancel_conflict')).toBe(1);
    // No replacement while the old link may still collect.
    expect((await createLink(acc, bk)).json).toMatchObject({ ok: false, detail: { reason: 'open_link_exists' } });
    // The capture that won the race arrives, is recorded once and settles the link as paid (never stuck closing).
    await post(acc, captureBody({ linkRef: link.id, plink: await plinkOf(link.id), payId: 'pay_FixtureRACE01', amount: 100000 }), { eventId: 'evt_race_000001' });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ledger_entries WHERE object_id = ?`, bk)).toBe(1);
    expect((await fx!.db.prepare(`SELECT state FROM crm_payment_links WHERE id = ?`).bind(link.id).first<{ state: string }>())!.state).toBe('paid');
    expect(await openReviews('link_cancel_conflict')).toBe(0);
    // Manual receipts are possible again (no open link), and a recovery pass has nothing left to cancel.
    expect(await recoverNativePayments(fx!.env, Date.now() + 2 * 60 * 60 * 1000, 3)).toMatchObject({ links: 0 });
  });

  it('refuses provider execution when authority is revoked after the intent commits, and on replay', async () => {
    await open();
    const acc = await account();
    const bk = await heldBooking(await edition());
    // Revocation lands atomically with the intent commit (after the commit fence passed).
    await fx!.db
      .prepare(
        `CREATE TRIGGER revoke_fin1 AFTER INSERT ON crm_payment_links BEGIN
           DELETE FROM crm_capability_grants WHERE user_id = 'fin1' AND capability = 'crm.finance.record';
         END`,
      )
      .run();
    const res = await cmd('payment_link.create', 'fin1', { accountId: acc, objectType: 'booking', objectId: bk, currency: 'INR' }, 'p5b_revoked_000001');
    expect(res.json).toMatchObject({ ok: false, error: 'forbidden', detail: { reason: 'authority_changed_before_provider_call' } });
    const link = await fx!.db.prepare(`SELECT state, attempts FROM crm_payment_links WHERE object_id = ?`).bind(bk).first();
    expect(link).toEqual({ state: 'creating', attempts: 0 }); // no provider call was made
    // Replay of the same request by the now-unauthorised actor is refused.
    const replay = await cmd('payment_link.create', 'fin1', { accountId: acc, objectType: 'booking', objectId: bk, currency: 'INR' }, 'p5b_revoked_000001');
    expect(replay.json).toMatchObject({ ok: false });
    // Scheduled recovery never executes a creation no human completed.
    expect(await executeLinkCreate(fx!.env, (await fx!.db.prepare(`SELECT id FROM crm_payment_links`).first<{ id: string }>())!.id, Date.now(), { allowCreate: false })).toBe('not_applicable');
  });

  it('applies concurrent captures on one partial link exactly once each and flags extra payments', async () => {
    await open();
    const acc = await account('ok', true);
    const bk = await heldBooking(await edition(3), 'p_asha', 2); // 2 seats → 200000 due
    const link = (await createLink(acc, bk, { acceptPartial: true, firstMinPartialMinor: 50000 })).json.result.link;
    expect(link.amountMinor).toBe(200000);
    const plink = await plinkOf(link.id);
    const p1 = captureBody({ event: 'payment_link.partially_paid', linkRef: link.id, plink, payId: 'pay_FixturePART01', amount: 80000 });
    const p2 = captureBody({ event: 'payment_link.partially_paid', linkRef: link.id, plink, payId: 'pay_FixturePART02', amount: 120000 });
    await Promise.all([post(acc, p1, { eventId: 'evt_part_000001' }), post(acc, p2, { eventId: 'evt_part_000002' })]);
    // A fenced loser (concurrent snapshot change) is retried by recovery.
    let t = Date.now();
    for (let i = 0; i < 3; i++) await recoverNativePayments(fx!.env, (t += 2 * 60 * 60 * 1000), 3);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ledger_entries WHERE object_id = ?`, bk)).toBe(2);
    expect(await count(`SELECT COALESCE(SUM(amount_minor), 0) AS n FROM crm_ledger_entries WHERE object_id = ?`, bk)).toBe(200000);
    expect((await fx!.db.prepare(`SELECT state FROM crm_payment_links WHERE id = ?`).bind(link.id).first<{ state: string }>())!.state).toBe('paid');
    expect(await openReviews('multiple_payments')).toBe(0); // partial links accept several payments
  });
});

describe('P5B provider refund evidence and reconciliation', () => {
  async function paidBooking() {
    await open();
    const acc = await account();
    const bk = await heldBooking(await edition());
    const link = (await createLink(acc, bk)).json.result.link;
    await post(acc, captureBody({ linkRef: link.id, plink: await plinkOf(link.id), payId: 'pay_FixtureREF001', amount: 100000 }), { eventId: 'evt_rpay_000001' });
    return { acc, bk };
  }

  it('records provider refund evidence without ledger effect until a dual-controlled refund cites it once', async () => {
    const { acc, bk } = await paidBooking();
    await post(acc, refundBody({ event: 'refund.created', refundId: 'rfnd_FixtureR0001', payId: 'pay_FixtureREF001', amount: 40000, status: 'pending' }), { eventId: 'evt_rf_created01' });
    expect(await openReviews('refund_pending')).toBe(1);
    await post(acc, refundBody({ event: 'refund.processed', refundId: 'rfnd_FixtureR0001', payId: 'pay_FixtureREF001', amount: 40000, status: 'processed' }), { eventId: 'evt_rf_process01' });
    expect(await openReviews('refund_pending')).toBe(0);
    expect(await openReviews('refund_unlinked')).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ledger_entries WHERE kind = 'refund'`)).toBe(0);
    // Reordered stale `created` after `processed` never moves the status backwards.
    await post(acc, refundBody({ event: 'refund.created', refundId: 'rfnd_FixtureR0001', payId: 'pay_FixtureREF001', amount: 40000 }), { eventId: 'evt_rf_created02' });
    expect((await fx!.db.prepare(`SELECT status FROM crm_provider_refunds`).first<{ status: string }>())!.status).toBe('processed');

    const rq = await cmd('refund.request', 'fin1', { objectType: 'booking', objectId: bk, amountMinor: 40000, currency: 'INR', reason: 'Partial withdrawal (fictional)' });
    const rqId = rq.json.result.refundRequest.id as string;
    // A hand-typed provider refund id is refused: it must be cited as evidence.
    expect((await cmd('refund.issue', 'fin1', { refundRequestId: rqId, evidenceRef: 'rfnd_FixtureR0001' })).json).toMatchObject({ ok: false, error: 'approval_required' });
    expect((await cmd('refund.decide', 'approver1', { refundRequestId: rqId, decision: 'approve', note: 'ok' })).json).toMatchObject({ ok: true });
    expect((await cmd('refund.issue', 'fin1', { refundRequestId: rqId, evidenceRef: 'rfnd_FixtureR0001' })).json).toMatchObject({ ok: false, detail: { reason: 'provider_refund_must_be_cited' } });
    const issued = await cmd('refund.issue', 'fin1', { refundRequestId: rqId, providerRefundId: 'rfnd_FixtureR0001', evidenceRef: 'provider' });
    expect(issued.json).toMatchObject({ ok: true, result: { entry: { amountMinor: -40000, evidenceRef: 'rfnd_FixtureR0001' } } });
    expect(await openReviews('refund_unlinked')).toBe(0);
    // The same provider refund cannot back a second refund.
    const rq2 = (await cmd('refund.request', 'fin1', { objectType: 'booking', objectId: bk, amountMinor: 40000, currency: 'INR', reason: 'Again' })).json.result.refundRequest.id;
    await cmd('refund.decide', 'approver1', { refundRequestId: rq2, decision: 'approve', note: 'ok' });
    expect((await cmd('refund.issue', 'fin1', { refundRequestId: rq2, providerRefundId: 'rfnd_FixtureR0001', evidenceRef: 'provider' })).json)
      .toMatchObject({ ok: false, detail: { reason: 'provider_refund_already_recorded' } });
    // A financial refund never changes attendance or cancellation.
    expect((await fx!.db.prepare(`SELECT state FROM crm_bookings WHERE id = ?`).bind(bk).first<{ state: string }>())!.state).toBe('awaiting_payment');
  });

  it('flags failed, conflicting-terminal and excessive refunds; defers refunds that arrive before the payment', async () => {
    const { acc } = await paidBooking();
    await post(acc, refundBody({ event: 'refund.failed', refundId: 'rfnd_FixtureR0002', payId: 'pay_FixtureREF001', amount: 10000, status: 'failed' }), { eventId: 'evt_rf_fail_0001' });
    expect(await openReviews('refund_failed')).toBe(1);
    await post(acc, refundBody({ event: 'refund.processed', refundId: 'rfnd_FixtureR0002', payId: 'pay_FixtureREF001', amount: 10000, status: 'processed' }), { eventId: 'evt_rf_proc_0002' });
    expect(await openReviews('refund_terminal_conflict')).toBe(1);
    await post(acc, refundBody({ event: 'refund.processed', refundId: 'rfnd_FixtureR0003', payId: 'pay_FixtureREF001', amount: 150000, status: 'processed' }), { eventId: 'evt_rf_big_00003' });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_payment_reviews WHERE dedupe_key = 'refund_exceeds_payment:rfnd_FixtureR0003'`)).toBe(1);
    // Evidence before linkage: refund for a payment not yet recorded is deferred, then ignored as non-native.
    const r = await post(acc, refundBody({ event: 'refund.processed', refundId: 'rfnd_FixtureR0004', payId: 'pay_FixtureNOTYET', amount: 1000, status: 'processed' }), { eventId: 'evt_rf_early_004' });
    expect(r.json.outcome).toBe('awaiting_payment');
    expect(await count(`SELECT COUNT(*) AS n FROM crm_payment_events WHERE state = 'received'`)).toBe(1);
  });

  it('isolates foreign captures and refunds while a partially paid native obligation remains collectible', async () => {
    await open();
    const acc = await account('ok', true);
    const bk = await heldBooking(await edition());
    const link = (await createLink(acc, bk, { acceptPartial: true, firstMinPartialMinor: 40000 })).json.result.link;
    const plink = await plinkOf(link.id);
    const capture = (payId: string, amount: number, event: 'payment_link.partially_paid' | 'payment_link.paid') =>
      captureBody({ event, linkRef: link.id, plink, payId, amount });
    await post(acc, capture('pay_FixtureSharedNat1', 40000, 'payment_link.partially_paid'), { eventId: 'evt_shrn_00001' });
    const afterFirst = await call(`/read/payments?objectType=booking&objectId=${bk}`, 'fin1');
    expect(afterFirst.json.links[0]).toMatchObject({ state: 'partially_paid', receivedMinor: 40000 });
    expect((await call('/read/person/p_asha', 'fin1')).json.recentPaymentStatuses[0]).toMatchObject({ status: 'part_paid' });
    expect((await createLink(acc, bk)).json).toMatchObject({ ok: false, detail: { reason: 'open_link_exists' } });

    for (const [index, ref] of ['RG-RebirthFixture', 'patron-fixture'].entries()) {
      const payId = `pay_FixtureForeign${index}`;
      const foreignCapture = await post(acc, captureBody({
        linkRef: ref, plink: `plink_FixtureForeign${index}`, payId, amount: 20000,
      }), { eventId: `evt_shrc_0000${index}` });
      expect(foreignCapture.json.outcome).toBe('link_not_native');
      const foreignRefund = await post(acc, refundBody({
        event: 'refund.processed', refundId: `rfnd_FixtureForeign${index}`, payId, status: 'processed', amount: 20000,
      }), { eventId: `evt_shrr_0000${index}` });
      expect(foreignRefund.json.outcome).toBe('awaiting_payment');
    }
    expect((await call('/read/payments', 'fin1')).json.pendingEvents).toBe(2);

    await post(acc, capture('pay_FixtureSharedNat2', 60000, 'payment_link.paid'), { eventId: 'evt_shrn_00002' });
    let now = Date.now();
    for (let attempt = 0; attempt < 4; attempt++) {
      now += 2 * 60 * 60_000;
      await recoverNativePayments(fx!.env, now, 3);
    }
    expect((await call('/read/payments', 'fin1')).json).toMatchObject({ pendingEvents: 0, oldestPendingEventAt: null });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_provider_payments`)).toBe(2);
    expect(await count(`SELECT SUM(amount_minor) AS n FROM crm_ledger_entries WHERE object_id = ?`, bk)).toBe(100000);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_provider_refunds`)).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_payment_reviews`)).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_payment_events WHERE outcome = 'payment_not_native' AND attempts = 5`)).toBe(2);
  });
});

describe('P5B transport activation and read service', () => {
  it('fails closed for Razorpay accounts unless the explicit activation binding is present', async () => {
    await open({ CRM_PAY_RZP_KEYS: 'rzp_test_fixturekey:fixture-secret-123', CRM_PAY_RZP_WEBHOOK: WH_SECRET } as Partial<Env>);
    const res = await cmd('payment_account.configure', 'owner1', {
      provider: 'razorpay', label: 'Razorpay test (unapproved)', mode: 'test', providerAccountId: 'acc_rzpFixture01',
      keySecretName: 'CRM_PAY_RZP_KEYS', webhookSecretName: 'CRM_PAY_RZP_WEBHOOK',
    });
    const acc = res.json.result.account;
    expect(acc).toMatchObject({ transportAvailable: false, credentialsConfigured: true });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const bk = await heldBooking(await edition());
    expect((await createLink(acc.id, bk)).json).toMatchObject({ ok: false, error: 'provider_unavailable', detail: { reason: 'provider_disabled' } });
    expect((await post(acc.id, captureBody({ linkRef: 'cpl_x', plink: 'plink_Fixture0001', payId: 'pay_FixtureRZP001', amount: 1, account: 'acc_rzpFixture01' }))).status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('sends a bounded Razorpay request with notifications off when activated against a stubbed transport', async () => {
    await open({ CRM_PAY_RZP_KEYS: 'rzp_test_fixturekey:fixture-secret-123', CRM_PAYMENT_TRANSPORT: 'razorpay-test' } as Partial<Env>);
    const acc = (await cmd('payment_account.configure', 'owner1', {
      provider: 'razorpay', label: 'Razorpay test (stub)', mode: 'test', providerAccountId: 'acc_rzpFixture01',
      keySecretName: 'CRM_PAY_RZP_KEYS', allowPartial: true,
    })).json.result.account;
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const body = JSON.parse(String(init.body));
      return Response.json({ id: 'plink_FixtureRZP01', reference_id: body.reference_id, status: 'created', amount: body.amount, currency: body.currency, short_url: 'https://rzp.io/rzp/FixtureRZP01' });
    });
    const bk = await heldBooking(await edition());
    const res = await createLink(acc.id, bk, { acceptPartial: true, firstMinPartialMinor: 40000 });
    expect(res.json).toMatchObject({ ok: true, result: { link: { state: 'issued', shortUrl: 'https://rzp.io/rzp/FixtureRZP01' } } });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.razorpay.com/v1/payment_links');
    expect(calls[0]!.init.redirect).toBe('manual');
    const sent = JSON.parse(String(calls[0]!.init.body));
    expect(sent).toMatchObject({ amount: 100000, currency: 'INR', accept_partial: true, first_min_partial_amount: 40000, notify: { sms: false, email: false }, reminder_enable: false });
    expect(sent.reference_id).toMatch(/^cpl_/);
    expect(sent.reference_id.length).toBeLessThanOrEqual(40);
    expect(JSON.stringify(sent)).not.toMatch(/Asha|@/); // no contact details sent to the provider
  });

  it('keeps a Razorpay redirect in durable recovery and never follows its destination', async () => {
    await open({ CRM_PAY_RZP_KEYS: 'rzp_test_fixturekey:fixture-secret-123', CRM_PAYMENT_TRANSPORT: 'razorpay-test' } as Partial<Env>);
    const acc = (await cmd('payment_account.configure', 'owner1', {
      provider: 'razorpay', label: 'Razorpay test (redirect)', mode: 'test', providerAccountId: 'acc_rzpFixture01',
      keySecretName: 'CRM_PAY_RZP_KEYS',
    })).json.result.account;
    const fetchSpy = vi.fn(async () => new Response(null, {
      status: 302,
      headers: { Location: 'https://untrusted.example/payment-links' },
    }));
    vi.stubGlobal('fetch', fetchSpy);

    const bookingId = await heldBooking(await edition());
    const response = await createLink(acc.id, bookingId);

    expect(response.json).toMatchObject({ ok: true, result: { link: { state: 'creating', outcomeUnknown: true, shortUrl: null } } });
    expect(fetchSpy).toHaveBeenCalledExactlyOnceWith('https://api.razorpay.com/v1/payment_links', expect.objectContaining({
      method: 'POST', redirect: 'manual',
    }));
    expect(await fx!.db.prepare('SELECT kind,status FROM crm_payment_reviews WHERE object_id = ?').bind(bookingId).first())
      .toEqual({ kind: 'link_outcome_unknown', status: 'open' });
  });

  it('serves native payments only to finance readers, withholding private links from read-only holders', async () => {
    await open();
    const acc = await account();
    const bk = await heldBooking(await edition());
    await createLink(acc, bk);
    expect((await call('/read/payments', 'coord1')).status).toBe(403);
    const fin = await call('/read/payments', 'fin1');
    expect(fin.status).toBe(200);
    expect(fin.json.links[0].shortUrl).toMatch(/^https:/);
    expect(fin.json.settlementsRecorded).toBe(false);
    const ro = await call('/read/payments', 'approver1');
    expect(ro.json.links[0].shortUrl).toBeNull();
    const byObj = await call(`/read/payments?objectType=booking&objectId=${bk}`, 'fin1');
    expect(byObj.json.links).toHaveLength(1);
    // Nothing about provider payments leaks into synced records or generic search.
    const synced = await count(`SELECT COUNT(*) AS n FROM records WHERE data LIKE '%plink_%' OR data LIKE '%pay.simulated%'`);
    expect(synced).toBe(0);
  });

  it('does not activate a membership from a provider payment', async () => {
    await open();
    const acc = await account();
    const scheme = (await cmd('membership_scheme.upsert', 'owner1', {
      slug: 'roots-p5b', name: 'Common Roots (fictional)', contributionAmountMinor: 50000, currency: 'INR', validityDays: 365,
      renewalNoticeDays: 30, identifierPrefix: 'CR', identifierDigits: 4, active: true,
    })).json.result.scheme.id;
    const mem = (await cmd('membership.apply', 'owner1', { schemeId: scheme, personId: 'p_mem' })).json.result.membership.id;
    await cmd('membership.decide', 'owner1', { membershipId: mem, decision: 'approve', reason: 'Fictional approval' });
    const link = (await cmd('payment_link.create', 'fin1', { accountId: acc, objectType: 'membership', objectId: mem, currency: 'INR' })).json.result.link;
    expect(link).toMatchObject({ state: 'issued', amountMinor: 50000 });
    expect((await cmd('membership.issue_request', 'fin2', { membershipId: mem })).json)
      .toMatchObject({ ok: false, detail: { reason: 'open_contribution_request_exists' } });
    await post(acc, captureBody({ linkRef: link.id, plink: await plinkOf(link.id), payId: 'pay_FixtureMEM001', amount: 50000 }), { eventId: 'evt_mem_000001' });
    const row = await fx!.db.prepare(`SELECT state, payment_status, member_identifier FROM crm_memberships WHERE id = ?`).bind(mem).first();
    expect(row).toEqual({ state: 'approved', payment_status: 'paid', member_identifier: null });
    expect((await call('/read/person/p_mem', 'fin1')).json.recentPaymentStatuses)
      .toEqual([{ id: mem, kind: 'membership', label: 'Common Roots (fictional)', status: 'paid' }]);
    expect((await cmd('membership.activate', 'owner1', { membershipId: mem })).json).toMatchObject({ ok: true });
  });
});

describe('P5B concurrency, membership periods and resource budgets', () => {
  it('lets exactly one of two concurrent link creations for the same booking win', async () => {
    await open();
    const acc = await account();
    const bk = await heldBooking(await edition());
    const [a, b] = await Promise.all([createLink(acc, bk), createLink(acc, bk)]);
    const results = [a.json, b.json];
    expect(results.filter((r) => r.ok === true)).toHaveLength(1);
    expect(results.find((r) => r.ok === false)).toMatchObject({ error: 'stale' });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_payment_links WHERE object_id = ? AND state IN ('creating','issued','partially_paid','cancelling')`, bk)).toBe(1);
  });

  it('collects a renewal through a link without touching frozen membership periods or renewing by itself', async () => {
    await open();
    const acc = await account();
    const scheme = (await cmd('membership_scheme.upsert', 'owner1', {
      slug: 'roots-p5b-renew', name: 'Common Roots (fictional)', contributionAmountMinor: 50000, currency: 'INR', validityDays: 365,
      renewalNoticeDays: 30, identifierPrefix: 'CR', identifierDigits: 4, active: true,
    })).json.result.scheme.id;
    const mem = (await cmd('membership.apply', 'owner1', { schemeId: scheme, personId: 'p_mem' })).json.result.membership.id;
    await cmd('membership.decide', 'owner1', { membershipId: mem, decision: 'approve', reason: 'Fictional approval' });
    await cmd('membership.issue_request', 'fin1', { membershipId: mem });
    await cmd('ledger.record_receipt', 'fin1', { objectType: 'membership', objectId: mem, amountMinor: 50000, currency: 'INR', evidenceKind: 'bank_reference', evidenceRef: 'UTR-ROOTS-P1' });
    expect((await cmd('membership.activate', 'owner1', { membershipId: mem })).json).toMatchObject({ ok: true });
    await fx!.db.prepare(`UPDATE crm_memberships SET valid_until = ? WHERE id = ?`).bind(Date.now() + 5 * 86_400_000, mem).run();
    const periodsBefore = await fx!.db.prepare(`SELECT id, period_number, required_amount_minor, valid_from, valid_until, status FROM crm_membership_periods WHERE membership_id = ? ORDER BY period_number`).bind(mem).all();
    expect(periodsBefore.results).toHaveLength(1);
    const memBefore = await fx!.db.prepare(`SELECT state, valid_until, period_count FROM crm_memberships WHERE id = ?`).bind(mem).first();

    const issues = await Promise.all([
      cmd('membership.issue_request', 'fin1', { membershipId: mem }),
      cmd('membership.issue_request', 'fin2', { membershipId: mem }),
    ]);
    expect(issues.filter((result) => result.json.ok)).toHaveLength(1);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_payment_requests WHERE object_id = ? AND state = 'issued'`, mem)).toBe(1);
    const link = (await cmd('payment_link.create', 'fin1', { accountId: acc, objectType: 'membership', objectId: mem, currency: 'INR' })).json.result.link;
    expect(link).toMatchObject({ state: 'issued', amountMinor: 50000 });
    await post(acc, captureBody({ linkRef: link.id, plink: await plinkOf(link.id), payId: 'pay_FixtureRENEW1', amount: 50000 }), { eventId: 'evt_renew_00001' });

    const periodsAfter = await fx!.db.prepare(`SELECT id, period_number, required_amount_minor, valid_from, valid_until, status FROM crm_membership_periods WHERE membership_id = ? ORDER BY period_number`).bind(mem).all();
    expect(periodsAfter.results).toEqual(periodsBefore.results);
    const memAfter = await fx!.db.prepare(`SELECT state, valid_until, period_count, payment_status FROM crm_memberships WHERE id = ?`).bind(mem).first<Record<string, unknown>>();
    expect({ state: memAfter!.state, valid_until: memAfter!.valid_until, period_count: memAfter!.period_count }).toEqual(memBefore);
    expect(memAfter!.payment_status).toBe('paid');
    // Renewal stays a separate human decision, now backed by the recorded contribution.
    expect((await cmd('membership.issue_request', 'fin1', { membershipId: mem })).json)
      .toMatchObject({ ok: false, detail: { reason: 'contribution_already_funded' } });
    const renewals = await Promise.all([
      cmd('membership.renew', 'owner1', { membershipId: mem }),
      cmd('membership.renew', 'fin2', { membershipId: mem }),
    ]);
    expect(renewals.filter((result) => result.json.ok)).toHaveLength(1);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_membership_periods WHERE membership_id = ? AND status = 'active'`, mem)).toBe(2);
  });

  it('processes a capture webhook and drains a realistic backlog inside the 45-call D1 budget', async () => {
    await open();
    const acc = await account();
    const ed = await edition(30, 600);
    const links: { id: string; bk: string }[] = [];
    for (let i = 0; i < 12; i++) {
      const bk = await heldBooking(ed, i % 2 ? 'p_ravi' : 'p_asha');
      links.push({ id: (await createLink(acc, bk)).json.result.link.id, bk });
    }
    // One signed capture end to end under the per-request budget.
    const env = withD1Budget({ ...fx!.env });
    const before = d1BudgetRemaining(env.DB);
    const first = captureBody({ linkRef: links[0]!.id, plink: await plinkOf(links[0]!.id), payId: 'pay_FixtureBUDG00', amount: 100000 });
    const raw = JSON.stringify(first);
    const res = await crmPaymentWebhooksApi.request(`/${acc}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': createHmac('sha256', WH_SECRET).update(raw).digest('hex'), 'x-razorpay-event-id': 'evt_budget_00000' },
      body: raw,
    }, env, ctx);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, unknown>).outcome).toBe('recorded');
    const webhookCalls = before - d1BudgetRemaining(env.DB);

    // Backlog: 11 native captures, 20 events from another system's links, 20 bare captures without CRM markers.
    const t0 = Date.now();
    const stmts: D1PreparedStatement[] = [];
    const queue = (key: string, body: unknown) => {
      const facts = JSON.stringify(normalize(body));
      stmts.push(fx!.db.prepare(`INSERT INTO crm_payment_events (id, account_id, event_key, body_sha256, event_type, facts_json, state, attempts, received_at) VALUES (?, ?, ?, ?, ?, ?, 'received', 0, ?)`)
        .bind(`pev_bk${key}`, acc, key, key, (body as { event: string }).event, facts, t0));
    };
    for (let i = 1; i < 12; i++) queue(`evt_bl_nat_${i}`, captureBody({ linkRef: links[i]!.id, plink: await plinkOf(links[i]!.id), payId: `pay_FixtureBL${String(i).padStart(4, '0')}`, amount: 100000 }));
    for (let i = 0; i < 20; i++) queue(`evt_bl_oth_${i}`, captureBody({ linkRef: `RG-other-${i}`, plink: `plink_Other${String(i).padStart(6, '0')}`, payId: `pay_FixtureOT${String(i).padStart(4, '0')}`, amount: 7500 }));
    for (let i = 0; i < 20; i++) queue(`evt_bl_bare_${i}`, captureBody({ event: 'payment.captured', linkRef: null, plink: null, payId: `pay_FixtureBR${String(i).padStart(4, '0')}`, amount: 7500 }));
    await fx!.db.batch(stmts);

    // Scheduled path: up to three items per 15-minute tick (each budget-gated), a fresh 45-call budget per invocation.
    let t = t0;
    let ticks = 0;
    let maxCalls = 0;
    while (ticks < 400) {
      const tick = withD1Budget({ ...fx!.env });
      const b0 = d1BudgetRemaining(tick.DB);
      t += 15 * 60_000;
      try {
        if (!(await nativePaymentRecoveryPending(tick.DB, t))) break;
        await recoverNativePayments(tick, t, 3);
      } catch (err) {
        if (err instanceof D1BudgetExhausted) throw new Error(`budget exhausted on tick ${ticks}`);
        throw err;
      }
      maxCalls = Math.max(maxCalls, b0 - d1BudgetRemaining(tick.DB));
      ticks++;
      if ((await count(`SELECT COUNT(*) AS n FROM crm_payment_events WHERE state = 'received'`)) === 0) break;
    }
    expect(await count(`SELECT COUNT(*) AS n FROM crm_payment_events WHERE state = 'received'`)).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ledger_entries WHERE evidence_kind = 'provider_event'`)).toBe(12);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_provider_payments`)).toBe(12); // other systems' payments never stored
    expect(maxCalls).toBeLessThanOrEqual(43);
    expect(ticks).toBeLessThanOrEqual(24);

    // "Process waiting events" with up to five items fits one request budget.
    for (let i = 0; i < 5; i++) {
      await fx!.db.prepare(`INSERT INTO crm_payment_events (id, account_id, event_key, body_sha256, event_type, facts_json, state, attempts, received_at) VALUES (?, ?, ?, ?, 'payment_link.paid', ?, 'received', 0, ?)`)
        .bind(`pev_pn${i}`, acc, `evt_pn_${i}`, `h${i}`, JSON.stringify(normalize(captureBody({ linkRef: `RG-pn-${i}`, plink: `plink_Pnow${String(i).padStart(6, '0')}`, payId: `pay_FixturePN${String(i).padStart(4, '0')}`, amount: 1 }))), t).run();
    }
    const pn = withD1Budget({ ...fx!.env });
    const p0 = d1BudgetRemaining(pn.DB);
    const pnSummary = await recoverNativePayments(pn, t + 1, 5);
    const processNowCalls = p0 - d1BudgetRemaining(pn.DB);
    expect(pnSummary.events).toBe(5);

    const dir = '.artifacts/crm-p5b';
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/budget.json`, JSON.stringify({ budget: 45, webhookCaptureCalls: webhookCalls, backlogEvents: 51, scheduledTicks: ticks, maxCallsPerScheduledTick: maxCalls, processNowFiveEventsCalls: processNowCalls }, null, 2));
    expect(webhookCalls).toBeLessThanOrEqual(40);
  });

  it('runs older link recovery and reports the oldest event while a newer event backlog waits', async () => {
    await open();
    const acc = await account('timeout_after_create');
    const bk = await heldBooking(await edition());
    const pending = (await createLink(acc, bk)).json.result.link.id as string;
    const now = Date.now();
    await fx!.db.prepare(`UPDATE crm_payment_links SET next_check_at = ? WHERE id = ?`).bind(now - 100_000, pending).run();
    const facts = JSON.stringify(normalize(captureBody({ event: 'payment.captured', payId: 'pay_FixtureQUEUE1', amount: 1000 })));
    await fx!.db.batch(Array.from({ length: 8 }, (_, i) => fx!.db.prepare(
      `INSERT INTO crm_payment_events (id, account_id, event_key, body_sha256, event_type, facts_json, received_at)
       VALUES (?, ?, ?, 'queue', 'payment.captured', ?, ?)`,
    ).bind(`queue_${i}`, acc, `queue_${i}`, facts, now - 50_000 + i)));
    const queue = (await call('/read/payments', 'fin1')).json;
    expect(queue).toMatchObject({ pendingEvents: 8, oldestPendingEventAt: now - 50_000 });
    const phase = SCHEDULED_PHASE_COUNT - 1;
    const recoverySlot = (Math.floor(now / (900_000 * SCHEDULED_PHASE_COUNT)) * SCHEDULED_PHASE_COUNT + phase) * 900_000;
    await runScheduled(withD1Budget({ ...fx!.env }), recoverySlot);
    expect(await fx!.db.prepare(`SELECT state FROM crm_payment_links WHERE id = ?`).bind(pending).first()).toEqual({ state: 'issued' });
    expect(await count(`SELECT COUNT(*) AS n FROM crm_payment_events WHERE state = 'received'`)).toBe(6);
    expect(await count(`SELECT COUNT(*) AS n FROM crm_ledger_entries`)).toBe(0);
  });
});
