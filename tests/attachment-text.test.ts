import { describe, expect, it, vi } from 'vitest';
import { attachmentText, attachmentTextKind, AttachmentTextError, decodeText, textWindow } from '../worker/attachmentText';
import type { FileRow } from '../worker/fileStore';

describe('attachment text classification', () => {
  it('reads text formats directly and routes documents to conversion', () => {
    expect(attachmentTextKind('text/csv', 'a.csv')).toBe('text');
    expect(attachmentTextKind('application/json', 'a.json')).toBe('text');
    expect(attachmentTextKind('application/ld+json', 'a')).toBe('text');
    expect(attachmentTextKind('application/pdf', 'a.pdf')).toBe('document');
    expect(attachmentTextKind('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'a.xlsx')).toBe('document');
    // Windows reports CSV as an Excel type; the name decides.
    expect(attachmentTextKind('application/vnd.ms-excel', 'suppliers.csv')).toBe('text');
    expect(attachmentTextKind('application/octet-stream', 'scan.pdf')).toBe('document');
  });
  it('never converts images or media (a billed model would describe them)', () => {
    for (const mime of ['image/png', 'image/jpeg', 'audio/webm', 'video/mp4']) expect(attachmentTextKind(mime, 'x.pdf')).toBeNull();
    expect(attachmentTextKind('application/zip', 'x.zip')).toBeNull();
  });
  it('refuses binary that only claims to be text and strips a BOM', () => {
    expect(() => decodeText(new Uint8Array([0x61, 0x00, 0x62]))).toThrow(AttachmentTextError);
    expect(decodeText(new TextEncoder().encode('﻿hello'))).toBe('hello');
  });
  it('pages text without splitting a surrogate pair', () => {
    const text = 'ab😀cd';
    const first = textWindow(text, 0, 3);
    expect(first).toMatchObject({ text: 'ab', nextOffset: 2, totalChars: 6 });
    const second = textWindow(text, first.nextOffset!, 100);
    expect(first.text + second.text).toBe(text);
    expect(second.nextOffset).toBeNull();
  });
});

describe('attachment text conversion gate', () => {
  const file = (mime: string, bytes: Uint8Array) => ({
    row: { id: 'f', mime, size: bytes.length, complete: 1, chunks: 1, storage: 'd1' } as unknown as FileRow,
    db: { prepare: () => ({ bind() { return this; } }), batch: async () => [{ results: [{ idx: 0, data: bytes }] }] } as unknown as D1Database,
  });
  it('does not call Workers AI while DOCUMENT_TEXT is off', async () => {
    const toMarkdown = vi.fn();
    const { row, db } = file('application/pdf', new TextEncoder().encode('%PDF-1.4'));
    await expect(attachmentText({ DB: db, AI: { toMarkdown } as never }, row, 'a.pdf')).rejects.toMatchObject({ code: 'document_text_extraction_off' });
    expect(toMarkdown).not.toHaveBeenCalled();
  });
  it('checks the byte signature before sending a document', async () => {
    const toMarkdown = vi.fn();
    const { row, db } = file('application/pdf', new TextEncoder().encode('<html>not a pdf'));
    await expect(attachmentText({ DB: db, AI: { toMarkdown } as never, DOCUMENT_TEXT: 'on' }, row, 'a.pdf')).rejects.toMatchObject({ code: 'unsupported_attachment_type' });
    expect(toMarkdown).not.toHaveBeenCalled();
  });
  it('reports a converter error instead of returning empty text', async () => {
    const toMarkdown = vi.fn(async () => ({ id: 'x', name: 'attachment.pdf', mimeType: 'application/pdf', format: 'error', error: 'bad' }));
    const { row, db } = file('application/pdf', new TextEncoder().encode('%PDF-1.4'));
    await expect(attachmentText({ DB: db, AI: { toMarkdown } as never, DOCUMENT_TEXT: 'on' }, row, 'a.pdf')).rejects.toMatchObject({ code: 'document_text_extraction_failed' });
  });
});
