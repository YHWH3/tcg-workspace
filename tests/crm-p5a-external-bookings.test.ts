// P5A pure contract helpers: schema bounds, cross-field rules, indicators and currency-safe reporting.
import { describe, expect, it } from 'vitest';
import { buildExtEventReport, deriveIndicators, extAdminUrl, isOwnTentBooking, ownTentSummary, parseExtSyncBody, REBIRTH_COLLECTION_HOLD_KINDS, type IndicatorInput, type ReportBookingInput } from '../shared/crm/externalBookings';

const base = {
  v: 2, revision: 1, source: { system: 'rebirth-booking', environment: 'live' },
  booking: {
    external_id: 'RG-AAAA0001', kind: 'shared_ground', event: 'rebirth-2026-27', status: 'held', currency: 'EUR', exponent: 2,
    lead: { name: 'A', email: 'a@example.org' },
    attendees: [{ id: 'RG-AAAA0001-P1', name: 'A', rate: 'high', status: 'active' }],
    money: { amounts: { agreed_minor: 100, charges_minor: 100, adjustments_minor: 0, captured_minor: 0, refunded_minor: 0, credit_minor: 0, owed_minor: 100, balance_state: 'tracked' } },
  },
};

describe('P5A sync body parsing', () => {
  it('accepts v1 and v2, drops unknown keys and rejects private or malformed fields by path only', () => {
    const ok = parseExtSyncBody({ ...base, booking: { ...base.booking, access_token: 'secret-token', short_url: 'https://rzp.io/x' } });
    expect(ok.ok).toBe(true);
    expect(JSON.stringify(ok)).not.toContain('secret-token');
    expect(parseExtSyncBody({ revision: 1, booking: { ...base.booking, kind: undefined, exponent: undefined } }).ok).toBe(true);
    expect(parseExtSyncBody({ ...base, v: 3 })).toEqual({ ok: false, issues: [{ path: 'v', code: 'unsupported_version' }] });
    const floaty = parseExtSyncBody({ ...base, booking: { ...base.booking, money: { amounts: { ...base.booking.money.amounts, agreed_minor: 1.5 } } } });
    expect(floaty.ok).toBe(false);
    const dupe = parseExtSyncBody({ ...base, booking: { ...base.booking, attendees: [base.booking.attendees[0], base.booking.attendees[0]] } });
    expect(dupe).toMatchObject({ ok: false, issues: [{ path: 'booking.attendees.1.id', code: 'duplicate' }] });
    const kind = parseExtSyncBody({ ...base, booking: { ...base.booking, external_id: 'hosted:pay_X' } });
    expect(kind).toMatchObject({ ok: false, issues: [{ path: 'booking.kind', code: 'kind_mismatch' }] });
    const v2NoKind = parseExtSyncBody({ ...base, booking: { ...base.booking, kind: undefined } });
    expect(v2NoKind.ok).toBe(false);
  });

  it('links to the source admin only for Shared Ground bookings', () => {
    expect(extAdminUrl('rebirth-booking', 'shared_ground', 'RG-1')).toBe('https://bookings.thecommonground.living/admin/booking/RG-1');
    expect(extAdminUrl('rebirth-booking', 'hosted_payment_page', 'hosted:pay_1')).toBeNull();
  });
});

