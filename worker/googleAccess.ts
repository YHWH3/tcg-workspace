/**
 * Which Workspace account a verified Google address signs in to. Pure, so
 * every case is unit-tested without Google or D1.
 *
 * An address is approved when exactly one active account carries it: the
 * account email an administrator set in Admin Center (or that the person
 * confirmed with a code), or the legacy `GOOGLE_SIGNIN_ACCOUNTS` mapping.
 * Google sign-in never creates an account, so the seat limit is enforced
 * where accounts are created.
 */
export interface GoogleCandidate { id: string; username: string; email: string | null; mfa: number | null }
export type GoogleMatch = { ok: true; userId: string; mfa: boolean } | { ok: false };

/** Compare Gmail addresses the way Gmail delivers them: dots ignored. */
export function googleKey(email: string): string {
  const lower = email.trim().toLowerCase();
  const at = lower.lastIndexOf('@');
  if (at < 1) return lower;
  const local = lower.slice(0, at), domain = lower.slice(at + 1);
  return domain === 'gmail.com' || domain === 'googlemail.com' ? `${local.replace(/\./g, '')}@gmail.com` : lower;
}

/** Google vouches only for Gmail and Google Workspace domains; say so up front. */
export function isGmail(email: string): boolean {
  return /@(gmail|googlemail)\.com$/i.test(email.trim());
}

export function matchGoogleAccount(email: string, configured: ReadonlyMap<string, string>, active: readonly GoogleCandidate[]): GoogleMatch {
  const key = googleKey(email);
  const usernames = new Set([...configured].filter(([address]) => googleKey(address) === key).map(([, username]) => username));
  const hits = active.filter((u) => (u.email && googleKey(u.email) === key) || usernames.has(u.username.toLowerCase()));
  // Two accounts for one address is a mistake to fix, never a guess to make.
  if (new Set(hits.map((u) => u.id)).size !== 1) return { ok: false };
  return { ok: true, userId: hits[0].id, mfa: hits[0].mfa !== null && hits[0].mfa !== undefined };
}
