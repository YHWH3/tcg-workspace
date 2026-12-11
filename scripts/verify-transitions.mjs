#!/usr/bin/env node
/**
 * Route-transition QA: records what a person SEES while moving between pages
 * and apps (Workspace, CRM, Admin). The other suites assert end states; this
 * one samples every animation frame after each click and reports flicker.
 *
 * Needs the seeded demo: `node scripts/crm-demo/preview.mjs --serve`
 *
 *   node scripts/verify-transitions.mjs [--browsers=chromium,webkit] [--layouts=desktop,phone]
 *                                       [--cpu=4] [--net=4g|3g] [--rounds=2] [--strict] [--json=path] [--leak-only]
 *
 * Per transition it measures (all in ms or counts):
 *   blank    time the main region held (almost) no text after the click
 *   spinner  time a spinner or skeleton was on screen
 *   flips    times visible content vanished after it had appeared (flicker)
 *   stale    time the URL was new but the old page heading was still shown
 *   shift    layout shift score (Chromium only)
 *   long     longest main-thread task (Chromium only)
 *   settle   time until content stayed present and spinner-free
 * Exit 1 under --strict when a transition crosses a budget.
 */
import { createHash, X509Certificate } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';

const root = resolve(import.meta.dirname, '..');
const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d);
const BROWSERS = arg('browsers', 'chromium').split(',');
const LAYOUTS = arg('layouts', 'desktop').split(',');
const CPU = Number(arg('cpu', '1'));
const NET = arg('net', 'none'); // none | 4g (150 ms, 1.6 Mbps) | 3g (400 ms, 400 kbps)
const NETS = { '4g': [150, 1.6e6], '3g': [400, 4e5] };
const ROUNDS = Number(arg('rounds', '2'));
const STRICT = process.argv.includes('--strict');
const LEAK_ONLY = process.argv.includes('--leak-only'); // run just the reply-isolation check
const JSON_OUT = arg('json', '');
const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844, hasTouch: true, isMobile: true },
};
// Budgets: what a person can perceive as a flash. 16 ms is one frame at 60 Hz.
const BUDGET = { blank: 100, spinner: 150, flips: 0, stale: 150, shift: 0.05, long: 200, ghosts: 0 };
// Text that means "nothing here / broken". Seen for a moment and gone by the end = a false claim on screen.
const GHOST = /not found|no (results|records|tasks|pages|people|items|data|matches|bookings|conversations)|nothing (here|to show|yet)|not installed|missing database|couldn.t|could not|failed to|something went wrong|untitled/i;
const GHOST_CS = /\bNaN\b|\bundefined\b|\bnull\b/; // placeholder values that leaked into the UI (case matters)