describe('P5A indicators and reporting', () => {
  it.each(['unmatched', 'ambiguous'] as const)('keeps %s identity reviews in step with the active review queue', (matchState) => {
    const base: IndicatorInput = {
      kind: 'shared_ground', status: 'confirmed', matchState, overdue: false, eventMapped: true,
      quarantinedRevision: null, sourceExceptions: [], money: null, transfers: [], duplicateCoverage: false,
    };
    for (const status of ['held', 'confirmed', 'exception'] as const) {
      expect(deriveIndicators({ ...base, status })).toContain('identity_review');
    }
    for (const status of ['cancelled', 'expired'] as const) {
      expect(deriveIndicators({ ...base, status })).toEqual([]);
      expect(deriveIndicators({ ...base, status, quarantinedRevision: 3,
        sourceExceptions: [{ kind: 'refund_pending', status: 'open' }],
      })).toEqual(['collection_paused', 'quarantined_update']);
    }
  });

  it('derives review indicators without inventing figures', () => {
    const i = deriveIndicators({
      kind: 'hosted_payment_page', status: 'confirmed', overdue: false, matchState: 'unmatched', eventMapped: false,
      quarantinedRevision: 3, sourceExceptions: [{ kind: 'late_payment_no_capacity', status: 'open' }],
      money: { amountsAvailable: true, refundedMinor: 10, owedMinor: 5, balanceState: 'untracked' },
      transfers: [{ currency: 'USD', received_currency: 'EUR', verified: 1 }], duplicateCoverage: true,
    });
    expect(i.sort()).toEqual(['balance_untracked', 'identity_review', 'possible_duplicate_coverage', 'quarantined_update', 'refund_with_balance', 'source_exception', 'transfer_other_currency', 'unmapped_event'].sort());
  });

  it('never sums across currencies and keeps missing provider figures visible', () => {
    const row = (currency: string, agreed: number, captured: number, owed: number | null, state: string, status: ReportBookingInput['status'] = 'confirmed'): ReportBookingInput => ({
      kind: state === 'untracked' ? 'hosted_payment_page' : 'shared_ground', status, places: 2,
      money: { currency, amountsAvailable: true, agreedMinor: agreed, capturedMinor: captured, refundedMinor: 0, creditMinor: 0, owedMinor: owed, balanceState: state },
      payments: [{ currency, amountMinor: captured, feeInrPaise: currency === 'INR' ? 100 : null, taxInrPaise: null, baseInrPaise: currency === 'INR' ? captured : null, settledInrPaise: null }],
      transfers: [], indicators: [],
    });
    const r = buildExtEventReport([
      row('INR', 750000, 375000, null, 'untracked'),
      row('INR', 1700000, 1700000, 0, 'tracked'),
      row('USD', 20500, 10250, 10250, 'tracked'),
      row('USD', 9000, 0, 9000, 'tracked', 'expired'),
    ]);
    expect(r.byCurrency).toEqual([
      { currency: 'INR', bookings: 2, agreedMinor: 2450000, capturedMinor: 2075000, refundedMinor: 0, creditMinor: 0, owedTrackedMinor: 0, owedCollectionPausedMinor: 0, collectionPausedBookings: 0, owedUntrackedBookings: 1, amountsUnavailableBookings: 0 },
      { currency: 'USD', bookings: 1, agreedMinor: 20500, capturedMinor: 10250, refundedMinor: 0, creditMinor: 0, owedTrackedMinor: 10250, owedCollectionPausedMinor: 0, collectionPausedBookings: 0, owedUntrackedBookings: 0, amountsUnavailableBookings: 0 },
    ]);
    expect(r.providerInr.baseInrPaise).toEqual({ minor: 2075000, counted: 2, missing: 2 });
    expect(r.settlements.available).toBe(false);
    expect(r.coverage).toEqual({ shared_ground: 3, hosted_payment_page: 1 });
    expect(r.bookingsByStatus.expired).toBe(1);
  });

  it('separates online captures, bank receipts and absorbed deductions; bank receipts never count as missing Razorpay figures', () => {
    const money = (over: Partial<NonNullable<ReportBookingInput['money']>> = {}) => ({
      currency: 'USD', amountsAvailable: true, agreedMinor: 30000, capturedMinor: 30000, refundedMinor: 0, creditMinor: 0, owedMinor: 0,
      balanceState: 'tracked', ...over,
    });
    const r = buildExtEventReport([
      {
        kind: 'shared_ground', status: 'confirmed', places: 1, money: money(), indicators: [],
        payments: [{ kind: 'bank_transfer', currency: 'USD', amountMinor: 30000, feeInrPaise: null, taxInrPaise: null, baseInrPaise: null, settledInrPaise: null }],
        transfers: [{ currency: 'USD', receivedCurrency: 'USD', receivedMinor: 29000, deductionsMinor: 1000, verified: true }],
      },
      {
        // Cancelled and fully refunded: not an obligation any more, but the money still moved in and out.
        kind: 'shared_ground', status: 'cancelled', places: 1, money: money({ refundedMinor: 20500, owedMinor: 0 }), indicators: [],
        payments: [{ kind: 'online', currency: 'USD', amountMinor: 20500, feeInrPaise: 30000, taxInrPaise: 5400, baseInrPaise: 1700000, settledInrPaise: null }],
        transfers: [],
      },
    ]);
    expect(r.providerInr.baseInrPaise).toEqual({ minor: 1700000, counted: 1, missing: 0 });
    expect(r.cashByCurrency).toEqual([
      {
        currency: 'USD', onlineCapturedMinor: 20500, onlinePayments: 1, bankRecordedMinor: 30000, bankReceipts: 1,
        bankDeductionsMinor: { minor: 1000, counted: 1, missing: 0 }, refundedMinor: 20500, creditMinor: 0, amountsUnavailableBookings: 0,
      },
    ]);
    expect(r.byCurrency.map((c) => [c.currency, c.bookings, c.capturedMinor])).toEqual([['USD', 1, 30000]]);
  });
});

