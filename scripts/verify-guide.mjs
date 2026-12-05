#!/usr/bin/env node
/**
 * Guided course walker: plays every step of every chapter in a real browser
 * and records what each step actually showed. A step that ends "missing"
 * (no highlight) is a content bug unless it is on the allowlist below.
 *
 * Needs the seeded demo: `node scripts/crm-demo/preview.mjs --serve`
 * (writes .artifacts/crm-demo/serve.json with a disposable local login).
 *
 *   node scripts/verify-guide.mjs [--browsers=chromium,firefox,webkit] [--layouts=desktop,tablet,phone] [--chapters=id,id]
 *
 * Writes .artifacts/guide-walk/report.json and prints a summary. Exit 1 on
 * any unexpected missing step, off-screen card, horizontal overflow, focus
 * loss or page error.
 */
import { createHash, X509Certificate } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';

const root = resolve(import.meta.dirname, '..');
const arg = (name, def) => (process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? def).split(',').filter(Boolean);
const BROWSERS = arg('browsers', 'chromium,firefox,webkit');
const LAYOUTS = arg('layouts', 'desktop,tablet,phone');
const ONLY = arg('chapters', '');
const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 834, height: 1112, hasTouch: true },
  phone: { width: 390, height: 844, hasTouch: true, isMobile: true },
};

/**
 * Steps allowed to end without a highlight, and why. Keep this short: every
 * entry is a step that teaches without pointing, on purpose.
 */
const ALLOWED_MISSING = {
  'ws-pages/block-options': 'handle appears on hover only',
  'ws-boards/column': 'demo Tasks may open as a table view',
  'ws-boards/card': 'demo Tasks may open as a table view',
  'ws-boards/drag': 'demo Tasks may open as a table view',
  'ws-boards/column-menu': 'demo Tasks may open as a table view',
  'ws-moodboards/canvas': 'demo may have no mood board',
  'ws-moodboards/add': 'demo may have no mood board',
  'ws-records/assignee': 'demo Tasks is empty; the Projects record hides assignee',
  'ws-records/due': 'demo Tasks is empty; the Projects record hides due date',
  'crm-bookings/rebirth': 'Rebirth connection is off in the demo (on in production)',
};

const serve = JSON.parse(readFileSync(join(root, '.artifacts/crm-demo/serve.json'), 'utf8'));
const out = join(root, '.artifacts/guide-walk');

