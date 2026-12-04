// P5B native payments: Money "Payment links & review" panel, booking detail payment-link block, signed simulated
// provider events (capture, international hold, invalid signature), review resolution, disabled-provider state,
// 320px reflow, 200% text and WCAG 2.2 AA via health(). Runs only in `npm run qa:ux -- --crm-p5b` (simulated provider,
// local-test only, disposable fixture). Functional and accessibility evidence only: no pixel baselines (A-28).
import { createHash, createHmac } from 'node:crypto';
import { test, expect, health, request, fixture } from './support.mjs';
import { navigateReady } from '../navigation-ready.mjs';

const WEBHOOK_SECRET = process.env.UX_PAY_WEBHOOK_SECRET;
const SIM_ACCOUNT = 'acc_simUxLab0001';
const REQUIRED_KEYS = ['people', 'events'];
const rid = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

async function pullBoardsByKey() {
  const manifest = await request('/api/access', undefined, 'GET');
  const byKey = {};
  let cursor = 0;
  let joining = manifest.spaces.map((s) => ({ space: s.id, after: 0, base: 0 }));
  for (let i = 0; i < 20; i++) {
    const reply = await request('/api/sync/pull', { protocol: 3, etag: manifest.etag, cursor, joining, limit: 500 });
    for (const r of reply.records) {
      if (r.collection === 'boards' && !r.data?.deleted && typeof r.data?.templateDbKey === 'string') byKey[r.data.templateDbKey] = r.id;
    }
    if (!reply.hasMore) break;
    cursor = reply.cursor;
    joining = reply.joining;
  }
  return byKey;
}
async function ensurePackInstalled(page) {
  let byKey = await pullBoardsByKey();
  if (REQUIRED_KEYS.every((k) => Boolean(byKey[k]))) return byKey;
  await navigateReady(page, fixture.base + '/crm/organisations');
  const heading = page.getByRole('heading', { name: 'Organisations', exact: true });
  const init = page.getByRole('button', { name: 'Initialise TCG CRM databases' });
  await expect(heading.or(init)).toBeVisible({ timeout: 25_000 });
  if (await init.isVisible()) await init.click();
  await expect(heading).toBeVisible({ timeout: 25_000 });
  for (let i = 0; i < 60; i++) {
    byKey = await pullBoardsByKey();
    if (REQUIRED_KEYS.every((k) => Boolean(byKey[k]))) return byKey;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Timed out waiting for TCG Operating Pack boards');
}
const cmd = async (name, input) => {
  const res = await request(`/api/crm/commands/${name}`, { requestId: rid(name.replace(/\W/g, '')), input });
  expect(res.ok, JSON.stringify(res)).toBe(true);
  return res.result;
};
async function webhook(accountId, body, { secret = WEBHOOK_SECRET, eventId } = {}) {
  const raw = JSON.stringify(body);
  const res = await fetch(`${fixture.base}/api/crm/payment-webhooks/${accountId}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': createHmac('sha256', secret).update(raw).digest('hex'), ...(eventId ? { 'x-razorpay-event-id': eventId } : {}) },
    body: raw,
  });
  return res.status;
}
// Documented `payment_link.paid` shape (payment_link entity with reference_id; payment notes []). The simulated
// provider's link id is deterministic: plink_sim + sha256('sim-link:' + reference)[0..16].
const simPlink = (ref) => `plink_sim${createHash('sha256').update(`sim-link:${ref}`).digest('hex').slice(0, 16)}`;
const capture = (linkId, payId, amount, international = false) => ({
  entity: 'event', account_id: SIM_ACCOUNT, event: 'payment_link.paid', contains: ['payment_link', 'order', 'payment'], created_at: 1764660001,
  payload: {
    payment_link: { entity: { id: simPlink(linkId), reference_id: linkId, status: 'paid', amount, currency: 'INR' } },
    payment: { entity: { id: payId, amount, currency: 'INR', status: 'captured', method: 'upi', international, fee: 2360, tax: 360, created_at: 1764660000, notes: [] } },
  },
});

test('P5B native payments: links, verified evidence, review queue, booking block, reflow and accessibility', async ({ page }, info) => {
  expect(WEBHOOK_SECRET, 'run with npm run qa:ux -- --crm-p5b').toBeTruthy();
  const boards = await ensurePackInstalled(page);
  const suffix = info.project.name.replace(/\W/g, '').slice(0, 24);
  const eventId = `ux-p5b-event-${suffix}`;
  const people = [`ux-p5b-a-${suffix}`, `ux-p5b-b-${suffix}`];
  await request('/api/sync/push', {
    protocol: 3,
    changes: [
      { id: eventId, collection: 'tasks', ts: Date.now(), patch: { boardId: boards.events, title: `Commons Lab ${suffix}`, order: 'a0' } },
      { id: people[0], collection: 'tasks', ts: Date.now(), patch: { boardId: boards.people, title: 'Asha Fictional', order: 'a0' } },
      { id: people[1], collection: 'tasks', ts: Date.now(), patch: { boardId: boards.people, title: 'Ravi Fictional', order: 'a1' } },
    ],
  });
  const edition = (await cmd('edition.upsert', {
    eventRecordId: eventId, programmeSlug: 'tribal-habitat-workshop', title: `Commons Lab ${suffix}`, capacity: 10, holdMinutes: 240,
    maxGroupSize: 2, confirmBeforePayment: false, state: 'open',
    priceOptions: [{ id: 'std', label: 'Standard', amountMinor: 100000, currency: 'INR', active: true }],
  })).edition;
  const bookingIds = [];
  for (const p of people) {
    const bk = (await cmd('booking.request', { editionId: edition.id, bookerPersonId: p, seats: 1, priceOptionId: 'std' })).booking;
    await cmd('booking.hold', { bookingId: bk.id });
    bookingIds.push(bk.id);
  }
  // Accounts: the simulated one (account ids are global, so reuse it across projects) and a disabled provider account.
  const existing = await request('/api/crm/read/payments', undefined, 'GET');
  let sim = existing.accounts.find((a) => a.providerAccountId === SIM_ACCOUNT);
  if (!sim) {
    sim = (await cmd('payment_account.configure', {
      provider: 'simulated', label: 'Commons simulated', mode: 'simulated', providerAccountId: SIM_ACCOUNT, webhookSecretName: 'CRM_PAY_SIM_WEBHOOK',
    })).account;
    await cmd('payment_account.configure', {
      provider: 'razorpay', label: 'Razorpay (not approved)', mode: 'test', providerAccountId: 'acc_rzpUxLab0001',
    });
  }
  const linkA = (await cmd('payment_link.create', { accountId: sim.id, objectType: 'booking', objectId: bookingIds[0], currency: 'INR' })).link;
  const linkB = (await cmd('payment_link.create', { accountId: sim.id, objectType: 'booking', objectId: bookingIds[1], currency: 'INR' })).link;
  const reread = await request(`/api/crm/read/payments?objectType=booking&objectId=${bookingIds[0]}`, undefined, 'GET');
  expect(reread.links[0].state).toBe('issued');
  const pay = (tag) => `pay_Ux${tag}${suffix}`.slice(0, 40);
  // Invalid signature is refused and stores nothing; a verified domestic capture records once; an international one is held.
  expect(await webhook(sim.id, capture(linkA.id, pay('A'), 100000), { secret: 'wrong' })).toBe(401);
  expect(await webhook(sim.id, capture(linkA.id, pay('A'), 100000), { eventId: `evt_a_${suffix}`.slice(0, 60) })).toBe(200);
  expect(await webhook(sim.id, capture(linkB.id, pay('B'), 100000, true), { eventId: `evt_b_${suffix}`.slice(0, 60) })).toBe(200);

  // 1. Money → Payment links & review.
  await navigateReady(page, fixture.base + '/crm/money');
  await page.getByRole('tab', { name: 'Payment links & review' }).click();
  const panel = page.getByTestId('native-payments-panel');
  await expect(panel.getByRole('heading', { name: 'Payment accounts' })).toBeVisible({ timeout: 20_000 });
  await expect(panel.getByText('Transport off (activation not approved here)').first()).toBeVisible();
  await expect(panel.getByTestId('payment-mode-badge').filter({ hasText: 'Simulated' }).first()).toBeVisible();
  await expect(panel.getByText('International or unverified payment (held, not counted)').first()).toBeVisible();
  await expect(panel.getByTestId('provider-payment-item').filter({ hasText: 'Recorded' }).first()).toBeVisible();
  await expect(panel.getByText('Bank settlements: not recorded in this version.')).toBeVisible();
  await health(page, 'crm-p5b-money-panel', info);

  // 2. Resolve the held international payment as a reviewed note (no money moves).
  const item = panel.getByTestId('payment-review-item').filter({ hasText: 'International or unverified' }).first();
  await item.getByRole('button', { name: 'Dismiss' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Note (required)').fill('Payer is abroad; refund to be arranged outside CRM (fictional)');
  await health(page, 'crm-p5b-review-dialog', info);
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText('Review closed. No money was moved.')).toBeVisible({ timeout: 20_000 });

  // 3. Booking detail shows the link block with mode and received amount.
  await navigateReady(page, fixture.base + '/crm/bookings');
  await page.getByRole('button', { name: new RegExp(`Commons Lab ${suffix}`) }).first().click();
  await page.getByRole('button', { name: /^(Open booking for .+|Manage booking, participants & attendance)$/ }).first().click();
  const block = page.getByTestId('object-payment-links');
  await expect(block).toBeVisible({ timeout: 20_000 });
  await expect(block.getByTestId('object-payment-link-row').first()).toContainText(/Paid|Open/);
  await expect(block.getByTestId('payment-mode-badge').first()).toHaveText(/Simulated/i);
  await health(page, 'crm-p5b-booking-block', info);
  await page.keyboard.press('Escape');

  // Person overview uses current native payment evidence even though the Workspace projection was not updated.
  await navigateReady(page, fixture.base + `/crm/people/${people[0]}`);
  const personPayments = page.getByRole('region', { name: 'Recent payment statuses', exact: true });
  await expect(personPayments.getByText(`Commons Lab ${suffix}`, { exact: false })).toBeVisible({ timeout: 20_000 });
  await expect(personPayments.getByText('paid', { exact: true })).toBeVisible();
  const refresh = personPayments.getByRole('button', { name: 'Refresh' });
  await refresh.focus();
  await page.keyboard.press('Enter');
  await expect(personPayments.getByText('paid', { exact: true })).toBeVisible();
  await health(page, 'crm-p6-person-payments', info);

  // 4. Reports drill from separate financial figures to the records behind each figure.
  await navigateReady(page, fixture.base + '/crm/reports?report=ledger');
  await expect(page.getByRole('heading', { name: 'Reports', exact: true })).toBeVisible();
  const ledger = page.getByRole('region', { name: 'Recorded ledger activity and payment evidence', exact: true });
  await expect(ledger.getByText('Bank settlements unrecorded', { exact: true })).toBeVisible();
  const captures = ledger.getByRole('button', { name: /Simulated provider captures.*1,000/ }).first();
  await captures.focus();
  await page.keyboard.press('Enter');
  await expect(ledger.getByRole('list', { name: 'Simulated provider captures records' })).toBeVisible();
  await expect(ledger.getByRole('list', { name: 'Simulated provider captures records' }).getByRole('link').first()).toBeVisible();
  await page.keyboard.press('Enter');
  await health(page, 'crm-p6-ledger', info);

  await page.getByRole('combobox', { name: 'Report', exact: true }).selectOption('occupancy');
  const occupancy = page.getByRole('region', { name: 'Edition occupancy', exact: true });
  await expect(occupancy.getByRole('heading', { name: new RegExp(`Commons Lab ${suffix}`) })).toBeVisible();
  if (process.env.UX_CRM_P6 === '1') await expect(occupancy).toHaveScreenshot('crm-p6-occupancy.png');

  await page.setViewportSize({ width: 320, height: 568 });
  const style = await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await health(page, 'crm-p6-reports-320-200pct', info);
  await style.evaluate((node) => node.remove());

  // 5. 320px reflow and 200% text on the payments panel.
  await page.setViewportSize({ width: 320, height: 568 });
  await navigateReady(page, fixture.base + '/crm/money');
  await page.getByRole('tab', { name: 'Payment links & review' }).click();
  await expect(page.getByTestId('native-payments-panel')).toBeVisible({ timeout: 20_000 });
  const reflow = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
  expect(reflow.scroll, 'Horizontal overflow at 320px on the payments panel').toBeLessThanOrEqual(reflow.width + 1);
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await health(page, 'crm-p5b-200pct', info);
});