// P5A-R: the corrected Rebirth release (website main a388245) distinguishes an outstanding obligation from a
// temporarily paused collection, keeps legacy attendance until a recorded disposition, and allows a refund that keeps
// the place ("reduce") to leave a real balance.
describe('P5A-R corrected Rebirth semantics', () => {
  const input = (over: Partial<IndicatorInput> = {}): IndicatorInput => ({
    kind: 'shared_ground', status: 'confirmed', overdue: false, matchState: 'matched', eventMapped: true, quarantinedRevision: null,
    sourceExceptions: [], money: { amountsAvailable: true, refundedMinor: 0, owedMinor: 0, balanceState: 'tracked' },
    transfers: [], duplicateCoverage: false, ...over,
  });

  it('an open refund review pauses collection: its own indicator, never a generic exception or a refund-with-balance alarm', () => {
    for (const kind of REBIRTH_COLLECTION_HOLD_KINDS) {
      const i = deriveIndicators(input({ sourceExceptions: [{ kind, status: 'open' }], money: { amountsAvailable: true, refundedMinor: 750000, owedMinor: 750000, balanceState: 'tracked' } }));
      expect(i).toEqual(['collection_paused']);
    }
    // Resolved holds pause nothing; unknown open kinds stay a generic review.
    expect(deriveIndicators(input({ sourceExceptions: [{ kind: 'refund_unreconciled', status: 'resolved' }] }))).toEqual([]);
    expect(deriveIndicators(input({ sourceExceptions: [{ kind: 'capture_after_event_end', status: 'open' }] }))).toEqual(['source_exception']);
    expect(deriveIndicators(input({ sourceExceptions: [{ kind: 'refund_pending', status: 'open' }, { kind: 'partial_payment', status: 'open' }] })).sort())
      .toEqual(['collection_paused', 'source_exception']);
  });

  it('a partial refund that keeps the place leaves a collectible balance, shown for awareness only on confirmed bookings', () => {
    const reduce = { amountsAvailable: true, refundedMinor: 100000, owedMinor: 275000, balanceState: 'tracked' };
    expect(deriveIndicators(input({ money: reduce }))).toEqual(['refund_with_balance']);
    // A cancelled booking keeping money (negative owed) or a fully refunded one raises nothing.
    expect(deriveIndicators(input({ status: 'cancelled', money: { ...reduce, owedMinor: -375000 } }))).toEqual([]);
    expect(deriveIndicators(input({ status: 'cancelled', money: { ...reduce, owedMinor: 0 } }))).toEqual([]);
  });

  it('legacy Payment Page bookings: refunds keep attendance; only a recorded disposition cancels', () => {
    const hosted = (status: string, attendee: string, refunded: number, cancelledAt: number | null) => ({
      v: 2, revision: 1, source: { system: 'rebirth-booking', environment: 'live' },
      booking: {
        external_id: 'hosted:pay_LEGACY1', kind: 'hosted_payment_page', event: 'rebirth-2026-27', status, currency: 'INR', exponent: 2,
        plan: 'full', method: 'payment_page', lead: { name: 'L', email: 'l@example.org' },
        attendees: [{ id: 'hosted:pay_LEGACY1-P1', position: 1, rate: 'legacy_fixed', amount_minor: 750000, status: attendee }],
        money: {
          amounts: { agreed_minor: 750000, charges_minor: 750000, adjustments_minor: 0, captured_minor: 750000, refunded_minor: refunded, credit_minor: 0,
            owed_minor: refunded > 0 ? null : 0, balance_state: refunded > 0 ? 'untracked' : 'tracked' },
          payments: [{ ref: 'pay_LEGACY1', kind: 'payment_page', amount_minor: 750000, currency: 'INR' }],
          refunds: refunded ? [{ ref: 'rfnd_LEGACY1', payment_ref: 'pay_LEGACY1', amount_minor: refunded, currency: 'INR' }] : [],
          transfers: [],
        },
        exceptions: [], cancelled_at: cancelledAt,
      },
    });
    const partly = parseExtSyncBody(hosted('confirmed', 'active', 100000, null));
    expect(partly.ok).toBe(true);
    const disposed = parseExtSyncBody(hosted('cancelled', 'cancelled', 0, Date.parse('2026-12-03T00:00:00Z')));
    expect(disposed.ok).toBe(true);
    // A refunded legacy booking's balance is not tracked (owed unknown), never reported as owed or as a refund alarm.
    expect(deriveIndicators(input({ kind: 'hosted_payment_page', money: { amountsAvailable: true, refundedMinor: 100000, owedMinor: null, balanceState: 'untracked' } })))
      .toEqual(['balance_untracked']);
  });

  it('reports owed money whose collection is paused as a separate part of the outstanding total', () => {
    const row = (owed: number, paused: boolean): ReportBookingInput => ({
      kind: 'shared_ground', status: 'confirmed', places: 1,
      money: { currency: 'INR', amountsAvailable: true, agreedMinor: 750000, capturedMinor: 750000, refundedMinor: paused ? 750000 : 0, creditMinor: 0, owedMinor: owed, balanceState: 'tracked' },
      payments: [], transfers: [], indicators: paused ? ['collection_paused'] : [],
    });
    const [inr] = buildExtEventReport([row(750000, true), row(375000, false), row(0, false)]).byCurrency;
    expect([inr!.owedTrackedMinor, inr!.owedCollectionPausedMinor, inr!.collectionPausedBookings]).toEqual([1125000, 750000, 1]);
  });
});


