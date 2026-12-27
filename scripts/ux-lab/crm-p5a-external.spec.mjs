// P5A externally managed bookings (Rebirth): CRM sub-view, booking dialog with team coordination and person link,
// Workspace Event slot with arrival check, person panel tab, 320px reflow, 200% text and WCAG 2.2 AA via health().
// Runs only in `npm run qa:ux -- --crm-p5a`, where the integration is on with a disposable test-environment token.
// Functional and accessibility evidence only: no pixel baselines are recorded for this slice (A-28).
import { test, expect, health, request, fixture } from './support.mjs';
import { navigateReady } from '../navigation-ready.mjs';

const TOKEN = process.env.UX_EXT_TOKEN;
const T0 = Date.UTC(2026, 11, 2, 4, 30, 0);
const REQUIRED_KEYS = ['people', 'organizations', 'programs', 'events'];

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

const amounts = (agreed, captured, owed, state = 'tracked') => ({
  agreed_minor: agreed, charges_minor: agreed, adjustments_minor: 0, captured_minor: captured, refunded_minor: 0, credit_minor: 0, owed_minor: owed, balance_state: state,
});
const event_state = { id: 'rebirth-2026-27', capacity: 50, used: 5, remaining: 45, sales_paused: false, observed_at: T0 };
const bookings = [
  {
    external_id: 'RG-UXP5A001', kind: 'shared_ground', event: 'rebirth-2026-27', status: 'confirmed', overdue: false, currency: 'USD', exponent: 2,
    plan: 'advance', method: 'online', catalogue_version: 'ux-fixture', lead: { name: 'Lena Fictional', email: 'lena.p5a@commons-demo.example.org' },
    attendees: [
      { id: 'RG-UXP5A001-P1', position: 1, name: 'Lena Fictional', rate: 'high', rate_label: 'Participation Fee', amount_minor: 18500, status: 'active' },
      { id: 'RG-UXP5A001-P2', position: 2, name: 'Jo Fictional', rate: 'low', rate_label: 'Pitch your own tent', amount_minor: 6400, status: 'active' },
    ],
    money: { amounts: amounts(24900, 12400, 12500), payments: [{ ref: 'pay_UXP5A001', kind: 'online', amount_minor: 12400, currency: 'USD', captured_at: T0, fee_inr_paise: 26000, tax_inr_paise: 4680, base_inr_paise: 1230000 }], refunds: [], transfers: [] },
    exceptions: [], created_at: T0, confirmed_at: T0,
  },
  {
    external_id: 'hosted:pay_UXP5AOLD', kind: 'hosted_payment_page', event: 'rebirth-2026-27', status: 'confirmed', overdue: false, currency: 'INR', exponent: 2,
    plan: 'advance', method: 'payment_page', lead: { name: 'Ravi Fictional', email: 'ravi.p5a@commons-demo.example.org' },
    attendees: [{ id: 'hosted:pay_UXP5AOLD-P1', position: 1, name: 'Ravi Fictional', rate: 'legacy_fixed', rate_label: 'Original booking page', amount_minor: 750000, status: 'active' }],
    money: { amounts: amounts(750000, 375000, null, 'untracked'), payments: [{ ref: 'pay_UXP5AOLD', kind: 'payment_page', amount_minor: 375000, currency: 'INR', captured_at: T0 }], refunds: [], transfers: [] },
    exceptions: [], created_at: T0 - 86_400_000, confirmed_at: T0 - 86_400_000,
  },
  {
    external_id: 'RG-UXP5A002', kind: 'shared_ground', event: 'rebirth-2026-27', status: 'held', overdue: false, currency: 'INR', exponent: 2,
    plan: 'full', method: 'online', catalogue_version: 'ux-fixture', lead: { name: 'Asha Fictional', email: 'asha.p5a@commons-demo.example.org' },
    attendees: [{ id: 'RG-UXP5A002-P1', position: 1, name: 'Asha Fictional', rate: 'low', rate_label: 'Shared Ground', amount_minor: 750000, status: 'active' }],
    money: { amounts: amounts(750000, 0, 750000), payments: [], refunds: [], transfers: [] },
    exceptions: [{ kind: 'partial_payment', status: 'open' }], created_at: T0 + 1000, hold_expires_at: T0 + 1_800_000,
  },
  // P5A-R: a refund made outside an approved request; Rebirth pauses collection until a leader records its intent.
  {
    external_id: 'RG-UXP5A003', kind: 'shared_ground', event: 'rebirth-2026-27', status: 'confirmed', overdue: false, currency: 'INR', exponent: 2,
    plan: 'full', method: 'online', catalogue_version: 'ux-fixture', lead: { name: 'Mira Fictional', email: 'mira.p5a@commons-demo.example.org' },
    attendees: [{ id: 'RG-UXP5A003-P1', position: 1, name: 'Mira Fictional', rate: 'low', rate_label: 'Shared Ground', amount_minor: 750000, status: 'active' }],
    money: {
      amounts: { ...amounts(750000, 750000, 100000), refunded_minor: 100000 },
      payments: [{ ref: 'pay_UXP5A003', kind: 'online', amount_minor: 750000, currency: 'INR', captured_at: T0 }],
      refunds: [{ ref: 'rfnd_UXP5A003', payment_ref: 'pay_UXP5A003', amount_minor: 100000, currency: 'INR' }], transfers: [],
    },
    exceptions: [{ kind: 'refund_unreconciled', status: 'open' }], created_at: T0 + 2000, confirmed_at: T0 + 2000,
  },
];

