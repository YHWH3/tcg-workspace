/** Human name for a conversation channel id, shared by the Worker summaries and the Inbox. */
export function channelLabel(c: string): string {
  if (c === 'in_person') return 'In person';
  if (c === 'whatsapp') return 'WhatsApp';
  if (c === 'sms') return 'SMS';
  return c.charAt(0).toUpperCase() + c.slice(1).replace(/_/g, ' ');
}

/** "1 seat", "3 seats". */
export function seatsLabel(n: number): string {
  return `${n} seat${n === 1 ? '' : 's'}`;
}
