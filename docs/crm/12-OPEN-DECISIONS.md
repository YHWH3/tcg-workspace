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
| SI-01 | Three Workspace tests fail under the full parallel suite and pass alone (baseline in `00-README.md`): `phase4-events-d1` "Cron recovers durable events after interruption and a failed sweep, then dedupes subsequent sweeps" (`beforeEach` timeout creating Miniflare); `phase8-commitments-d1` "keeps private action metadata out while retaining available decisions" (`read ECONNRESET`); `phase8-form-operations-d1` "fences disablement and session revocation during a read" (test timeout). | **Mitigated in the serial certification harness.** Existing commit `f176247` serialised Vitest workers after simultaneous Workerd/D1 runtimes reset local RPC sockets. P6 passed the comprehensive run without retries, the named cases passed three targeted two-worker runs, and release verification passed all 93 tests across the five affected and adjacent files. No cases were skipped and no timeout was changed in this release. Root cause of the earlier parallel stalls remains unconfirmed. Retain the serial harness for release. | A-24; `11` section 5. Full parallel suite stability remains unproven. |
| SI-02 | **Not covered by A-24.** One full run on `crm/p5-payments` (1 Dec 2026, 14:35–15:17 IST, 2,495 s against 1,624 s for the next run) timed out two tests in `phase8-form-operations-d1` at the 30 s test timeout, inside the test body: "returns operational counts, safe failures and current first-stage records, permissions false" (the file's first test, which creates the first fixture) and "uses a form-keyed journal index for the real operational query". | **Open, observed once, not reproduced.** Investigation (P5A review closure): alone, each test takes 0.6–0.9 s (3 runs); under four concurrent copies of the file, twice, all 120 executions pass and the slowest takes 2.4 s; the following full run passed 2,379/2,379. A 30 s stall is therefore not proportional slowness but a hang (most likely a stalled local Workerd/D1 RPC while a fixture starts, the class of SI-01's `ECONNRESET`); no capture exists to confirm it. No P5A code is on these paths. P6 passed the full suite and three targeted two-worker reruns of both named cases and their permission variant. A recurrence in acceptance still blocks it (A-24 allows only SI-01's three). | Same as SI-01: investigate with a fixture-startup trace before production release. |

## Needed before first real use

| ID | Decision | Options | My recommendation | Blocks |
|---|---|---|---|---|
| O-17 | Retention, export, erasure and privacy notice wording | Purpose-based retention and reviewed requests | **Operational policy approved by A-32.** First review inactive relationships at 24 months and sensitive screening at programme conclusion plus 90 days. Keep required records, holds, active disputes and outstanding obligations. CRM Home states the current Workspace permissions. Use the existing owner-led process in `10` §10. | Professional guidance still applies to record-specific legal periods and erasure decisions. |
| O-20 | Zoho account details for the adapter | Zoho data centre of the account (it decides the API host), plan, whether API access and IMAP/SMTP access are enabled for contact@, whether sent mail must also appear in Zoho's Sent folder | Tell me the data centre and plan; I verify the API against Zoho's current documentation before S5 | S5 real |
| O-21 | Inbound email latency | Use the existing 15-minute cron (`wrangler.jsonc:49`) for Zoho polling, or add a dedicated, more frequent cron | Start with the existing cron; decide after measuring with the simulated adapter | S5 |

## Needed before Rebirth integration activation (P5A, 1 Dec 2026)

| ID | Decision | Options | My recommendation | Blocks |
|---|---|---|---|---|
| O-22 | Activate Rebirth → Workspace sync and choose who holds finance access | Off, isolated shadow, then a separately authorised live shadow | **Approved sequence (A-30/A-31):** run isolated reconciliation and improve the sender cadence before activation. Candidate `df2a410` continues `0332818` with a separate bounded trigger and preserves the payment rotation. Live receiving stays off until the corrected hosted sample and Workspace cutover requirements pass. The [Rebirth runbook](../integrations/rebirth-bookings-runbook.md) records queue, CPU and replay evidence. Finance visibility for a live pilot stays with the current authorised owner unless pilot access is separately granted. | Production sync |
| O-23 | Retention of quarantined Rebirth sync bodies and the append-only revision log | Purge sensitive content after resolution | **Approved by A-32.** Remove the body and free-text resolution after 30 days. Keep the received/reviewed/purged timestamps, review attribution, reason, revision and hash. Review oldest open cases first and escalate after seven days. Retention of the remaining audit evidence follows O-17. | Closed as policy. Live operation follows the Rebirth rollout gate. |
| O-24 | May imported bookings create People records for unmatched leads? | Never (current); on a person's click from the review list; automatically | Keep "never automatically"; add a reviewed "create person from this booking" action in a later package if the team wants it | Workflow only |
| O-25 | Currency conversion policy for cross-currency reporting (P6) | Original currency, provider conversion, bank-settled INR, dated reference rate | **Decided (A-30):** report original currencies separately. Report actual recorded settlement evidence independently. Preserve the existing Rebirth international participation-fee arrangements. | Closed for P6 |

| O-26 | Retained funds when an authorised cancellation leaves money with Rebirth | Reviewed retained-funds or forfeiture action | **Policy approved (A-30):** require documented terms, authorisation, audit trace and distinct reporting. Preserve refunds, credits and outstanding amounts as distinct states. Never apply this automatically to overdue or unresolved payments. Rebirth owns the action. The action is implemented in the separate Rebirth candidate and passed the local cross-repository check. | Production source release and acceptance |
| O-27 | ~~Original Payment Page bookings: does a partial refund keep the place?~~ **Resolved by the Rebirth release (`a388245`):** no refund, partial or full, releases a legacy place; a leader records an attendance disposition (`booking_legacy_dispositions`) that frees it independently of money (CORRECTIVE-RELEASE T12, Round 2 D10). Workspace follows it (contract §4; cross-repository test). The preflight found zero legacy rows in live | — | — | — |
| O-28 | Subscribe the Rebirth live Razorpay webhook to refund.created and refund.failed | Both subscriptions | **Closed by the owner-recorded release on 2 Dec 2026.** The earlier preflight omission is historical. Include a signed pending/failed-refund check in the isolated shadow reconciliation. | Shadow evidence |
| O-29 | Deploy the refund correction and repair existing rows if needed | Release correction and reconcile any legacy history | **Closed by the owner-recorded release, 2 Dec 2026 at 15:16 IST.** Website PR #27 merged at a388245. The owner records 0008–0010 applied. The preflight had no historical captures, processed refunds or legacy rows needing repair. Migration 0010 keeps ambiguous history in review. | Closed |
| O-30 | Website-intake release branch divergence | Port compatible changes, preserve the branch, or retire after parity | **Delegated under A-30.** Temporarily retain codex/website-launch-fixes at 38ef9e3 as the intake verification target. It contains Patron capture and durable receipt corrections absent from main, whose booking migration already owns 0004 and whose live site retired the ws form. Bringing those fixes into a current website candidate requires an additive relay migration, preserving the main form inventory and verifying booking and Patron coexistence before the branch can retire. `codex/patron-p6-test-isolation` `273f5ce` contains the narrowly scoped outbound redirect and webhook attribution correction on top of the retained branch. | Joint website-intake check against website main |
| O-31 | May the unified AI read imported Rebirth bookings? | None, counts only, or gated report | **Approved (A-30):** gated aggregate reports for mapped Events, money for finance holders, counts-only Person summaries, and existing human-approved draft proposals. Follow the mirrored integration contract §5. No provider activation is implied. | Closed as policy |

### Source defects found in the live booking system (reported, not changed in P5A)

| ID | Defect | Evidence | Impact | Recommendation |
|---|---|---|---|---|
| SD-01 | A processed refund added a positive `refund` ledger row without cancelling the attendee or adjusting the charge, so a fully refunded booking stayed `confirmed` and owed the refund again; whole-booking cancel/credit did nothing; queued reminders and open balance links survived a cancellation. | `scripts/rebirth-sd01-repro.mjs` (real paths). **P5A-R rerun against website `main` `a388245`:** full and advance plans after an approved full refund with intent "cancel": owed ₹0, booking and attendee `cancelled`, places used 1 → 0, no open balance link, no overdue flag, no guest email (only the team alert). | **Corrected in source** (released `a388245`; deployment reported by the owner on 2 Dec 2026 15:16 IST, not verified from Workspace). | Owner: record the deployed version and migration list (runbook §1) and close; O-28 remains for pending/failed refund visibility. |
| SD-02 | Several state changes did not bump the sync outbox revision (hold expiry, payments on confirmed bookings, overdue flags, partial-payment exceptions, provider-failure release). | Code review; website `workspace-sync.test.mjs`. **P5A-R:** `a388245` advances the revision directly on captured payments and their recovery workflow. Other paths still rely on drift. | Drift remains the backstop. P6 candidate `20e7f29` reduces sync work and gives the sender seven slots per 71 one-minute ticks. Hosted CPU headroom remains a release gate. | Keep the drift pass. Measure drift latency in the sandbox shadow (runbook §3.5). |
| WF-01 | Historical full-payment mail-outage test flake during 50 recovered captures. Old random rotation took 362–400 simulated minutes against a 380-minute assertion, with failures in repeat runs. | Rebirth candidate `9daa908` uses six deterministic orderings. The observed full-plan range was 362–395 minutes against a documented 420-minute bound and the advance case drained at minute 638. | Stable in repeated candidate runs and the 135-test relay suite. | Keep the deterministic evidence with the candidate release. |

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
| O-14 | Foreign currency and foreign contributors | Preserve current restrictions for native payments | **Decided for CRM-native activation (A-30):** INR only. Hold international or unknown-residency provider captures for review without ledger effect. Rebirth international participation fees keep their existing terms. Policy expansion needs separate qualified advice and approval. | Closed for present scope |
| O-11 | Provider and merchant account for native bookings and memberships | Existing Razorpay merchant preferred, subject to Test Mode isolation | **Approved investigation (A-30):** verify CRM-native, Rebirth, and Patron separation on the existing account before choosing the live merchant. Document event routing, key separation, refund recovery, and provider/ledger effects. Preserve current sign-in preferences. | Merchant/Test Mode evidence before live activation |
| O-10 | Receipts, quotes, invoices and tax treatment | Operational confirmations only pending accountant guidance | **Decided for present scope (A-30):** operational confirmations. Statutory wording, numbering and tax/GST treatment remain pending accounting advice. | Statutory documents |
| O-32 | Activate CRM-native provider payments | Simulated development, then isolated Razorpay Test Mode, then separately authorised live | **Test-first sequence approved (A-30).** Verify shared merchant isolation and partial collection safeguards. Use the provider tests and evidence checklist in the native-payments runbook. Live transport remains off pending sandbox evidence, owner acceptance and a separate activation. | Live native payments |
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
