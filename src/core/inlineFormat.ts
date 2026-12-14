/**
 * Inline formatting in block text: **bold**, *italic*, `code`, [label](url)
 * and bare web addresses. Stored text stays plain Markdown; this pure parser
 * only describes how to draw it. `flattenInline(parseInline(s)) === s` always
 * holds, so editors can keep the marker characters in the DOM and hide them.
 */
import type { MentionKind } from './mentions';

export type InlineStyle = 'bold' | 'italic' | 'code' | 'link';
export type InlinePart =
  | { t: 'text'; v: string }
  | { t: 'chip'; kind: MentionKind; id: string }
  | { t: 'style'; style: InlineStyle; open: string; close: string; href?: string; children: InlinePart[] };

// Order matters: code wins over everything inside it, links over emphasis.
const PART_RE =
  /@\[(page|user|rec|group):([A-Za-z0-9_-]{1,64})\]|`([^`\n]+)`|\[([^\]\n]+)\]\(([^\s()]+(?:\([^\s()]*\)[^\s()]*)*)\)|(https?:\/\/[^\s<>"'`*]+)|\*\*([^\s*](?:[^\n]*?[^\s*])?)\*\*|\*([^\s*](?:[^*\n]*[^\s*])?)\*/g;

/** Only web addresses and same-site paths. Anything else stays plain text. */
export function safeHref(raw: string): string | null {
  if (/^\/(?![/\\])/.test(raw)) return raw;
  if (!/^https?:\/\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? raw : null;
  } catch {
    return null;
  }
}

const isWord = (c: string | undefined) => !!c && /[\p{L}\p{N}_*]/u.test(c);

export function parseInline(s: string, depth = 0): InlinePart[] {
  const out: InlinePart[] = [];
  const text = (v: string) => {
    if (!v) return;
    const last = out[out.length - 1];
    if (last?.t === 'text') last.v += v;
    else out.push({ t: 'text', v });
  };
  const inner = (v: string): InlinePart[] => (depth < 3 ? parseInline(v, depth + 1) : [{ t: 'text', v }]);
  let last = 0;
  for (const m of s.matchAll(PART_RE)) {
    const at = m.index ?? 0;
    const end = at + m[0].length;
    text(s.slice(last, at));
    last = end;
    if (m[1]) out.push({ t: 'chip', kind: m[1] as MentionKind, id: m[2] });
    else if (m[3] !== undefined) out.push({ t: 'style', style: 'code', open: '`', close: '`', children: [{ t: 'text', v: m[3] }] });
    else if (m[4] !== undefined) {
      const href = safeHref(m[5]);
      // A label is never parsed for links again, so anchors cannot nest.
      if (href) out.push({ t: 'style', style: 'link', open: '[', close: `](${m[5]})`, href, children: [{ t: 'text', v: m[4] }] });
      else text(m[0]);
    } else if (m[6] !== undefined) {
      // Sentence punctuation after an address is not part of it.
      const url = m[6].replace(/[.,;:!?)\]]+$/, '');
      const href = safeHref(url);
      if (href) {
        out.push({ t: 'style', style: 'link', open: '', close: '', href, children: [{ t: 'text', v: url }] });
        text(m[6].slice(url.length));
      } else text(m[0]);
    } else if (m[7] !== undefined) out.push({ t: 'style', style: 'bold', open: '**', close: '**', children: inner(m[7]) });
    else if (isWord(s[at - 1]) || isWord(s[end])) text(m[0]); // 2*3*4
    else out.push({ t: 'style', style: 'italic', open: '*', close: '*', children: inner(m[8]) });
  }
  text(s.slice(last));
  return out;
}

export function flattenInline(parts: InlinePart[]): string {
  return parts
    .map((p) => (p.t === 'text' ? p.v : p.t === 'chip' ? `@[${p.kind}:${p.id}]` : p.open + flattenInline(p.children) + p.close))
    .join('');
}
