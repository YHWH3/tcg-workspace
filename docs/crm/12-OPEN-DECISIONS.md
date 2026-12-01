# Open owner decisions

Prioritised by what they block. Each has my recommendation; none is assumed. Policy values (prices, capacities, durations) must come from you, not from historical sources.

## Closed on 24 November 2026

| ID | Decision | Closed by | Outcome |
|---|---|---|---|
| O-01 | When to activate Workspace permissions (Track A) relative to the CRM | A-19 (Paul, 24 Nov 2026) | Pilot directly with real data; Track A is not a precondition. Restricted data stays server-only behind CRM capabilities. Until Track A is active, every signed-in account can read every synced record. |
| O-02 | Who will use the CRM, and does the seven-account cap fit | A-20 (Paul, 24 Nov 2026) | No fixed list. Accounts by sign-up and invite within the seven-account cap (guests included). People set their own names. One super admin: Paul, the workspace owner, who manages accounts, names and roles in the tool. |
| O-03 | Email mailbox for contact@thecommonground.living | A-22 (Paul, 24 Nov 2026) | Zoho Mail: option (d) below. |
| O-08 | Programme leads and capability holders | A-21 (Paul, 24 Nov 2026) | Nothing pre-assigned. The owner (and admins he authorises) grants and revokes every CRM capability from a CRM settings screen. New accounts start with none; the owner holds all; every grant and revoke is audited. |
| O-19 | Protect the owner account (C-06) | A-23 (Paul, 24 Nov 2026) | Option (a): ordinary admins cannot demote, disable or remove the owner; last-owner protection kept; enforced server-side. Built in S0. |
| — | S0 baseline comparison | A-24 (Paul, 24 Nov 2026) | Tolerate only the three documented failures with unchanged signatures and passing isolated reruns; anything else blocks. See SI-01. |
| — | CRM grants on account disable | A-25 (Paul, 24 Nov 2026) | Revoked with audit records on disable; not restored on re-enable. |

O-03 options as evaluated, with the owner's answer added:

| Option | Mailbox host | Status |
|---|---|---|
| (a) | Google Workspace / Gmail API (mail also visible in Gmail) | Not applicable |
| (b) | Microsoft 365 / Graph | Not applicable |
| (c) | Cloudflare Email Routing inbound plus a sending provider (CRM becomes the only mail client for that address) | Not applicable while Zoho hosts the MX records |
| **(d)** | **Zoho Mail** (added 24 Nov 2026; not in the original list) | **Chosen.** Adapter: Zoho Mail REST API first, IMAP/SMTP fallback; see `09` section 1.7. Provider facts [needs verification]. |

## Needed before S0 starts vs production activation (`CR-06`)

**No open owner decision blocks S0 implementation.**

- **Before local S0 implementation starts (Checkpoint 1):** independent ChatGPT review and freeze of [`contracts/crm-s0-v2.md`](contracts/crm-s0-v2.md), plus Paul's approval of [`S0-PLAN.md`](S0-PLAN.md) and authorisation to begin Stage 1/2 implementation. Local Miniflare/Playwright fixtures bootstrap a single active `owner` automatically (`worker/auth.ts:316`).
- **Before Stage 3 (Frontend UI edits) completes:** capture Workspace UX screenshot baselines (`npm run qa:ux -- --record`).
- **Before staging / production activation (G4–G6; does NOT block local S0 development):** read-only owner check on an owner-exported copy of production (`S0-PLAN.md` section 5.2), installed pack/People inventory, and SI-01 stabilisation (`11-ROADMAP.md` section 5).

## Unresolved stability issues