async function seed(boards) {
  const manifest = await request('/api/access', undefined, 'GET');
  const pushed = await request('/api/sync/push', {
    protocol: 3,
    changes: [
      { id: 'ux-p5a-event', collection: 'tasks', ts: T0, patch: { boardId: boards.events, title: 'Rebirth Gathering 2026–27', order: 'a0' } },
      { id: 'ux-p5a-person', collection: 'tasks', ts: T0, patch: { boardId: boards.people, title: 'Lena Fictional', order: 'a0' } },
    ],
  });
  expect(pushed.rejected).toBeFalsy();
  void manifest;
  for (const booking of bookings) {
    const body = JSON.stringify({ v: 2, revision: 1, source: { system: 'rebirth-booking', environment: 'test' }, booking, event_state });
    const res = await fetch(fixture.base + '/api/integrations/bookings', {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json', 'Idempotency-Key': `${booking.external_id}:1` },
      body,
    });
    expect([200], await res.clone().text()).toContain(res.status);
  }
  const list = await request('/api/crm/read/external-bookings?source=rebirth-booking&environment=test', undefined, 'GET');
  const ev = list.events.find((e) => e.sourceEventId === 'rebirth-2026-27');
  if (!ev.eventRecordId) {
    await request('/api/crm/commands/ext_event.map', {
      requestId: 'ux_p5a_map_' + Date.now().toString(36),
      input: { source: 'rebirth-booking', environment: 'test', sourceEventId: 'rebirth-2026-27', eventRecordId: 'ux-p5a-event', expectedRev: ev.rev },
    });
  }
}