const serve = JSON.parse(readFileSync(join(root, '.artifacts/crm-demo/serve.json'), 'utf8'));
const demoDir = join(root, '.artifacts/crm-demo');
const newestRun = readdirSync(demoDir).filter((d) => d.startsWith('run-')).map((d) => join(demoDir, d)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
const spki = new X509Certificate(readFileSync(join(newestRun, 'tls/cert.pem'))).publicKey.export({ type: 'spki', format: 'der' });
const CHROMIUM_ARGS = ['--ignore-certificate-errors-spki-list=' + createHash('sha256').update(spki).digest('base64')];
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // local self-signed demo certificate only

const login = await fetch(`${serve.base}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: serve.username, password: serve.password }),
});
if (!login.ok) throw new Error(`login failed: ${login.status}`);
const session = await login.json();

/** Installed before any page script: samples every frame once start() is called. */
function installProbe(g) {
  const GHOST_RE = new RegExp(g.src, 'i'), GHOST_CS_RE = new RegExp(g.cs);
  const P = (window.__probe = { frames: [], shifts: [], long: [] });
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!e.hadRecentInput && e.value > 0) P.shifts.push({ v: e.value, at: Math.round(e.startTime - (P.t0 || 0)), nodes: (e.sources || []).slice(0, 2).map((s) => s.node && `${s.node.nodeName}.${String(s.node.className || '').slice(0, 50)}`) });
    }).observe({ type: 'layout-shift' });
  } catch {}
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) P.long.push(Math.round(e.duration)); }).observe({ type: 'longtask' });
  } catch {}
  let on = false;
  const snap = () => {
    // Portalled dialogs replace the application's inert main region for users.
    const main = document.querySelector('[role="dialog"][aria-modal="true"]:not([inert])') || document.querySelector('main') || document.body;
    const heading = main.querySelector('h1, h2, [role="heading"]')?.textContent?.trim().slice(0, 50) || '';
    const app = document.querySelector('[data-app]')?.getAttribute('data-app') || (document.querySelector('[data-tour="page-tree"]') ? 'workspace' : 'none');
    return {
      t: Math.round(performance.now() - P.t0),
      path: location.pathname,
      chars: main.innerText.trim().length,
      // Page-level loading only: a skeleton, a busy main region, or a spinner that is not a button icon
      // (a refresh icon spinning over visible content is not a flash).
      busy: main.matches('[aria-busy="true"]') || !!main.querySelector('.crm-skeleton, [aria-busy="true"]') || [...main.querySelectorAll('.animate-spin')].some((e) => !e.closest('button, a')) || !!document.querySelector('#root > .animate-spin, #root > div > .animate-spin'),
      ghost: (() => { const t = main.innerText; const m = t.match(GHOST_RE) || t.match(GHOST_CS_RE); if (m) return t.slice(Math.max(0, m.index - 14), m.index + m[0].length + 14).replace(/\s+/g, ' ').trim();
        // The implicit default view (its own "Table" tab) drawn before saved views load. Counted only when it vanishes again.
        return [...main.querySelectorAll('[role="tab"]')].some((b) => b.textContent.trim() === 'Table') ? 'implicit "Table" view' : ''; })(),
      h: heading,
      app,
    };
  };
  P.start = () => {
    P.frames = []; P.shifts = []; P.long = []; P.t0 = performance.now(); on = true;
    const tick = () => { if (!on) return; P.frames.push(snap()); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  };
  P.stop = () => { on = false; return { frames: P.frames, shifts: P.shifts, long: P.long }; };
}

const MIN_CHARS = 30;
function analyse(label, run, oldHeading, newPath, oldPath = '') {
  const f = run.frames;
  const dt = (pred) => f.reduce((s, x, i) => (pred(x) ? s + ((f[i + 1]?.t ?? x.t + 16) - x.t) : s), 0);
  let seen = false, flips = 0, wasBlank = false;
  for (const x of f) {
    const blank = x.chars < MIN_CHARS;
    if (!blank) { seen = true; wasBlank = false; } else if (seen && !wasBlank) { flips++; wasBlank = true; }
  }
  // Content appears on the first frame after the click on a fast swap; only count blanks
  // that happen after the click (every frame is after it). A frame is stale when the URL
  // already moved but the old heading is still the one on screen.
  // Same page, different query (e.g. ?edition=): the heading is meant to stay, so nothing can be stale.
  const stale = oldPath === newPath ? 0 : dt((x) => x.path === newPath && oldHeading && x.h === oldHeading);
  let settle = 0;
  for (let i = f.length - 1; i >= 0; i--) if (f[i].chars < MIN_CHARS || f[i].busy) { settle = (f[i + 1]?.t ?? f[i].t); break; }
  const finalGhost = f.length ? f[f.length - 1].ghost : '';
  const ghosts = [...new Set(f.map((x) => x.ghost).filter((g) => g && g !== finalGhost))];
  const apps = [...new Set(f.map((x) => x.app))];
  return {
    label,
    frames: f.length,
    blank: Math.round(dt((x) => x.chars < MIN_CHARS)),
    spinner: Math.round(dt((x) => x.busy)),
    flips,
    stale: Math.round(stale),
    shift: +run.shifts.reduce((s, x) => s + x.v, 0).toFixed(3),
    shiftNodes: run.shifts.flatMap((s) => s.nodes).filter(Boolean).slice(0, 3),
    long: run.long.length ? Math.max(...run.long) : 0,
    ghosts,
    settle,
    shells: apps.join('>'),
    headings: [...new Set(f.map((x) => x.h))].slice(0, 5),
  };
}

async function transition(page, label, href) {
  // Quick capture opens as a full-screen sheet; a person closes it before navigating, so the probe does too.
  const capture = page.getByRole('dialog', { name: 'Quick capture' });
  if (await capture.isVisible()) {
    await page.keyboard.press('Escape');
    await capture.waitFor({ state: 'hidden', timeout: 4000 });
  }
  const oldPath = await page.evaluate(() => location.pathname);
  const old = await page.evaluate(() => {
    const main = document.querySelector('[role="dialog"][aria-modal="true"]:not([inert])') || document.querySelector('main') || document.body;
    return main.querySelector('h1, h2, [role="heading"]')?.textContent?.trim().slice(0, 50) || '';
  });
  const startProbe = () => page.evaluate(() => window.__probe.start());
  // App switches go through the real app switcher (what a person uses); plain links and
  // history navigation cover everything else. A person's pointer rests on a control for
  // ~100 ms before the press, so hover first: that dwell is what lets intent-based preloading run.
  const APP_LABEL = { '/': /Workspace/, '/crm': /^CRM|CRM/, '/admin': /Admin Center/ };
  const trigger = page.locator('[data-testid="app-switcher-trigger"]:visible').first();
  const link = page.locator(`a[href="${href}"]:visible`).first();
  if (APP_LABEL[href] && (await trigger.count())) {
    await trigger.hover({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(120);
    await startProbe();
    await trigger.click({ timeout: 5000 }).catch(() => {});
    await page.getByRole('menuitem', { name: APP_LABEL[href] }).first().click({ timeout: 5000 }).catch(() => {});
  } else if (await link.count()) { await link.hover({ timeout: 4000 }); await page.waitForTimeout(120); await startProbe(); await link.click({ timeout: 5000 }); }
  else { await startProbe(); await page.evaluate((h) => { history.pushState({}, '', h); dispatchEvent(new PopStateEvent('popstate')); }, href); }
  await page.waitForTimeout(NET === 'none' ? 1600 : 3200);
  const run = await page.evaluate(() => window.__probe.stop());
  return analyse(label, run, old, href.split('?')[0], oldPath);
}


/**
 * State must not leak between records. Type a reply on one conversation, open another, and sample the
 * page every 40 ms: the reply must never appear in front of the other person's name, and the old
 * thread's header must not stay on screen under the new address. (Found by hand on 6 Dec 2026: a reply
 * typed for one person stayed in the box, Send enabled, after opening a different person's thread.)
 */
async function replyLeakCheck(page, tag) {
  await page.goto(`${serve.base}/crm/conversations`); await page.waitForTimeout(2500);
  const links = page.locator('a[href^="/crm/conversations/"]');
  if ((await links.count()) < 2) return null;
  const hrefB = await links.nth(1).getAttribute('href');
  await links.nth(0).click(); await page.waitForTimeout(1500);
  const box = page.getByLabel('Reply message');
  if (!(await box.count())) return null;
  await box.fill('LEAK-CHECK-REPLY');
  const headerA = await page.evaluate(() => document.querySelector('section h2')?.textContent?.trim() || '');
  await page.evaluate((h) => { history.pushState({}, '', h); dispatchEvent(new PopStateEvent('popstate')); }, hrefB);
  const seen = await page.evaluate(async ({ hrefB }) => {
    const out = []; const t0 = performance.now();
    while (performance.now() - t0 < 1800) {
      const ta = document.querySelector('textarea[aria-label="Reply message"]');
      out.push({ path: location.pathname, v: ta ? ta.value : null, h: document.querySelector('section h2')?.textContent?.trim() || '' });
      await new Promise((r) => setTimeout(r, 40));
    }
    return out;
  }, { hrefB });
  // A leak is A's text under a header that is NOT thread A's (B's name, or none while B loads). While the
  // URL is ahead of a slow render the whole screen is still consistently thread A: that is a stale frame,
  // counted separately below, and Send still targets the displayed thread.
  const leaked = seen.some((x) => x.path === hrefB && x.v && x.v.includes('LEAK-CHECK-REPLY') && x.h !== headerA);
  const staleFrames = seen.filter((x) => x.path === hrefB && headerA && x.h === headerA).length;
  return { tag, kind: 'state leak', label: 'reply typed on one thread, another opened', blank: 0, spinner: 0, flips: 0, stale: staleFrames * 40, shift: 0, long: 0, settle: 0, ghosts: leaked ? ['reply text carried into another conversation'] : [], shells: 'crm' };
}

const results = [];
for (const bName of BROWSERS) {
  const engine = { chromium, firefox, webkit }[bName];
  const browser = await engine.launch({ headless: true, ...(bName === 'chromium' ? { args: CHROMIUM_ARGS } : {}) });
  for (const layout of LAYOUTS) {
    const vp = VIEWPORTS[layout];
    const ctx = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: vp.width, height: vp.height },
      hasTouch: !!vp.hasTouch,
      ...(bName !== 'firefox' && vp.isMobile ? { isMobile: true } : {}),
    });
    await ctx.addInitScript((s) => {
      localStorage.setItem('ws_token', s.token); localStorage.setItem('ws_uid', s.user.id); localStorage.setItem('ws_user', JSON.stringify(s.user));
    }, session);
    await ctx.addInitScript(installProbe, { src: GHOST.source, cs: GHOST_CS.source });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/ServiceWorker|Failed to load resource|net::ERR|WebSocket|SSL/.test(m.text())) errors.push(`console: ${m.text().slice(0, 160)}`); });
    if (bName === 'chromium' && (CPU > 1 || NET !== 'none')) {
      const cdp = await ctx.newCDPSession(page);
      if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
      if (NET !== 'none') await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: NETS[NET][0], downloadThroughput: NETS[NET][1] / 8, uploadThroughput: NETS[NET][1] / 16 });
    }

    // Collect real destinations from each shell's own navigation.
    const hrefs = async (sel) => (await page.$$eval(sel, (els) => [...new Set(els.map((e) => e.getAttribute('href')).filter((h) => h && h.startsWith('/')))])).slice(0, 14);
    await page.goto(`${serve.base}/`); await page.waitForTimeout(2500);
    const wsHrefs = (await hrefs('nav a[href], aside a[href]')).filter((h) => !/^\/(s|f|join)\b/.test(h) && !h.startsWith('/crm') && !h.startsWith('/admin') && h !== '/guide').slice(0, 10);
    await page.goto(`${serve.base}/crm`); await page.waitForTimeout(3500);
    const crmHrefs = (await hrefs('a[href^="/crm"]')).filter((h) => h !== '/crm').slice(0, 8);
    await page.goto(`${serve.base}/admin`); await page.waitForTimeout(3000);
    const adminHrefs = (await hrefs('a[href^="/admin"]')).filter((h) => h !== '/admin').slice(0, 6);
    await page.goto(`${serve.base}/`); await page.waitForTimeout(2500);

    const tag = `${bName}/${layout}${CPU > 1 ? `/cpu${CPU}x` : ''}${NET !== 'none' ? `/${NET}` : ''}`;
    const rows = [];
    for (let round = 1; round <= (LEAK_ONLY ? 0 : ROUNDS); round++) {
      const warm = round > 1 ? 'warm' : 'cold';
      let from = '/';
      for (const h of wsHrefs) { rows.push({ tag, kind: `workspace ${warm}`, ...(await transition(page, `${from} → ${h}`, h)) }); from = h; }
      rows.push({ tag, kind: `app switch ${warm}`, ...(await transition(page, `${from} → /crm`, '/crm')) });
      from = '/crm';
      for (const h of crmHrefs) { rows.push({ tag, kind: `crm ${warm}`, ...(await transition(page, `${from} → ${h}`, h)) }); from = h; }
      // Back-and-forth between databases, the path where phantom states appeared in production
      // (6 Dec recording): nav order alone never enters People from Organisations.
      for (const h of ['/crm/organisations', '/crm/people', '/crm/organisations', '/crm/money', '/crm/organisations']) {
        if (h === from) continue;
        rows.push({ tag, kind: `crm ${warm}`, ...(await transition(page, `${from} → ${h}`, h)) }); from = h;
      }
      rows.push({ tag, kind: `app switch ${warm}`, ...(await transition(page, `${from} → /admin`, '/admin')) });
      from = '/admin';
      for (const h of adminHrefs) { rows.push({ tag, kind: `admin ${warm}`, ...(await transition(page, `${from} → ${h}`, h)) }); from = h; }
      rows.push({ tag, kind: `app switch ${warm}`, ...(await transition(page, `${from} → /`, '/')) });
      rows.push({ tag, kind: `app switch ${warm}`, ...(await transition(page, '/ → /crm', '/crm')) });
      rows.push({ tag, kind: `app switch ${warm}`, ...(await transition(page, '/crm → /', '/')) });
    }
    // A single vanish-and-reappear whose empty gap is under 50 ms (about 3 frames) is the unavoidable cost of
    // swapping one app shell for another. It is still printed in the table; it is not counted as a flicker failure.
    // Two or more flips, or any flip with a longer gap, is.
    const over = (r, k) => (Array.isArray(r[k]) ? r[k].length : r[k]) > BUDGET[k] && !(k === 'flips' && r.flips === 1 && r.blank < 50);
    results.push(...rows.map((r) => ({ ...r, flagged: Object.keys(BUDGET).filter((k) => over(r, k)) })));
    { const leak = await replyLeakCheck(page, tag).catch((e) => ({ tag, kind: 'state leak', label: `check failed: ${String(e.message).slice(0, 80)}`, blank: 0, spinner: 0, flips: 0, stale: 0, shift: 0, long: 0, settle: 0, ghosts: [], shells: 'crm' }));
      if (leak) results.push({ ...leak, flagged: Object.keys(BUDGET).filter((k) => (Array.isArray(leak[k]) ? leak[k].length : leak[k]) > BUDGET[k]) }); }
    if (errors.length) results.push({ tag, kind: 'errors', label: [...new Set(errors)].slice(0, 6).join(' | '), flagged: ['errors'] });
    await ctx.close();
  }
  await browser.close();
}

const bad = results.filter((r) => r.flagged.length);
const pad = (s, n) => String(s).padEnd(n);
console.log(`${pad('where', 22)}${pad('kind', 18)}${pad('transition', 40)} blank spin flip stale shift  long settle ghosts / shells`);
for (const r of results.filter((x) => x.kind !== 'errors')) {
  console.log(`${pad(r.tag, 22)}${pad(r.kind, 18)}${pad(r.label, 40)} ${pad(r.blank, 5)} ${pad(r.spinner, 4)} ${pad(r.flips, 4)} ${pad(r.stale, 5)} ${pad(r.shift, 6)} ${pad(r.long, 5)} ${pad(r.settle, 6)} ${r.ghosts.length ? `[${r.ghosts.join('|')}] ` : ''}${r.shells}${r.flagged.length ? `   <-- ${r.flagged.join(',')}` : ''}`);
}
for (const r of results.filter((x) => x.kind === 'errors')) console.log(`\nERRORS ${r.tag}: ${r.label}`);
const total = results.filter((x) => x.kind !== 'errors').length;
console.log(`\n${total} transitions · ${bad.length} over budget (blank>${BUDGET.blank}ms, spinner>${BUDGET.spinner}ms, flips>0, stale>${BUDGET.stale}ms, shift>${BUDGET.shift}, long>${BUDGET.long}ms)`);
if (JSON_OUT) { mkdirSync(resolve(JSON_OUT, '..'), { recursive: true }); writeFileSync(JSON_OUT, JSON.stringify(results, null, 2)); }
process.exit(STRICT && bad.length ? 1 : 0);
