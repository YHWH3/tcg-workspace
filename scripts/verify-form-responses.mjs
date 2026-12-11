// Run after scripts/crm-demo/preview.mjs --serve. Uses only its local, fictional records.
import assert from 'node:assert/strict';
import { createHash, X509Certificate } from 'node:crypto';
import { readdirSync, statSync, readFileSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { chromium, webkit, firefox, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const out = resolve('.artifacts/forms-check');
mkdirSync(out, { recursive: true, mode: 0o700 });
const { base, username, password } = JSON.parse(readFileSync('.artifacts/crm-demo/serve.json', 'utf8'));
assert.match(base, /^https:\/\/127\.0\.0\.1:\d+$/);
const dir = resolve('.artifacts/crm-demo');
const run = readdirSync(dir).filter(d => d.startsWith('run-')).map(d => join(dir, d))
  .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
const spki = new X509Certificate(readFileSync(join(run, 'tls/cert.pem'))).publicKey.export({ type: 'spki', format: 'der' });
const args = ['--ignore-certificate-errors-spki-list=' + createHash('sha256').update(spki).digest('base64')];
const layouts = [['phone', 390, 844], ['tablet', 820, 1180], ['desktop', 1440, 900]];
const selected = process.argv.find(arg => arg.startsWith('--browsers='))?.split('=')[1].split(',') ?? ['chromium', 'webkit', 'firefox'];
for (const name of selected) {
  const engine = { chromium, webkit, firefox }[name];
  assert(engine, 'Unknown browser: ' + name);
  const browser = await engine.launch(engine === chromium ? { args } : {});
  try {
    for (const [layout, width, height] of layouts) {
      const tag = engine.name() + '-' + layout;
      const touch = layout !== 'desktop';
      const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height },
        hasTouch: touch, isMobile: engine !== firefox && layout === 'phone',
        colorScheme: touch ? 'dark' : 'light', reducedMotion: 'reduce' });
      try {
        const login = await context.request.post(base + '/api/auth/login', { data: { username, password }, maxRedirects: 0 });
        assert.equal(login.status(), 200);
        await context.addInitScript(session => {
          localStorage.setItem('ws_token', session.token);
          localStorage.setItem('ws_uid', session.user.id);
          localStorage.setItem('ws_user', JSON.stringify(session.user));
          localStorage.setItem('tour_dismissed', '1');
        }, await login.json());
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.goto(base + '/website');
        await expect(page.getByRole('link', { name: 'All form submissions' })).toBeVisible({ timeout: 15000 });
        await page.waitForFunction(() => getComputedStyle(document.body).margin === '0px', null, { timeout: 8000 });
        const nav = page.getByRole('link', { name: 'Forms', exact: true });
        if (!await nav.isVisible()) await page.getByRole('button', { name: 'Menu', exact: true }).first().click();
        await nav.click();
        await expect(page).toHaveTitle('Forms — Workspace');
        const rows = page.locator('button[aria-controls^="response-"]');
        await expect(rows).toHaveCount(6, { timeout: 15000 });
        await page.getByRole('combobox', { name: 'Source' }).selectOption('Workspace');
        await expect(rows).toHaveCount(1);
        await rows.click();
        await expect(page.getByText('Applicant', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Clear filters' }).click();
        await page.getByRole('combobox', { name: 'Form', exact: true }).selectOption({ label: 'Consulting' });
        await expect(rows).toHaveCount(1);
        await page.getByRole('button', { name: 'Clear filters' }).click();
        await page.getByRole('textbox', { name: 'Search submissions' }).fill('woven acoustic');
        await expect(rows).toHaveCount(1);
        if (touch) await rows.tap();
        else { await rows.focus(); await page.keyboard.press('Enter'); }
        await expect(rows).toHaveAttribute('aria-expanded', 'true');
        await expect(page.getByText(/Natural dye & woven acoustic/).first()).toBeVisible();
        const detail = page.getByRole('link', { name: 'Open full record' });
        await expect(detail).toHaveAttribute('href', /^\/boards\/board-website-inbox\/tasks\//);
        assert.deepEqual(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]), [width, width]);
        await page.screenshot({ path: join(out, tag + '.png') });
        const axe = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
        assert.deepEqual(axe.violations.map(v => [v.id, v.nodes[0].target]), []);
        await page.getByRole('button', { name: /^Archived/ }).click();
        await expect(rows).toHaveCount(0);
        await page.getByRole('button', { name: /^Submissions/ }).click();
        await expect(rows).toHaveCount(6);
        await context.setOffline(true);
        await page.getByRole('button', { name: 'Refresh submissions' }).click();
        await expect(page.getByText(/receipts could not be verified/)).toBeVisible();
        await expect(rows).toHaveCount(5);
        await context.setOffline(false);
        await page.getByRole('button', { name: 'Refresh submissions' }).click();
        await expect(page.getByText(/receipts could not be verified/)).toHaveCount(0);
        await page.goto(base + '/capture');
        const capture = page.getByRole('dialog', { name: 'Quick capture' });
        const note = capture.getByRole('textbox', { name: 'Text', exact: true });
        await note.fill('Fictional note before Escape');
        await page.keyboard.press('Escape');
        await expect(capture).toBeHidden();
        // Let the destination finish reading its page footer before leaving it.
        await page.waitForLoadState('networkidle');
        await page.goto(base + '/capture');
        await expect(note).toHaveValue('Fictional note before Escape');
        await note.fill('');
        await capture.getByRole('button', { name: 'Close capture' }).click();
        await expect(capture).toBeHidden();
        // Let the destination finish reading its page footer before leaving it.
        await page.waitForLoadState('networkidle');
        await page.goto(base + '/crm/money');
        await page.getByRole('tab', { name: 'Razorpay evidence' }).click();
        await expect(page.getByText('Totals for all matching records')).toBeVisible();
        await page.locator('select[name=review]').selectOption('unknown_currency');
        await page.getByRole('button', {name: 'Apply filters'}).click();
        await expect(page.getByText(/Historical coverage is incomplete/)).toBeVisible();
        await page.goto(base + '/crm/conversations?filter=needs_reply');
        await expect(page.getByRole('tab', { name: /Needs reply/ })).toHaveAttribute('aria-selected', 'true');
        assert.deepEqual(errors, []);
        console.log('PASS', tag);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}
