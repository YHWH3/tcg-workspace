#!/usr/bin/env node
/**
 * Rendered-app audit sweep: opens every primary screen of Workspace, CRM and
 * Admin Center in the seeded demo at desktop / tablet / phone widths in light
 * and dark, saves a screenshot of each, and records objective findings that do
 * not need a human eye: WCAG 2.2 A/AA axe violations, horizontal overflow,
 * touch targets under 24 px (WCAG 2.5.8 floor; indicative only: axe's target-size rule applies the spacing exception and is the authority) and 44 px (this app's own
 * target), headings, console errors and text that should never reach a user.
 *
 * It is evidence for an expert review, not a replacement for one, and it is
 * never human usability research.
 *
 * Needs the seeded demo: `node scripts/crm-demo/preview.mjs --serve`
 *
 *   node scripts/audit-screens.mjs --out=.artifacts/audit/before [--browsers=chromium]
 *        [--layouts=desktop,tablet,phone] [--themes=light,dark] [--only=/crm/people,/admin]
 */
import AxeBuilder from '@axe-core/playwright';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';

const root = resolve(import.meta.dirname, '..');
const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=').slice(1).join('=') ?? d);
const OUT = resolve(root, arg('out', '.artifacts/audit/run'));
const BROWSERS = arg('browsers', 'chromium').split(',');
const LAYOUTS = arg('layouts', 'desktop,tablet,phone').split(',');
const THEMES = arg('themes', 'light,dark').split(',');
const ONLY = arg('only', '').split(',').filter(Boolean);
const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 820, height: 1180, hasTouch: true },
  phone: { width: 390, height: 844, hasTouch: true, isMobile: true },
};
const ENGINES = { chromium, firefox, webkit };
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
// Words an everyday user should not meet. Case-sensitive where a normal word collides.
const JARGON = /\b(changeset|LWW|outbox|idempotency|CAS|D1|R2|HLC|webhook secret|migration|payload|tombstone|protocol 3|stableId|databaseId|spaceId)\b/;
const PLACEHOLDER = /\bNaN\b|\bundefined\b|\bnull\b|\[object Object\]|\{\{|\}\}/;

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

async function openContext(browser, layout, theme) {
  // Playwright takes the size as `viewport`; width/height at the top level are silently ignored,
  // which once made every layout render at the 1280x720 default.
  const { width, height, ...device } = VIEWPORTS[layout];
  const context = await browser.newContext({ ignoreHTTPSErrors: true, colorScheme: theme, reducedMotion: 'reduce', viewport: { width, height }, ...device, ...(browser.browserType().name() === 'firefox' ? { isMobile: false } : {}) });
  await context.addInitScript((s) => {
    localStorage.setItem('ws_token', s.token);
    localStorage.setItem('ws_uid', s.user.id);
    localStorage.setItem('ws_user', JSON.stringify(s.user));
    // Skip the first-run tour prompt so it does not cover every screen; the tour is audited separately.
    localStorage.setItem('tour_dismissed', '1');
  }, session);
  return context;
}

