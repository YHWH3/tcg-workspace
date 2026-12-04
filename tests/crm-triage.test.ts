import { describe, expect, it } from 'vitest';
import { classifyConversation } from '../shared/crm/triage';

describe('classifyConversation', () => {
  it('treats non-email channels as conversations', () => {
    expect(classifyConversation({ channel: 'whatsapp', senderEndpoint: '+919800000100', subject: 'OTP' }).kind).toBe('conversation');
  });

  it('flags Zoho sign-in alerts from an automated mailbox', () => {
    const r = classifyConversation({ channel: 'email', senderEndpoint: 'noreply@zohoaccounts.com', subject: 'New sign-in to your Zoho account' });
    expect(r.kind).toBe('notification');
  });

  it('flags provider notifications by domain plus transactional subject', () => {
    const r = classifyConversation({ channel: 'email', senderEndpoint: 'support@accounts.zoho.in', subject: 'Sign-in alert from a new device' });
    expect(r.kind).toBe('notification');
  });

  it('keeps a human at a provider domain as a conversation', () => {
    const r = classifyConversation({ channel: 'email', senderEndpoint: 'priya@github.com', subject: 'Partnership idea for the residency' });
    expect(r.kind).toBe('conversation');
  });

  it('marks subject-only evidence as uncertain, never notification', () => {
    const r = classifyConversation({ channel: 'email', senderEndpoint: 'asha@example.org', subject: 'Re: payment received for workshop?' });
    expect(r.kind).toBe('uncertain');
  });

  it('keeps genuine enquiries as conversations', () => {
    const r = classifyConversation({ channel: 'email', senderEndpoint: 'nandini@example.org', subject: 'Question about Common Lab hours' });
    expect(r.kind).toBe('conversation');
  });

  it('handles missing sender data safely', () => {
    expect(classifyConversation({ channel: 'email', senderEndpoint: null, subject: null }).kind).toBe('conversation');
  });
});