describe('own-tent tickets', () => {
  it('counts places by status and never counts a released booking as one that holds a place', () => {
    const row = (status: ReportBookingInput['status'], places: number, ownTentPlaces: number): ReportBookingInput => ({
      kind: 'shared_ground', status, places, ownTentPlaces, money: null, payments: [], transfers: [], indicators: [],
    });
    const { ownTent } = buildExtEventReport([row('confirmed', 3, 2), row('confirmed', 1, 0), row('exception', 1, 1), row('expired', 3, 3), row('held', 1, 1)]);
    expect(ownTent.bookingsByStatus).toEqual({ held: 1, confirmed: 1, expired: 1, cancelled: 0, exception: 1 });
    expect(ownTent.placesByStatus).toEqual({ held: 1, confirmed: 2, expired: 3, cancelled: 0, exception: 1 });
    expect(isOwnTentBooking({ status: 'confirmed', ownTentGuests: [null] })).toBe(true);
    expect(isOwnTentBooking({ status: 'confirmed', ownTentGuests: [] })).toBe(false);
    expect(isOwnTentBooking({ status: 'expired', ownTentGuests: ['A'] })).toBe(false);
    expect(ownTentSummary({ places: 3, ownTentGuests: ['A', null] })).toBe('Own tent · 2 of 3 places');
    expect(ownTentSummary({ places: 1, ownTentGuests: ['A'] })).toBe('Own tent');
  });
});
