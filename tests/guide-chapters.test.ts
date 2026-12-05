import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COURSE } from '../src/core/tour/course';
import { GUIDE_MAX_CHAPTERS, GUIDE_MAX_SEEN, sanitizeGuideProgress } from '../shared/guide';

/**
 * Static checks for the guided course: ids are stable and valid, text is
 * present, and every highlight target still exists in the source. A renamed
 * label or removed anchor fails here instead of leaving a step pointing at
 * nothing. Runtime placement is covered by scripts/verify-guide.mjs.
 */
const ROOT = resolve(import.meta.dirname, '..');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    const f = join(dir, e);
    if (statSync(f).isDirectory()) out.push(...walk(f));
    else if (/\.(ts|tsx)$/.test(e)) out.push(f);
  }
  return out;
}
// Source text, excluding the course content itself (a label must exist in the UI, not just in a step).
const SRC = walk(join(ROOT, 'src'))
  .filter((f) => !f.includes(`${join('core', 'tour', 'chapters')}`) && !f.endsWith(join('core', 'tour', 'course.ts')))
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');

/** data-tour values built from templates in the shells: prefix → how to verify the suffix. */
const DYNAMIC: Record<string, (rest: string) => boolean> = {
  'nav:': (p) => SRC.includes(`path: '${p}'`),
  'tab:': (p) => SRC.includes(`path: '${p}'`) || SRC.includes(`data-tour="tab:${p}"`),
  'crm-nav:': (p) => SRC.includes(`to: '${p}'`),
  'crm-tab:': (p) => SRC.includes(`to: '${p}'`),
  'crm-more:': (p) => SRC.includes(`to: '${p}'`),
  'admin-nav:': (p) => p === '/admin' || SRC.includes(`path: '${p.replace('/admin/', '')}'`),
  'settings:': (slug) => [...SRC.matchAll(/<Section title="([^"]+)"/g)].some((m) => m[1].split(' ·')[0].toLowerCase().replace(/[^a-z0-9]+/g, '-') === slug),
};

function anchorExists(v: string): boolean {
  if (SRC.includes(`data-tour="${v}"`)) return true;
  const prefix = Object.keys(DYNAMIC).find((p) => v.startsWith(p));
  return !!prefix && DYNAMIC[prefix](v.slice(prefix.length));
}

/** Returns a list of problems with one selector (empty = fine). */
function check(sel: string): string[] {
  const problems: string[] = [];
  const tm = /^text(\^?):(.*)\|(.+)$/.exec(sel);
  if (tm) {
    if (!SRC.includes(tm[3])) problems.push(`visible text "${tm[3]}" not found in src`);
    return problems;
  }
  if (typeof document === 'undefined') {
    // Basic syntax guard without a DOM: balanced brackets and quotes.
    if ((sel.match(/\[/g) ?? []).length !== (sel.match(/\]/g) ?? []).length) problems.push('unbalanced []');
  }
  for (const m of sel.matchAll(/\[([a-z-]+)([~^$*|]?)="([^"]*)"\]/g)) {
    const [, attr, op, value] = m;
    if (attr === 'data-tour') {
      if (!anchorExists(value)) problems.push(`data-tour "${value}" has no anchor in src`);
    } else if (op === '^') {
      if (!SRC.includes(value)) problems.push(`${attr} prefix "${value}" not found`);
    } else if (!SRC.includes(`${attr}="${value}"`) && !SRC.includes(`'${value}'`) && !SRC.includes(`"${value}"`)) {
      problems.push(`${attr}="${value}" not found in src`);
    }
  }
  return problems;
}

const asList = (t: string | string[] | null | undefined) => (t == null ? [] : Array.isArray(t) ? t : [t]);
const ID = /^[a-z0-9][a-z0-9-]{0,59}$/;

