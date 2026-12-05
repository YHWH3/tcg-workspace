import { db } from '../db';
import { WEBSITE_PEOPLE_ID } from '../../../shared/websiteInbox';

/**
 * Turns a step's route template into a real path for THIS installation.
 * Pack boards differ per install, so steps name them by stable
 * `templateDbKey` (the same key CRM uses) instead of record ids.
 *   @board:<key>   → that database's id
 *   @record:<key>  → the first live record in that database (`a|b` = first that has one;
 *                    `@board:a|b` in the same route then names that record's database)
 *   @page:<title>  → the first live page with exactly that title (`*` = first top-level page)
 *   @moodboard:*   → the first live mood board
 * Returns null when something can't be found; the step then explains instead
 * of pointing at nothing.
 */
type Row = { id: string; deleted?: boolean; archived?: boolean; [k: string]: unknown };

/** Built-in boards a key may fall back to (same rule the CRM uses to find its People list). */
const FALLBACK_IDS: Record<string, string[]> = { people: [WEBSITE_PEOPLE_ID], tasks: ['board-default'] };

/**
 * Same matching order as the CRM's own lookup: pack key first, then the
 * built-in board, then an exact name. Where a workspace has two lists with
 * one name (pack People and the system People), this picks the one the CRM
 * shows, so a CRM step never opens a record the CRM does not own.
 */
async function boardId(key: string): Promise<string | null> {
  const boards = (await db.boards.toArray()) as Row[];
  const live = boards.filter((b) => !b.deleted && !b.archived);
  const hit = live.find((b) => b.templateDbKey === key)
    ?? live.find((b) => (FALLBACK_IDS[key] ?? []).includes(b.id))
    ?? live.find((b) => String(b.name ?? '').trim().toLowerCase() === key.toLowerCase());
  return hit?.id ?? null;
}

/** First live top-level record of the first key (in `a|b` order) that has one. */
async function firstRecord(keys: string): Promise<{ id: string; boardId: string } | null> {
  for (const key of keys.split('|')) {
    const id = await boardId(key);
    if (!id) continue;
    const rows = ((await db.tasks.where('boardId').equals(id).toArray().catch(() => db.tasks.toArray())) as Row[])
      .filter((t) => t.boardId === id && !t.deleted && !t.parentId);
    rows.sort((a, b) => String(a.order ?? '').localeCompare(String(b.order ?? '')));
    if (rows[0]) return { id: rows[0].id, boardId: id };
  }
  return null;
}

async function pageByTitle(title: string): Promise<string | null> {
  const pages = ((await db.pages.toArray()) as Row[]).filter((p) => !p.deleted && !p.archived && !p.isTemplate);
  if (title === '*') {
    // `@page:*` = the first top-level page, the one Home opens.
    const roots = pages.filter((p) => !p.parentId).sort((a, b) => String(a.order ?? '').localeCompare(String(b.order ?? '')));
    return roots[0]?.id ?? null;
  }
  return pages.find((p) => String(p.title ?? '').trim() === title)?.id ?? null;
}

async function firstMoodboard(): Promise<string | null> {
  const rows = ((await db.moodboards.toArray()) as Row[]).filter((m) => !m.deleted && !m.archived);
  rows.sort((a, b) => String(a.order ?? '').localeCompare(String(b.order ?? '')));
  return rows[0]?.id ?? null;
}

export async function resolveRoute(template: string): Promise<string | null> {
  let out = template;
  // Records first, so `@board:a|b` can follow whichever database supplied the record.
  const recordBoard = new Map<string, string>();
  for (const [token, raw] of template.matchAll(/@record:([^/?#]+)/g)) {
    const hit = await firstRecord(decodeURIComponent(raw));
    if (!hit) return null;
    recordBoard.set(raw, hit.boardId);
    out = out.replace(token, hit.id);
  }
  for (const m of template.matchAll(/@(board|page|moodboard):([^/?#]+)/g)) {
    const [token, kind, raw] = m;
    const arg = decodeURIComponent(raw);
    const id = kind === 'board'
      ? recordBoard.get(raw) ?? await firstBoard(arg)
      : kind === 'moodboard' ? await firstMoodboard() : await pageByTitle(arg);
    if (!id) return null;
    out = out.replace(token, id);
  }
  return out;
}

async function firstBoard(keys: string): Promise<string | null> {
  for (const key of keys.split('|')) { const id = await boardId(key); if (id) return id; }
  return null;
}

/** True when `el` is actually on screen (not display:none, not zero-size, not in an inert or hidden subtree). */
export function isVisible(el: Element): boolean {
  if (!(el instanceof HTMLElement || el instanceof SVGElement)) return false;
  if (el.closest('[inert],[aria-hidden="true"]')) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const st = getComputedStyle(el);
  return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.05;
}

export function findTarget(selectors: string | string[] | null | undefined): HTMLElement | null {
  if (!selectors) return null;
  for (const sel of Array.isArray(selectors) ? selectors : [selectors]) {
    let list: Element[];
    // `text:<css>|<label>` matches elements whose visible text equals the
    // label (`text^:` = starts with) — for buttons with no aria-label.
    const tm = /^text(\^?):(.*)\|(.+)$/.exec(sel);
    try {
      list = Array.from(document.querySelectorAll(tm ? tm[2] || 'button,a,[role=tab]' : sel));
    } catch { continue; }
    if (tm) {
      const want = tm[3].trim().toLowerCase();
      list = list.filter((el) => {
        const t = (el.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
        return tm[1] ? t.startsWith(want) : t === want;
      });
    }
    const hit = list.find((el) => !el.closest('[data-tour-layer]') && isVisible(el));
    if (hit) return hit as HTMLElement;
  }
  return null;
}

/** Wait for a target that may render late (data loads, lazy routes). Resolves null on timeout or abort. */
export function waitForTarget(selectors: string | string[] | null | undefined, ms: number, signal: AbortSignal): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    if (!selectors) return resolve(null);
    const found = findTarget(selectors);
    if (found) return resolve(found);
    let done = false;
    const finish = (el: HTMLElement | null) => { if (done) return; done = true; obs.disconnect(); clearInterval(poll); clearTimeout(timer); resolve(el); };
    const check = () => { const el = findTarget(selectors); if (el) finish(el); };
    const obs = new MutationObserver(check);
    obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'inert'] });
    const poll = setInterval(check, 250);
    const timer = setTimeout(() => finish(null), ms);
    signal.addEventListener('abort', () => finish(null), { once: true });
  });
}
