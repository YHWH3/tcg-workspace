import { describe, expect, it } from 'vitest';
import { flattenInline, parseInline, safeHref } from '../src/core/inlineFormat';

const styles = (s: string) => parseInline(s).filter((p) => p.t === 'style').map((p) => (p.t === 'style' ? [p.style, flattenInline(p.children)] : []));

describe('inline formatting', () => {
  it('recognises bold, italic, code and links', () => {
    expect(styles('Look at **Do now** and *this*, `done`, [plan](https://example.org/a_(b))')).toEqual([
      ['bold', 'Do now'], ['italic', 'this'], ['code', 'done'], ['link', 'plan'],
    ]);
  });
  it('keeps chips whole, including inside bold', () => {
    const [bold] = parseInline('**see @[page:abc]**');
    expect(bold).toMatchObject({ t: 'style', style: 'bold', children: [{ t: 'text', v: 'see ' }, { t: 'chip', kind: 'page', id: 'abc' }] });
  });
  it('leaves ordinary asterisks and code contents alone', () => {
    for (const s of ['2*3*4', '2 * 3 * 4', '** not bold **', 'a * b']) expect(styles(s)).toEqual([]);
    expect(styles('`**raw**`')).toEqual([['code', '**raw**']]);
  });
  it('links bare addresses without trailing punctuation', () => {
    expect(parseInline('Go to https://example.org/x.')).toMatchObject([{ t: 'text', v: 'Go to ' }, { href: 'https://example.org/x' }, { t: 'text', v: '.' }]);
  });
  it('refuses unsafe link targets', () => {
    for (const u of ['javascript:alert(1)', 'data:text/html,x', '//evil.example', '/\\evil.example', 'vbscript:x']) {
      expect(safeHref(u)).toBeNull();
      expect(styles(`[x](${u})`)).toEqual([]);
    }
    expect(safeHref('/pages/a')).toBe('/pages/a');
  });
  it('never changes the stored text', () => {
    const bits = ['**', '*', '`', '[a](https://b.co)', '[', '](', ')', '@[page:p1]', ' ', 'word', '\n', 'https://x.io/a*b', '_', '<b>'];
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
    for (let i = 0; i < 3000; i++) {
      const s = Array.from({ length: next() % 14 }, () => bits[next() % bits.length]).join('');
      expect(flattenInline(parseInline(s))).toBe(s);
    }
  });
});