describe('guided course content', () => {
  it('has unique, valid chapter and step ids within storage limits', () => {
    expect(COURSE.length).toBeGreaterThanOrEqual(20);
    expect(COURSE.length).toBeLessThanOrEqual(GUIDE_MAX_CHAPTERS);
    const chapterIds = new Set<string>();
    for (const c of COURSE) {
      expect(c.id, c.id).toMatch(ID);
      expect(chapterIds.has(c.id), `duplicate chapter ${c.id}`).toBe(false);
      chapterIds.add(c.id);
      expect(c.steps.length, c.id).toBeGreaterThanOrEqual(3);
      expect(c.steps.length, c.id).toBeLessThanOrEqual(GUIDE_MAX_SEEN);
      const stepIds = new Set<string>();
      for (const s of c.steps) {
        expect(s.id, `${c.id}/${s.id}`).toMatch(ID);
        expect(stepIds.has(s.id), `duplicate step ${c.id}/${s.id}`).toBe(false);
        stepIds.add(s.id);
      }
      // Every chapter must have steps on both layouts.
      expect(c.steps.filter((s) => s.only !== 'wide').length, `${c.id} compact`).toBeGreaterThan(0);
      expect(c.steps.filter((s) => s.only !== 'compact').length, `${c.id} wide`).toBeGreaterThan(0);
    }
  });

  it('survives the progress sanitiser (ids round-trip through storage)', () => {
    const chapters = Object.fromEntries(COURSE.map((c) => [c.id, { run: 0, seen: c.steps.map((s) => s.id), status: 'in_progress', updatedAt: 1 }]));
    const p = sanitizeGuideProgress({ v: 1, welcome: 'started', welcomeAt: 1, offers: [], chapters, updatedAt: 1 });
    for (const c of COURSE) expect(p.chapters[c.id]?.seen.length, c.id).toBe(c.steps.length);
    expect(JSON.stringify(p).length).toBeLessThan(48 * 1024);
  });

  it('writes every step in plain, complete sentences', () => {
    for (const c of COURSE) {
      expect(c.title.trim().length, c.id).toBeGreaterThan(3);
      expect(c.summary.trim(), c.id).toMatch(/\.$/);
      for (const s of c.steps) {
        const where = `${c.id}/${s.id}`;
        expect(s.title.trim().length, where).toBeGreaterThan(2);
        expect(s.body.trim(), where).toMatch(/[.!?:)”]$/);
        expect(s.body.length, `${where} is too long for a step card`).toBeLessThanOrEqual(420);
        if (s.tcg) expect(s.tcg.length, where).toBeLessThanOrEqual(300);
        // No internal identifiers or secrets in teaching text.
        for (const t of [s.title, s.body, s.tcg ?? '']) {
          // The public team address is fine; any other address or a key-shaped string is not.
          expect(t.replaceAll('contact@thecommonground.living', ''), where).not.toMatch(/\binst_|\bboard-default\b|\b(?:rzp|sk|whsec|pk)_[a-z0-9]|[a-z0-9-]+\.workers\.dev|[a-z0-9.]+@[a-z0-9-]+\.[a-z]{2,}/i);
        }
      }
    }
  });

  it('points every highlight at something that exists in the source', () => {
    const problems: string[] = [];
    for (const c of COURSE) {
      for (const s of c.steps) {
        for (const sel of [...asList(s.target), ...asList(s.compactTarget)]) {
          if (sel === 'main') continue;
          for (const p of check(sel)) problems.push(`${c.id}/${s.id}: ${p}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('gives every sidebar-only highlight a phone plan', () => {
    // These anchors exist only in the wide sidebar (or the phone menu sheet), so a
    // phone step must open the sheet, name another target, or be wide-only.
    const SIDEBAR_ONLY = /data-tour="(app-switcher|page-tree|guide-link|user-menu|sync-status|nav:\/website|admin-[a-z-]+(:[^"]*)?|crm-collapse|crm-breadcrumb)"/;
    const missing: string[] = [];
    for (const c of COURSE) {
      for (const s of c.steps) {
        const targets = asList(s.target);
        if (!targets.length || s.only === 'wide' || s.compactOpen || s.compactTarget !== undefined) continue;
        if (targets.every((t) => SIDEBAR_ONLY.test(t))) missing.push(`${c.id}/${s.id}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('only uses route tokens the resolver understands', () => {
    for (const c of COURSE) {
      for (const s of c.steps) {
        if (!s.route) continue;
        expect(s.route, `${c.id}/${s.id}`).toMatch(/^\//);
        for (const m of s.route.matchAll(/@([a-z]+):/g)) expect(['board', 'record', 'page', 'moodboard'], `${c.id}/${s.id}`).toContain(m[1]);
      }
    }
  });

  it('keeps admin-only material in chapters that require admin', () => {
    for (const c of COURSE) {
      const touchesAdmin = c.steps.some((s) => s.route?.startsWith('/admin') || asList(s.target).some((t) => t.includes('admin-nav:')));
      if (touchesAdmin) expect(c.requires, c.id).toBe('admin');
    }
  });
});
