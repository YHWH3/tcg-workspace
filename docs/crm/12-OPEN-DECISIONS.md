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
| O-22 | Activate Rebirth → Workspace sync, and who holds `crm.finance.read` for Rebirth money | Stay off; test environment shadow only; live shadow with owner-only finance access; full activation | Test shadow first, then live with finance limited to the owner until the §4 reconciliation in `docs/integrations/rebirth-bookings-runbook.md` matches. **P5B:** stays disabled; the slow cadence is recorded as a separate website-owned performance improvement (not changed by CRM work). **P5A-R:** also record the deployed trigger and accept the released cadence (one revision per Workspace slot: 65 minutes under `* * * * *`, 130 under `*/2`; backfill of N rows ≈ N slots, about 2.5 or 5 days for the current event) or ask the website owner for a reviewed rotation change; blockers in runbook §7a | Production activation |
| O-23 | Retention of quarantined sync bodies (`crm_ext_quarantine.payload`: names, emails, amounts) and the append-only revision log | Keep until resolved plus N days; purge bodies on resolve and keep hashes; keep everything | Purge bodies 30 days after resolution, keep hashes and metadata (decide with O-17) | Real data |
| O-24 | May imported bookings create People records for unmatched leads? | Never (current); on a person's click from the review list; automatically | Keep "never automatically"; add a reviewed "create person from this booking" action in a later package if the team wants it | Workflow only |
| O-25 | Currency conversion policy for cross-currency reporting (P6) | No conversion (current); Razorpay's own INR conversion for online payments; bank-settled INR only; a dated reference rate | Bank-settled INR for realised figures once settlements are recorded; never display converted totals as revenue | P6 dashboards |

| O-26 | Money kept on a cancellation without refund (published policy: non-refundable) | Show it as held for the guest (current: negative owed); record an explicit forfeiture entry | Record forfeiture with a reviewed admin action, so statements and reports do not read as money owed back | Accurate statements for cancelled bookings |
| O-27 | ~~Original Payment Page bookings: does a partial refund keep the place?~~ **Resolved by the Rebirth release (`a388245`):** no refund, partial or full, releases a legacy place; a leader records an attendance disposition (`booking_legacy_dispositions`) that frees it independently of money (CORRECTIVE-RELEASE T12, Round 2 D10). Workspace follows it (contract §4; cross-repository test). The preflight found zero legacy rows in live | — | — | — |
| O-28 | Subscribe the Razorpay webhook to `refund.created` and `refund.failed` (the 2 Dec preflight found only `refund.processed`) | Keep processed only; add both | Add both: the released code handles them (pending refunds pause collection, failed ones flag). **Still open**: listed as a release requirement in `FINAL-RELEASE-PREFLIGHT.md`; P5A-R cannot see the live webhook. Blocks reliance on "collection paused" for pending refunds | Visibility of pending/failed refunds; Rebirth sync activation |
| O-29 | Deploy the refund correction and repair existing rows | Deploy before 20 Dec; deploy later and rely on the workaround | **Corrected in source and reported deployed** (website `main` `a388245`, booking Worker deployed 2 Dec 2026 15:16 IST per the owner; not verified from Workspace). The preflight snapshot had zero captures, processed refunds or legacy rows, so no historical repair was due; `0010` flags any ambiguous history as `refund_history_review`. Close once the owner records the deployed version and migration list (runbook §1) | Owner confirmation only |
| O-30 | Website branch divergence: `codex/website-launch-fixes` (Patron receipt recovery, relay migration `0004_patron_receipt_recovery.sql`) is not on `main`, whose own `0004`–`0007` are booking migrations; the Workspace website-intake contract copy matches the launch-fixes branch, and `main` has since removed the `ws` form | Merge launch-fixes into `main` with its migration renumbered after `0008`/`0009`; retire it; keep both | Website owner decides. Until then the website-intake joint check is run against `codex/website-launch-fixes` (passes 6/6) and Rebirth checks against `main`-based branches | Website-intake verification on `main` (C-05) |
| O-31 | May the unified AI read imported Rebirth bookings? (contract §5 keeps them out of AI context) | Never (current); counts-only summaries; permission-checked report read with finance at the final boundary | Permission-checked read tools only (P5A-R §6: report and person-profile summary), finance figures only for `crm.finance.read`, no provider calls during local certification, no writes. **P5B:** the native payments read service (`readNativePayments`) is the only path a future AI read may use; no tool added | AI booking summaries (P6) |

