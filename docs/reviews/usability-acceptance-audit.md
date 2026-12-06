# Independent usability and acceptance audit

Date: 6 December 2026. Branch `feature/guided-course` (PR [YHWH3/tcg-workspace#25](https://github.com/YHWH3/tcg-workspace/pull/25)).
Auditor stance: senior UX researcher, designer, accessibility specialist and QA engineer, working as an agent on isolated synthetic data.

## 0. Read this first: what this document is and is not

- It is an **expert and automated evaluation**. No human took part. There are **no participant observations, quotations, SEQ or SUS scores** in this document, and none have been invented. The protocol for collecting them is `docs/testing/USABILITY-PROTOCOL.md`; every result in its section 12 is **NOT RUN**.
- Passing automated tests did not establish usability. Several findings below (a reply left in the wrong person's composer, "not installed" screens with a live Install button during loading, three different things called "Inbox") passed every earlier automated gate, because those gates assert end states, not what a person sees while the page changes.
- Browsers were Playwright Chromium and WebKit (emulated engine, **not real iOS Safari**) plus Firefox for the CRM UX lab (tablet, dark) only. **No physical iPhone or Android device, no human screen-reader session and no native 400% zoom check was run.**
- Nothing here was deployed, pushed or merged. Production is unchanged by this audit.

## 1. Production, source and prior-QA state

| Item | Finding | Evidence |
|---|---|---|
| Live version | Worker `82b9c1e1-574a-47cf-a37d-ecb237507d3a` at 100% (created 2026-12-05 19:38 UTC) | Cloudflare deployment record read this session |
| Deployed source | Commit `38ddb43` (Admin website-intake health). HEAD `3bad35c` is documentation only on top of it | `git log` |
| Working tree | Everything in this report was uncommitted work on top of `3bad35c` (about 30 modified and 10 new files: the flicker fixes, the new scripts and this audit). **Uncommitted when this report was written** (offered for commit, not pushed, not deployed) | `git status` |
| Unauthenticated probes | `/` 200; `/api/me`, `/api/crm/status`, `/api/admin/overview` 401; OAuth discovery 200 | `curl` against the live origin |
| Headers | `x-frame-options: SAMEORIGIN`, `x-content-type-options: nosniff`, `referrer-policy: strict-origin-when-cross-origin`. **No Content-Security-Policy. No HSTS** on the `workers.dev` origin (the TLD is HSTS-preloaded; a custom domain would need its own header) | `curl -I` |
| Prior QA record | The redesign release ran the full `npm test` once (266 files, 4 failed), re-ran only the 4 repaired files (36/36) and never re-ran the whole suite (`docs/crm/PROGRESS.md`) | PROGRESS.md |

**Does the previous gap justify a fresh integrated run?** Yes. Four test files were repaired and only checked in isolation; this change then touched shared hooks (`useBoards`, `useTasks`, `useDbRecords`, `usePages`), two shells and the Conversations view. A full run is recorded in section 3.

## 2. Instruments, and the mistakes found in them

Two repeatable gates were added. Neither is human research and neither is real-device evidence.

- `node scripts/verify-transitions.mjs` samples every animation frame after each click: blank time, spinner/skeleton time, content that vanishes after appearing (flips), old heading under a new URL (stale), layout shift, long tasks, plus a reply-isolation check. Options: `--browsers`, `--layouts`, `--cpu=4 --net=4g`, `--rounds`, `--leak-only`.
- `node scripts/audit-screens.mjs` sweeps every primary screen at desktop (1440×900), tablet (820×1180) and phone (390×844), light and dark: axe WCAG 2.2 AA, horizontal overflow, content hidden behind the mobile bottom bar, unnamed controls, console errors, document titles, headings, jargon and placeholder leaks.

Defects in my own instruments, found and corrected (disclosed because they change how much earlier numbers can be trusted):

1. **The first sweep never rendered tablet or phone.** The script passed `width`/`height` at the top level of the Playwright context, which Playwright ignores, so all layouts ran at 1280×720. Every earlier "tablet/phone: 0 overflow, nothing hidden behind the bottom bar" claim from that sweep was untested and is withdrawn. The script now passes `viewport`, records the real width in `results.json` and exits 2 if any page did not render at the requested width. The transition probe was not affected (it always used `viewport`).
2. **The reply-isolation check gave a false positive under 4× CPU throttling.** It counted "URL is thread B and the textarea still holds A's text" as a leak. On a slow render the whole screen is still consistently thread A while the URL runs ahead, which is a stale frame, not text under the wrong name. `Send` always uses the displayed thread's own id (`detail.conversation.id`), so it cannot post A's text to B. The check now requires A's text under a header that is *not* A's; the stale frame is still reported (40 ms). The tightened check flags the original defect (A's text under B's header) **by construction**; it was not re-demonstrated against the old build.
3. The sweep missed `/crm/money`, `/crm/pipelines` and three CRM settings routes. They are now included.
4. The small-target heuristic counted off-canvas and screen-reader-only elements. It now skips them and is labelled **indicative only**; axe's `target-size` rule (which applies the WCAG spacing exception) is the authority.
5. `tests/crm-isolation.test.ts` was changed on purpose: its regex now accepts `preloadable(() => import('./apps/crm/CrmShell'))` as well as `lazy(...)`. The invariant it protects (only `src/routes.tsx` names `apps/crm`, only through a dynamic import) is unchanged.

## 3. Results

### 3.1 Route transitions (what a person sees while moving)

Budgets: blank ≤100 ms, spinner/skeleton ≤150 ms, flips 0, stale ≤150 ms, layout shift ≤0.05, long task ≤200 ms. A single vanish-and-reappear under 50 ms (one shell swapped for another) is printed but not counted.

| Condition | Before | Final |
|---|---|---|
| Chromium desktop, unthrottled | First measurement, before any fix: 9 of 58 over budget; worst blank 301 ms; worst skeleton 337 ms; 2 shifts >0.05 | Last-code run, cold: 30 transitions, **0 over budget**; worst blank 19 ms; worst skeleton 26 ms; 0 shifts. Earlier two-round run (cold and warm): 59 transitions, 0 over budget |
| Chromium phone | Mid-session build, before the shift and debounce fixes: 6 of 24 over budget; 4 shifts >0.05 | Last-code run, cold: 25 transitions, **0 over budget**; worst blank 21 ms; worst skeleton 33 ms; 0 shifts. Before the layout and debounce fixes the same layout had 7 of 49 over budget (shifts 0.144, 0.127, 0.25; skeleton waits to 182 ms) |
| WebKit desktop and phone (emulated, not iOS Safari) | not measured | Final build: desktop 30 transitions, 0 over budget (worst blank 36 ms); phone 25 transitions, 1 over: the first cold entry into CRM (72 ms blank, 132 ms skeleton, one flip) — Chromium shows 0 for the same step, not investigated further (UX-34). The two Admin skeleton waits seen on the previous build (161–168 ms) are gone |
| Chromium desktop, 4× CPU and 4G | First measurement, before any fix: 17 of 29 over budget; 3 ghost states; worst blank 338 ms; worst skeleton 508 ms | Final build, measured directly: 10 of 30 over budget; no ghost states; worst blank 100 ms; worst skeleton 198 ms |
| Reply isolation (state-leak check) | defect present in the product | passes: Chromium and WebKit, desktop and phone; throttled: passes with the tightened check (40 ms consistent stale frame reported) |

What remains over budget under 4× CPU and 4G is honest degraded-condition behaviour: Admin sections keep their heading and show a skeleton for the 150 ms network round trip (no blank, no flips), and returning from Admin to Workspace blanks the main area for 100 ms and flips once. These are not hidden and the budgets were not relaxed.

**Phantom states on Organisations and tab switching (UX-38, from the owner's production recording of 6 December).** The recording showed three wrong states:
- relation cells reading "missing database";
- an implicit "Table" view before the saved views appeared;
- the Money page popping in and jumping.

The probe was extended to catch them, and the fixes were measured with it:
- **Ghost detector.** It now counts a "missing database" cell, and an implicit "Table" tab that later vanishes, as ghosts.
- **Back-and-forth steps.** It adds Organisations ↔ People ↔ Organisations ↔ Money ↔ Organisations.
- **Targeted per-frame probe.** It also counts "not installed" and column-count changes.

| Condition (after the fix) | Transitions | Over budget | Ghost states |
|---|---|---|---|
| Targeted probe, Chromium, 1× and 4× CPU, 24 navigations each | — | — | 0 (missing database 0, implicit Table 0, not installed 0, column changes 0) |
| Chromium desktop and phone, unthrottled | 65 | 0 | 0 |
| WebKit desktop and phone (emulated, not iOS Safari) | 65 | 0 (UX-34 no longer reproduces) | 0 |
| Chromium desktop, 4× CPU and 4G | 35 | 16 | 0 |

Under 4× CPU and 4G:
- 15 of the 16 are skeleton waits of 154–495 ms on cold CRM and Admin steps.
- The longest are People after Activities (495 ms) and People after Organisations (442 ms). CRM lists now wait for saved views instead of drawing the implicit Table, so slow devices see a longer skeleton rather than the wrong screen.
- The 16th is the Admin → Workspace return: 58 ms blank, one flip.


### 3.2 Screen sweep (Chromium, true sizes, light and dark)

Definitive run on the final build: **248 screens** (73 routes, desktop and tablet and phone, light and dark; widths verified 1440, 820 and 390).

| Check | Result |
|---|---|
| axe WCAG 2.2 AA violations | **0** (the first run found 3, the first valid phone run 1 more; all fixed: UX-10, UX-11) |
| Horizontal overflow | 0 |
| Content hidden behind the phone bottom bar | 0 |
| Console errors, placeholder leaks (`NaN`, `undefined`, `{{ }}`), unnamed controls | 0, 0, 0 |
| Distinct page titles | 64; none left as the bare "Workspace" |
| Pages without an `<h1>` | `/` only (UX-31) |
| Jargon visible in user text | "D1" (19 screens), "migration" (7), "changeset" (6): UX-26 |
| Touch targets under 24 px (indicative only) | Tree toggles (20×20), breadcrumb links, table sort buttons and row checkboxes. Axe `target-size`, which applies the WCAG spacing exception, reports none: UX-33 |

This sweep cannot show visual quality, wording comprehension, motion feel on a real device, or anything a human would struggle with. Screenshots for each screen are in `.artifacts/audit/final/` (git-ignored; regenerate with the command in `AGENTS.md`).

### 3.3 Engineering gates

Each line says what ran, on which tree, and what it cannot show. Nothing here is human or real-device evidence.

| Gate | Result |
|---|---|
| `npm run typecheck` | Clean (exit 0) on the final tree |
| Full unit and integration suite (`npm test`) | **Final tree: 271 of 271 files, 2,519 of 2,519 tests passed.** The first full run on the changed tree had one failing file, `tests/integrity-client.test.ts` (`authStore.subscribe is not a function`): a **real defect in the new `liveCache` module**, which subscribed to stores when imported. It was fixed by wiring on first use and the whole suite was re-run |
| Guided-course walker (`node scripts/verify-guide.mjs`, seeded demo, final tree) | **"All steps showed correctly"**: 225 chapter runs (25 chapters × Chromium, Firefox, WebKit × desktop, tablet, phone) and 1,542 steps. 1,479 showed a highlight; 51 ended without one, all on the walker's documented allowlist (the demo has no mood board, no Tasks cards, no Rebirth link); 12 wait for the person's own action. Emulated engines and viewports, not devices. An earlier Chromium-only pass predated the last two code edits and was replaced by this run |
| CRM UX lab with screenshot comparison **skipped** (`npm run qa:ux -- --crm --ignore-snapshots`), Chromium desktop light, WebKit compact dark, Firefox tablet dark | **6 of 6 workflow tests passed on each of the three**, including every step after the first screenshot (duplicates review, person panel, endpoints and consent, conversations, pipelines, merge and unmerge, 320 px reflow). This is the evidence for behaviour and accessibility (geometry, contrast, overflow and axe run before each screenshot) |
| CRM UX lab with screenshot comparison **on** (`npm run qa:ux -- --crm`) | **Fails**, and a clean checkout of the production commit (3bad35c) fails the same way against the same baselines. The baselines are git-ignored files recorded on 4 Dec, before the guided-course entry was added to the sidebar, so every CRM screenshot differs by that icon (316 px on Chromium People, Pipelines and Merge history; 878 px on Chromium Home). **The baselines were not re-recorded.** A failed screenshot ends its test at that point (no soft assertions, `maxDiffPixels: 0`), which is why the skipped-comparison run above exists: without it the later steps of five tests per engine were never executed |
| Differences this change adds on top of that shared drift (a **lower bound**: a failed screenshot ends its test, so later screenshots in the same test, such as `crm-patrons` after `crm-pipelines`, were never compared) | (1) `crm-conversations`: 3,952 px Chromium, 3,696 px WebKit, 3,714 px Firefox. This is the draft-scaffolding notice and disabled Send (UX-02), intended, needs owner visual acceptance ◆. (2) Firefox tablet dark `crm-people`: 6,306 px against 76 px on the clean commit, explained and left alone (UX-37 ◆) |
| Sweep, transitions, probes | Sections 3.1 and 3.2. The 248-screen sweep ran before the last three small edits (the composer notice, Capture contrast and heading, the first-load debounce); a targeted 30-screen Chromium sweep after the first two found 0 axe violations. The composer notice was changed again after that sweep; its accessibility check is the `health()` run (includes axe) that passed on `crm-conversations` on all three engines in the skipped-comparison runs above, after the change. WebKit and Firefox were not re-swept |
| After the UX-38 phantom-state fix and the MCP coverage change (7 Dec, final tree) | Typecheck clean. Full suite **273 of 273 files, 2,538 of 2,538 tests passed** (adds the MCP coverage journey and attachment-text tests). CRM UX lab with screenshot comparison skipped: **6 of 6 workflow tests passed on all 18 projects** (Chromium, Firefox and WebKit × compact, tablet and desktop × light and dark). Transitions and phantom probes: section 3.1. Screenshot comparison, the guide walker and the screen sweep were not rerun for this change. |
| Client-side title check | Every nav item reached by client navigation (not only full page loads) sets a distinct title |
| Keyboard open of a person (T04) | On the People grid, Tab to a row's "Open {name}" button and Enter opens the profile panel; focus stays on the button (UX-35) |

## 4. Issue register

Severity: **Critical** can cause a wrong or irreversible action; **High** blocks or seriously misleads a task; **Medium** causes hesitation, rework or exclusion; **Low** is polish. "Verified" names the check that confirms the correction. Human confirmation: none obtained for any item.

### 4.1 Corrected in this change (needs owner visual acceptance before any deploy where marked ◆)

| ID | Module / persona | Reproduction | Expected | Actual (before) | Severity | Correction | Verification |
|---|---|---|---|---|---|---|---|
| UX-01 | CRM Conversations / comms | Type a reply to person A, open person B in the list | Composer belongs to the open thread | A's text stayed under B's header with Send enabled; old header and messages stayed for 100–300 ms under the new URL | **Critical** (wrong-recipient risk) | Reply text is parked per conversation and reset during render; stale responses ignored; thread shown only if its id matches the route | Probe state-leak check passes on Chromium and WebKit, desktop and phone; throttled re-check passes. No unit test exists for the component: **gap** |
| UX-02 ◆ | CRM Conversations / comms | Insert an AI/template draft | A draft that is ready to send | Draft carried `[fact:…]` markers, "To be confirmed by staff before sending:" and `[Staff guidance noted: …]`, and Send was enabled | **High** | `findDraftScaffolding` flags the markers; Send is disabled with a status note until staff remove them | `tests/crm-draft-scaffolding.test.ts` (3 passing, includes the composer's real output). The composer changed visually, so the `crm-conversations` UX-lab baseline differs; **it was not re-recorded** (section 3.3). A second yellow "To be confirmed" box that duplicated the notice was removed after it pushed Save and Send under the phone bottom bar (axe `target-size`, WebKit compact) |
| UX-03 | CRM People, Organisations, Activities, Pipeline, Applications / all CRM | Open any of these cold | A loading state | "Database not installed yet" with a live **Install** button while boards were still loading. Install could create duplicate databases | **High** | Views wait for the boards to settle; install refuses until they have | Probe ghost scan includes "not installed": 0 hits on all final runs |
| UX-04 | Workspace and CRM / all | First paint of Pages, Inbox, People, Users | Loading, then content | False empty states: "No pages yet", "Nothing here", "No people recorded yet", "No invitation codes issued yet" | Medium | `{ready}` hook variants plus skeletons; invitations card hidden until users load | Probe ghosts 0 (unthrottled); sweep |
| UX-05 | App switch Workspace↔CRM↔Admin / all | Switch app for the first time | Old screen stays until the new one is ready | 300 ms blank then spinner (React holds a Suspense fallback for ≥300 ms when a not-yet-rendered `lazy` suspends) | Medium | `preloadable()` shells warmed on hover/focus/idle; switcher waits for the chunk | Cold Workspace→CRM: blank 304→0 ms, spinner 333→0 ms |
| UX-06 | Admin Center / admin | Change section | Heading stays | Heading vanished on every section change, replaced by a bare spinner | Medium | `SectionLoading` keeps title and description (8 sections) | Probe: flips gone; axe clean |
| UX-07 | Workspace Home, CRM Home, Admin Users / all, phone | Open on a phone | Content does not jump | Layout shift 0.144 (Admin Users), 0.127 (CRM Home), 0.25 once (Workspace Home); metric tiles grew 20 px on load | Medium | Metric tiles reserve height; below-the-fold blocks stay `invisible` until content has arrived | Phone shifts >0.05: 0 on the final run |
| UX-08 | All Workspace and Admin routes / all, assistive tech | Open the tab list or history | A distinct title per screen (WCAG 2.4.2) | 49 routes were titled just "Workspace" | Medium | `useDocumentTitle` on routes, pages, boards, databases, Admin sections and the guide | 64 distinct titles across 248 screens; none left as the bare "Workspace" (full page loads only; client-side navigation is checked separately in section 3.3) |
| UX-09 | Admin Users / admin | Set up a person with programme access but no finance | A route to the capability controls | Dead end: the user inspector said nothing about where CRM capabilities are granted | Medium | Pointer to CRM → Settings → Access | Rendered check; not human-tested |
| UX-10 | Quick capture, Admin AI / all | axe on `/capture`, `/admin/ai` | No violations | 2.58:1 secondary text on `/capture`; unnamed icon button (copy connector address) on `/admin/ai` | Medium | Darker text with dark-mode pair; button named | Final sweep: 0 axe violations |
| UX-11 | Admin Overview, phone / keyboard | Tab through `/admin` at 390 px | Scrollable table reachable by keyboard | Audit-event table was a scrollable region with no keyboard access (WCAG 2.1.1) | Medium | `role="region"`, label and `tabIndex=0` (the app's existing pattern) | Sweep with real phone width: violation gone |
| UX-12 | Quick capture / screen reader | Open `/capture` | A page heading | No `<h1>` | Low | Title is a real `<h1>`, visually identical | Final sweep (`/capture`) |
| UX-13 | Admin Users, Audit / admin | Open either section | Request starts at once | A 120–150 ms search debounce also delayed the *first* load, adding that long to every visit | Low | First load immediate; debounce kept for later filter changes | Admin skeleton wait 151–182 ms → at most 33 ms (Chromium desktop and phone, last-code run). WebKit not re-run |
| UX-14 | CRM People, Organisations / screen-reader and voice-control users | Tab to any row's button | Name says which person | Every row's button was named just "Open" (29 identical names) | Medium | `aria-label="Open {name}"` (still starts with the visible word, WCAG 2.5.3) | DOM check on the final build: names read "Open Nandini Menon", "Open Zoya Farooqui"…; keyboard Tab+Enter opens the profile |
| UX-37 ◆ | CRM People toolbar / Firefox, tablet width | Open People at 820 px in Firefox | Search, group, sort and Columns on one row, as in the 4 Dec baseline | Not a defect, a side-effect. **Measured:** the same nine sort options on both trees, but the menu is 171 px wide now (its widest option, "Membership status (A–Z)") against 120 px on the production commit; the row then needs 705 px in a 700 px container and **Columns (6) wraps to a second line**. **Likely cause, not proven:** the old grid painted before its fields were known and Firefox kept the width it first measured, while the new loading gate paints it once, with all options | Low | None. The wrap is the toolbar's designed behaviour (`flex-wrap`). If the one-line look is wanted, cap the menu's width (the cost is clipping a long selected option); that is a design choice for the owner | Probe on both trees (widths and options above); the cause was not isolated by experiment |
| UX-38 | CRM Organisations, People, Money / all (owner's production recording) | Open Organisations, switch tabs back and forth, open Money | Loading, then the saved view with resolved relations | Relation cells read "missing database"; an implicit "Table" view with every column drew before saved views arrived; a board briefly swapped for a database page; filtered views said "No organisations yet" while records existed; Money totals popped in and pushed the tabs down | High | Relation picker waits for boards, links and its target rows (scoped reads, no whole-table scans); saved views come from an account-keyed cached query with a ready flag; CRM grid shows a skeleton until views are known; Database page waits for views; filtered-empty copy says the view hides N records; Money reserves its header and sections while loading | Targeted probe 0 ghosts at 1×/4× CPU; transitions 0 over budget and 0 ghosts on Chromium and WebKit desktop and phone; throttled 0 ghosts (see 3.1) |

### 4.2 Open: needs an owner or design decision (nothing changed)

| ID | Module / persona | Observation | Severity | Suggested direction |
|---|---|---|---|---|
| UX-20 | Phone, all / field staff (T16, T17) | The normal **Offline · N pending / Syncing / Synced** indicator is mounted only inside the navigation drawer; the phone header shows only the "held" warning. A note captured offline saved correctly but nothing on screen said it was stored on the device only | **High** for field use | Show a compact status chip in the phone header whenever state is not "Synced" |
| UX-21 | CRM Money / finance (T08, T09) | "Payment links & review" shows reference, `booking · bk_…` and amount, **no payer name**. Answering "a patron says they paid ₹2,500" needs a second trip to Bookings to translate the id | **High** for finance | Show payer and programme name beside the id |
| UX-22 | CRM Money, Bookings / finance, events | Programme slugs (`tribal-habitat-workshop`, `common-roots`) appear where names belong; raw booking ids sit under every booker | Medium | Show names; keep ids as a secondary, copyable detail |
| UX-23 | CRM Bookings / events | A row can read State "Awaiting payment" and Payment "Paid" (e.g. one 2-seat booking). **Not verified** whether this is real reconciliation lag or demo seeding | Medium | Confirm with real data; if real, show a combined plain-language state |
| UX-24 | CRM Conversations / comms | The composer's **Draft with AI** button fills a deterministic template while the AI provider is off. The label overstates what happens | Medium | "Suggest reply" or "Draft from facts" |
| UX-25 | Workspace, CRM, Website / all | "Inbox" names three different things (Workspace Inbox board, CRM conversations, Website inbox) | Medium | Distinct names, or one shared Inbox |
| UX-26 | Admin, CRM / non-technical admins | Jargon: "Endpoint backfill", "Add endpoint", "Retire", "Read-only projection", "canonical Person record", "13 of 13 enabled", "N CRM caps", "Isolated currency", "changeset", "D1 database migrations" | Medium | Plain-language labels, with the technical term in a tooltip |
| UX-27 | CRM Payments review / finance | "Mark resolved" versus "Dismiss" is ambiguous and the cards show no payer name. **Not re-verified** on the rendered UI this session | Medium | Verify, then rename or explain |
| UX-28 | CRM People / all | Saved-view tabs clip at the right edge ("Volunteer re…"); on a phone each card shows the email twice; the empty Role and Works-at cells read as missing data; Endpoint backfill sits in the main toolbar | Low | Overflow menu; one email line; "—" for empty cells |
| UX-29 | CRM Bookings / events | Two booking surfaces (native and Rebirth-managed) with no stated source of truth on `/crm/bookings` | Medium | One sentence saying which system is authoritative |
| UX-30 | Phone bottom bar / all | "Mood boards" wraps to two lines among seven items | Low | Shorter label |
| UX-31 | Workspace `/` / screen reader | Home has no `<h1>`: the page title is an editable field | Low | Heading semantics for the title when not being edited |
| UX-32 | Icon-only buttons / low vision | `IconButton` defaults to `text-neutral-400` (2.58:1 on white). Axe does not flag it; WCAG 1.4.11 (3:1) may apply to meaningful icons. **Not verified** | Low | Check each use; raise the default |
| UX-33 | Phone targets / all | Indicative only: Grant, Revoke, Mark as read, Open in app and several inline buttons are under the app's own 44 px target on a phone. Axe `target-size` reports no violation | Low | Raise the touch size of the listed controls |
| UX-34 | App switch on emulated WebKit phone / all | First cold entry into CRM shows 72 ms blank, a 132 ms skeleton and one flip (Chromium: none). Real iOS Safari untested | Low | Investigate on a real iPhone before relying on it |
| UX-35 | CRM People grid / keyboard and screen-reader users | Enter on a row's button opens the profile in a docked panel, but focus stays on the button and the panel is not a landmark or announced. Reaching it means Tabbing past every remaining row (WCAG 2.4.3, 4.1.3) | Medium | Move focus to the panel heading (or give it a labelled region) and return focus on close |
| UX-36 | CRM People grid / keyboard users | 75 Tab presses from page top to the first row (sidebar, toolbar, then a sort button and a resize handle per column) | Low | One tab stop per header (arrow keys for resize), or a "skip to rows" link |

### 4.3 Risks, not defects

| ID | Risk | Note |
|---|---|---|
| R-01 | No Content-Security-Policy on the live origin | Defence in depth. Needs a report-only trial before enforcing |
| R-02 | 22 other places read the whole `tasks` table (`db.tasks.toArray()`), and `useCrmDatabases`/`CrmGrid` still do one | Slower on a large workspace; the demo has ~100 rows |
| R-03 | Draft-scaffolding block is client-side only | A scripted client could still send scaffolding. A server-side fence on send is the durable fix |
| R-05 | `liveCache` (presentation cache keyed by account, cleared on account/session/access-epoch change) has **no automated test** of that clearing | Add a hook-level test before relying on it for restricted spaces |
| R-04 | The new warm-up preloads CRM and Admin chunks for every signed-in user when idle | Skipped on Save-Data and 2G; cost is two extra script downloads |

## 5. Persona and journey coverage

"Exercised" means an expert/agent walked the rendered screen on isolated synthetic data (demo user `pia`, an owner). It is not a participant session.

| Persona | Protocol task | What was done | Result |
|---|---|---|---|
| New team member | T01 | Opened My Work and CRM Home | CRM Home answers "what should I do today": 16 items grouped by need, with names and due text. Workspace My Work empty in the demo |
| Communications | T02, T03 | Website inbox, CRM Inbox, thread; reply isolation | Website desk gives owners, ages and one-click assign; **UX-01, UX-02, UX-24, UX-25** |
| Programme | T04–T06 | People list; opened a person by keyboard and by pointer; Applications list | Profile shows overview, payment status, endpoints and consent, affiliations and timeline tabs; opening works by keyboard (**UX-35, UX-36**). Recording participation and deciding an application were **not exercised** |
| Events and bookings | T07 | Bookings | Status and free seats answered correctly by booker name; **UX-22, UX-23, UX-29** |
| Finance | T08, T09 | Money, desktop and phone | Totals clear; **UX-21, UX-22** block "did we receive it and who is it" |
| Administrator | T10, T11 | Users list, Create-user dialog (not submitted) | Dialog is clear about finance exclusion; **UX-09, UX-26**. Password reset not executed |
| Restricted user | T12 | Not run (needs a second login) | **NOT RUN** |
| AI user | T13, T14 | `/ai` read | Page says no chat subscription is needed and the provider is off; no proposals to act on. **Not exercised** |
| Phone, one-handed | T15 | CRM Home, Inbox, Money at 390 px | Usable; no overflow; **UX-20, UX-28, UX-30** |
| Field capture | T16, T17 | Saved a note online and offline on a phone, then reconnected | Both saved; the offline page loaded from the service worker; the offline note reached the server after reconnect (checked through the search API); nothing on screen said where it was stored (**UX-20**). Photo capture not exercised |
| CRM-unfamiliar | T18 | Not run (needs a person who has not seen the product) | **NOT RUN** |
| Assistive technology | T19 | axe only | **NOT RUN with a human screen reader** |

## 6. Moderated human test plan

`docs/testing/USABILITY-PROTOCOL.md`: objectives, ten participant groups, synthetic-data safety rules, scripts, neutral tasks T01–T19 with success criteria, SEQ, confidence, full SUS text and scoring, thresholds, fixture sheet, analysis and CSV layout. **All results: NOT RUN.**

## 7. Deferred and not run

- Physical iPhone and Android devices; real iOS Safari (WebKit here is emulated)
- Human screen-reader sessions (VoiceOver, TalkBack, NVDA, JAWS) and native 400% zoom
- All human usability sessions, SEQ and SUS
- Firefox beyond the CRM UX lab: the route-transition probe and the 248-screen sweep were run on Chromium (and the probe on emulated WebKit), not Firefox
- Restricted-user, second-account, password-reset and AI-proposal journeys (T11–T14, T12)
- `--crm-p5a` and `--crm-p5b` standalone UX-lab modes (covered inside `--crm-p6` per PROGRESS.md)
- Full `certify:*` orchestrators

## 8. Readiness

**Ready for a supervised pilot with a small named group of staff; not ready to claim broad, unsupervised onboarding.**

Reasons it can proceed: the serious wrong-recipient and false-"not installed" defects are fixed; transitions are within budget on desktop and phone; the sweep is clean on axe, overflow and console at all three sizes; production is owner-only and unchanged.

Before widening it: (1) collect real human evidence with the protocol, including a screen-reader participant and a real phone; (2) decide UX-20 and UX-21, which affect field staff and finance directly; (3) accept the visual changes marked ◆ (UX-02, UX-37), then re-record the CRM UX-lab baselines, which are stale against the production commit itself, only after that acceptance; (4) trial a report-only CSP.
