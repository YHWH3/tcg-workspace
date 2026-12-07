/** Text of a stored attachment, for MCP read_attachment_text. Computed on demand
 * and returned to the caller only: extracted text is never written to a synced
 * record (record size bounds, stale copies) and never leaves Cloudflare.
 *
 * Plain-text formats are decoded here. PDF and Office documents go through the
 * Workers AI `toMarkdown` utility only when DOCUMENT_TEXT is 'on'; embedded image
 * description (a billed model) is always switched off. Images and media are not
 * converted: audio already carries its Whisper transcript on the file record. */
import type { Env } from './auth';
import { readBytes, type FileRow } from './fileStore';

export type AttachmentTextKind = 'text' | 'document';
export class AttachmentTextError extends Error {
  constructor(public readonly code: 'unsupported_attachment_type' | 'document_text_extraction_off' | 'document_text_extraction_failed' | 'attachment_bytes_unavailable' | 'attachment_not_text') { super(code); }
}

const TEXT_MIME = /^text\/|^application\/(json|xml|csv|x-ndjson|ndjson|yaml|x-yaml|markdown|x-markdown|sql|toml)$|\+(json|xml)$/;
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|ndjson|xml|yaml|yml|toml|html?|ics|vcf|log|sql)$/i;
const DOCUMENT_MIME = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel.sheet.macroenabled.12',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
]);
const DOCUMENT_EXT = /\.(pdf|docx|xlsx|xlsm|odt|ods)$/i;

/** Classify by the stored MIME, falling back to the file name. Both are
 * uploader-chosen; the byte signature is checked again before conversion. */
export function attachmentTextKind(mime: string, name: string): AttachmentTextKind | null {
  const m = mime.toLowerCase().split(';')[0].trim();
  if (DOCUMENT_MIME.has(m)) return 'document';
  if (TEXT_MIME.test(m)) return 'text';
  if (m === '' || m === 'application/octet-stream' || m === 'application/vnd.ms-excel') {
    if (DOCUMENT_EXT.test(name)) return 'document';
    if (TEXT_EXT.test(name)) return 'text';
  }
  return null;
}

const startsWith = (bytes: Uint8Array, sig: number[]) => sig.every((b, i) => bytes[i] === b);
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const ZIP = [0x50, 0x4b, 0x03, 0x04]; // OOXML / ODF containers

/** Decode text, refusing binary content that only claims to be text. */
export function decodeText(bytes: Uint8Array): string {
  const sample = bytes.subarray(0, 8192);
  let nul = 0;
  for (const b of sample) if (b === 0) nul++;
  if (nul > 0) throw new AttachmentTextError('attachment_not_text');
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/^﻿/, '');
}

export async function attachmentText(env: Pick<Env, 'DB' | 'AI' | 'DOCUMENT_TEXT' | 'FILES' | 'FILE_STORAGE' | 'FILE_QUOTA_MB'>, file: FileRow, name: string): Promise<{ kind: AttachmentTextKind; text: string }> {
  const kind = attachmentTextKind(String(file.mime ?? ''), name);
  if (!kind) throw new AttachmentTextError('unsupported_attachment_type');
  if (kind === 'document' && (env.DOCUMENT_TEXT !== 'on' || !env.AI)) throw new AttachmentTextError('document_text_extraction_off');
  const bytes = await readBytes(env, file);
  if (!bytes) throw new AttachmentTextError('attachment_bytes_unavailable');
  if (kind === 'text') return { kind, text: decodeText(bytes) };
  const isPdf = /\.pdf$/i.test(name) || String(file.mime).toLowerCase() === 'application/pdf';
  if (!(isPdf ? startsWith(bytes, PDF) : startsWith(bytes, ZIP))) throw new AttachmentTextError('unsupported_attachment_type');
  let converted: unknown;
  try {
    converted = await env.AI.toMarkdown(
      { name: safeName(name, isPdf), blob: new Blob([bytes], { type: isPdf ? 'application/pdf' : String(file.mime) }) },
      { conversionOptions: { pdf: { images: { convert: false }, metadata: false }, docx: { images: { convert: false } } } },
    );
  } catch {
    throw new AttachmentTextError('document_text_extraction_failed');
  }
  const result = (Array.isArray(converted) ? converted[0] : converted) as { format?: string; data?: unknown } | undefined;
  if (!result || result.format === 'error' || typeof result.data !== 'string') throw new AttachmentTextError('document_text_extraction_failed');
  return { kind, text: result.data };
}

/** The converter keys on the extension; never pass the stored name through unchanged. */
function safeName(name: string, isPdf: boolean): string {
  const ext = isPdf ? 'pdf' : (name.match(/\.(docx|xlsx|xlsm|odt|ods)$/i)?.[1] ?? 'docx').toLowerCase();
  return `attachment.${ext}`;
}

/** Page a long text by UTF-16 offset without splitting a surrogate pair. */
export function textWindow(text: string, offset: number, maxChars: number): { text: string; offset: number; nextOffset: number | null; totalChars: number } {
  const start = Math.min(Math.max(0, offset), text.length);
  let end = Math.min(text.length, start + maxChars);
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1] ?? '')) end--;
  return { text: text.slice(start, end), offset: start, nextOffset: end < text.length ? end : null, totalChars: text.length };
}