// Trust the demo's own certificate by key (as preview.mjs does) instead of
// intercepting requests: interception plus a self-signed certificate makes
// Chromium drop stylesheet loads (net::ERR_TOO_MANY_RETRIES).
const demoDir = join(root, '.artifacts/crm-demo');
const newestRun = readdirSync(demoDir).filter((d) => d.startsWith('run-')).map((d) => join(demoDir, d)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
const spki = new X509Certificate(readFileSync(join(newestRun, 'tls/cert.pem'))).publicKey.export({ type: 'spki', format: 'der' });
const CHROMIUM_ARGS = ['--ignore-certificate-errors-spki-list=' + createHash('sha256').update(spki).digest('base64')];
mkdirSync(out, { recursive: true });

async function login() {
  const res = await fetch(`${serve.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: serve.username, password: serve.password }),
  });
  if (!res.ok) throw new Error(`login failed: ${res.status}`);
  return res.json();
}

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // local self-signed demo certificate only
const session = await login();
const report = [];
let failures = 0;

for (const bName of BROWSERS) {
  const engine = { chromium, firefox, webkit }[bName];
  const browser = await engine.launch({ headless: true, ...(bName === 'chromium' ? { args: CHROMIUM_ARGS } : {}) });
  for (const layout of LAYOUTS) {
    const vp = VIEWPORTS[layout];
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: vp.width, height: vp.height },
      hasTouch: !!vp.hasTouch,
      ...(bName !== 'firefox' && vp.isMobile ? { isMobile: true } : {}),
      reducedMotion: 'reduce',
    });
    await context.addInitScript((s) => {
      localStorage.setItem('ws_token', s.token);
      localStorage.setItem('ws_uid', s.user.id);
      localStorage.setItem('ws_user', JSON.stringify(s.user));
    }, session);
    const page = await context.newPage();
    const errors = [];
    // The demo's self-signed certificate blocks service-worker registration; that is environment noise.
    // Also noise: requests cut off because the walker reloads pages faster than a person would
    // (WebKit reports an aborted same-origin fetch as "access control checks"; Firefox reports the live socket).
    const noise = (t) => /ServiceWorker|SSL certificate error|due to access control checks|api\/live was interrupted/.test(t);
    page.on('pageerror', (e) => { if (!noise(e.message)) errors.push(`pageerror: ${e.message}`); });
    page.on('requestfailed', (r) => { if (!/\/api\/live|sw\.js/.test(r.url())) errors.push(`requestfailed: ${r.url().replace(serve.base, '')} ${r.failure()?.errorText ?? ''}`); });
    page.on('request', (r) => { if (!r.url().startsWith(serve.base) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) errors.push(`external request: ${new URL(r.url()).host}`); });
    page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('/api/')) errors.push(`http ${r.status()}: ${r.url().replace(serve.base, '')}`); });
    page.on('console', (m) => { if (m.type() === 'error' && !noise(m.text()) && !/Failed to load resource|net::ERR_FAILED|WebSocket/.test(m.text())) errors.push(`console: ${m.text().slice(0, 200)}`); });

    // Fresh start: reset all course progress from the course page.
    await page.goto(`${serve.base}/guide`);
    await page.getByRole('heading', { name: 'Guided course' }).waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Reset all course progress' }).click();
    await page.getByRole('button', { name: 'Reset everything' }).click();
    const chapterIds = await page.$$eval('[data-testid^="guide-chapter-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('guide-chapter-', '')));

    for (const id of chapterIds) {
      if (ONLY.length && !ONLY.includes(id)) continue;
      await page.goto(`${serve.base}/guide`);
      const row = page.locator(`[data-testid="guide-chapter-${id}"]`);
      await row.waitFor();
      await row.getByRole('button', { name: /^(Start|Resume|Watch again):/ }).click();
      const steps = [];
      for (let guard = 0; guard < 60; guard++) {
        const finished = page.locator('[data-testid="tour-finished"]');
        const card = page.locator('[data-testid="tour-card"]');
        const t0 = Date.now();
        await Promise.race([
          card.and(page.locator('[data-phase="shown"],[data-phase="missing"]')).waitFor({ timeout: 15_000 }),
          finished.waitFor({ timeout: 15_000 }),
        ]).catch(() => {});
        if (await finished.isVisible().catch(() => false)) break;
        await page.waitForTimeout(350); // let placement settle (cards slide when their text changes size)
        if (!(await card.isVisible().catch(() => false))) {
          failures++;
          const phase = await card.getAttribute('data-phase').catch(() => null);
          steps.push({ step: (await card.getAttribute('data-step').catch(() => null)) ?? '?', problem: `card never settled (phase ${phase ?? 'none'}, ${new URL(page.url()).pathname})` });
          await page.screenshot({ path: join(out, `${bName}-${layout}-${id}-unsettled.png`) }).catch(() => {});
          break;
        }
        const info = await page.evaluate(() => {
          const c = document.querySelector('[data-testid="tour-card"]');
          const r = c.getBoundingClientRect();
          const ring = document.querySelector('[data-tour-layer] [data-tour-ring]');
          return {
            step: c.getAttribute('data-step'),
            phase: c.getAttribute('data-phase'),
            card: { top: Math.round(r.top), left: Math.round(r.left), bottom: Math.round(r.bottom), right: Math.round(r.right) },
            vw: innerWidth,
            vh: innerHeight,
            overflowX: document.documentElement.scrollWidth > innerWidth + 1,
            focusInCard: c.contains(document.activeElement),
            ring: !!ring,
            pointer: (() => {
              const hole = document.querySelector('.tour-ring')?.getBoundingClientRect();
              if (!hole) return 'none';
              if (hole.width * hole.height > innerWidth * innerHeight * 0.4) return 'panel'; // whole-panel highlight: card sits in a corner
              const line = document.querySelectorAll('[data-tour-arrow] line')[1];
              if (!line) {
                const c = document.querySelector('[data-testid="tour-card"]').getBoundingClientRect();
                const dx = Math.max(0, hole.left - c.right, c.left - hole.right), dy = Math.max(0, hole.top - c.bottom, c.top - hole.bottom);
                return Math.hypot(dx, dy) <= 24 ? 'adjacent' : 'missing'; // touching cards need no arrow
              }
              const x2 = +line.getAttribute('x2'), y2 = +line.getAttribute('y2');
              // The arrow must end at the highlighted feature (within the ring's margin).
              const near = x2 >= hole.left - 12 && x2 <= hole.right + 12 && y2 >= hole.top - 12 && y2 <= hole.bottom + 12;
              return near ? 'ok' : 'astray';
            })(),
          };
        });
        info.ms = Date.now() - t0;
        const key = `${id}/${info.step}`;
        const problems = [];
        if (info.phase === 'missing' && !ALLOWED_MISSING[key]) problems.push('no highlight');
        if (info.card.top < -1 || info.card.left < -1 || info.card.bottom > info.vh + 1 || info.card.right > info.vw + 1) problems.push('card off-screen');
        if (info.overflowX) problems.push('horizontal overflow');
        if (!info.focusInCard) problems.push('focus not in card');
        if (info.phase === 'shown' && (info.pointer === 'missing' || info.pointer === 'astray')) problems.push(`pointer ${info.pointer}`);
        if (problems.length) {
          info.problems = problems;
          failures++;
          await page.screenshot({ path: join(out, `${bName}-${layout}-${id}-${info.step}.png`) }).catch(() => {});
        }
        steps.push(info);
        await page.locator('[data-testid="tour-next"]').click();
      }
      // Close the finished card if shown.
      await page.locator('[data-testid="tour-finished"]').getByRole('button', { name: 'Close' }).click().catch(() => {});
      report.push({ browser: bName, layout, chapter: id, steps });
      const bad = steps.filter((s) => s.problems?.length || s.problem);
      console.log(`${bName.padEnd(8)} ${layout.padEnd(7)} ${id.padEnd(16)} ${steps.length} steps${bad.length ? ` · ${bad.length} problem(s): ${bad.map((b) => `${b.step}[${(b.problems ?? [b.problem]).join('+')}]`).join(', ')}` : ''}`);
    }
    if (errors.length) { failures += errors.length; report.push({ browser: bName, layout, errors }); console.log(`  errors: ${errors.slice(0, 5).join(' | ')}`); }
    await context.close();
  }
  await browser.close();
}

writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2));
console.log(`\n${failures ? `${failures} problem(s)` : 'All steps showed correctly'} · report: ${join(out, 'report.json')}`);
process.exit(failures ? 1 : 0);