| ID | Issue | Status | Required by |
|---|---|---|---|
| SI-01 | Three Workspace tests fail under the full parallel suite and pass alone (baseline in `00-README.md`): `phase4-events-d1` "Cron recovers durable events after interruption and a failed sweep, then dedupes subsequent sweeps" (`beforeEach` timeout creating Miniflare); `phase8-commitments-d1` "keeps private action metadata out while retaining available decisions" (`read ECONNRESET`); `phase8-form-operations-d1` "fences disablement and session revocation during a read" (test timeout). | **Open.** Tolerated for S0 acceptance only under A-24, for exactly these three tests and signatures (other observations are separate items, never added here). Not skipped, not removed, not given longer timeouts to hide them. Owner: Neon, reviewed by ChatGPT. | Investigated and stabilised **before production release** (A-24; `11` section 5). |
| SI-02 | **Not covered by A-24.** One full run on `crm/p5-payments` (1 Dec 2026, 14:35–15:17 IST, 2,495 s against 1,624 s for the next run) timed out two tests in `phase8-form-operations-d1` at the 30 s test timeout, inside the test body: "returns operational counts, safe failures and current first-stage records, permissions false" (the file's first test, which creates the first fixture) and "uses a form-keyed journal index for the real operational query". | **Open, observed once, not reproduced.** Investigation (P5A review closure): alone, each test takes 0.6–0.9 s (3 runs); under four concurrent copies of the file, twice, all 120 executions pass and the slowest takes 2.4 s; the following full run passed 2,379/2,379. A 30 s stall is therefore not proportional slowness but a hang (most likely a stalled local Workerd/D1 RPC while a fixture starts, the class of SI-01's `ECONNRESET`); no capture exists to confirm it. No P5A code is on these paths. A recurrence in any acceptance run blocks it (A-24 allows only SI-01's three). Not skipped, no timeout raised. | Same as SI-01: investigate with a fixture-startup trace before production release. |

## Needed before first real use

| ID | Decision | Options | My recommendation | Blocks |
|---|---|---|---|---|
| O-17 | Retention, export, erasure; privacy notice wording for CRM processing | Retention periods for messages, screening, ledger; who handles requests | Short retention for screening (until an edition completes plus a review period you set); ledger kept per accounting advice; get legal review of the notice. With permissions off (A-19), the notice should not promise staff-level restriction of ordinary relationship records. | Real data |
| O-20 | Zoho account details for the adapter | Zoho data centre of the account (it decides the API host), plan, whether API access and IMAP/SMTP access are enabled for contact@, whether sent mail must also appear in Zoho's Sent folder | Tell me the data centre and plan; I verify the API against Zoho's current documentation before S5 | S5 real |
| O-21 | Inbound email latency | Use the existing 15-minute cron (`wrangler.jsonc:49`) for Zoho polling, or add a dedicated, more frequent cron | Start with the existing cron; decide after measuring with the simulated adapter | S5 |

## Needed before Rebirth integration activation (P5A, 1 Dec 2026)

| ID | Decision | Options | My recommendation | Blocks |
|---|---|---|---|---|
| O-22 | Activate Rebirth → Workspace sync, and who holds `crm.finance.read` for Rebirth money | Stay off; test environment shadow only; live shadow with owner-only finance access; full activation | Test shadow first, then live with finance limited to the owner until the §4 reconciliation in `docs/integrations/rebirth-bookings-runbook.md` matches | Production activation |
| O-23 | Retention of quarantined sync bodies (`crm_ext_quarantine.payload`: names, emails, amounts) and the append-only revision log | Keep until resolved plus N days; purge bodies on resolve and keep hashes; keep everything | Purge bodies 30 days after resolution, keep hashes and metadata (decide with O-17) | Real data |
| O-24 | May imported bookings create People records for unmatched leads? | Never (current); on a person's click from the review list; automatically | Keep "never automatically"; add a reviewed "create person from this booking" action in a later package if the team wants it | Workflow only |
| O-25 | Currency conversion policy for cross-currency reporting (P6) | No conversion (current); Razorpay's own INR conversion for online payments; bank-settled INR only; a dated reference rate | Bank-settled INR for realised figures once settlements are recorded; never display converted totals as revenue | P6 dashboards |

| O-26 | Money kept on a cancellation without refund (published policy: non-refundable) | Show it as held for the guest (current: negative owed); record an explicit forfeiture entry | Record forfeiture with a reviewed admin action, so statements and reports do not read as money owed back | Accurate statements for cancelled bookings |
| O-27 | Original Payment Page bookings: does a partial refund keep the place? (the capacity rule frees it on any refund) | Any refund frees the place (current); only a full refund frees it | Run detection query D9 first; change only if it finds rows, because a change can push places used above capacity | Hosted capacity accuracy |
| O-28 | Subscribe the Razorpay webhook to `refund.created` and `refund.failed` (today only `refund.processed`) | Keep processed only; add both | Add both after the correction is live: pending and failed refunds then show in the booking admin and pause collection for unexplained ones | Visibility of pending/failed refunds |
| O-29 | Deploy the refund correction and repair existing rows | Deploy before 20 Dec; deploy later and rely on the workaround | Deploy to the sandbox, run one Test Mode journey per scenario, run the read-only detection queries on both databases, then deploy live before 20 Dec; repairs only through the admin (append-only) | First reminder day, 20 Dec |
| O-30 | Website branch divergence: `codex/website-launch-fixes` (Patron receipt recovery, relay migration `0004_patron_receipt_recovery.sql`) is not on `main`, whose own `0004`–`0007` are booking migrations; the Workspace website-intake contract copy matches the launch-fixes branch, and `main` has since removed the `ws` form | Merge launch-fixes into `main` with its migration renumbered after `0008`/`0009`; retire it; keep both | Website owner decides. Until then the website-intake joint check is run against `codex/website-launch-fixes` (passes 6/6) and Rebirth checks against `main`-based branches | Website-intake verification on `main` (C-05) |

### Source defects found in the live booking system (reported, not changed in P5A)

| ID | Defect | Evidence | Impact | Recommendation |
|---|---|---|---|---|
| SD-01 | A processed refund adds a positive `refund` ledger row without cancelling the attendee or adjusting the charge, so a fully refunded booking stays `confirmed` with its full amount "owed" again. Related defects found in the same review: a whole-booking "cancel" or "credit" request changes nothing (no path ever sets a booking `cancelled`); the attendee on a request is not checked to belong to the booking; two requests for one attendee add two reversals; reminders and balance links already queued are sent unchanged; open balance links stay payable after a cancellation. | `node scripts/rebirth-sd01-repro.mjs` now uses only real paths (online hold, signed webhooks through the Worker, admin request and leader approval with CSRF, the schedule). On website `main` `9a9a490`: after a full refund owed is ₹7,500 (full and advance plans), status `confirmed`, place held, the advance plan's balance link still payable, guest emails "balance due 27 December" and "balance due today", overdue flag and team alert. On the correction branch: owed ₹0, booking and attendee cancelled, place freed, link closed, no email, no flag. | Live now (reminders run 20, 24 and 27 December). **Correction prepared, not deployed:** website branch `fix/rebirth-refund-integrity` (from `main`, no migration, 8 real-path tests that all fail on `main`, relay suite 75/75); read-only detection queries and a repair plan in website `docs/shared-ground/REFUND-INTEGRITY.md`. Until it is deployed, the no-code workaround stands: pair every approved refund with an approved "Cancel attendee, no refund" request. | Owner: review and deploy the correction to `tcg-booking-sandbox` then `tcg-booking-live` **before 20 December 2026**, after running the detection queries (O-26 to O-29). |
| SD-02 | Several state changes do not bump the sync outbox revision (hold expiry, payments on confirmed bookings, overdue flags, partial-payment exceptions, provider-failure release). | Code review of `store.js`, `flow.js`, `cron.js`; covered by the website test `workspace-sync.test.mjs`. | Without mitigation Workspace would miss balance payments and expiries. | Mitigated in the sender without touching the payment engine: drift pass in `sync.js` (P-26). |

## Needed before bookings

| ID | Decision | Options | My recommendation | Blocks |
|---|---|---|---|---|
| O-05 | Booking policy per programme and edition | Capacity, hold length, confirm before or after payment, group size limit, price options | Hold length and confirm-before-payment as programme settings with edition overrides | S6 |
| O-06 | Cancellation, refund, transfer, waitlist rules; accommodation options; screening questions | Your current practice | Write them as edition facts and settings; I can draft wording once you give the rules | S6 |
| O-13 | Dhaanyam and Parambu: are visits or stays bookable; how facilitator compensation is recorded | Bookable or relationship-only; payouts in CRM ledger (phase 2) or outside | Relationship-only first; payouts recorded in phase 2 if you want them tracked with consent and attribution | S6, S13 |
| O-15 | Space association criteria and what association grants | Your criteria | Store as programme facts so reviews are consistent | S2 configuration |
| O-16 | Volunteer and internship fees, durations, accommodation, equipment, safeguarding | Your current terms | Programme facts plus application stages | S2 configuration |

## Needed before money

| ID | Decision | Options | My recommendation | Blocks |
|---|---|---|---|---|
| O-09 | Refund approval threshold and dual control | Threshold amount per currency; who approves | Dual approval above a threshold you set; never self-approval | S7 |
| O-14 | Foreign currency and foreign contributors | Allowed, blocked, case by case | Blocked by default until a qualified adviser confirms the rule (C-03) | S7, S13 |
| O-11 | Payment provider for bookings and memberships | Reuse the Razorpay account used by Patrons; another provider; manual only | Manual recording first (S7); reuse Razorpay for phase 2 if its terms suit | S13 |
| O-10 | Receipts, quotes, invoices: wording, numbering, tax treatment | Your accountant's guidance | Payment confirmations only until advised | S13 |
| O-07 | Common Roots scheme | Contribution, validity, benefits, redemption rules, identifier format | All benefits off until written down; identifier configurable | S8 |

## Later

| ID | Decision | Options | My recommendation |
|---|---|---|---|
| O-04 | WhatsApp number strategy | Move the current number to the Cloud API; use a new number for the API; check current Meta coexistence options for using the app and API on one number | Decide with the team member who handles WhatsApp bookings today, after checking Meta's current rules; do not move the number without a plan for the team's existing chats |
| O-12 | Common Lab course enrolment | Website handles enrolment and the CRM records relationships; CRM handles enrolment | Website handles enrolment; CRM records interest and enrolment events |
| O-18 | Whether external AI clients may ever trigger side-effect actions through preview plus browser approval | Never; later with strict scope | Never for money or capability grants; maybe later for sends, with per-user opt-in |

## Small confirmations (still Proposed)

- Set the workspace time zone to `Asia/Kolkata` (current default is `UTC`, `shared/workspaceSettings.ts:5`).
- Keep email open and click tracking off (P-16).
- Name the CRM communication area "Conversations" (P-20).