### Source defects found in the live booking system (reported, not changed in P5A)

| ID | Defect | Evidence | Impact | Recommendation |
|---|---|---|---|---|
| SD-01 | A processed refund added a positive `refund` ledger row without cancelling the attendee or adjusting the charge, so a fully refunded booking stayed `confirmed` and owed the refund again; whole-booking cancel/credit did nothing; queued reminders and open balance links survived a cancellation. | `scripts/rebirth-sd01-repro.mjs` (real paths). **P5A-R rerun against website `main` `a388245`:** full and advance plans after an approved full refund with intent "cancel": owed ₹0, booking and attendee `cancelled`, places used 1 → 0, no open balance link, no overdue flag, no guest email (only the team alert). | **Corrected in source** (released `a388245`; deployment reported by the owner on 2 Dec 2026 15:16 IST, not verified from Workspace). | Owner: record the deployed version and migration list (runbook §1) and close; O-28 remains for pending/failed refund visibility. |
| SD-02 | Several state changes did not bump the sync outbox revision (hold expiry, payments on confirmed bookings, overdue flags, partial-payment exceptions, provider-failure release). | Code review; website `workspace-sync.test.mjs`. **P5A-R:** on `a388245` a captured payment and its recovery workflow now advance the revision directly (the test was changed from "drift pass bumps" to "queues a new revision"); other paths still rely on the drift pass. | Partly resolved at the source; the drift pass remains the backstop (one slot per 65 minutes, up to 10 rows). | Keep the drift pass. Measure drift latency in the sandbox shadow (runbook §3.5). |
| WF-01 | Website test reliability (not a production defect): `booking-round2.test.mjs` "D6: recovered full payments and notices drain at full capacity during an intermittent mail outage" failed in 5 of 9 runs of website `main` `a388245` code (P5A-R, 2 Dec 2026; the full suite passed 126/126 on two of its three runs, including the docs-only review branch). With a raised deadline the full-plan drain took 362–400 simulated minutes against its 380-minute assertion (6 runs); the advance plan stayed within its limit (638–655 of 720). The variation follows random booking identifiers in the rotation. | `node --test test/booking-round2.test.mjs` six times alone: 4 failures, 2 passes; probe copy with the deadline raised (deleted afterwards). | Release evidence that cites a single green run overstates this check; actual recovery is about 6.5 simulated hours for 50 captures with a mail outage. | Website owner: widen the deadline with a measured margin, or make the fixture order deterministic, in a separate reviewed change. Workspace did not change it. |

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
| O-14 | Foreign currency and foreign contributors | Allowed, blocked, case by case | Blocked by default until a qualified adviser confirms the rule (C-03). **P5B development default (not a decision):** non-INR links refused; captures that are international or lack the provider's residency flag are held for review with no ledger effect | S7, S13 |
| O-11 | Payment provider for bookings and memberships | Reuse the Razorpay account used by Patrons; another provider; manual only | Manual recording first (S7); reuse Razorpay for phase 2 if its terms suit. **P5B development default (not a decision):** Razorpay Payment Links candidate adapter built and tested against a stub; simulated provider by default; no account chosen, reused or activated. A dedicated account is recommended: evidence without the CRM `cpl_` marker is ignored, so a shared account works but needs its webhook routed to both systems | S13 activation (O-32) |
| O-10 | Receipts, quotes, invoices: wording, numbering, tax treatment | Your accountant's guidance | Payment confirmations only until advised. **P5B development default:** operational confirmations only; no invoice, statutory receipt or numbering | S13 |
| O-32 | Activate native provider payments (P5B) | Stay simulated; Razorpay test account; live | Decide O-10, O-11, O-14 first; then a Razorpay **test** account: set `CRM_PAYMENT_TRANSPORT=razorpay-test`, credential and webhook secret bindings, subscribe `payment_link.*`, `payment.captured`, `refund.created`, `refund.processed`, `refund.failed`; re-read the India Payment Links create/fetch pages (fetched as `/docs/us/`) and confirm the unverified items in `crm-p5b-v1` §3 (create response `order_id`, 4xx wording, `payment.captured` shape, rate limits) against the test account; **accept or reject** that Person-record payment projections lag provider events until the next human money command; decide partial collection per account. Steps in `docs/integrations/native-payments-runbook.md` | Real native payments |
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