/** Sidebar/nav destinations of the current shell, so the sweep follows what a user can actually click. */
async function discover(page, entry) {
  await page.goto(serve.base + entry, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  return page.evaluate(() => {
    const seen = new Set();
    const out = [];
    for (const a of document.querySelectorAll('nav a[href], aside a[href], [role="navigation"] a[href]')) {
      const href = a.getAttribute('href') || '';
      if (!href.startsWith('/') || href.startsWith('/api') || seen.has(href)) continue;
      seen.add(href);
      out.push(href.split('?')[0]);
    }
    return out;
  });
}

const BASE_ROUTES = ['/', '/capture', '/tasks', '/boards', '/inbox', '/approvals', '/website', '/forms/responses', '/forms', '/ai', '/settings', '/guide'];
const CRM_ROUTES = ['/crm', '/crm/conversations', '/crm/people', '/crm/organisations', '/crm/applications', '/crm/programmes', '/crm/memberships', '/crm/patrons', '/crm/activities', '/crm/pipelines', '/crm/bookings', '/crm/money', '/crm/reports', '/crm/settings', '/crm/settings/access', '/crm/settings/channels', '/crm/settings/programmes'];
const ADMIN_ROUTES = ['/admin', '/admin/users', '/admin/roles', '/admin/groups', '/admin/access', '/admin/security', '/admin/sessions', '/admin/integrations', '/admin/health'];

async function settle(page) {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => {
    const busy = document.querySelector('[aria-busy="true"], .crm-skeleton, [role="progressbar"], .animate-spin');
    return !busy;
  }, null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(500);
}

async function measure(page, layout) {
  return page.evaluate(({ layout }) => {
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
    };
    const doc = document.documentElement;
    const main = document.querySelector('main') || document.body;
    const small24 = [], small44 = [];
    for (const el of document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=menuitem], [role=checkbox], [role=switch]')) {
      if (!vis(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight * 3) continue;
      // Off-canvas drawers, visually-hidden skip links and inert/aria-hidden
      // subtrees are not tappable: counting them produced false positives.
      if (r.right <= 0 || r.left >= innerWidth) continue;
      if (el.closest('[aria-hidden="true"], [inert]')) continue;
      if (r.width <= 1 || r.height <= 1) continue;
      if (/(^|\s)sr-only(\s|$)/.test(el.className || '') || el.closest('.sr-only')) continue;
      // Inline links inside running text are exempt from the 2.5.8 floor.
      const inline = el.tagName === 'A' && el.closest('p, li, td') && getComputedStyle(el).display === 'inline';
      const name = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
      if (!inline && (r.width < 24 || r.height < 24)) small24.push(`${name} ${Math.round(r.width)}x${Math.round(r.height)}`);
      else if (!inline && layout !== 'desktop' && (r.width < 44 || r.height < 44)) small44.push(`${name} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    const text = main.innerText || '';
    const h1s = [...document.querySelectorAll('h1')].filter(vis).map((h) => h.textContent.trim().slice(0, 60));
    const unnamed = [...document.querySelectorAll('button, a[href], [role=button]')].filter((el) => vis(el) && !(el.getAttribute('aria-label') || el.textContent.trim() || el.getAttribute('title') || el.querySelector('img[alt]:not([alt=""])'))).length;
    return {
      title: document.title,
      vw: innerWidth,
      vh: innerHeight,
      h1s,
      overflowX: doc.scrollWidth - doc.clientWidth,
      small24: small24.slice(0, 12),
      small44Count: small44.length,
      small44: small44.slice(0, 8),
      unnamedControls: unnamed,
      textLength: text.trim().length,
      sample: text.trim().replace(/\s+/g, ' ').slice(0, 160),
      textForScan: text.slice(0, 20000),
    };
  }, { layout });
}


/** Scroll to the end and report how much content is still hidden behind a fixed bottom bar (mobile tab bar). */
async function bottomHidden(page) {
  return page.evaluate(async () => {
    const nav = [...document.querySelectorAll('nav, [role=navigation], footer, div')].find((n) => {
      const st = getComputedStyle(n);
      const r = n.getBoundingClientRect();
      return st.position === 'fixed' && r.bottom >= innerHeight - 2 && r.height > 30 && r.height < 140 && r.width > innerWidth * 0.8;
    });
    if (!nav) return null;
    const scrollers = [...document.querySelectorAll('main, div, section')].filter((e) => e.scrollHeight > e.clientHeight + 20 && /(auto|scroll)/.test(getComputedStyle(e).overflowY));
    const sc = scrollers.sort((a, b) => b.clientHeight - a.clientHeight)[0] || document.scrollingElement;
    sc.scrollTop = sc.scrollHeight;
    await new Promise((r) => setTimeout(r, 200));
    const navTop = nav.getBoundingClientRect().top;
    const leaves = [...sc.querySelectorAll('*')].filter((e) => {
      const r = e.getBoundingClientRect();
      return e.children.length === 0 && r.height > 0 && r.width > 0 && (e.textContent || '').trim() && getComputedStyle(e).visibility !== 'hidden';
    });
    if (!leaves.length) return null;
    const bottom = Math.max(...leaves.map((e) => e.getBoundingClientRect().bottom));
    return { navTop: Math.round(navTop), contentBottom: Math.round(bottom), hidden: Math.max(0, Math.round(bottom - navTop)) };
  });
}

mkdirSync(OUT, { recursive: true });
const results = [];

for (const bname of BROWSERS) {
  const browser = await ENGINES[bname].launch(bname === 'chromium' ? { args: CHROMIUM_ARGS } : {});
  for (const layout of LAYOUTS) {
    for (const theme of THEMES) {
      const context = await openContext(browser, layout, theme);
      const page = await context.newPage();
      const consoleErrors = [];
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 160)); });
      page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + String(e.message).slice(0, 160)));
      const tag = `${bname}-${layout}-${theme}`;
      mkdirSync(join(OUT, tag), { recursive: true });
      // Discover the real navigation of each shell once per combination, then merge with the known list.
      const routes = new Set([...BASE_ROUTES, ...CRM_ROUTES, ...ADMIN_ROUTES]);
      if (layout === 'desktop' && theme === 'light') {
        for (const entry of ['/', '/crm', '/admin']) for (const r of await discover(page, entry).catch(() => [])) routes.add(r);
      }
      for (const route of [...routes]) {
        if (ONLY.length && !ONLY.includes(route)) continue;
        consoleErrors.length = 0;
        const t0 = Date.now();
        let status = 'ok';
        try {
          await page.goto(serve.base + route, { waitUntil: 'domcontentloaded' });
          await settle(page);
        } catch (e) { status = 'nav-error: ' + String(e.message).slice(0, 80); }
        const finalPath = new URL(page.url()).pathname;
        const m = await measure(page, layout).catch(() => null);
        let axe = [];
        try {
          const r = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
          axe = r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help.slice(0, 80), first: (v.nodes[0]?.target || []).join(' ').slice(0, 90) }));
        } catch { axe = [{ id: 'axe-failed' }]; }
        const slug = route === '/' ? 'home' : route.replace(/^\//, '').replace(/[\/]/g, '_');
        const shot = join(tag, `${slug}.png`);
        await page.screenshot({ path: join(OUT, shot), fullPage: false }).catch(() => {});
        const bh = layout === 'desktop' ? null : await bottomHidden(page).catch(() => null);
        const scan = m?.textForScan ?? '';
        if (m) delete m.textForScan;
        results.push({
          tag, route, finalPath, redirected: finalPath !== route, status, ms: Date.now() - t0, shot,
          ...m,
          axe,
          bottomHidden: bh,
          jargon: [...new Set(scan.match(new RegExp(JARGON, 'g')) || [])],
          placeholders: [...new Set(scan.match(new RegExp(PLACEHOLDER, 'g')) || [])],
          consoleErrors: [...new Set(consoleErrors)].slice(0, 5),
        });
        process.stdout.write('.');
      }
      await context.close();
    }
  }
  await browser.close();
}
process.stdout.write('\n');
writeFileSync(join(OUT, 'results.json'), JSON.stringify({ base: 'seeded demo', at: new Date().toISOString(), results }, null, 2));

// A sweep whose pages did not render at the size it claims proves nothing about that layout.
const wrongSize = results.filter((r) => r.vw !== undefined && r.vw !== VIEWPORTS[r.tag.split('-')[1]]?.width);
if (wrongSize.length) {
  console.error(`\nSWEEP INVALID: ${wrongSize.length} screens did not render at the requested width (e.g. ${wrongSize[0].tag} ${wrongSize[0].route} rendered ${wrongSize[0].vw}px)`);
  process.exitCode = 2;
}
const bad = results.filter((r) => r.axe.length || r.overflowX > 0 || r.small24?.length || r.placeholders.length || r.jargon.length || r.consoleErrors.length || r.status !== 'ok' || r.unnamedControls || r.bottomHidden?.hidden > 4);
console.log(`${results.length} screens captured → ${OUT}`);
console.log(`${bad.length} with findings`);
for (const r of bad) {
  const parts = [];
  if (r.status !== 'ok') parts.push(r.status);
  if (r.axe.length) parts.push('axe:' + r.axe.map((a) => `${a.id}(${a.nodes})`).join(','));
  if (r.overflowX > 0) parts.push(`overflowX=${r.overflowX}`);
  if (r.small24?.length) parts.push(`<24px:${r.small24.length} e.g. ${r.small24[0]}`);
  if (r.unnamedControls) parts.push(`unnamed=${r.unnamedControls}`);
  if (r.bottomHidden?.hidden > 4) parts.push(`hiddenByBottomBar=${r.bottomHidden.hidden}px`);
  if (r.placeholders.length) parts.push('placeholder:' + r.placeholders.join('|'));
  if (r.jargon.length) parts.push('jargon:' + r.jargon.join('|'));
  if (r.consoleErrors.length) parts.push('console:' + r.consoleErrors[0]);
  console.log(`${r.tag.padEnd(26)} ${r.route.padEnd(24)} ${parts.join('  ')}`);
}
