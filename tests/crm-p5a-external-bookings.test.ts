// P5A pure contract helpers: schema bounds, cross-field rules, indicators and currency-safe reporting.
import { describe, expect, it } from 'vitest';
import { buildExtEventReport, deriveIndicators, extAdminUrl, parseExtSyncBody, type ReportBookingInput } from '../shared/crm/externalBookings';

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
      { currency: 'INR', bookings: 2, agreedMinor: 2450000, capturedMinor: 2075000, refundedMinor: 0, creditMinor: 0, owedTrackedMinor: 0, owedUntrackedBookings: 1, amountsUnavailableBookings: 0 },
      { currency: 'USD', bookings: 1, agreedMinor: 20500, capturedMinor: 10250, refundedMinor: 0, creditMinor: 0, owedTrackedMinor: 10250, owedUntrackedBookings: 0, amountsUnavailableBookings: 0 },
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
