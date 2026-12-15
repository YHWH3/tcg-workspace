// Which account a verified Google address may sign in to.
import { describe, expect, it } from 'vitest';
import { googleKey, isGmail, matchGoogleAccount, type GoogleCandidate } from '../worker/googleAccess';

const u = (id: string, email: string | null, mfa: number | null = null): GoogleCandidate => ({ id, username: id, email, mfa });
const none = new Map<string, string>();

describe('matchGoogleAccount', () => {
  it('signs an approved address in to its one account', () => {
    expect(matchGoogleAccount('asha@gmail.com', none, [u('asha', 'Asha@Gmail.com'), u('ben', 'ben@gmail.com')])).toEqual({ ok: true, userId: 'asha', mfa: false });
  });
  it('ignores Gmail dots and the googlemail spelling, as Gmail does', () => {
    expect(googleKey('A.Sha@googlemail.com')).toBe('asha@gmail.com');
    expect(matchGoogleAccount('a.sha@gmail.com', none, [u('asha', 'asha@gmail.com')]).ok).toBe(true);
    // Dots matter on every other domain.
    expect(matchGoogleAccount('a.sha@org.example', none, [u('asha', 'asha@org.example')]).ok).toBe(false);
  });
  it('refuses an address nobody approved', () => {
    expect(matchGoogleAccount('stranger@gmail.com', none, [u('asha', 'asha@gmail.com')])).toEqual({ ok: false });
  });
  it('refuses when only inactive accounts carry it (the caller passes active accounts only)', () => {
    expect(matchGoogleAccount('asha@gmail.com', none, [])).toEqual({ ok: false });
  });
  it('refuses an address two accounts share instead of guessing', () => {
    expect(matchGoogleAccount('asha@gmail.com', none, [u('asha', 'asha@gmail.com'), u('ben', 'as.ha@gmail.com')])).toEqual({ ok: false });
    // The legacy secret naming another account is a conflict too.
    expect(matchGoogleAccount('asha@gmail.com', new Map([['asha@gmail.com', 'ben']]), [u('asha', 'asha@gmail.com'), u('ben', null)])).toEqual({ ok: false });
  });
  it('keeps the legacy secret working, and agrees when both point at one account', () => {
    expect(matchGoogleAccount('owner@gmail.com', new Map([['owner@gmail.com', 'boss']]), [u('boss', null)])).toEqual({ ok: true, userId: 'boss', mfa: false });
    expect(matchGoogleAccount('owner@gmail.com', new Map([['owner@gmail.com', 'boss']]), [u('boss', 'owner@gmail.com')]).ok).toBe(true);
  });
  it('reports an enrolled second factor', () => {
    expect(matchGoogleAccount('asha@gmail.com', none, [u('asha', 'asha@gmail.com', 1)])).toEqual({ ok: true, userId: 'asha', mfa: true });
  });
  it('knows a Gmail address', () => {
    expect(isGmail('x@gmail.com')).toBe(true);
    expect(isGmail('x@googlemail.com')).toBe(true);
    expect(isGmail('x@thecommonground.example')).toBe(false);
  });
});
