// Conversation triage: a read-time, non-destructive classification of an
// open conversation's latest inbound message. It never changes stored state,
// never hides a conversation and never closes it; it only decides whether the
// thread is presented as "awaiting a reply" or as a reviewable notification.
//
// Evidence is deliberately conservative: only email can be automated here,
// and a thread is "notification" only when the sender address itself is a
// well-known automated mailbox. Subject-only evidence yields "uncertain",
// which still counts as awaiting a reply but is labelled for review.

export const TRIAGE_KINDS = ['conversation', 'notification', 'uncertain'] as const;
export type TriageKind = (typeof TRIAGE_KINDS)[number];

export interface TriageInput {
  channel: string;
  /** Sender endpoint of the latest inbound message (email address or phone). */
  senderEndpoint: string | null | undefined;
  subject: string | null | undefined;
}

export interface TriageResult {
  kind: TriageKind;
  /** Short human explanation shown next to the classification. */
  reason: string;
}

// Local parts that only automated systems use.
const AUTOMATED_LOCAL =
  /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|noreply[-_.].*|mailer[-_.]?daemon|postmaster|bounces?|bounce[-_.].*|notifications?|notify|alerts?|security[-_.]?alerts?|account[-_.]?security|automated|system|daemon|auto[-_.]?confirm|receipts?|billing[-_.]?noreply)$/i;

// Provider domains whose mail is transactional (sign-in alerts, receipts).
const AUTOMATED_DOMAINS = [
  'accounts.zoho.in',
  'accounts.zoho.com',
  'zohoaccounts.com',
  'zohocorp.com',
  'accounts.google.com',
  'razorpay.com',
  'mailer.razorpay.com',
  'github.com',
  'cloudflare.com',
  'notify.cloudflare.com',
  'resend.dev',
  'facebookmail.com',
  'linkedin.com',
];

const AUTOMATED_SUBJECT =
  /(sign[- ]?in|new login|login alert|log-?in attempt|verification code|one[- ]time (password|code)|\botp\b|password (reset|changed)|security alert|payment (received|captured|successful)|settlement|invoice|receipt|order confirm|delivery status notification|undeliverable|out of office|automatic reply|auto[- ]?reply)/i;

function domainOf(addr: string): string {
  const at = addr.lastIndexOf('@');
  return at >= 0 ? addr.slice(at + 1).toLowerCase() : '';
}
function localOf(addr: string): string {
  const at = addr.lastIndexOf('@');
  return at >= 0 ? addr.slice(0, at).toLowerCase() : addr.toLowerCase();
}

export function classifyConversation(input: TriageInput): TriageResult {
  if (input.channel !== 'email') return { kind: 'conversation', reason: 'Direct message' };
  const sender = (input.senderEndpoint ?? '').trim();
  const subject = (input.subject ?? '').trim();
  if (sender.includes('@')) {
    const local = localOf(sender);
    const domain = domainOf(sender);
    const providerDomain = AUTOMATED_DOMAINS.some((d) => domain === d || domain.endsWith('.' + d));
    if (AUTOMATED_LOCAL.test(local)) {
      return { kind: 'notification', reason: `Sent from an automated mailbox (${local}@…)` };
    }
    if (providerDomain && AUTOMATED_SUBJECT.test(subject)) {
      return { kind: 'notification', reason: `Service notification from ${domain}` };
    }
  }
  if (AUTOMATED_SUBJECT.test(subject)) {
    return { kind: 'uncertain', reason: 'Subject looks automated; confirm before ignoring' };
  }
  return { kind: 'conversation', reason: 'Message from a person' };
}