test('P5A Rebirth bookings: CRM view, coordination, person link, Workspace event arrivals, reflow and accessibility', async ({ page }, info) => {
  expect(TOKEN, 'run with npm run qa:ux -- --crm-p5a').toBeTruthy();
  const boards = await ensurePackInstalled(page);
  await seed(boards);

  // 1. CRM Bookings shows the source tabs; the external sub-view lists imported bookings with overview and money.
  await navigateReady(page, fixture.base + '/crm/bookings');
  const tab = page.getByRole('link', { name: 'Rebirth (managed externally)' });
  await expect(tab).toBeVisible({ timeout: 20_000 });
  await tab.click();
  await expect(page.getByRole('heading', { name: 'Rebirth bookings', level: 1 })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Money (read-only, from the source)' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Not recorded by the source yet')).toBeVisible();
  // Review closure: the report says whether it is complete and how fresh the source is; money moved is split by kind.
  await expect(page.getByRole('heading', { name: /^Report (complete|partial)$/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Money moved by currency' })).toBeVisible();
  await expect(page.getByText('Not linked to a Workspace event yet')).toHaveCount(0);
  // P5A-R: a paused collection is owed but not chased, and the report keeps that part separate.
  // Compact layouts show cards (indicator label); wider ones also show "collection paused" under Owed.
  await expect(page.getByText(/Collection paused in Rebirth/).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(/paused in Rebirth \(1 booking, refund needs a decision\)/)).toBeVisible();
  await health(page, 'crm-p5a-external-list', info);

  // 2. Filter, then open a booking: participants, read-only money, coordination save and person link.
  await page.getByRole('button', { name: 'Needs action' }).click();
  await expect(page.getByRole('button', { name: /Asha Fictional/ }).first()).toBeVisible();
  const overview = page.getByLabel('Event overview');
  await expect(overview.getByText('Own tent', { exact: true })).toBeVisible();
  await expect(overview.getByText('1 place', { exact: true })).toBeVisible();
  await overview.getByRole('button', { name: 'Show own-tent bookings' }).click();
  await expect(page).toHaveURL(/filter=own_tent/);
  await expect(page.getByRole('heading', { name: 'Bookings', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Own tent', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Own tent · 1 of 2 places').filter({ visible: true })).toHaveCount(1);
  await expect(page.getByText('Bringing a tent: Jo Fictional').filter({ visible: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: /Mira Fictional/ })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('own-tent-filter.png'), fullPage: true });
  await health(page, 'crm-p5a-own-tent', info);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByRole('button', { name: /Lena Fictional/ }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Participants' })).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText('Jo Fictional')).toBeVisible();
  await expect(dialog.getByText(/Pitch your own tent/)).toBeVisible();
  await expect(dialog.getByText(/64\.00/).first()).toBeVisible();
  await page.screenshot({ path: info.outputPath('tent-participants.png') });
  await expect(dialog.getByRole('link', { name: /open in Rebirth admin/ })).toHaveAttribute('href', 'https://bookings.thecommonground.living/admin/booking/RG-UXP5A001');
  await dialog.getByLabel('Arrival').selectOption('expected');
  await dialog.getByLabel('Team note').fill('Meet at the gate on arrival');
  await dialog.getByLabel('Follow up on').fill('2026-11-20');
  const assignee = await dialog.getByLabel('Assigned to').locator('option').nth(1).getAttribute('value');
  await dialog.getByLabel('Assigned to').selectOption(assignee);
  await dialog.getByRole('button', { name: 'Save coordination' }).click();
  await expect(dialog.getByText('Saved.')).toBeVisible({ timeout: 20_000 });
  await dialog.getByLabel('Link to a person').selectOption({ label: 'Lena Fictional' });
  await dialog.getByRole('button', { name: 'Link', exact: true }).click();
  await expect(dialog.getByText('Person linked.')).toBeVisible({ timeout: 20_000 });
  await health(page, 'crm-p5a-external-dialog', info);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();

  // 3. The person panel lists their Rebirth booking (read through merge aliases on the server).
  await navigateReady(page, fixture.base + '/crm/people/ux-p5a-person');
  await page.getByRole('tab', { name: 'Rebirth bookings' }).click();
  await expect(page.getByText('RG-UXP5A001')).toBeVisible({ timeout: 20_000 });

  await page.getByRole('tab', { name: 'Timeline' }).click();
  await expect(page.getByText('Rebirth booking confirmed', { exact: true })).toBeVisible();
  await expect(page.getByText('Rebirth booking created', { exact: true })).toBeVisible();
  await expect(page.getByText('Rebirth arrival status: Expected', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Rebirth booking in CRM' }).first()).toHaveAttribute('href', '/crm/bookings/external?environment=test&booking=RG-UXP5A001');

  await navigateReady(page, fixture.base + '/crm');
  const followUps = page.getByRole('region', { name: 'Rebirth follow-ups' });
  await expect(followUps.getByText(/1 with collection paused/)).toBeVisible();
  const due = followUps.getByRole('link', { name: /Lena Fictional.*Assigned to you.*Test/ });
  await due.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Participants' })).toBeVisible();

  // 4. Workspace: the mapped Event record shows registrations and a touch-friendly arrival check.
  await navigateReady(page, fixture.base + `/boards/${boards.events}/tasks/ux-p5a-event`);
  await expect(page.getByRole('heading', { name: /Registrations · managed in Rebirth/ })).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole('heading', { name: 'Team follow-ups' })).toBeVisible();
  // P5A-R: the panel says how fresh the source is and why its figures are partial (an untracked legacy balance).
  await expect(page.getByRole('link', { name: 'Who is bringing a tent' })).toHaveAttribute('href', /filter=own_tent/);
  const guidance = page.getByText(/ticket under Participants/);
  await expect(guidance).toBeVisible();
  await guidance.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('event-registrations.png') });
  await expect(page.getByTestId('ext-event-freshness')).toContainText(/Last update from the source/);
  await expect(page.getByTestId('ext-event-coverage')).toContainText('Some balances are not tracked by the source');
  await expect(page.getByText(/Collection paused in Rebirth/).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(/Assigned to .* · follow up 2026-11-20/)).toBeVisible();
  const arrive = page.getByRole('button', { name: /Mark arrived|Arrived/ }).first();
  const before = await arrive.getAttribute('aria-pressed');
  await arrive.click();
  await expect(page.getByText('Arrival updated.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: /Mark arrived|Arrived/ }).first()).not.toHaveAttribute('aria-pressed', before ?? 'false');
  await health(page, 'workspace-p5a-event-slot', info);

  // 5. 320px reflow and 200% text on the CRM sub-view.
  await page.setViewportSize({ width: 320, height: 568 });
  await navigateReady(page, fixture.base + '/crm/bookings/external');
  await expect(page.getByRole('heading', { name: 'Rebirth bookings', level: 1 })).toBeVisible({ timeout: 20_000 });
  const reflow = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
  expect(reflow.scroll, 'Horizontal overflow at 320px on /crm/bookings/external').toBeLessThanOrEqual(reflow.width + 1);
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await health(page, 'crm-p5a-200pct', info);
});
