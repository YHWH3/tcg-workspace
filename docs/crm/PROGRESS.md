# TCG CRM — Engineering Progress Checkpoint

This file is the live engineering checkpoint for the TCG CRM project. The canonical decision ledger remains [`01-DECISIONS.md`](01-DECISIONS.md) (decisions are not duplicated here).

## Production update — 12 December 2026

Main and `codex/crm-forms-reliability` published executable `de1397f` at 100% on Workspace Worker `3781c178-aa30-43bc-911e-c93e57248dc4`. See [current integration evidence](../integrations/coverage.md) and [recovery instructions](../releases/production-operational-runbook.md). No changes to live website Workers, provider credentials, membership grants or financial authority.

- `4bac15d` added Workspace Forms, Admin live counts, merchant evidence safeguards and 0065, mailbox recovery, conversation triage, booking and screening fixes, grouped creation and Rebirth follow-ups. `6b30a47` rejects public HTTP before OAuth initialization following the 11 December Worker exceptions. `eb7df29` and `d44cc8a` restored Quick Capture dismissal, drafts and contrast. `829f5b3` stabilised booking selection and measured the visible dialog.
- Local integrated tests passed 412/412 across 62 files, Worker runtime 7/7, field mode 5/5, release self-tests 14/14 and preflight 18/18. Type check and build passed. The first integrated test process was interrupted before reporting. The rerun included two 1,000-submission fixtures. Recovery copy restored 129 ordinary tables, 42 triggers and the derived search index. Repair changed one observation and zero on replay. Production matched the rehearsed result.
- Browser checks included nine Forms layout/engine combinations and six booking deep links. Initial checks exposed an unstyled test profile, a missing dummy payment, Firefox profile isolation, Escape dismissal, dark contrast and a WebKit request interrupted on page exit. Retests used isolated local browsers, paired fixtures and a settled page before navigation. The 42-screen sweep and final 12 Forms/Capture screens had no automated findings. Physical devices and native screen-reader testing remain outstanding.
- Signed-in production verification saw 11 active and one archived submission, all 11 reports returned, Money rendered and live CRM reads succeeded. Owner test session signed out. No individual stakeholder sign-in performed. API access without a session returned 401 for Forms, CRM status and MCP. Scheduled mail succeeded at 02:45 IST. No new hosted model invocation.

- The first deployment (`829f5b3`) reached 100% before a booking-only follow-up. The last-seat test intermittently received stale instead of capacity exceeded despite one winner. `de1397f` routes projection conflicts through the authenticated hold recovery check, rechecks linked records and asserts exactly one unreleased allocation. Four consecutive runs passed, followed by 37 command, booking and simulated native payment tests. `2912427` stabilised the mobile sheet and placed asynchronous payment controls after booking actions. Six booking navigation checks passed. No schema, provider or mail changes in the follow-up.

- The navigation run on the initial UI reported six Chromium phone shifts and three WebKit redraws across 130 transitions. The follow-up recorded 30 Chromium phone and 65 WebKit phone/desktop transitions with zero over budget, including reply isolation. These are separate runs. The final signed-in production smoke repeated the Forms, Money, reports and protected API checks successfully. Protected local evidence resides in `.artifacts/production-readiness/forms-release-20261212.c8f117/`.

## Historical snapshot before this release

| Item | Value |
|---|---|
| **Principal engineering agent** | Claude Code (Opus 5.5) from P5A, continuing Neon's work (T3 Code; revised A-26) |
| **PM & independent review** | ChatGPT |
| **Owner & approver** | Paul |
| **Repository & active branch** | `YHWH3/tcg-workspace`, branch `crm/p5-payments` (branched from `crm/p4-operations` @ `3aa8b8da4036e25602978e55ae53b5d4cde11306`; P4 certified code `e7b7173`). Website candidates `codex/rebirth-p6-readiness` and `codex/patron-p6-test-isolation` in `YHWH3/the-common-ground` (see P6 below) |
| **Workspace baseline commit** | `38c388ac1787b0ff14e8e26d7abd1bf8c6bd0444` (`codex/workspace-database-platform`) |
| **Reviewed documentation baseline** | `8aa6f5300426029dc1db87e979fb871313190973` (`crm/foundation`, Checkpoint 1 accepted) |
| **Active contract version** | [`contracts/crm-s0-v2.md`](contracts/crm-s0-v2.md) + [`crm-p1-v1`](contracts/crm-p1-v1.md) + [`crm-p2-v1`](contracts/crm-p2-v1.md) + [`crm-p3-v1`](contracts/crm-p3-v1.md) + [`crm-p4-v1`](contracts/crm-p4-v1.md) + [`crm-p5a-v1`](contracts/crm-p5a-v1.md) (P5A Rebirth integration; cross-repository contract [`../integrations/rebirth-bookings.md`](../integrations/rebirth-bookings.md)) |
| **Current stage** | **TCG Admin Center (`/admin`), Immediate Owner Access & Centralised Administration LIVE in production (4 December 2026, `workspace` version `2fc64745-9931-44a4-84e7-b937adbb30c6`, migration `0063`).** Owner password reset verified live in fresh browser session & stored in macOS Keychain + private `chmod 600` handover; 14-section **TCG Admin Center** deployed and verified across Desktop (`1440×900`) and Mobile (`390×844`) with zero errors/overflow; separate secret-free End-User Guide published at `docs/guides/tcg-workspace-crm-user-guide.md`; all 778 Workspace/CRM records, Rebirth sync, Website relay, Zoho Mail India read-only sync, Live Mode Razorpay observation webhook, and Unified AI/MCP (`102` tools, `AI_PROVIDER=none`, `Claude` grant preserved) remain verified healthy. Canara Bank reconciliation, `CRM_PAYMENT_TRANSPORT`, and Patron checkout remain intentionally deferred/disabled. |
| **P4 Implementation status** | **Complete (`850c6b1`..`e7b7173` on `crm/p4-operations`) and LIVE in production** as part of `workspace` version `90805818-0332-4254-bb1a-29903a547bd3`. (Historical local details retained below.) |
| **P4 Certification status** | **PASSED (`e7b7173a379376e8a771b29b47d55707a2eba68c`, fingerprint `b5362a38c50edb8d0e0077a1d242f87565aa9050cd658572f7ac24b233b4ced2`):** `node scripts/verify-p4-operations.mjs --serial` passed **15/15** gates in `.artifacts/p4-certification/report.json` (`sourceUnchanged: true`). |
| **P5A / P5A-R status** | **LIVE, 100% RECONCILED & CANONICALLY MAPPED in production (4 Dec 2026):** `tcg-booking-live` version `fb56132a-b83d-43e7-a5da-9c7253aad288` (`65d3d99`, scoped migrations `0011`–`0012`) syncing automatically on `1-59/2 * * * *` to `workspace` (`90805818-0332-4254-bb1a-29903a547bd3`). All 7/7 baseline bookings, 27/27 attendees, and 2/2 INR captures reconciled; `rebirth-2026-27` mapped to canonical Event `ev_rebirth_2026_27` (`"Rebirth 2026–27"`, `50`/`2`/`48`); both confirmed genuine participants linked to canonical People with verified endpoints. |
| **P5B status** | **Infrastructure live in production schema (`0053`), native live payment creation intentionally DISABLED (`CRM_PAYMENT_TRANSPORT` unset)** pending separate owner activation under O-32. Accepted three-flow Razorpay Test Mode rehearsal (`4bcb894`) preserved intact. |
| **Website, Patron, Zoho & Merchant Evidence status** | **ALL LIVE in production (4 Dec 2026):** Website signed intake live (`tcg-form-relay` `703ba52b-8416-4f9c-acd9-c66a13e182b8`, `verify-live-20261204-01` archived, 8/8 pre-cutover enquiries recovered); Zoho Mail India read-only sync live & `Connected` (`ch_da5b81983dc349c283f4`, `79` messages / `67` threads, 100% Sent + Inbox to Oct 2026, `OAUTH_KV` token cache, automatic `*/15 * * * *` cron); Live Mode Razorpay observation-only webhook (`POST /api/crm/merchant-webhooks/live`, atomic `0062`, 18 events enabled) + 7-report CSV supplement + `crm_merchant_evidence_summary` live; Unified AI / MCP verified live (`102` tools, `AI_PROVIDER=none`). |

---

## CRM and Admin Center redesign release — 4 December 2026

- **Scope:** Workspace-style CRM and Admin Center in The Common Ground theme (paper/ink light, near-black dark, no blue; theme follows the device), operational Home with automated notifications kept out of awaiting-reply counts, shared-inbox Conversations, sentence-case labels. No migrations; code-only deploy.
- **Source:** `crm/redesign` @ `7f9ca37` (pushed to origin). Production version `bf205313-efa4-4dbe-96c3-a9346617f113` replaces `2fc64745-9931-44a4-84e7-b937adbb30c6` (rollback target). D1 Time Travel bookmark before deploy: `0000019f-00000000-00005137-3581c238cfbbfd9c1c25cdeab666d2e9`.
- **Deploy:** ephemeral `dist/workspace/wrangler.prod.json` with exactly the 11 live plain vars read from `2fc64745`, deleted after deploy. Secrets unchanged (4 names verified bound). `CRM_PAYMENT_TRANSPORT`, `CRM_MERCHANT_EVIDENCE_KEYS` stay unset; Zoho stays read-only; AI provider stays `none`.
- **Also fixed in this release:** `/me`, login and profile replies no longer echo the user's verified email (Phase 10 invariant; regressed in `06c0fad`, live in `2fc64745`). Compact record panel and endpoint backfill dialog re-enter the CRM scope (16px close target fixed). Sidebar Search label-in-name (WCAG 2.5.3).
- **Checks run:** full `npm test` once (266 files: 262 passed, 4 failed; the 4 were fixed and re-run individually with related files: 36/36 passed; the full suite was not re-run end-to-end). `npm run typecheck`. UX lab `--crm`, `--crm-p4`, `--crm-p6`: baselines re-recorded deliberately (previous sets kept as `*.pre-redesign`), then comparison passes 18/18 projects each (Chromium, Firefox, WebKit × compact/tablet/desktop × light/dark, axe WCAG A/AA). `npm run demo:crm -- --check` passed. `npm run build`, `npm run release:preflight` 17/17. Live: 401 for unauthenticated `/api/crm/status`, `/api/me`; assets and theme CSS served.
- **NOT RUN:** `--crm-p5a` and `--crm-p5b` standalone modes (covered within `--crm-p6`), physical iOS/Android devices, real iOS Safari (emulated WebKit only), human screen-reader and 400% zoom checks, full `certify:*` orchestrators. Owner-only rollout is unchanged.

## Production activation & ecosystem synchronisation — 3 December 2026

Under owner-approved revised A-33 (`docs/crm/01-DECISIONS.md`), production activation completed in controlled stages while preserving all existing Workspace data, live Rebirth booking/payment processing, Razorpay sign-in/live settings, and native payment isolation:

- **A-33 UI fixes & revised decision (`0bef237`):** Added polite post-load completion announcement in `src/apps/crm/reports/ReportsView.tsx`, fixed `Review note` input clipping (`min-w-[12rem]`) in `src/apps/crm/bookings/BookingsView.tsx`, and recorded revised A-33 in `docs/crm/01-DECISIONS.md` (keeping human assistive-technology confirmation and unavailable physical-device H01–H08 cases explicitly `NOT RUN` / deferred for broader rollout).
- **Stage 1 CRM pilot cutover (`workspace` version `49f15311-c21c-458e-ae9d-1b753e19b015`):** Fresh pre-cutover export of `workspace-db` (`workspace-pre-cutover.sql`, SHA-256 `8d3ee3b2…`, Time Travel bookmark `00000122-00000000-00005136-c18c3003b5898e2d9883beac557e0e75`, `active_sessions = 0`), local SQLite record-hash rehearsal across `0004–0056` and `0057–0060` (`integrity_check = ok`, SHA-256 match `true`), remote migrations `0004–0056`, and narrowly corrected `2013d9a` + A-33 pilot deploy. Verified live: `users = 1`, `records = 219`, `migrations = 56`, `shares = 0`, `crm_ledger_entries = 0`, `access_state.enabled = 0`, OAuth discovery HTTP 200, `/api/crm/status` HTTP 401 unauthenticated.
- **Stage 2/3 Ecosystem & Live Merchant Visibility (`workspace` version `9778e013-73ff-47f7-8075-a1807e61809b`):** Applied migrations `0057–0060` to production `workspace-db` (`migrations = 60`, 219 records preserved) and deployed `0bef237` with `CRM_ENABLED=true`, `EXT_BOOKINGS_ENABLED=true`, `WEBSITE_INGEST_ENABLED=true`, `WEBSITE_PATRON_PAYMENT_ENVIRONMENT=live`, `CRM_MERCHANT_EVIDENCE_MODE=live`, `CRM_MERCHANT_EVIDENCE_FROM=2026-11-26`, `AI_PROVIDER=none`, `CRM_PAYMENT_TRANSPORT` **unset** (native live payment creation OFF), and `CRM_MERCHANT_EVIDENCE_KEYS` **unset** (Basic Live Mode key refusal preserved).
- **Rebirth production sync (`tcg-booking-live` version `fb56132a-b83d-43e7-a5da-9c7253aad288`, `65d3d99`):** Captured pre-cutover `tcg-bookings-live` export (`rebirth-pre-cutover.sql`, SHA-256 `c4932286…`, bookmark `00000183-00000028-00005136-696c88a8dd18b748f0ccdf9cf84c6079`), verified live baseline (7 bookings: 2 confirmed / 2 places, 5 expired / 25 places; 27 attendees; 0 refunds; 0 hosted; 7 unsent outbox revisions), rehearsed and applied scoped migrations `0011` and `0012`, provisioned dedicated live sync bearer token (`EXT_BOOKINGS_REBIRTH_LIVE_TOKEN` / `WORKSPACE_SYNC_TOKEN`), preserved custom domain `bookings.thecommonground.living` and `* * * * *` payment cron, and activated `1-59/2 * * * *` Workspace sync cron. Confirmed live deliveries arriving cleanly into `workspace-db` (`crm_ext_sources.last_outcome = 'applied'`, 0 failures, 0 quarantine, 0 `crm_ledger_entries`) as the 7-booking backlog drains naturally on the 2-minute schedule.
- **Website form relay & Patron D1 (`tcg-form-relay` version `703ba52b-8416-4f9c-acd9-c66a13e182b8`, `65d3d99`):** Provisioned `tcg-patrons` D1 (`38c51a79-f180-4d46-8bab-04b26e1744ba`, scoped migrations `0001`, `0002`, `0003`, `0013`), provisioned shared HMAC secret (`WEBSITE_INGEST_SECRET` / `FORWARD_SECRET`) and `FORWARD_URL`, configured owner-sponsored `website_ingest_grant` in `workspace-db` (`space-core`), and activated `FORWARD_ENABLED=1` with `* * * * *` delivery sweep cron (`GATHERING_CHECKOUT=off`). Verified live CORS preflight (HTTP 204) and HMAC auth gate (HTTP 401 unsigned).
- **Read-only Live Mode Razorpay merchant visibility:** Verified full-history Live Mode dashboard on `acc_U5IAPwIw2cJdKE` (Date Range cleared: 3 total live payments since account inception — 2 captured INR 3,750.00 on 2–3 Dec, 1 timed-out INR 3,750.00 on 30 Nov; 0 refunds; 0 settlements; 0 disputes; standard merchant dashboard has no Partner OAuth app management; tab restored cleanly to Test Mode). Loaded strictly PII-stripped normalized baseline into production `workspace-db`: `crm_merchant_evidence = 3`, `crm_merchant_payment_page_associations = 1` (3 blank-ID rows preserved unresolved), `crm_merchant_payment_links = 10`, `crm_ledger_entries = 0`.
- **Post-deployment verification & Section 4 handover (4 December 2026, `workspace` version `d9e97b6e-22d1-4bbe-b228-1c623d565279`):**
  - **100% Rebirth reconciliation:** All **7/7** bookings (`2` confirmed / `2` places, `5` expired / `25` places), **27/27** attendees, original-currency agreed totals (`INR 55,000.00`, `JPY 604,750`, `USD 270.00`), and **2/2** INR captures (`INR 7,500.00`, fees `283.20`, tax `43.20`, base `7,500.00`) reconciled 1:1 between `tcg-bookings-live` and `workspace-db` (`crm_ext_*`) in 32.0 minutes on natural `1-59/2 * * * *` cron (`0` failures, `0` retries, `0` quarantine, `0` `crm_ledger_entries`, `0` inferred People links). Both live captures match live Razorpay merchant evidence 1:1 (`pay_U7bwqcAht4a429`, `pay_U72U0Q9tXVKbF7`); the single failed live payment (`pay_U6Og36kHzWOFOu`) stays unmatched against Rebirth and matches its exact Payment Page (`page_matches = 1`).
  - **End-to-end Website relay verification:** `GET /health` returned HTTP 200; live signed submission `verify-live-20261204-01` + exact-ID replay confirmed `tcg-patrons.relay_deliveries = delivered` (attempts=1), `relay_emails = accepted` (attempts=1), `workspace-db.website_ingest = 1` row, and `board-website-inbox` record `web_f316064fcf074ef3` with zero duplicates and all 219 pre-existing Workspace records preserved (`242` total rows). Patron admin restrictions verified (`405`, `GATHERING_CHECKOUT=off`, zero financial transactions).
  - **Razorpay Partner OAuth investigation & upgraded CSV export workflow:** Confirmed via live dashboard inspection and official Razorpay documentation that Partner OAuth `read_only` requires Razorpay Partner Program approval and is unavailable on standard merchant accounts; payment-capable Basic Live API keys remain refused by design. Shipped and verified (**6/6 Vitest files, 27/27 tests**, `release:preflight` **17/17 PASS**) owner-only 7-report protected CSV import (`POST /api/crm/merchant-evidence/import` + collapsible accessible UI in Money → Razorpay evidence covering Payments, Refunds, Settlements, Settlement Recon, Disputes, Payment Pages, Payment Links with SQLite boolean coercion fix, server-side PII stripping, automatic coverage checkpoint recording, and zero ledger writes) plus owner-only consolidated financial summary (`GET /api/crm/read/merchant-evidence/summary` and MCP/Assistant tool `crm_merchant_evidence_summary`, strictly hidden/`403` for non-owners). Seeded all 6 verified live export stream checkpoints (`2026-11-26` → `2026-12-03 20:55 IST`) in `workspace-db`.
  - **Independent Zoho & Canara discovery:** Confirmed Zoho India (`mx.zoho.in`, `zb95723135.zmverify.zoho.in`) via public DNS and Canara Bank as active T+2 settlement bank (0 settlements cleared as of 3 Dec); confirmed no active authenticated browser sessions exist for Workspace, Zoho Mail, or Canara Bank — consolidated into one single owner login/export session.
  - **Observation-only Razorpay merchant webhook receiver & Canara Bank reconciliation preview (4 December 2026, `workspace` version `956b24aa-6fa9-4dce-91a8-e6e2afc6472b`, migration `0061`):** Added dedicated observation-only receiver `POST /api/crm/merchant-webhooks/:mode` (`worker/crm/merchantWebhooks.ts`, `migrations/0061_crm_merchant_webhooks.sql`) requiring only a dedicated HMAC-SHA256 webhook signing secret (never a Basic Live API key; completely separate from Rebirth webhooks and `CRM_PAYMENT_TRANSPORT`). Supports dual-secret rotation, pinned `account_id` (`acc_U5IAPwIw2cJdKE`) and environment isolation, durable `X-Razorpay-Event-Id` deduplication, monotonic out-of-order recovery across all 5 event families (`payment.*`, `refund.*`, `settlement.processed`, `payment.dispute.*`, `payment_link.*`), strict PII stripping, zero `crm_ledger_entries` writes, and explicit `webhookStatus` + coverage limitations surfaced in UI and MCP (`crm_merchant_evidence_summary`). Also added owner-only stateless read-only Canara Bank statement reconciliation preview (`shared/crm/bankReconciliation.ts`, `POST /api/crm/read/bank-reconciliation/preview`) matching Canara Bank credits against observed Razorpay settlements by exact UTR and amount without inferring bank cash or posting ledger entries. Verified: 6/6 Vitest files (24/24 tests), 14/14 release selftests, and 17/17 `release:preflight` (61 immutable migration hashes). Staged Workspace and Zoho Mail India sign-in tabs in Aside Browser (discovered existing Zoho India browser session is a separate non-mail Zoho account redirecting to `/createMailAccount`, so owner account switch is needed for `contact@thecommonground.living`).
  - **Atomic merchant webhook fix & live Razorpay activation (4 December 2026, `workspace` version `8f2bf0e6-9789-477e-8506-1ba9258aad4e`, migration `0062`):** Resolved the two-transaction split in `worker/crm/merchantWebhooks.ts` via additive migration `0062_crm_merchant_webhook_atomicity.sql` (`body_hash`, `attempt_id`, `crm_merchant_webhook_conflicts`, `conflict_count`): event claim (`INSERT OR IGNORE`) and all observation/link/state writes now execute in ONE atomic D1 `db.batch()` transaction gated by `attempt_id`. Verified across injected mid-batch failure + retry recovery, concurrent duplicate races (`Promise.all`), conflicting payloads reusing `X-Razorpay-Event-Id`, and out-of-order stale-fee preservation (`6/6` Vitest files, `25/25` tests; `14/14` release selftests; `17/17` `release:preflight` with 62 immutable hashes). Provisioned dedicated signing secret `CRM_MERCHANT_WEBHOOK_SECRET` silently, created and enabled the Live Mode observation-only webhook (`https://workspace.teqlume-platform-ui.workers.dev/api/crm/merchant-webhooks/live`, all 18 events, `04 Dec 2026 00:55:19 IST`) in Razorpay Dashboard while preserving the existing 14-event Rebirth webhook untouched, verified live HMAC enforcement (`401 invalid_signature`, `404` on `/test`), confirmed zero coverage gap between the 3 Dec 20:55 IST CSV baseline and activation (still 3 live payments, 0 refunds/settlements/disputes), recorded `enabled_since` (`applied_count = 0`, pending first genuine live event — no synthetic real-money transaction manufactured), and restored Razorpay Dashboard to Test Mode.
  - **Final operational completion, Zoho Mail India integration & Unified AI/MCP verification (4 December 2026, `workspace` version `90805818-0332-4254-bb1a-29903a547bd3`):**
    - **Owner access recovery:** Confirmed original AI-provisioned password for `commongroundadmin` (`d70a4cef-8474-4a36-a0f5-338cd4327c18`) was absent from Keychain and local files; captured pre-reset D1 Time Travel bookmark (`00000143-00000000-00005136-207d5afa606535e6914990baf56d2200`), performed owner-authorised PBKDF2-SHA256 password reset with `access_audit` entry `c7c380e6-cfd0-49a9-9eec-b2204554d917`, stored credential securely in macOS Keychain (`TCG Workspace Owner (commongroundadmin)`), preserved all 219 legacy records and `OAUTH_KV`, and signed into live Workspace/CRM via Aside Browser.
    - **Authenticated CRM walkthrough, TCG Operating Pack, Rebirth mapping & archival:** Installed the TCG Operating Pack (20 canonical databases), archived `verify-live-20261204-01` (`web_f316064fcf074ef3` + synthetic test person + legacy fallback `board-website-people`), created canonical Event `ev_rebirth_2026_27` (`"Rebirth 2026–27"`, capacity `50`, `common-culture`), mapped `rebirth-2026-27` via `ext_event.map` (`rev: 2`), created and linked canonical People records + verified `crm_endpoints` for both confirmed genuine Rebirth participants (`RG-GA4ASF6X`, `RG-UNKNTZGQ`) while keeping 3 synthetic go-live checks and 2 expired holds cleanly unlinked, and verified all 14 CRM routes and all 11 working reports + Rebirth event reports + Money → Razorpay evidence live with zero errors.
    - **Zoho Mail India read-only integration & historical website enquiry recovery (`O-20`/`O-21`/`G3`):** Verified live `contact@thecommonground.living` (`accountId 7658199000000002002`, `dc: in`, regular `ZOHO_ACCOUNT`) has native Zoho Mail REST API access on the existing plan (`0` extra paid services, MX untouched). Bound least-privilege read-only OAuth scopes (`ZohoMail.accounts.READ`, `ZohoMail.folders.READ`, `ZohoMail.messages.READ`) to Worker secret `CRM_ZOHO_MAIL_OAUTH`. Upgraded `worker/crm/adapters/zohoMail.ts` + `worker/crm/channels.ts` (gated by `CRM_ZOHO_MAIL_ENABLED`, `redirect: 'manual'` with 3xx rejection for Workers runtime compatibility, 50-minute `OAUTH_KV` access-token cache to avoid Zoho's token-refresh throttle, real `/content` HTML-to-text + `/header?raw=true` RFC 5322 threading, Inbox + Sent copy support, `seenExternalIds` subrequest skipping, bounded `backfillStart` pagination, and `readOnly` outbound refusal). Synced **79 messages** (`64` Inbox to 12 Oct 2026 + **100% of all `15` Sent messages** to 3 May 2025) across **67 threaded conversations** (`ch_da5b81983dc349c283f4` `Connected`, `last_error = null`, verified across 8+ hours of continuous automatic `*/15 * * * *` Cloudflare Cron execution through `10:15 IST`), and recovered **8/8 genuine pre-cutover website enquiries** (`forms@thecommonground.living`) into `board-website-inbox` with canonical People, verified endpoints, and linked CRM Conversations.
    - **Production Unified AI & MCP verification:** Completed live OAuth 2.1 + PKCE + Streamable-HTTP verification against `https://workspace.teqlume-platform-ui.workers.dev/mcp` (`102` tools active, `AI_PROVIDER=none`), confirming `HTTP 200 / isError=false` across `crm_home`, `crm_operational_summary`, `crm_find_people`, `crm_person_profile`, `crm_external_bookings_report`, `crm_merchant_evidence_summary`, `crm_conversations`, `website_digest`, and `website_query`; revoked temporary verification grant cleanly while preserving existing `Claude` grant (`wBDz6HEHd-3bQFBb`).
    - **Razorpay webhook & Canara Bank:** Live Mode observation-only webhook (`acc_U5IAPwIw2cJdKE`, 18 events enabled since `04 Dec 2026 00:55:19 IST`) confirmed armed (`applied_count = 0`, push-only from activation onward, pending first genuine live event — zero synthetic transactions); Canara Bank reconciliation remains intentionally deferred.
    - **Milestone closure & runbook (`docs/releases/production-operational-runbook.md`):** Reconciled final verification exit code 1 (invalid `--selftest` CLI flag passed to `scripts/release-preflight.mjs` + non-existent `tests/bank-reconciliation.test.ts` filename), reran exact affected checks (`node --test scripts/certification/release-preflight.test.mjs scripts/certification/release-rehearsal.test.mjs` 14/14 PASS, `npm run release:preflight` 17/17 PASS, exact 6-file Vitest suite PASS), verified Zoho automatic cron + 50-minute token refresh live through `10:45 IST` (`rev: 105`, `last_error: null`), made partial Zoho Inbox history (`64` recent messages back to 12 Oct 2026 vs `1,323+` unread/older mailbox items) and push-only Razorpay webhook caveats explicit, and transitioned TCG Workspace & CRM into normal internal operation.
- **Remaining optional / deferred items:** Observation of first genuine live Razorpay webhook event; optional deeper Inbox backfill beyond 12 Oct 2026 (Inbox history prior to 12 Oct 2026 is not synced); Canara Bank reconciliation (deferred by owner); human macOS Safari + VoiceOver confirmation and unavailable physical-device cases H01–H08 before broader non-owner rollout per revised A-33; separate future owner approvals for `CRM_PAYMENT_TRANSPORT` (O-32), Patron public checkout, and Zoho Mail write-scope outbound sending.

## Ecosystem integration coverage

Use the [integration coverage register](../integrations/coverage.md) for source authority, production status,
historical coverage, last verification, reconciliation, permissions and remaining gates. Merchant-wide
provider observations use a separate feature control, owner read route and original-currency evidence; the
existing CRM ledger, P6 release bundle and native payment-creation conditions are independent.

- Production read-back at 17:48 IST reconfirmed one existing Workspace owner, 219 records, zero active
  attachment records, zero public shares and migration ledger 0001–0003. The running version was
  `b5a721cc-f543-4252-ab4b-a4a73f8e108c`. The exact `2013d9a` pilot bundle and 0001–0056 migration
  scope were frozen separately and dry-run again. Its rollout is pending focused A-33 human acceptance.
- Website/Rebirth candidate `5753fdf` passed 143 relay tests and 10 CRM/Rebirth end-to-end checks.
  Pinned live Rebirth read-back found six queued revisions and no settlement references or verified bank
  transfers. The active website email relay has no D1 or Patron route. No source or production schema changed.
- Razorpay merchant reader `36d6c3d` authenticated with the protected Test Mode credential. The initial
  hosted check exposed unsupported redirect handling at the pinned Workers compatibility date. Manual
  refusal of redirects passed the dedicated test, after which the isolated Worker ingested all 15 sampled
  payments, three refunds and two settlements across 36 hosted calls, with zero provider-page errors and an
  empty dispute feed. The strongest observed CPU samples were p95 10 ms and peak 14 ms. Controlled scheduling
  and sample volumes do not establish natural queue delay or adequate headroom in the production Worker.
  Native payment creation and merchant visibility remain disabled in production.

## Integration follow-through — 3 December 2026

- The owner accepted `4bcb894` as the completed three-flow Razorpay Test Mode rehearsal. Existing P1–P6, browser and recovery evidence is retained.
- The refreshed protected Rebirth source reconciled seven bookings and revisions, seven replays, 27 attendee identities and two captures with original-currency, fee, tax and conversion controls. This was a protected-copy run. The production sender and receiver remain disabled.
- Merchant follow-through adds durable Payment Links and exact payment or refund to settlement associations, signed environment-bound Patron identities, independent merchant triggers and owner-only Money visibility. The existing MCP Operational Summary can show coverage and freshness without exposing unscoped financial identities. No ledger or bank entries are posted.
- A protected seven-day Live Mode payment export yielded three distinct INR payments. Two exact captures match Rebirth amount and currency; one failed payment remains unmatched against the Rebirth copy. Within the same dashboard interval, no refunds or settlements were reported. The Payment Links export contained ten metadata rows without payment IDs, and four Payment Page item rows yielded one exact payment match. No live merchant API credential was used and no rows were imported into production.
- The isolated Test Mode secondary reader dispatched six natural cron invocations. Ten-row pages used 6–12 ms CPU. The capped five-row version 7ca12fa0-dc78-4fa8-a51a-341f608b85ae used 3–5 ms in two settlement jobs and one controlled link replay on real cron. Across the original backlog the initial maximum wait was 9 minutes. Dispatch was under 0.6 seconds. D1 read-back recorded 12 transaction-to-settlement associations, nine links and one exact link-to-payment association. This evidence comes from a disposable Worker. Production volumes remain unverified.
- The protected Workspace export also passed a separate additive 0057–0059 SQLite integrity check. The upgrade preserved all 219 records, the owner, and the pre-existing share, ledger and integration table contents. The production Worker and routing were read back after the check. No production migration ran.
- The focused A-33 staging walkthrough was prepared against the original frozen pilot. Automated keyboard and visual checks on isolated staging (`2013d9a`, Worker `196042bd-0ba9-4989-83ff-455100d68192`) passed on 3 Dec across CRM Home (`CRM privacy and retention` keyboard reach/expand/focus ring), Reports (`Edition occupancy` → `Participation by programme`, `role="status"` loading indicator, narrow 390 px layout with zero overflow), Booking screening (`P6 Fictional participant` modal labels `"Screening participant"`, `"Fixture accessibility preference?"`, `"Review note"`, `"Screening decision"`, plus Escape focus return to `"Open"` once settled), and synthetic Approval/Execute/History-and-Undo (undone cleanly). Native Mac Safari + VoiceOver human confirmation remains the sole gate before the frozen `2013d9a` (`0001–0056`) production pilot cutover.
- Merchant visibility follow-through added bounded older unresolved Payment Link detail refresh (`GET /v1/payment_links/:id` in `worker/crm/merchantSources.ts`) and PII-stripping protected dashboard export ingestion with exact Payment Page attribution (`worker/crm/merchantExports.ts`, additive migration `0060_crm_merchant_payment_pages.sql`, `MerchantEvidencePanel.tsx`; 60 immutable migration hashes verified by `release:preflight` 17/17 and `release-rehearsal`/`release-preflight` selftests 14/14). Disposable D1 verification against the protected Live Mode 26 Nov–3 Dec CSV export imported 3 INR payments, 1 exact Payment Page-to-payment association, 3 unresolved blank-ID Payment Page rows preserved without synthesis, and 10 Payment Links with idempotent replay, zero PII retained and zero ledger writes (`merchant-live-baseline-20261203.HkxybI/payment-page-import-proof.json`). Production remains untouched (`workspace` version `b5a721cc-f543-4252-ab4b-a4a73f8e108c`), and migrations `0057–0060` remain strictly outside the frozen `0001–0056` pilot cutover.

## Razorpay three-flow Test Mode verification — 3 December 2026

The genuine hosted rehearsal recorded five captures on the same merchant, across CRM control and
two instalments, Patron edition issuance, and a Rebirth balance. Each ID appeared only in the
owning system. CRM recorded one processed provider refund after its sandbox callback recovered and
left the ledger unchanged. A controlled stale and repeated delivery preserved the processed state
and all receipts. A separate unpaid fixture recovered the real provider link by reference from an
injected lost-response checkpoint, with one provider link before and after. See the
[native-payments runbook](../integrations/native-payments-runbook.md#three-flow-test-mode-rehearsal-3-december-2026).
Live native payments and Live Mode merchant reads remain disabled. A-33 human accessibility remains
the separate CRM production pilot acceptance requirement.

## Limited internal production rollout — 3 December 2026

A-33 revises acceptance for the internal pilot. One essential native screen-reader and keyboard session is
required on available hardware. Record unavailable devices and unperformed H01–H08 cases as outstanding for
broader release. Use the [focused walkthrough](../releases/hardware-acceptance.md#limited-internal-crm-rollout-a-33).
Maintain the CRM notice and A-32 review and request procedures. The protected Workspace export contains one
internal account, no unused invites and no public shares. Limit pilot use to that account and the existing
permissions configuration. Keep new public collection and integrations off until their own conditions are met.

- A refreshed protected Workspace export at 16:54 IST reproduced the prior SHA-256 and the isolated migration
  and rollback passed again. Routing read-back confirmed the existing Workspace Worker version, the original
  D1, OAuth KV and LiveRoom identifiers, and no live cron or custom routes. Keep the running production version
  until the focused acceptance. The refreshed recovery point is a rehearsal input. Take a new point with live
  writers quiesced at cutover.
- A protected Rebirth export was reconciled locally against a separate protected Workspace copy using the actual
  `5baa08d` sender and `2013d9a` receiver. The six native bookings reconciled in INR, JPY and USD. All six replays
  deduplicated. Authoritative source rows, the financial ledger and Workspace native tables were preserved.
  There were no People links, quarantines or remote writes in the reconciliation.
- The owner supplied a Test Mode CSV. Read-only provider calls authenticated and matched prior Rebirth payment
  and refund evidence on the same merchant. The pair was bound only to the existing CRM and Patron sandboxes.
  A fresh staging smoke check passed after binding on version `9222e0d6-e5b3-4468-a355-65d18b74cc64`,
  with the same staged HTML, successful fixture sign-in and off-mode webhook response. Razorpay's dashboard
  session expired on webhook settings, so genuine CRM/Patron webhook delivery and the three-flow rehearsal
  remain open. Production native payments and the live Rebirth payment configuration stay outside the rehearsal.
- The production pilot package for `2013d9a` passed build, 17/17 preflight checks and an isolated Wrangler dry run
  with CRM enabled and optional providers, external intake and cron disabled. The limited cutover remains gated on
  the actual keyboard and screen-reader observations. No production schema or routing changes were made in this step.

## Progressive production release — 3 December 2026

A-32 records the approved O-17 privacy policy and O-23 quarantine retention. `80b3239` adds the CRM Home
notice based on the current Workspace permissions configuration, operational review defaults and bounded
quarantine housekeeping. Resolved Rebirth payloads and resolution free text become eligible for removal
after 30 days. Structured audit evidence is retained and open items are marked for escalation after seven
days. The review steps and legal-hold safeguards are in [CRM security](10-AI-MCP-SECURITY.md#10-privacy-and-retention)
and the [Rebirth runbook](../integrations/rebirth-bookings-runbook.md#9-quarantine-retention-and-escalation).
`2013d9a` adds accessible names to three restricted screening controls after the hosted axe check found an
unnamed participant picker. Both commits leave the comprehensive `65121d7` evidence intact.

| Scope | Verified state |
|---|---|
| CRM core | `2013d9a` is on the isolated staging origin, Worker `196042bd-0ba9-4989-83ff-455100d68192`. Hosted Chromium verified the privacy notice and A/B separation for canonical records and screening. Focused hosted axe and the three screening-control name assertions passed. Physical-device and human assistive-technology acceptance remains open under S0 §5.2. |
| Reporting | Staging returned all 11 reports. Hosted tests verified A/B finance and canonical-record gating. Reporting activates with CRM core. |
| Unified AI and MCP | Four real Codex CLI 0.172.0 sessions against isolated staging made genuine PKCE and dynamic registration connections. The 40 assertions passed across finance and non-finance read scopes, cross-space denial, revocation and the human-approval boundary. All fixture grants were revoked. The Worker modules are byte-identical on `80b3239` and `2013d9a`. No inference ran. The live legacy connector was left in place. |
| Rebirth production sync | `df2a410` completed 26 scheduled sync invocations and 53 payment invocations with no over-limit samples, five recovered captures and two completed refund jobs. `5baa08d` preserves the age of an unsent booking when a newer revision arrives. The final hosted ordering, CPU and replay checks passed. Both temporary triggers were removed. Live sync stays off pending Workspace cutover and protected live reconciliation. See the [Rebirth runbook](../integrations/rebirth-bookings-runbook.md#7a-p6-shadow-and-activation-checklist). |
| CRM-native payments | Transport remains off. CRM and Patron test bindings are isolated. Owner provisioning of the original Razorpay Test Mode pair is required for real partial collection, replay, payment identity and cross-flow isolation checks. Preserve `273f5ce` without merging the Patron candidate into the website release. |

- The latest protected production D1 export was taken at 14:25 IST, with the prior SHA-256 reproduced.
  Exact executable `2013d9a` applied 53 pending migrations to a disposable copy (`0003` to `0056`), retained
  all 219 legacy records and original field values, and restored the original backup. One owner and zero stored
  attachment bytes were verified. Search and date backfills stayed within eight binding calls. See exact-copy
  report `.artifacts/prod-copy-rehearsal/fd2671cd-984a-443d-8749-7de44cfa4ecb/report.json`. The hosted synthetic
  Time Travel and undo drill from 2 December is retained below.
- Targeted testing covers the 30-day cutoff, 25-row limit, open and other-source cases, scheduler, escalation
  and idempotent replay after purge. Typecheck, build, preflight (17/17, 56 migration hashes) and the production
  package dry run passed with CRM on and Rebirth intake, website intake, payments and hosted inference off.
  A read-only production ledger check still lists all 53 pending migrations. The six changed-surface browser
  checks passed on Chromium compact, Firefox tablet and WebKit desktop. An additional isolated compact Chromium
  check verified the notice with the proposed production setting of Workspace permissions off. Reports are under
  `.artifacts/ux-lab/2026-12-03T09-06-41.383Z/` and
  `.artifacts/ux-lab/2026-12-03T09-07-24.450Z/`. Earlier targeted failures are retained in `.artifacts/production-readiness/`.
- The protected MCP folder preserves the initial OAuth evidence and grant-list read-back failures alongside the
  four passing scenarios. A non-finance fixture did not create a proposal. The owner scenario verified proposal
  execution refusal before browser approval, and only the synthetic access grants were revoked.
- The [hardware acceptance packet](../releases/hardware-acceptance.md#consolidated-p6-staging-session) is ready.
  Exact stage results and device-session evidence template are under `.artifacts/production-readiness/hardware-p6-20261203/2013d9a/`.
  Hosted synthetic approval tests covered denial before approval, one applied change, replay, undo and
  cancellation. H01–H08 human observations remain unrecorded.
- Production cutover requires an ingress freeze and a fresh recovery point, preserving the current D1, OAuth KV
  and LiveRoom DO. Leave permission activation, public-form provider flows and optional hosted inference off at
  this cutover. Native payments and Rebirth receiving are separately gated.

## P6 development checkpoint — 2 December 2026

P6 continues `crm/p5-payments` from `537e326` with P5A-R `cdf037d` in ancestry.
Owner decisions are in A-30 and the existing decision register. Development and shadow
fixtures use fictional data. The released Rebirth Worker `a388245` remains authoritative.

- **S14 reports.** CRM Reports includes enquiry age, response time, follow-ups, occupancy,
  participation, renewals, volunteer and collaboration pipelines, ledger movements, outstanding
  obligations and payment exceptions. Select a figure to inspect its records. Reports show
  narrowed or partial coverage and use original currencies. Bank settlements require source
  evidence. Report reads recheck canonical anchors, session and finance authority.
- **Rebirth.** Home/My Work shows due coordination and gated paused-collection counts. The
  Person timeline derives read-only source milestones and links to the exact CRM booking
  view. Approved retained funds appear separately in the source report and remain unavailable
  when an older sender gives no current figure. Imports never create CRM ledger rows.
- **Unified AI.** Existing Assistant and MCP tools provide operational counts, native payment
  counts and permission-gated Rebirth aggregate reports. Person profiles include count-only
  summaries. A confirmed linked booking can ground a pre-arrival draft through the existing
  human approval and source-revalidation flow. Payment execution and message sending retain
  their existing human controls.
- **Recovery.** CRM schedules bounded oldest-ready payment recovery and shows oldest pending
  work. Renewal rules and current Person finance state rely on canonical operations records.
  In the simulated 51-event load, 19 recovery passes drained the queue with a peak of 28
  D1 calls. The new indexes are in `0054`. Migration `0055` adds retained-funds evidence.
- **Companion website.** `codex/rebirth-p6-readiness` includes `d1e2041` for migrations `0011` and
  `0012`, queue age, independently approved retained funds/releases and seven sync slots per 71
  one-minute ticks (maximum 11 minutes between sender slots). `9daa908` stabilises the outage
  fixture. `20e7f29` reduces snapshot, backfill and drift overhead and preserves retry ownership.
  The source and receiver contracts are byte-identical. Website intake remains certified against
  `codex/website-launch-fixes` `38ef9e3`. `codex/patron-p6-test-isolation` `273f5ce` is a separately
  preserved Patron candidate for authenticated redirects and shared-merchant attribution under O-30.

Run `npm run qa:ux -- --crm-p6` for the P5A/P5B/P6 browser workflows. Use
`REBIRTH_REPOSITORY_PATH=… WORKSPACE_INTAKE_REPOSITORY_PATH=… node scripts/verify-p4-operations.mjs --p6 --concurrency=3`
for the comprehensive run and recorded evidence under `.artifacts/p6-certification/`.
As part of that run the P6 visual references are recorded separately from the historical
Workspace and CRM references, then checked from fresh fixtures. These are generated references.

### P6 certification evidence

Comprehensive source `65121d77146b1d8aa1ffea7a69817fcf95da1c12` with fingerprint
`3b9fb8a11c0b3ef7fc90039e2f3815429eba671377562da0e30448393169f80c`. Product commit `f2122ce`
continues the existing CRM branch. Evidence is stored under `.artifacts/p6-certification/2026-12-02T14-37-04.697Z/`
and `.artifacts/p6-crm-core-resume/combined-certification.json`.

| Check | Result |
|---|---|
| Application | 2,452/2,452 tests across 259 files and 649 suites. Zero failures, skips or A-24 reruns. |
| Build and release rehearsal | Typecheck, Worker/client build, 55 fresh D1 migrations, 165/165 certification/access self-tests, 17 release-preflight checks, operating pack, local upgrade/rollback, and both Studio and Commons demos passed. |
| Browser checks | All 18 projects for each matrix. CRM P5A/P5B/P6 36/36, CRM P3/P4 36/36, CRM Core 108/108 and Workspace with CRM off 1,944/1,944. Zero failures, skips or flakes in the completed results. Includes automated accessibility, keyboard and responsive exercises. |
| Recovery of the browser run | The main invocation ended during CRM Core. The six completed Chromium projects were hash-verified and the twelve Firefox and WebKit projects were run independently on the same source. The original script did not write its closing consolidated report. The independent aggregate verified source, project coverage and the 108 outcomes. A separate audit found no reference-file modification timestamps on or after the first independent browser pass and hashed all 683 reference files. |
| Cross-repository | Rebirth 10/10 on `9daa908`, rerun 10/10 on `20e7f29`. The latest site relay suite passed 135/135. Website intake passed 6/6 on `38ef9e3`. Patron candidate relay passed 51/51. |
| Intermittent tests | The known SI-01/SI-02 cases passed in the comprehensive run and three further targeted two-worker runs covered all six matching tests (18/18 total). Original intermittent failures remain part of release history. The WF-01 site fixture now uses six deterministic orderings. |
| Native-payment delta | `1976077` fixes Razorpay requests rejected by Workerd before egress due to its unsupported redirect option. The adapter now refuses 3xx responses and reconciles an unknown result without following the destination. Typecheck/build, 33 targeted tests, two compact Chromium workflow checks, and an exact local Workerd rehearsal with an in-process provider stub passed. The comprehensive results above precede this backend-only delta. |

The [Rebirth runbook](../integrations/rebirth-bookings-runbook.md) records the hosted shadow. All five test revisions
drained, with duplicate and environment boundaries verified. Hosted CPU remained above the Free-plan limit
on some slots, including both measured slots from the optimized build.
The [native-payments runbook](../integrations/native-payments-runbook.md) records the isolated Workers,
shared-account evidence and the pending secure Test Mode credential. Production CRM payments, Rebirth
synchronisation and deployment are separate authorisations. Release evidence still includes the protected-copy
migration and rollback, hosted CPU and acceptable recovery delay, genuine three-flow Test Mode transactions,
physical devices and assistive technology, and owner acceptance.

## Progressive production readiness — 2 December 2026

A-31 accepts P6 development and authorises progressive release after the applicable gates pass. The four release
scopes are assessed independently below. Product revision `991a1b2528471fb771b0f347dde70685a1d932bb`
continues the accepted `f2aef7f` checkpoint. It prevents the Board menu from shrinking below the WCAG 2.2 AA
target-size minimum at tablet width. `76127dd` mirrors the Rebirth contract and changes no executable CRM code.
The Workspace production Worker is still on version `b5a721cc-f543-4252-ab4b-a4a73f8e108c` with migrations
`0001`–`0003`. The live Rebirth release remains website `a388245`.

| Scope | Readiness |
|---|---|
| CRM core | Protected-copy migration and rollback pass. Board menu correction passes all 21 release-UI checks. `CRM_ENABLED` remains off in production pending the physical-device and human assistive-technology acceptance in S0 §5.2 and the O-17 decision before processing real CRM data. Prepare the production maintenance window before applying remote migrations. |
| Reporting and unified AI | Reporting and permission-gated MCP/Assistant tools passed P6 certification and the targeted release checks. Reporting shares `CRM_ENABLED`. Hosted AI remains disabled by its existing provider controls. A scoped real-host reconnect is still external evidence for MCP activation. No optional paid provider is enabled. |
| Rebirth production sync | Candidate `0332818` separates the one-minute payment schedule from the two-minute Workspace trigger. The hosted shadow drained five test bookings in 11.75–33.75 minutes and passed exact replay and environment checks. One of 15 Workspace invocations reached 11 ms CPU. Production receiving and sending stay off pending hosted headroom under representative financial work, O-23 and the rollout-specific finance grants. See the [Rebirth runbook](../integrations/rebirth-bookings-runbook.md). |
| CRM-native Razorpay payments | CRM and Patron test fixtures use independent storage and remain disabled or unrouted. The existing Rebirth Test Mode credential is present as a Worker binding. No reusable export was found in the authorised storage. Provision the original pair securely before recording genuine three-flow provider evidence under O-32. The separate Patron candidate `273f5ce` remains preserved because the underlying branch has a migration-number collision and unmerged intake changes. |

- **Production data.** Exact D1 export made read-only on 2 December at 22:20 IST, held outside Git. SHA-256
  `8d3ee3b23e4c7d9a2d53447a8421ba7c6710568830f1ac623a5908d085630c06`. `991a1b2` applied 52 pending migrations
  on a protected copy and restored the original 3-migration state. The 219 records, original columns in eight legacy
  tables, one active owner and zero attachment bytes were preserved. Foreign-key and quick integrity checks passed.
  Search and date backfills took at most eight D1 binding calls per request. There is no installed TCG pack or People
  board to reconcile yet. The protected report is `.artifacts/prod-copy-rehearsal/59afdeb0-9555-4831-aea6-3ee7e13b1e02/report.json`.
- **Hosted restoration drill.** An unbound disposable D1 in the Workspace account had only synthetic records and
  attachment bytes. Wrangler applied the same 52 migrations, Cloudflare Time Travel restored the exact original
  three-migration state, and the undo bookmark returned it to the migrated state. File bytes were identical at both
  steps. The disposable database was removed after the drill. Aggregate evidence is in
  `.artifacts/production-readiness/tcg-crm-recovery-rehearsal-5936a8a0/result.json`.
- **Production bindings.** Read-back verified exact D1, KV and SQLite LiveRoom identities. The Worker has no current
  cron. The candidate dry run packages one 15-minute cron for separately reviewed activation and preserves the running
  Worker's D1, KV, Durable Object and AI bindings. The OAuth inventory is one legacy grant and four client records.
  The grant belongs to the verified owner and has no connection ID. The current MCP handler accepts this form only
  with Workspace permissions off. Preserve the namespace and verify a scoped reconnect without changing the grant
  during preparation. The D1 rehearsal report's historical estimate of two grants is superseded by this read-back.
- **Release verification.** `npm run release:preflight` passed 17/17. Wrangler `versions upload --dry-run` completed.
  The release UI initially failed WebKit at 768 px with a 23.4 px Board menu target. Its corrected run passed 21/21
  across Chromium, Firefox and WebKit. Targeted D1 and Assistant registry passed 93/93, including the SI-01 and SI-02
  files and native-payment redirect coverage. Existing serial fixture configuration is kept. No comprehensive P6
  matrix was rerun. Evidence is under `.artifacts/production-readiness/`.
- **Exact isolated deployment.** `991a1b2` is running in the existing CRM test Worker as Cloudflare version
  `e190429c-b7b3-4109-8317-9eedc9560a79`. The worker modules were byte-identical to the prior staged receiver.
  Authenticated checks returned CRM Home, 11 reports and the three unified operational registry tools. Unauthenticated
  reports and an unauthorised integration request returned 401. The native webhook returned 404 with transport off,
  and the provider settings confirmed hosted AI was disabled. Evidence is in
  `.artifacts/production-readiness/crm-stage-991a1b2/read-back.json`. Both Rebirth shadow triggers were removed after
  verification. The production Workspace migration ledger was read back at `0003` after staging.
- **Accessibility scope.** Native macOS Safari exposed Reports headings, report selector and skip link on a
  fixture-authenticated session. Desktop Chromium's browser-native 400% zoom passed layout and keyboard focus
  checks on CRM Reports, Workspace Settings, Inbox and AI Workflows. Physical handsets/tablets and human
  assistive technology remain unverified. Follow the existing [hardware acceptance packet](../releases/hardware-acceptance.md).

## Completed Work

1. **Workspace takeover & input archive verification (24 Nov 2026)**
   - Verified clean repository checkout on branch `crm/foundation` at `d1742a09cb1972644ba869134208dc70a76524d7` and Workspace baseline `38c388a`.
   - Verified local confidential archive under `docs/crm/input/` (excluded from git via `docs/crm/.gitignore`; never committed).
2. **Checkpoint 1 — Closed S0 Contract Review findings CR-01 through CR-06 (`crm-s0-v2`, accepted at `8aa6f53`)**
   - Resolved CR-01 through CR-06 in [`contracts/crm-s0-v2.md`](contracts/crm-s0-v2.md), updated [`01-DECISIONS.md`](01-DECISIONS.md) (revised A-26), [`S0-PLAN.md`](S0-PLAN.md), and [`BACKEND-S0-BRIEF.md`](BACKEND-S0-BRIEF.md).
3. **Stage 1 — Shared Contracts (`shared/crm/*`, branch `crm/s0-backend`)**
   - Implemented [`shared/crm/capabilities.ts`](../../shared/crm/capabilities.ts), [`shared/crm/projection.ts`](../../shared/crm/projection.ts), and [`shared/crm/contracts.ts`](../../shared/crm/contracts.ts).
4. **Stage 2 — S0 Backend Implementation (`migrations/0045_crm_foundation.sql`, `worker/`, `scripts/`, 8 backend test suites)**
   - Implemented [`migrations/0045_crm_foundation.sql`](../../migrations/0045_crm_foundation.sql), `worker/crm/*`, always-on Workspace hardenings in `worker/sync.ts`, `worker/mutationAccess.ts`, `worker/admin.ts`, and `/api/crm/*` mount in `worker/index.ts`.
   - Passed Checkpoint 2 ChatGPT review at `98938ecb10164f705223615cbc42cc0c65d20bc8`.
5. **N3 — Stage 3 Frontend Implementation (`e9c01028fb5ccb905494c83154945abae4bd1694`, branch `crm/s0-frontend`)**
   - Implemented [`src/core/crmStatus.ts`](../../src/core/crmStatus.ts), [`src/core/AppSwitcher.tsx`](../../src/core/AppSwitcher.tsx), [`src/core/shell.tsx`](../../src/core/shell.tsx), [`src/routes.tsx`](../../src/routes.tsx), [`src/App.tsx`](../../src/App.tsx), [`src/apps/crm/*`](../../src/apps/crm/CrmShell.tsx), [`scripts/crm-demo/*`](../../scripts/crm-demo/preview.mjs), and frontend unit/isolation/UX tests.
6. **N4 — Final S0 Corrections & Integrated Certification (25 Nov 2026, branch `crm/s0-frontend`)**
   - **Account-bound command retries & stale read discard ([`src/apps/crm/api.ts`](../../src/apps/crm/api.ts), [`src/core/crmStatus.ts`](../../src/core/crmStatus.ts), [`src/apps/crm/settings/AccessSettings.tsx`](../../src/apps/crm/settings/AccessSettings.tsx), [`tests/crm-client-contract.test.ts`](../../tests/crm-client-contract.test.ts)):**
     - `runCrmCommand`, `grantCrmCapability`, and `revokeCrmCapability` capture `(uid, token, accessClientStore.epoch, ws_uid)` via `captureCrmSessionBinding()` before starting retries, build request headers once from the captured token, re-verify `assertSameSession()` before every request, after retry delays, after async responses (`fetch`, `res.text()`, `notifyCrmStatusUpdated`), and before returning outcomes — failing closed with `CrmTransportError('identity_changed', retryable: false)` without ever retrying under a replacement account's credentials.
     - `fetchCrmRead` (`fetchCapabilityOverview`, `fetchCapabilityAudit`) and `callWorkspaceAdmin` re-verify session binding after async `api()` completion/rejection so delayed `200`/`401`/`403` responses never mutate replacement account state or invoke `dropSession()`.
     - Legitimate same-identity retries across network drops and `503 write_interrupted` / `processing_budget` preserve `requestId` and bound token verbatim.
     - `AccessSettings.tsx` clears in-memory protected state immediately on identity change even when the new account also holds `canManage`, and ignores `identity_changed` errors silently.
   - **Automatic remote capability revocation & demotion ([`src/core/crmStatus.ts`](../../src/core/crmStatus.ts), [`scripts/ux-lab/crm-shell.spec.mjs`](../../scripts/ux-lab/crm-shell.spec.mjs)):**
     - Added `CRM_FALLBACK_POLL_MS` (`4_000` ms) foreground authority poll in `startCrmStatus()` active only when CRM is enabled, online, visible, and LiveRoom WebSocket is disconnected (Protocol 3 stops LiveRoom presence in `src/core/sync/engine.ts:390`, creating zero polling overhead when CRM is off or WS is connected).
     - Extended `crm-shell.spec.mjs` with automated tests proving remote `crm.capabilities.manage` revocation and remote `admin -> member` demotion automatically unmount protected Settings into `"You don't have access to this"` without manual Refresh, while retaining manual-Refresh and offline/reconnect recovery checks.
     - Added explicit CRM visual reference assertions (`toHaveScreenshot`, `maxDiffPixels: 0`) for `crm-home.png`, `crm-settings-capabilities.png` (masking dynamic `<time>` paragraph container), and `crm-access-denied.png` across all 18 projects.
   - **Narrow compact Workspace accessibility fix ([`src/core/views/DatabasePage.tsx`](../../src/core/views/DatabasePage.tsx), [`scripts/ux-lab/playwright.config.mjs`](../../scripts/ux-lab/playwright.config.mjs)):**
     - Wrapped `ViewTabMenu` and `+ View` `Popover` in `min-w-0 max-md:shrink-0` in `DatabasePage.tsx`, eliminating the 390 px overlap with `.min-w-9` while leaving tablet/desktop layout (`>= 768px`) byte-identical (`maxDiffPixels: 0` against original `38c388a`).
7. **P1 Milestone 0 — Governance Model & S0 Compact Workspace Blocker Closure (25 Nov 2026, branch `crm/p1-core`):**
   - **Governance & Roadmap ([`11-ROADMAP.md`](11-ROADMAP.md), [`01-DECISIONS.md`](01-DECISIONS.md) A-27, [`08-UX-SPEC.md`](08-UX-SPEC.md), [`07-CONTRACTS.md`](07-CONTRACTS.md)):**
     - Recorded package execution strategy (`P0: S0`, `P1: S1+S2+S3+S4+S9`, `P2: S10`, `P3: S5+S11+S12`, `P4: S6+S7+S8`, `P5: S13`, `P6: S14+S15`), permanent mandatory desktop/tablet/phone cross-platform parity & WCAG 2.2 AA policy, and owner-only audited account rename clarification for S1.
   - **Compact Finance / Database accessibility fix ([`src/core/views/DatabasePage.tsx`](../../src/core/views/DatabasePage.tsx)):**
     - Applied compact-only scroll sizing (`max-md:overflow-y-auto` on the inner database column and `max-md:flex-none max-md:overflow-visible` on the active view wrapper) so expanding `Common Cupboard price and cost` on `390×844` never clips `+ New record` (`TableView.tsx:281`), while keeping tablet and desktop (`>=768px`) untouched.
     - Verified: `npm run qa:ux -- --skip-build --project=chromium-compact-light --project=firefox-compact-light --project=webkit-compact-light --grep "Finance desk: Products database"` passed 3/3; `npm run qa:ux -- --skip-build --grep "visual reference: website inbox"` passed 18/18 at `maxDiffPixels: 0`; full `npm run qa:ux -- --skip-build --project=chromium-compact-light` passed **108/108**. Commit `566615e9471099a33549dd7767705e7d9ce03442`.
8. **P1 Milestone 1 (S1) — People, Organisations, Identity, Consent, Duplicates & Owner Rename (25 Nov 2026, branch `crm/p1-core`):**
   - **Shared Contracts, Pack & Migration ([`contracts/crm-p1-v1.md`](contracts/crm-p1-v1.md), [`migrations/0046_crm_p1_core.sql`](../../migrations/0046_crm_p1_core.sql), [`shared/crm/identity.ts`](../../shared/crm/identity.ts), [`shared/crm/programmes.ts`](../../shared/crm/programmes.ts), [`templates/tcg-pack.json`](../../templates/tcg-pack.json)):**
     - Added P1 operational SQL tables (`crm_endpoints`, append-only `crm_consents` with UPDATE/DELETE triggers, `crm_duplicate_candidates` with canonical ordering `person_a_id < person_b_id`, `crm_programme_profiles`, `crm_channel_accounts`, `crm_conversations`, `crm_messages`, `crm_outbox`, `crm_inbound_events`, `crm_templates`, `crm_facts`) and registered migration #46 across certification manifests (`46` migrations).
     - Upgraded `tcg-pack.json` additively to v12 (`20` databases, `78` views, `38` pages, `db_affiliations`, `db_applications`, `db_activities`, neutral `"Email"` field retention).
   - **Backend & Owner Rename ([`worker/admin.ts`](../../worker/admin.ts), [`worker/crm/read.ts`](../../worker/crm/read.ts), [`worker/crm/identity.ts`](../../worker/crm/identity.ts), [`worker/crm/index.ts`](../../worker/crm/index.ts)):**
     - Added owner-only audited account rename (`PATCH /api/users/:id` `{ name }` -> `403 owner_only` for non-owners, `access_audit` action `user.rename`, owner SQL fence).
     - Implemented `person.add_endpoint`, `person.retire_endpoint`, `person.set_primary_endpoint`, `person.record_consent`, `duplicates.dismiss`, bounded `endpoints.backfill` (`<=50` records, `dryRun` + apply + collision detection), `GET /api/crm/read/person/:id`, and `GET /api/crm/read/duplicates`, all enforcing `withD1Budget(env, 45)`, `ReadGate`, and atomic `_crm_*` projections.
   - **Frontend ([`src/apps/crm/components/CrmGrid.tsx`](../../src/apps/crm/components/CrmGrid.tsx), [`src/apps/crm/components/RecordPanel.tsx`](../../src/apps/crm/components/RecordPanel.tsx), [`src/apps/crm/people/PeopleView.tsx`](../../src/apps/crm/people/PeopleView.tsx), [`src/apps/crm/organisations/OrganisationsView.tsx`](../../src/apps/crm/organisations/OrganisationsView.tsx), [`src/apps/crm/settings/AccessSettings.tsx`](../../src/apps/crm/settings/AccessSettings.tsx)):**
     - Delivered Monday-style accessible `CrmGrid` + compact grouped cards with persisted view columns/widths/group collapse/sort/filter, responsive `RecordPanel` (Overview, Endpoints & Consent, Affiliations, Timeline placeholder + `Open in Workspace`), People directory + Duplicates queue + Backfill flow, Organisations directory, and owner-only Rename control in Accounts settings.
   - **S1 Verification:** `npm run typecheck` (0 errors), `npm run build` passed, `npm run db:migrate:local` applied `0046_crm_p1_core.sql`, `node scripts/_validate-tcg-pack.mjs` passed (`20` databases, `78` views, `38` pages), `node --test scripts/certification/*.test.mjs scripts/access/selftest.mjs` passed **153/153**, and targeted Vitest passed **10/10 files, 76/76 tests** (`tests/crm-p1-identity.test.ts`, `tests/crm-p1-identity-d1.test.ts`, `tests/crm-isolation.test.ts`, `tests/admin-owner-protection-d1.test.ts`, `tests/tcg-pack.test.ts`, `tests/views.test.ts`, `tests/phase7-pack-*`, `tests/crm-routes.test.ts`, `tests/crm-client-contract.test.ts`). Commit `4bdd470`.
9. **P1 Milestone 2 (S2) — Programmes, Enquiries, Applications, Timeline & Scoped Capabilities (25 Nov 2026, branch `crm/p1-core`):**
   - **Scoped Capabilities & Contracts ([`shared/crm/contracts.ts`](../../shared/crm/contracts.ts), [`shared/crm/programmes.ts`](../../shared/crm/programmes.ts), [`shared/crm/projection.ts`](../../shared/crm/projection.ts), [`worker/crm/rules.ts`](../../worker/crm/rules.ts)):**
     - Enabled `programme:<slug>` scopes strictly for `PROGRAMME_SCOPED` (`crm.restricted.read`, `crm.configure`), rejecting unknown slugs and programme scopes on non-scoped capabilities with `unknown_scope`.
     - Added typed `CRM_PROJECTION` constants and S2 wire schemas (`UpdateProgrammeProfile`, `CreateApplicationFromSubmission`, `ConvertApplication`, `Timeline`, `HomeSummary`).
   - **Backend ([`worker/crm/programmes.ts`](../../worker/crm/programmes.ts), [`worker/crm/applications.ts`](../../worker/crm/applications.ts), [`worker/crm/index.ts`](../../worker/crm/index.ts)):**
     - Implemented `programme.update_profile` (scoped `crm.configure` + optimistic `rev` SQL fence + `db_programs` projections), `application.create_from_submission` (strictly read-only against immutable Website inbox submissions), `application.convert` (Project / Opportunity / Event with atomic links), `GET /api/crm/read/programmes`, keyset-paginated `GET /api/crm/read/timeline`, and `GET /api/crm/read/home` v1.
   - **Frontend ([`src/apps/crm/programmes/ProgrammesView.tsx`](../../src/apps/crm/programmes/ProgrammesView.tsx), [`src/apps/crm/applications/ApplicationsView.tsx`](../../src/apps/crm/applications/ApplicationsView.tsx), [`src/apps/crm/settings/ProgrammesSettings.tsx`](../../src/apps/crm/settings/ProgrammesSettings.tsx), [`src/apps/crm/settings/AccessSettings.tsx`](../../src/apps/crm/settings/AccessSettings.tsx), [`src/apps/crm/components/RecordPanel.tsx`](../../src/apps/crm/components/RecordPanel.tsx), [`src/apps/crm/Home.tsx`](../../src/apps/crm/Home.tsx), [`src/apps/crm/CrmShell.tsx`](../../src/apps/crm/CrmShell.tsx)):**
     - Delivered the 14-programme 5-area registry, Applications grid + Website enquiries tab with `"Visitor's words"` read-only tab, Workspace `/api/approvals` integration tab, Convert modal, Programme Profile settings, inline scoped grants in Capabilities settings, live Relationship Timeline, compact `"More"` bottom sheet, and Home My Work v1.
   - **S2 Verification:** `npm run typecheck`, `npm run build`, and targeted Vitest (`tests/crm-rules.test.ts`, `tests/crm-contract.test.ts`, `tests/crm-grants-d1.test.ts`, `tests/crm-p1-programmes-d1.test.ts`, `tests/crm-isolation.test.ts`, `tests/crm-routes.test.ts`, `tests/crm-client-contract.test.ts`) **7/7 files, 34/34 tests passed**. Commit `c66740e`.
10. **P1 Milestone 3 (S3) — Activities, My Work Dashboard & Workspace Automation Recipes (25 Nov 2026, branch `crm/p1-core`):**
   - **Automation Recipes ([`shared/crm/automationRecipes.ts`](../../shared/crm/automationRecipes.ts)):**
     - Added pure `AutomationConfig` recipe builders (*Website enquiry -> follow-up activity*, *Application stage -> approval request*, *Follow-up due reminder*) validated against `shared/automations.ts` with zero second engine.
   - **Frontend ([`src/apps/crm/components/QuickActivityComposer.tsx`](../../src/apps/crm/components/QuickActivityComposer.tsx), [`src/apps/crm/activities/ActivitiesView.tsx`](../../src/apps/crm/activities/ActivitiesView.tsx), [`src/apps/crm/settings/AutomationsSettings.tsx`](../../src/apps/crm/settings/AutomationsSettings.tsx), [`src/apps/crm/Home.tsx`](../../src/apps/crm/Home.tsx), [`src/apps/crm/components/RecordPanel.tsx`](../../src/apps/crm/components/RecordPanel.tsx)):**
     - Delivered accessible activity/follow-up logging (ISO datetime in `p_f_when` + `p_f_due`), Overdue/Today/Upcoming/Done views with `"Mark done"` and `"+1 day"` reschedule, inline `+ Follow-up` dialog in `RecordPanel`, Automation recipes management tab, and full Home My Work dashboard with offline partial notice.
   - **S3 Verification:** `npm run typecheck`, `npm run build`, and targeted Vitest (`tests/crm-p1-activities-d1.test.ts`, `tests/crm-p1-programmes-d1.test.ts`, `tests/crm-isolation.test.ts`, `tests/crm-routes.test.ts`) **4/4 files, 9/9 tests passed**. Commit `14789fa`.
11. **P1 Milestone 4 (S4) — Conversations Core, Verified Facts, Grounded AI Drafts & MCP (25 Nov 2026, branch `crm/p1-core`):**
   - **Shared & AI Capabilities ([`shared/crm/conversations.ts`](../../shared/crm/conversations.ts), [`shared/aiCapabilities.ts`](../../shared/aiCapabilities.ts)):**
     - Added messaging window (`24h` for WhatsApp/IG/FB), fact staleness (`reviewBy < now`), deterministic verified-fact-only draft composition (`composeGroundedAiDraft`), and 8 `'crm'` capability entries (5 read, 3 proposal, zero side-effect CRM tools).
   - **Backend & MCP ([`worker/crm/adapters/simulated.ts`](../../worker/crm/adapters/simulated.ts), [`worker/crm/facts.ts`](../../worker/crm/facts.ts), [`worker/crm/conversations.ts`](../../worker/crm/conversations.ts), [`worker/crm/mcp.ts`](../../worker/crm/mcp.ts), [`worker/crm/commands.ts`](../../worker/crm/commands.ts), [`worker/crm/index.ts`](../../worker/crm/index.ts), [`worker/mcp.ts`](../../worker/mcp.ts)):**
     - Implemented simulated local-test-only delivery/inbound adapter, fact lifecycle (`fact.propose`/`verify`/`retire`, `GET /read/facts`), full conversation & message commands (human-only `via === 'ui'` send/retry, consent withdrawal + window checks, internal note outbox separation, grounded draft generation), `/read/conversations` + `/read/conversation/:id`, and `registerCrmMcpTools` enforcing `ReadGate` observation and runtime `CRM_ENABLED` + `crm.access` checks.
   - **Frontend & Harness ([`src/apps/crm/conversations/ConversationsView.tsx`](../../src/apps/crm/conversations/ConversationsView.tsx), [`src/apps/crm/settings/FactsSettings.tsx`](../../src/apps/crm/settings/FactsSettings.tsx), [`scripts/qa-ux.mjs`](../../scripts/qa-ux.mjs)):**
     - Delivered responsive 3-pane desktop / 2-pane tablet / dedicated `.vv-fit` mobile Conversations inbox + composer (`Reply` vs `Internal note`, AI draft citations, consent/window locks, local-test `Simulate`), Verified Facts settings, and `--crm` `WORKSPACE_ENV: 'local-test'` UX-lab wiring without touching `wrangler.jsonc`.
   - **S4 Verification:** `npm run typecheck`, `npm run build`, and targeted Vitest (`tests/crm-p1-conversations-d1.test.ts`, `tests/crm-p1-mcp-d1.test.ts`, `tests/assistant-registry.test.ts`, `tests/crm-isolation.test.ts`, `tests/crm-routes.test.ts`) **5/5 files, 14/14 tests passed**. Commit `ce330a7`.
12. **P1 Milestone 5 (S9) — Pipelines, Project Handoff & Read-Only Patrons (25 Nov 2026, branch `crm/p1-core`):**
   - **Shared & Backend ([`shared/crm/pipelines.ts`](../../shared/crm/pipelines.ts), [`worker/crm/pipelines.ts`](../../worker/crm/pipelines.ts), [`worker/crm/index.ts`](../../worker/crm/index.ts)):**
     - Defined the 5 canonical TCG pipelines (`partnership`, `consulting`, `production`, `funding`, `supply`) matching `db_opportunities.f_pipeline`.
     - Implemented idempotent `opportunity.handoff_project` (`_crm_project_id` projection + `f_projects`/`f_program`/`f_people`/`f_orgs`/`related` links) and strictly read-only `GET /api/crm/read/patrons` backed by `ReadGate` over `board-website-inbox` without exposing any patron write commands.
   - **Frontend ([`src/apps/crm/pipeline/PipelineView.tsx`](../../src/apps/crm/pipeline/PipelineView.tsx), [`src/apps/crm/members/PatronsView.tsx`](../../src/apps/crm/members/PatronsView.tsx), [`src/apps/crm/api.ts`](../../src/apps/crm/api.ts), [`src/apps/crm/routes.tsx`](../../src/apps/crm/routes.tsx), [`src/apps/crm/CrmShell.tsx`](../../src/apps/crm/CrmShell.tsx)):**
     - Delivered responsive 5-pipeline Grid + Board views with accessible `>=44px` stage `<select>` controls (zero drag-only lock-in), Opportunity detail handoff action & Workspace link, and the strictly read-only Patrons mirror with search and tier filter.
   - **S9 Verification:** `npm run typecheck`, `npm run build`, and targeted Vitest (`tests/crm-p1-pipelines-patrons-d1.test.ts`, `tests/crm-isolation.test.ts`, `tests/crm-routes.test.ts`) **3/3 files, 7/7 tests passed**. Commit `e5d854a`.
13. **P1 Milestone 6 — Commons Demo Expansion, Cross-Platform UX Matrix & Full P1 Package Certification (25–26 Nov 2026, branch `crm/p1-core`):**
   - **Commons Fixture & Walkthrough (`scripts/crm-demo/data.mjs`, `scripts/crm-demo/preview.mjs`):**
     - Expanded Riverbank Commons into an integrated realistic S1–S4 + S9 fixture (`5` accounts, `30` people including duplicate collisions, `8` organisations, `12` affiliations, `14` programmes, `3` verified facts, `5` activities, `6` opportunities across all `5` pipelines, `3` patrons, website enquiries, backfill/consent/WhatsApp+Call+note+grounded AI draft+handoff) producing **21** deterministic desktop/tablet/mobile light/dark screenshots under `.artifacts/crm-demo/`.
   - **P1 Cross-Platform UX Lab Suite (`scripts/ux-lab/crm-workflows.spec.mjs`):**
     - Added deterministic S1–S4 + S9 browser workflows asserting Protocol 3 sync push, pack installation alongside pre-existing Website inbox, duplicate review & dismissal, relationship timeline, Overdue/Today/Done activities + My Work, simulated WhatsApp/Call conversations + grounded AI drafts, 5-pipeline views & `>=44px` stage selector controls, idempotent Project handoff, read-only Patrons view, 320px reflow, 200% text scaling, touch-target geometry, WCAG 2.2 AA axe checks, and P1 visual baselines (`crm-people.png`, `crm-conversations.png`, `crm-pipelines.png`, `crm-patrons.png`).
   - **Cross-Browser Accessibility, Layout & Projection Fixes:**
     - `worker/crm/pipelines.ts`: matched both `'patron'` and `'patrons'` families in `readPatrons()`.
     - `src/apps/crm/hooks/useCrmDatabases.ts`: required full core CRM pack databases in `needsPackInstall` even when `board-website-people` already exists.
     - `src/apps/crm/CrmShell.tsx`, `CrmGrid.tsx`, `RecordPanel.tsx`, `ConversationsView.tsx`, `PeopleView.tsx`, `OrganisationsView.tsx`, `PipelineView.tsx`, `ApplicationsView.tsx`: fixed React Rules of Hooks order on cold `/crm/*` reload, added desktop `relative overflow-hidden` scroll containment, focusable `role="region"` scroll containers, checkbox/sticky column target spacing (`!left-10`, `tabIndex={-1}` gridcells), contrast-safe note/endpoint tokens, removed mismatched `aria-label`, and immediate post-command `syncNow()`.
     - `src/apps/crm/crm.css`: added `-webkit-appearance: none; appearance: none;` + light/dark chevrons on `.crm-select` so Safari/WebKit honors `min-height: 2.75rem` (`44px`) on `<select>` controls.
     - `src/core/views/DatabasePage.tsx` & `scripts/ux-lab/playwright.config.mjs`: extended the N4 `max-md:shrink-0` fix on `ViewTabMenu` and `+ View` wrappers to `shrink-0` across all viewports (eliminating pre-existing 820px tablet `target-size` overlap on `ux-records`) and recorded a separate 6-tablet baseline set under `.artifacts/ux-lab/baselines-tablet-a11y-fix/`.
     - `src/core/settings.tsx`: fixed pre-existing WCAG 2.2 AA `color-contrast` violations caught by Firefox on Settings AI connectors (`Revoke` button `text-red-700 dark:text-red-300`, password status error fallback, and `Connected apps` `legend`/`p` `text-neutral-600 dark:text-neutral-400`).
14. **P2 Milestone 1 — Bounded P1 Hardening (`28b3971`, branch `crm/p2-integrity`):**
    - Enforced ReadGate + atomic SC-2.2 authority rechecks across `readCrmHome()`, conversation, application, pipeline, and patron reads (`worker/crm/applications.ts`, `worker/crm/conversations.ts`, `worker/crm/pipelines.ts`, `worker/crm/read.ts`).
    - Reconciled AI draft & fact proposal MCP handlers with frozen `ai_previews`, request-ID deduplication, connector revocation fences, and human-only approval/send boundaries (`worker/crm/mcp.ts`, `worker/crm/facts.ts`).
    - Hardened messaging delivery fences & `via` preservation and enforced My Work owner isolation, per-programme `responseTargetDays`, and `workspace_settings.time_zone` boundaries (`tests/crm-p2-hardening-d1.test.ts`).
15. **P2 Milestone 2 — S10 Merge Contract, Migration 0047 & Pure Helpers (`647926b`, branch `crm/p2-integrity`):**
    - Authored [`contracts/crm-p2-v1.md`](contracts/crm-p2-v1.md) and [`migrations/0047_crm_merge.sql`](../../migrations/0047_crm_merge.sql) (`crm_person_aliases`, append-only `crm_merges` & `crm_merge_unmerges` with UPDATE/DELETE triggers); registered SHA-256 across release/certification manifests (`47` migrations).
    - Added `CRM_PROJECTION.mergedInto` ([`shared/crm/projection.ts`](../../shared/crm/projection.ts)) and pure field/endpoint/consent/budget helpers in [`shared/crm/merge.ts`](../../shared/crm/merge.ts) with unit tests in [`tests/crm-p2-merge.test.ts`](../../tests/crm-p2-merge.test.ts).
16. **P2 Milestone 3 — S10 Backend Merge, Reversible Unmerge & Alias Resolution (`037c876`, branch `crm/p2-integrity`):**
    - Implemented [`worker/crm/merge.ts`](../../worker/crm/merge.ts) (`readMergePreview`, `readMergeHistory`, atomic `person.merge` under 45-call D1 budget & `MAX_EXPECTED_ENTRIES = 100`, revision-aware conflict-detecting `person.unmerge` for `admin|owner`), mounted under [`worker/crm/index.ts`](../../worker/crm/index.ts).
    - Wired canonical alias resolution & non-broadening consent rules across `worker/crm/{identity,conversations,applications,pipelines,mcp}.ts`, `worker/websiteIngest.ts`, and `worker/forms.ts`, verified in [`tests/crm-p2-merge-d1.test.ts`](../../tests/crm-p2-merge-d1.test.ts).
17. **P2 Milestone 4 — S10 Responsive Merge UI, Demo Walkthrough & Timestamp Fix (`db5482d`, `494fdb8`, branch `crm/p2-integrity`):**
    - Added S10 client reads/commands & conflict extractors in [`src/apps/crm/api.ts`](../../src/apps/crm/api.ts) and [`tests/crm-p2-merge-client.test.ts`](../../tests/crm-p2-merge-client.test.ts).
    - Delivered accessible responsive [`MergeCompareDialog.tsx`](../../src/apps/crm/people/MergeCompareDialog.tsx), [`MergeHistoryTab.tsx`](../../src/apps/crm/people/MergeHistoryTab.tsx), [`PeopleView.tsx`](../../src/apps/crm/people/PeopleView.tsx) URL-persisted tabs & identity-scoped confirmation banner across Protocol 3 revalidation remounts, and archived/alias handling in [`RecordPanel.tsx`](../../src/apps/crm/components/RecordPanel.tsx).
    - Expanded `scripts/crm-demo/` (`data.mjs`, `preview.mjs` Part D) and `scripts/ux-lab/crm-workflows.spec.mjs` (`P2 S10`), and moved variable `<time className="crm-tabular block">` to its own line in `MergeHistoryTab.tsx` (`494fdb8`) for screenshot mask stability.
18. **P3 Milestone 0 — Risk-Based Testing & Certification Cadence (`a7d0700`, branch `crm/p3-communications`):**
    - Recorded **A-28** in [`01-DECISIONS.md`](01-DECISIONS.md) and [`11-ROADMAP.md`](11-ROADMAP.md): targeted high-signal unit/integration/security/responsive checks per intermediate package while scheduling full 18-project CRM + Workspace cross-browser certification matrices for **P4** and **P6** (preserving deferred P2 certification requirements explicitly).
19. **P3 Milestone 1 — Closed All 6 P2 Independent Review Findings (`352b9c1`, branch `crm/p3-communications`):**
    - Required valid reviewed `expectedRevisions` on both `person.merge` and `person.unmerge` (`shared/crm/merge.ts`, `worker/crm/merge.ts`, `src/apps/crm/people/MergeHistoryTab.tsx`).
    - Fenced the complete affected reference set (records, links, endpoints, consents, conversations, duplicate decisions, `form_people_keys`) against concurrent additions and mutations.
    - Evaluated effective consent using the latest append-only row per `(person, channel, scope)` independently of paginated history limits, with strict SQL/application-level parity.
    - Refused or safely redirected consequential writes against merged/archived person aliases across `worker/crm/{identity,conversations,applications,pipelines}.ts`.
    - Detected post-merge operational-state changes (endpoints, duplicate decisions, `form_people_keys`, consents) before allowing `person.unmerge`.
    - Re-verified current linked-record `ReadGate` authority on `person.merge` and `person.unmerge` idempotent replays (`tests/crm-p2-merge-d1.test.ts`, `tests/crm-p2-merge-client.test.ts`).
20. **P3 Milestone 2 — P3 Contract, Migration `0048` & Shared Channel Schemas (`7b8e12a`, branch `crm/p3-communications`):**
    - Verified official Zoho Mail REST API, Meta WhatsApp Cloud API, and Meta Instagram/Facebook Messaging API documentation; authored [`contracts/crm-p3-v1.md`](contracts/crm-p3-v1.md).
    - Added [`migrations/0048_crm_communications.sql`](../../migrations/0048_crm_communications.sql) (SHA-256 `98c1cc35502e08aabf8539326dba9c9f54cbfbfaa31621c2f7bea05023963611`; safe FK-preserving `crm_messages` rebuild adding `review_required` + RFC 5322 threading columns, channel polling leases/cursors, template lifecycle columns, and outbox review/backoff columns) and registered all 48 migrations across certification manifests (`scripts/certification/migrations.json`, `scripts/release-rehearsal.mjs`, `scripts/release-preflight.mjs`).
    - Built pure channel, RFC 5322 header threading, messaging-window, opt-out keyword, and DTO/command schemas in [`shared/crm/channels.ts`](../../shared/crm/channels.ts) (`tests/crm-p3-channels.test.ts`).
21. **P3 Milestone 3 — S5 Zoho Mail Adapter, Durable Polling & Outbox Review (`5c5e99b`, branch `crm/p3-communications`):**
    - Implemented [`worker/crm/adapters/types.ts`](../../worker/crm/adapters/types.ts), [`worker/crm/adapters/zohoMail.ts`](../../worker/crm/adapters/zohoMail.ts) (disabled by default, regional `mail.zoho.*`/`accounts.zoho.*` host allowlist, Worker-secret binding check, `askReceipt: 'no'` honoring P-16, header-only RFC 5322 threading), and [`worker/crm/channels.ts`](../../worker/crm/channels.ts) (durable cursor/lease polling, exponential outbox backoff `30s -> 2m -> 10m`, ambiguous outcome -> `review_required` with human resolution `message.resolve_review`).
    - Hooked `runCrmScheduledSweep()` inside phase 10 of [`worker/reminders.ts`](../../worker/reminders.ts) strictly gated by `isCrmEnabled(env) && hasD1Budget(env.DB, 10)`, preserving `SCHEDULED_PHASE_COUNT = 10` and zero DB work when CRM is disabled (`tests/crm-p3-zoho-d1.test.ts`).
22. **P3 Milestone 4 — S11 WhatsApp Cloud & S12 Instagram/Facebook Adapters + Signed Webhooks (`5ff872f`, branch `crm/p3-communications`):**
    - Implemented [`worker/crm/adapters/whatsappCloud.ts`](../../worker/crm/adapters/whatsappCloud.ts) (24h window + approved template enforcement, `wamid` idempotency, monotonic `sent < delivered < read` receipts, `STOP`/opt-out -> withdrawn consent + cancel queued non-transactional outbox), [`worker/crm/adapters/metaMessaging.ts`](../../worker/crm/adapters/metaMessaging.ts) (`igsid:`/`psid:` scoped identities, 24h standard + 7-day human-only `HUMAN_AGENT` tag when approved, `is_echo` skip), and [`worker/crm/webhooks.ts`](../../worker/crm/webhooks.ts) (GET handshake + constant-time raw-body HMAC-SHA256 `X-Hub-Signature-256`, mounted at `/api/crm/webhooks/:provider` in `worker/index.ts`, `tests/crm-p3-meta-d1.test.ts`).
23. **P3 Milestone 5 — Responsive Channels Settings UI, Inbox Controls & Deterministic Verification (`0ec5a01`, `2484fd4`, branch `crm/p3-communications`):**
    - Built [`src/apps/crm/settings/ChannelsSettings.tsx`](../../src/apps/crm/settings/ChannelsSettings.tsx) (`/crm/settings/channels`: Channel accounts, Templates lifecycle, Delivery & human review queue) and enhanced [`src/apps/crm/conversations/ConversationsView.tsx`](../../src/apps/crm/conversations/ConversationsView.tsx) (closed-window WhatsApp template picker, 7-day `HUMAN_AGENT` indicator, RFC 5322 threading indicator, inline human review actions, `tests/crm-p3-channels-client.test.ts`).
    - Added deterministic local verification script [`scripts/verify-p3-communications.mjs`](../../scripts/verify-p3-communications.mjs), extended [`scripts/crm-demo/preview.mjs`](../../scripts/crm-demo/preview.mjs) (Part E) with desktop/mobile Channels checks, updated `release-preflight` to 48 migrations, and documented controlled parallel local execution & optional manual-only `workflow_dispatch` CI certification in [`contracts/crm-p3-v1.md`](contracts/crm-p3-v1.md) section 10.
24. **P4 Milestone 1 — Targeted P3 Review Corrections & Zoho G3 Gate (`850c6b1`, branch `crm/p4-operations`):**
    - Closed all P3 review findings before P4 feature work: budget-safe inbound polling & webhook 503 recovery (never skipping cursor past unprocessed events), exact duplicate-vs-DB-error distinction, full pre-dispatch revalidation (sender authority, capability, `ReadGate`, canonical active endpoint, consent, account config, template, window), exact lease-generation fencing on outbox & poll completion, SQL monotonic receipt & non-regressing window updates, strict receiving-account webhook validation, `postCommitExecute` fenced manual sweeps, and explicit Zoho G3 production block (`zoho_production_pending_G3`) verified against official Zoho Mail REST API docs (`tests/crm-p3-hardening-d1.test.ts`).
25. **P4 Milestone 2 — P4 Contract, Migration `0049` & Shared Operations Schemas (`baea757`, branch `crm/p4-operations`):**
    - Authored [`contracts/crm-p4-v1.md`](contracts/crm-p4-v1.md), [`migrations/0049_crm_operations.sql`](../../migrations/0049_crm_operations.sql) (SHA-256 `fefdc94add239578c7bad5245802aa1d74c09a297ce873a181a5c9f5b60d1d3f`, 12 server-only tables + SQL append-only UPDATE/DELETE abort triggers on `crm_ledger_entries`), [`shared/crm/operations.ts`](../../shared/crm/operations.ts), and 6 P4 `CRM_PROJECTION` keys (`shared/crm/projection.ts`); updated certification manifests to 49 immutable migrations (`tests/crm-p4-operations.test.ts`).
26. **P4 Milestone 3 — S6 Editions & Bookings Backend (`aa41033`, branch `crm/p4-operations`):**
    - Implemented [`worker/crm/bookings.ts`](../../worker/crm/bookings.ts): fail-closed edition policy (`O-05`), atomic SQL conditional seat allocation with inline expired-hold release (zero oversell under concurrent final-seat holds), group bookings with placeholder participants & later naming, waitlist offer/accept, atomic edition transfers, cancellations, per-session attendance + explicit `not_recorded` on edition completion, and programme-scoped restricted screening (`crm_screenings`, `crm.restricted.read`, zero Workspace/search/AI/projection leakage) (`tests/crm-p4-bookings-d1.test.ts`).
27. **P4 Milestone 4 — S7 Manual Financial Operations Backend (`2ae3886`, branch `crm/p4-operations`):**
    - Implemented [`worker/crm/money.ts`](../../worker/crm/money.ts): payment requests, evidence-backed manual receipts, integer minor-unit ISO 4217 currency-isolated append-only `crm_ledger_entries`, single-use compensating reversals (`UNIQUE(reverses_entry_id)`), partial/overpayment derivation, configurable refund dual-approval thresholds (`O-09`, fail-closed when unconfigured, self-approval forbidden), late payment after hold expiry -> `paid_without_seat` review flag, domestic-only foreign contribution block (`O-14`/`C-03`), and capability-gated per-currency programme income (`tests/crm-p4-money-d1.test.ts`).
28. **P4 Milestone 5 — S8 Common Roots Memberships, Home/Timeline & P4 Merge Integrity (`26724df`, branch `crm/p4-operations`):**
    - Implemented [`worker/crm/memberships.ts`](../../worker/crm/memberships.ts): configurable schemes (zero hardcoded amounts/validity/identifier defaults; `benefits_enabled = 0` pending `O-07`), application/decision/contribution-request/ledger-backed activation/renewal_due/renewed/lapsed/cancelled lifecycle, and reversal consistency.
    - Integrated P4 bookings/memberships into `readTimeline` and expiring holds / `paid_without_seat` / membership renewal reminders into `readCrmHome` (`worker/crm/applications.ts`), added budget-safe `sweepExpiredBookingHolds` into `runCrmScheduledSweep` (`worker/crm/channels.ts`), and extended `worker/crm/merge.ts` to refuse merging a financially active loser (`loser_has_financial_history_cannot_rewrite_ledger`), enforce restricted screening authority, and atomically move/unmerge bookings, participants, and memberships (`tests/crm-p4-memberships-merge-d1.test.ts`).
29. **P4 Milestone 6 — Responsive Cross-Platform P4 Frontend UI (`94ef754` + command alignment, branch `crm/p4-operations`):**
    - Built [`src/apps/crm/bookings/BookingsView.tsx`](../../src/apps/crm/bookings/BookingsView.tsx) (incl. account-scoped visibly-unconfirmed offline booking request drafts `"Request, not confirmed"`), [`src/apps/crm/money/MoneyView.tsx`](../../src/apps/crm/money/MoneyView.tsx), and [`src/apps/crm/members/MembershipsView.tsx`](../../src/apps/crm/members/MembershipsView.tsx), wired routes/navigation/timeline links (`routes.tsx`, `CrmShell.tsx`, `RecordPanel.tsx`, `api.ts`), preserving the 5-item mobile compact bottom bar (`tests/crm-p4-client.test.ts`).
30. **P4 Milestone 7 — Expanded Commons Demo, Bounded Local Browser Concurrency & Certification Runner (`ae1bda3`, branch `crm/p4-operations`):**
    - Extended [`scripts/crm-demo/preview.mjs`](../../scripts/crm-demo/preview.mjs) (Part F) exercising all 8 P4 operational scenarios end-to-end across desktop Chromium (`1440×900`) and mobile WebKit (`390×844` light/dark), capturing 6 new P4 screenshots (35 total) with `p4OperationsVerified: true`.
    - Implemented safe bounded local browser concurrency (`UX_CONCURRENCY`, conservative default `2`, serial fallback `1`, single upfront build to prevent `dist/` races, isolated per-project ports/D1/output dirs, deterministic ordering) in [`scripts/ux-lab/project-isolation.mjs`](../../scripts/ux-lab/project-isolation.mjs) + [`scripts/certification/ux-project-isolation.test.mjs`](../../scripts/certification/ux-project-isolation.test.mjs), added separate P3/P4 UX Lab workflow specs in [`scripts/ux-lab/crm-p4-workflows.spec.mjs`](../../scripts/ux-lab/crm-p4-workflows.spec.mjs) (`--crm-p4` -> `.artifacts/ux-lab/crm-p4-baselines/`, preserving all existing accepted baselines untouched), and authored [`scripts/verify-p4-operations.mjs`](../../scripts/verify-p4-operations.mjs).
31. **P4 Milestone 8 — Targeted Integrity & Certification Review Corrections (`c148b59`, `crm/p4-operations`):**
    - **Finding 1 (Financial integrity — `shared/crm/operations.ts`, `worker/crm/money.ts`, `worker/crm/bookings.ts`):** Derived booking settlement eligibility strictly from authoritative agreed price (`unit_amount_minor * seats`), currency, and ledger (`computeBookingAgreedDue`) rather than arbitrarily smaller payment requests; implemented deterministic per-request allocation (`allocatePaymentRequests`) with per-row `rev` fences; added atomic `buildFinancialSnapshotFence` covering ledger count/sum, open payment requests, and pending refunds across concurrent receipts, reversals, and refunds.
    - **Finding 2 (Membership integrity — `migrations/0050_crm_membership_periods.sql`, `worker/crm/memberships.ts`, `worker/crm/money.ts`):** Added additive immutable migration #50 (`crm_membership_periods`, SHA-256 `19a5b458fc4fc9c75874969fec78feb9718a8ad2674ce5e8d72c231ddafe0cf0`, registered across `migrations.json`, `release-preflight`, `release-rehearsal`); enforced `crm.finance.record` across coarse auth, replay auth, and SQL commit fences on `membership.activate` and `membership.renew`; preserved frozen historical period requirements across scheme price updates; ensured refunds and reversals invalidate unsupported active periods from latest backwards without leaving unsupported active periods.
    - **Finding 3 (Booking integrity — `worker/crm/bookings.ts`, `src/apps/crm/api.ts`):** Switched transactional hold/offer expiry checks and allocation updates to current SQLite DB time (`SQLITE_NOW_MS`); fenced edition policy/state/rev, capacity, booking revision, and authoritative ledger payment eligibility; refused unconfigured consequential policies (`price_option_required_pending_O05`, `booking_price_unconfigured_pending_O05`, `cancellation_policy_unconfigured_pending_O06`) without inventing owner policies; completed paid-booking cancellation refund-review metadata & Event seat projection release.
    - **Finding 4 (Authorization — `worker/crm/bookings.ts`, `worker/crm/money.ts`, `worker/crm/memberships.ts`):** Enforced current linked-record `ReadGate` (Person + Event) and capability checks on consequential command replay (`authorizeReplay`), financial reads (`readMoneyOverview` gating payment evidence strictly behind `crm.finance.read` so refund-only approvers see refund requests only), restricted screening reads/writes, and commit `recordExpect` paths.
    - **Findings 5 & 6 (Certification runner — `scripts/certification/p4-runner-lib.mjs`, `scripts/verify-p4-operations.mjs`, `scripts/certification/p4-runner.test.mjs`):** Corrected the A-24 SI-01 allowlist to match the exact 3 documented `(file, testName, signature)` tuples from `docs/crm/12-OPEN-DECISIONS.md` and `docs/crm/00-README.md`, rejecting new failures, skipped tests, incomplete file counts, and unrelated failures; enforced record-then-independent-non-record-verify for new P3/P4 visual references (`recordMode === false` verified separately), SHA-256 preserved-baseline integrity checks, exact 18-project matrix coverage validation across all 3 matrices, and explicit `GENERATED_REFERENCE_NOT_HUMAN_ACCEPTANCE` provenance.
32. **P4 Milestone 9 — Pre-Certification Review Closures & Comprehensive Certification Hardening (`812ba53`..`e7b7173`, `crm/p4-operations`):**
    - **Canonical Edition Authority (`812ba53` — `worker/crm/bookings.ts`, `src/apps/crm/api.ts`, `tests/crm-p4-hardening-d1.test.ts`):** Validated `edition.upsert` updates against the existing edition's canonical `programme_slug` and `event_record_id` in `plan`, `authorizeReplay`, SQL `UPDATE WHERE` predicates, fences, and projection expectations; hid unreadable restricted editions (`not_found`), refused cross-record hijacks (`edition_event_mismatch`), locked programme reassignment once bookings exist (`edition_programme_locked_with_bookings`), and covered all hijack/move paths in `tests/crm-p4-hardening-d1.test.ts`.
    - **Complete Selftest Discovery (`812ba53` — `scripts/certification/p4-runner-lib.mjs`, `scripts/verify-p4-operations.mjs`, `scripts/certification/p4-runner.test.mjs`):** Replaced the 7-file subset with dynamic discovery + TAP validation over all **18** applicable certification and access selftest files (**164/164** assertions).
    - **UX Matrix Contention & Visual Determinism Fixes (`0d033af`, `8b7424c`, `df5dba5`, `e7b7173`):**
      - Fixed `wrangler dev` port `9229` collisions during parallel runs by allocating ephemeral `--inspector-port` values (`scripts/phase4-fixture.mjs`) and prevented premature `provenance.json` writes when `--record` fails (`scripts/ux-lab/project-isolation.mjs`).
      - Fixed a genuine P3 compact/tablet layout clip on the `Channels` button in `src/apps/crm/conversations/ConversationsView.tsx` (`flex-wrap`), pointed S0/P1/P2 CRM Core P4-navigation references to `.artifacts/ux-lab/crm-core-p4-baselines/` while keeping historical P2 `.artifacts/ux-lab/crm-baselines/` preserved untouched (`scripts/ux-lab/playwright.config.mjs`, `scripts/qa-ux.mjs`, `scripts/verify-p4-operations.mjs`).
      - Stabilized dynamic random UUID table rendering (`font-mono` + `data-ux-random-id="true"`), `<time>` wrappers on dates (`BookingsView.tsx`, `MoneyView.tsx`, `MembershipsView.tsx`, `crm-p4-workflows.spec.mjs`), P2 per-tuple transactional consent fixture scope (`crm-workflows.spec.mjs`), compact Firefox `CrmGrid` select wrapping (`CrmGrid.tsx`), D1 sequence `rev` masking (`MergeCompareDialog.tsx`), WebKit empty date input midnight rollover (`crm-workflows.spec.mjs`), and macOS sleep assertion `keepAwake: true` (`verify-p4-operations.mjs`).

---

33. **P5A Milestone 1 — Integration audit, cross-repository contract, migration `0051` and receiver (`37f7dfb`, `crm/p5-payments`):**
    - Audited the live Rebirth booking engine on website `main` `204d874` (hosted Payment Pages `hosted_bookings`, Shared Ground `bookings`/ledger, `booking_sync_outbox`, cron, webhook, admin; legacy `gathering_bookings` in `tcg-patrons` with `GATHERING_CHECKOUT=off` excluded). Found SD-01 (refund leaves a positive owed balance) and SD-02 (missing revision bumps); see `12-OPEN-DECISIONS.md`.
    - Wrote [`../integrations/rebirth-bookings.md`](../integrations/rebirth-bookings.md) (booking sync v2; identical website copy) and [`contracts/crm-p5a-v1.md`](contracts/crm-p5a-v1.md); recorded A-29 and P-25–P-28.
    - Added `migrations/0051_crm_external_bookings.sql` (server-only `crm_ext_*`), `shared/crm/externalBookings.ts`, `worker/crm/externalBookings.ts` (`PUT /api/integrations/bookings`, five commands, four reads), the `edition.upsert` external-Event guard and the `/api/crm/status` `externalBookings` flag; release preflight/rehearsal migration count 50 → 51.
34. **P5A Milestone 2 — Website sender v2 (`7da0618`, website `integration/rebirth-workspace`):** migration `0008_workspace_sync.sql`; frozen per-revision payloads from one batch read; integer minor units; drift pass; hosted backfill; 409 conflict bump; starvation-safe ordering; leader-only resync with revision floor. Payment engine, checkout, pricing and production configuration unchanged.
35. **P5A Milestone 3 — Cross-repository end-to-end (`37961de`):** `scripts/verify-rebirth-integration.mjs` runs the real website engine and sender against the built Workspace Worker under `wrangler dev` with disposable D1.
36. **P5A Milestone 4 — CRM and Workspace experience (`ef964b5`):** CRM Bookings sub-view and dialog, People panel tab, Workspace Event slot; isolated `--crm-p5a` UX-lab mode and `scripts/ux-lab/crm-p5a-external.spec.mjs`.

## Baseline & Screenshot Provenance

| Artifact Set | Source & Method | Coverage | Status |
|---|---|---|---|
| **Original Workspace baselines** (`.artifacts/ux-lab/baselines/`) | Unmodified isolated checkout of `38c388ac1787b0ff14e8e26d7abd1bf8c6bd0444` (`fingerprint: 87796aa3f5f95da3ee1aa6f37004690d58da32cea00e0d51373e32429101b1ec`, recorded `2026-11-25T01:21:51.352Z`) | 6 desktop projects verified unchanged (original 12 desktop/tablet baselines preserved untouched) | **Desktop 6/6 pass** `maxDiffPixels: 0` |
| **Corrected compact Workspace baselines** (`.artifacts/ux-lab/baselines-compact-a11y-fix/`) | Isolated detached checkout of `38c388a` (`baseFingerprint: 87796aa3...`) + ONLY `src/core/views/DatabasePage.tsx` compact patch (`patchSha256: 7a02a0ae2a79104a8116fa265b0eb35f5e85c0de0c9818db007333ee45638379`, recorded `2026-11-25T06:44:09.353Z`) | 6 compact `390×844` projects (`website-inbox.png`, `compact-a11y-fix.patch`, `provenance.json`) | **6/6 pass** `maxDiffPixels: 0` + WCAG 2.2 AA axe |
| **Corrected tablet Workspace baselines** (`.artifacts/ux-lab/baselines-tablet-a11y-fix/`) | Isolated detached checkout of `38c388a` (`baseFingerprint: 87796aa3...`) + ONLY `src/core/views/DatabasePage.tsx` `shrink-0` wrapper patch (`patchSha256: 3c5edf178569c004378dd39c8b88a79b0df7270675485cfb202b9cc5df88261b`, recorded `2026-11-25T12:43:46.939Z`) | 6 tablet `820×1180` projects (`website-inbox.png`, `tablet-a11y-fix.patch`, `provenance.json`) | **6/6 pass** `maxDiffPixels: 0` + WCAG 2.2 AA axe |
| **CRM explicit visual baselines** (`.artifacts/ux-lab/crm-baselines/`) | Preserved historical P2 baselines recorded via `npm run qa:ux -- --crm --record --skip-build` on `494fdb8` (`2026-11-26T15:08:58.285Z`, fingerprint `4da6f6b0b6975684eb2fd53415a549883b97356309ab0c9413f5c1146fd9edb4`) | All 18 projects × 9 PNGs = **162 visual references** (`crm-home.png`, `crm-settings-capabilities.png`, `crm-access-denied.png`, `crm-people.png`, `crm-conversations.png`, `crm-pipelines.png`, `crm-patrons.png`, `crm-merge-preview.png`, `crm-merge-history.png`) + `provenance.json` | **Preserved untouched** (`preserved_baselines_integrity` `diffs: []` on `e7b7173`) |
| **CRM Core P3/P4-nav visual references** (`.artifacts/ux-lab/crm-core-p4-baselines/`) | Separate generated references recorded (`ux_crm_core_record_18`) and independently non-record verified (`ux_crm_core_18`) on `e7b7173` (`2026-11-29T02:47:16.566Z`, fingerprint `b5362a38...`); reflects intentional P3/P4 nav changes (`CrmShell` Bookings/Money/Memberships items, `AccessSettings` & `ConversationsView` Channels link + mode indicator) (`GENERATED_REFERENCE_NOT_HUMAN_ACCEPTANCE`) | All 18 projects × 9 PNGs = **162 visual references** + `provenance.json` | **18/18 record & 18/18 independent verify passed (`108/108` tests, `0` failures)** |
| **CRM P3/P4 visual references** (`.artifacts/ux-lab/crm-p4-baselines/`) | Separate generated references recorded (`ux_crm_p4_record_18`) and independently non-record verified (`ux_crm_p4_verify_18`) on `e7b7173` (`2026-11-29T02:17:06.001Z`, fingerprint `b5362a38...`) (`GENERATED_REFERENCE_NOT_HUMAN_ACCEPTANCE`) | All 18 projects × 4 PNGs = **72 visual references** (`crm-p3-channels.png`, `crm-p4-bookings.png`, `crm-p4-money.png`, `crm-p4-memberships.png`) + `provenance.json` | **18/18 record & 18/18 independent verify passed (`36/36` tests, `0` failures)** |
| **Commons demo screenshots** (`.artifacts/crm-demo/`) | Generated by `npm run demo:crm -- --check` on `e7b7173` (`CRM_ENABLED=true`, `WORKSPACE_ENV=local-test`) | **35** light & dark desktop, tablet, and compact mobile walkthrough PNGs + `ready.json` (`p2MergeVerified: true`, `p3CommunicationsVerified: true`, `p4OperationsVerified: true`) | **Passed on `e7b7173`** |

---

## P5B Checkpoint (2 Dec 2026, `crm/p5-payments`)

Starting point `cdf037d` (P5A-R). Milestones: `6464899` backend (migration `0053`, transport, links, webhooks, ledger,
refund evidence, read service), `d7dd568` independent-review fixes, UI, contract, runbook and demo, `711212f`
checkpoint, `d39cf79` documented provider payload shapes, three budget-gated recovery items per scheduled run,
concurrency/renewal/budget tests. Final gate below ran on `d39cf79`. Local evidence only: fictional records, disposable databases, simulated provider and a
stubbed Razorpay transport; no credentials, network calls to providers, remote databases or notifications.

| Check | Command | Result |
|---|---|---|
| Razorpay documentation | Official pages fetched 2 Dec 2026: Payment Links create and fetch-all (`/docs/us/` variant), cancel, Payment Links webhook payloads, refund webhook payloads, webhook validation and best practices (India) | Verified and unverified facts split in `crm-p5b-v1` §3. Finding: payment `notes` is `[]` in the documented payload, so capture matching uses the link `reference_id`; fixtures, demo and UX spec switched to the documented shape. Unverified items listed under O-32 |
| Independent review (subagent, read-only) | Financial integrity and security review of `6464899` | 3 important + 4 minor findings; **all 7 fixed** in `d7dd568` with tests (stuck `cancelling` links, missing `changes()` fences, refund backed by held money, abandoned intents, late linkage / non-native evidence, `apply_unmatched` currency, non-2xx for verified bodies) |
| P5B unit + D1 | `npx vitest run tests/crm-p5b-payments.test.ts tests/crm-p5b-native-payments-d1.test.ts` | **8/8**, **22/22** (incl. concurrent link creation, renewal with frozen periods, D1 budget/backlog) |
| D1 budget and backlog | same D1 file → `.artifacts/crm-p5b/budget.json` | Signed capture webhook end to end **15/45** binding calls; 51-event backlog (11 native, 40 from other systems) drained in **45** scheduled runs at up to 3 items each (≈ 11 h at 15 min), peak **28/45** per run, no budget exhaustion; "process now" 5 events **26/45**. At 1 item per run the same backlog took 131 runs, so recovery was raised to 3 budget-gated items |
| Complete application suite (A-24) | `npx vitest run` | `d7dd568`: **257 files, 2,432/2,432** (1,674 s); final `d39cf79`: **257 files, 2,435/2,435** (1,643 s). No SI-01 or SI-02 failure occurred in either run (both remain open; clean runs do not resolve them) |
| Typecheck / build | `npm run typecheck`; `npm run build` | pass |
| Certification + access selftests | `node --test scripts/certification/*.test.mjs scripts/access/selftest.mjs` | First run (`d7dd568`) **163/164**: `release-rehearsal` still pinned 52 migrations (missed count update); `RELEASE_MIGRATION_COUNT` set to 53 → **164/164**; final `d39cf79` **164/164** |
| Release preflight | `npm run release:preflight` | **17 PASS / 0 FAIL** (53 immutable migration hashes) |
| Migrations | `npm run db:migrate:local` | `0053` applied after `0001`–`0052`; earlier hashes unchanged |
| Pack | `node scripts/_validate-tcg-pack.mjs` | ok (20 databases, 78 views, 38 pages; unchanged) |
| Cross-repository Rebirth | `WEBSITE_REPOSITORY_PATH=../the-common-ground-p5ar node scripts/verify-rebirth-integration.mjs` | **9/9** on both gates (P5A-R behaviour preserved) |
| Studio demo | `npm run demo:studio -- --check` | passed (`d7dd568`, `d39cf79`) |
| Commons CRM demo | `npm run demo:crm -- --check` | passed (also on final `d39cf79` with the documented payload shape), with Part G: successful simulated payment, duplicate events, invalid signature, partial receipts, late capture → paid without seat, unmatched payment, international hold, refund created/processed/reordered → dual-controlled refund, ambiguous creation recovered by reference, disabled Razorpay account. First run failed on the demo's own wrong expectation (one ₹2,000 receipt on a ₹5,000 obligation is correctly part-paid); scenario corrected to two receipts |
| P5B browser check (targeted) | `npm run qa:ux -- --crm-p5b --project chromium-compact-light firefox-tablet-dark webkit-desktop-light webkit-compact-dark` | **4/4** on `d7dd568`-era build and again **4/4** on `d39cf79` (functional, axe WCAG 2.2 AA, control geometry, 320 px reflow, 200 % text). Earlier single-project run failed on the spec's invented provider link id (correctly flagged as an identity conflict); spec corrected |
| Push safety | GitHub API | Workspace: 0 workflows, 0 hooks, 0 deployments, no `.github` |

**Not run:** the full 18-project browser matrices (due at P6, A-28), real devices, any provider sandbox or live call,
remote migration, deployment. Rebirth sync stays disabled (O-22).

## P5A-R Reconciliation Checkpoint (2 Dec 2026)

**Baselines.** Workspace `crm/p5-payments` start `d9f0e4a0d545fc15de0c93c5d5b0b61abff9190b` (local = remote; working tree
held the two unfinished UI edits, which did not compile). Website `main` `a388245e766d923cf21ba5fbf32fa49f20346955`
(isolated worktree `~/Desktop/the-common-ground-p5ar`). Report: [`P5A-R-RECONCILIATION.md`](P5A-R-RECONCILIATION.md).

**Outcome.** The released Rebirth backend already contains the P5A sender (contract and `0008` byte-identical to
`702b040`) and the SD-01 correction (superseding `3b5a0a2` and local `b79fcc4`). No website code or migration change
was needed; the website change is the mirrored contract on review branch `review/p5a-r-workspace-contract`.
Workspace: collection-hold indicator and report split (P-32), coverage states on every imported-booking surface
(P-33, finishing the paused UI work), contract/runbook corrected to the real cadence (P-34), O-27 resolved, O-28/O-29,
SD-01/SD-02 updated, WF-01 and O-31 added.

| Check | Command | Result |
|---|---|---|
| Website relay suite, `main` `a388245` | `npm --prefix services/form-relay test` | Run 1: **125/126** (D6 full-plan drain); run 2: **126/126** ; review branch (docs only): **126/126** |
| Website settlement / migration tests, `main` | `python3 -m unittest discover -s tools -p test_reconcile_rebirth_settlements.py` | **3/3** |
| Website migrations on throwaway local D1 | `npx wrangler@4.158.0 d1 migrations apply tcg-bookings-live --local --persist-to <scratch> --config services/form-relay/wrangler.booking-live.jsonc` | `0001`–`0010` applied; no website migration added (next free `0011`). Workspace: no new migration; preflight hashes unchanged |
| D6 alone, `main` | `node --test test/booking-round2.test.mjs` ×6 | **4 failed, 2 passed** (31–32/32); probe with deadline raised: full-plan drain 362–400 of 380 simulated minutes → WF-01 (website-owned, not changed) |
| Sync step under the released scheduler | `WEBSITE_REPOSITORY_PATH=../the-common-ground-p5ar node scripts/rebirth-sync-budget.mjs` (timeouts simulated as immediate errors) | 65 groups, one Workspace slot (65 min at `* * * * *`, 130 at `*/2`; deployed trigger not visible here); 53-row backfill = 53 slots, peak **32** combined, 12 deferred during backfill; steady state 0 deferred, peak 28; capacity change next slot, drift-only change 2nd–3rd slot; receiver 500 / down / timeout: peak **12**, 1 request per slot, revision kept, 80/80 slots |
| SD-01 reproduction, `main` | `WEBSITE_REPOSITORY_PATH=../the-common-ground-p5ar node scripts/rebirth-sd01-repro.mjs` | Full and advance: owed ₹0, cancelled, places 1 → 0, no open link, no overdue, no guest email (team alert only) |
| Cross-repository E2E, `main` sender | `WEBSITE_REPOSITORY_PATH=../the-common-ground-p5ar node scripts/verify-rebirth-integration.mjs` | **9/9** (new: hold-kind mirror check, legacy disposition, Dashboard refund → collection paused through the real refund handler); stub updated for the release's link validation |
| P5A unit + D1 | `npx vitest run tests/crm-p5a-*` | **9/9**, **12/12**, **19/19** |
| Affected CRM / AI / MCP suites | `npx vitest run tests/crm-*.test.ts tests/assistant-registry.test.ts tests/website-mcp-d1.test.ts tests/phase6-mcp-preview-d1.test.ts tests/mcp-oauth-security.test.ts` | **40 files, 194/194** |
| Typecheck / build | `npm run typecheck`; `npm run build` | pass |
| Certification + access selftests | `node --test scripts/certification/*.test.mjs scripts/access/selftest.mjs` | **164/164** |
| Release preflight | `npm run release:preflight` | **17 PASS / 0 FAIL** (no new migration) |
| Pack | `node scripts/_validate-tcg-pack.mjs` | ok (20 databases, 78 views, 38 pages; unchanged) |
| P5A browser check (targeted) | `npm run qa:ux -- --crm-p5a --project chromium-compact-light firefox-tablet-dark webkit-desktop-light webkit-compact-dark` | **4/4** projects (functional, axe WCAG 2.2 AA, control geometry, 320 px reflow, 200 % text via `health()`), 0 flaky, `sourceUnchanged: true`. First attempt at `--concurrency=2`: fixture start-up "Network connection lost" before any test (0 run); serial rerun found a layout-specific assertion in the new spec (compact cards show the indicator label, not the Owed column), corrected in the spec, then 4/4 |
| Push safety | GitHub API | Website: only workflow `verify` lives on `devin/*` branches (absent on `main`); 0 deployments, 0 hooks. Workspace: 0 workflows, 0 hooks, 0 deployments, 0 check runs on `d9f0e4a` |

**NOT RUN:** full Vitest (A-28: no shared-infrastructure change; mandatory by P5B completion), the full 18-project
P5A/P4/core/Workspace matrices (P6), real devices and assistive technology, sandbox shadow sync, any production
read or step, the website-intake joint check (O-30, unchanged). SI-01 and SI-02 not observed in these runs (no full
run was made).

**Production boundaries kept.** No live database, deployment, migration, secret, provider, DNS, WAF, payment, refund
or email action; fictional records and disposable databases only; no AI provider called.

## P5A Review Closure Checkpoint (1 Dec 2026)

**Baselines.** Workspace `crm/p5-payments` @ `c4044803c9a45027fb8356830e6c8f41f29c6668` → `ef1824a` (code), `8a72fd2`
(docs), plus this record. Website `integration/rebirth-workspace` @ `18cddcfabf792c25b26ff0822d47b441d4999ee8` →
`702b0401d579a416b7ca3243fe9a9fc804ae7735`. Website `fix/rebirth-refund-integrity` from `main` `9a9a490` →
`3b5a0a2bbad92dca288853d74fce547150bb1fd6`. Website `main` has no booking-engine change since `204d874` (SD-01 open there).

**Three separately reviewable deliveries.**

1. *Rebirth SD-01 correction* (website `fix/rebirth-refund-integrity`, `3b5a0a2`): explicit refund intent (cancel /
   reduce / overpayment), unexplained Dashboard refunds recorded and collection paused (`refund_unreconciled`), `refund.created`
   and `refund.failed` handled, cumulative matching, whole-booking cancel/credit fixed, attendee validated, one reversal per
   attendee, approval fenced against concurrent decisions, send-time recheck of queued balance emails, stale balance links
   closed, overpayments flagged. No migration. Detection queries and repair plan: website `docs/shared-ground/REFUND-INTEGRITY.md`.
2. *Workspace hardening* (`ef1824a`, migration `0052`): linked-record visibility and canonical record kinds for every read
   and command, finance decided at the final read boundary, record/link/assignee fences, replay re-authorisation; event
   messages, ambiguous-credential refusal, earlier money kept, append-only payments, quarantine review semantics; report
   completeness/freshness and money-moved breakdown.
3. *Sender hardening* (website `integration/rebirth-workspace`, `702b040`): event messages, per-revision acknowledgements,
   environment must match payment mode.

| Check | Command | Result |
|---|---|---|
| SD-01 before/after, real paths | `WEBSITE_REPOSITORY_PATH=… node scripts/rebirth-sd01-repro.mjs` | `main` `9a9a490`: full and advance plans owe ₹7,500 after a full refund, confirmed, place held, advance link payable, 3 guest reminders, overdue + team alert. Fix: owed ₹0, cancelled, place freed, link closed, no email, no flag |
| Refund integrity tests (website, fix branch) | `node --test test/refund-integrity.test.mjs` | **8/8**; the same file on `main`: **0/8** |
| Relay suite, fix branch | `node --test test/*.test.mjs` | **75/75** (67 baseline + 8) |
| Relay suite, integration branch | same | **76/76** (67 + 9 sync; 3 new sync tests fail on the previous `sync.js`) |
| Throwaway merge fix → integration (never committed, worktree removed) | `git merge --no-commit`; one import-line conflict in `admin.js` resolved locally | **84/84**; SD-01 repro fixed on the combined code; cross-repo E2E **7/7** |
| Admin page at phone width (fix branch) | Playwright, rendered real admin page | New "Refund needs a decision" fieldset fits 390 px (no overflowing child); page-wide horizontal scroll from existing tables is pre-existing (331 px on `main`) |
| P5A authorization + sync integrity (D1) | `npx vitest run tests/crm-p5a-authorization-d1.test.ts` | **19/19**, both permission modes; authority changes injected between first and final read checks and between plan and commit; mutation check: finance-at-start-only and kind-check removal each fail tests |
| P5A suites | `tests/crm-p5a-*` | **34/34** |
| Affected CRM suites | `crm-p5a-*`, `crm-p4-*`, `crm-routes`, `crm-client-contract`, `crm-grants-d1`, `crm-disable-revocation-d1` | **13 files, 76/76** |
| Typecheck / build | `npx tsc --noEmit`; build inside the E2E and UX runs | pass |
| Certification + access selftests | `node --test scripts/certification/*.test.mjs scripts/access/selftest.mjs` | **164/164** |
| Release preflight | `node scripts/release-preflight.mjs` | **17 PASS / 0 FAIL**, 52 immutable migration hashes (`0052` sha256 `0dedddcb…b7b4`) |
| Cross-repo E2E | `WEBSITE_REPOSITORY_PATH=../the-common-ground-p5a node scripts/verify-rebirth-integration.mjs` | **7/7** (new: event message with no booking change) |
| Full Vitest (A-28) | `npx vitest run` | **255/255 files, 2,399/2,399 tests**, 1,560 s, no SI-01/SI-02 failure |
| P5A UX matrix | `npm run qa:ux -- --crm-p5a` | **18/18** projects, 0 flaky, `sourceUnchanged: true`, source `8a72fd2`, fingerprint `24623416…200c`; new completeness and money-moved panels covered |
| Website-intake joint check | `NODE_EXTRA_CA_CERTS=.artifacts/website-https/cert.pem WEBSITE_REPOSITORY_PATH=../the-common-ground-launchfixes node scripts/verify-website-integration.mjs --skip-build` | **6/6 against `codex/website-launch-fixes` `38ef9e3`** (the branch the contract copy matches). Cannot pass against website `main` (contract changed on 30 Nov; relay migration `0004` differs). Recorded as C-05 / O-30; nothing merged |
| SI-02 investigation | form-operations file alone ×3, four concurrent copies ×2 | all 165 executions pass, slowest 2.4 s (30 s limit): the run-1 timeouts were stalls, not load slowness; not reproduced; separate from SI-01 |
| Push safety | GitHub API after each push | 0 check runs, 0 statuses, 0 deployments on `3b5a0a2`, `702b040`; the website's only workflow (`verify`, test-only) lives on `devin/*` branches and triggers on `main`/`devin/**` |

**Not re-run (A-28, no material change):** P4 and core CRM UX matrices (integration off in those modes; no shared
component changed), Workspace UX matrix, real devices and assistive technology, any production step.

**Production boundaries kept.** No live or test Cloudflare database read or changed, no Worker deployed, no secret,
DNS, Razorpay, Resend or Cloudflare Access change, no real payment, refund or email; all evidence on disposable local
databases and stubbed providers with fictional people. Nothing pushed to any `main`; no merges.

## P5A Checkpoint (1 Dec 2026, `crm/p5-payments`)

Not a certification run: targeted gates per A-28. Commands and results from the actual runs:

| Gate | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | PASS |
| Build | `npm run build` | PASS |
| P5A receiver D1 + unit | `npx vitest run tests/crm-p5a-external-bookings-d1.test.ts tests/crm-p5a-external-bookings.test.ts` | **14/14** |
| Affected CRM suites | `crm-p4-bookings-d1`, `crm-p4-hardening-d1`, `crm-client-contract`, `crm-isolation`, `crm-routes`, `crm-api-d1`, `crm-contract`, `crm-grants-d1`, `assistant-registry` | **43/43** |
| Certification selftests | `node --test scripts/certification/*.test.mjs scripts/access/selftest.mjs` | **164/164** |
| Release preflight | `npm run release:preflight` | **17 PASS / 0 FAIL** (51 migration hashes) |
| Pack | `node scripts/_validate-tcg-pack.mjs` | ok (20 databases, 78 views, 38 pages; unchanged) |
| Migrations | all 51 applied to fresh disposable D1 (audit fixture and `wrangler d1 migrations apply --local`) | PASS |
| Website relay tests | `node --test services/form-relay/test/*.test.mjs` (website branch) | **74/74** (67 before + 7 new) |
| Cross-repository E2E | `WEBSITE_REPOSITORY_PATH=… node scripts/verify-rebirth-integration.mjs` | **6/6** |
| P5A browser checks | `npm run qa:ux -- --crm-p5a --concurrency=3` | **18/18** projects (Chromium, Firefox, WebKit × compact/tablet/desktop × light/dark): functional, axe WCAG 2.2 AA, control geometry, 320px reflow, 200% text |
| P4 regression (integration off) | `npm run qa:ux -- --crm-p4` on chromium-desktop-light, firefox-compact-light, webkit-tablet-dark | **6/6**, P4 visual references at `maxDiffPixels: 0` |
| Core CRM regression (integration off) | `npm run qa:ux -- --crm` on chromium-compact-dark, firefox-desktop-light, webkit-compact-light | **18/18**, visual references unchanged |
| Workspace regression | `npm run qa:ux` on chromium-desktop-light | **108/108** against preserved Workspace baselines |
| Full Vitest (run 1) | `npx vitest run` | 253/254 files, **2,377/2,379** tests. Two load timeouts (30 s) in `tests/phase8-form-operations-d1.test.ts` ("returns operational counts… permissions false", "uses a form-keyed journal index…"); the file passes **15/15** twice in isolation (11.7 s). Same file and timeout signature as SI-01 but different test names: recorded under SI-01 for the reviewer (A-24), not tolerated silently. |
| P5A browser checks after follow-ups (`1d2db33`) | `npm run qa:ux -- --crm-p5a --concurrency=3` | **18/18** projects |
| Cross-repository E2E rerun (`1d2db33`, website `18cddcf`) | `node scripts/verify-rebirth-integration.mjs --skip-build` | **6/6** (mirrored contract identical) |
| SD-01 reproduction | `WEBSITE_REPOSITORY_PATH=… node scripts/rebirth-sd01-repro.mjs` | Defect reproduced (reminders + overdue for a refunded guest); workaround verified (owed ₹0, nothing sent) |
| Website intake joint check | `scripts/verify-website-integration.mjs` against website `integration/rebirth-workspace` | **Pre-existing failure, not P5A:** its mirrored-contract assertion fails (`the-common-ground.md` ≠ website `INTEGRATION-WORKSPACE.md`, C-05; neither file changed in P5A). With only that assertion skipped in a temporary copy, "HTTPS form, durable delivery and browser retry" PASS, then the Patron step needs `relay_emails.scheduled` from relay migration `0004_patron_receipt_recovery.sql`, which exists on website `codex/website-launch-fixes` but not on website `main`. Workspace-side intake is covered by `tests/website-ingest-d1.test.ts` in the full runs. |
| Full Vitest (run 2, same source) | `npx vitest run` | **254/254** files, **2,379/2,379** tests, **0** failed, **0** skipped (1,624 s) |

**NOT RUN:** the comprehensive 18-project P4/core/Workspace matrices (scheduled for P6 per A-28; only the samples above ran); real devices and assistive technology; production inventory, backups, migrations, deployments, secrets or any live Rebirth/Razorpay/Resend interaction; the complete website-ingest joint check (blocked by pre-existing website branch divergence, see table).

**Production boundaries kept:** no access to `tcg-booking-live`, `tcg-bookings-live`, Razorpay, Resend, Cloudflare Access or DNS; no secrets read or written; pushes to `crm/p5-payments` and `integration/rebirth-workspace` only (both repositories have no workflows, webhooks, check runs or deployments; verified before and after pushing).

## P4 Comprehensive Certification Checkpoint (29 Nov 2026, `crm/p4-operations` @ `e7b7173`)

Executed complete local certification via `node scripts/verify-p4-operations.mjs --serial` (`UX_CONCURRENCY=1` serial fallback after overnight system sleep & transient concurrency failures under `UX_CONCURRENCY=2` in earlier runs) on commit `e7b7173a379376e8a771b29b47d55707a2eba68c` (`sourceFingerprint`: `b5362a38c50edb8d0e0077a1d242f87565aa9050cd658572f7ac24b233b4ced2`; `sourceUnchanged: true` throughout):

- **Full Report (`.artifacts/p4-certification/report.json`):** **`PASSED` (15/15 gates, `passed: true`, `2026-11-28T23:19:05.563Z` -> `2026-11-29T03:08:11.184Z`)**:
  - `typecheck`: `npm run typecheck` (`tsc --noEmit`) — **PASS** (`2.1s`).
  - `build`: `npm run build` (Worker + client + `iife` `sw.js`) — **PASS** (`3.2s`).
  - `migrations_disposable_d1`: Fresh disposable D1 applied all **50** immutable migrations cleanly; **13/13** P4 operational `crm_*` tables verified (`crm_membership_periods` included) — **PASS** (`11.7s`).
  - `cert_selftests`: All **18** discovered certification & access selftest files (`scripts/certification/*.test.mjs` + `scripts/access/selftest.mjs`) — **164/164** assertions passed (`0` fail, `0` skipped, `0` cancelled) — **PASS** (`17.5s`).
  - `release_preflight`: `npm run release:preflight` — **17 PASS / 0 FAIL**, **50** immutable migration hashes, production config clean — **PASS** (`0.2s`).
  - `tcg_pack`: `node scripts/_validate-tcg-pack.mjs` (**20** databases, **209** fields, **78** views, **38** pages, **17** templates, **1** link) — **PASS** (`0.0s`).
  - `vitest_full_a24`: Full Vitest suite under strict A-24 / exact 3-test SI-01 allowlist — **252/252** test files, **624/624** suites, **2,365/2,365** tests passed (**0** failed, **0** pending, **0** skipped, **0** SI-01 retries required) — **PASS** (`1,578.1s`).
  - `demo_studio`: `npm run demo:studio -- --check` (`Seeded 36 records and 19 views`, `.artifacts/studio-demo/run-0z3anW`) — **PASS** (`24.4s`).
  - `demo_crm`: `npm run demo:crm -- --check` (**35** screenshots across desktop Chromium, tablet Chromium, and mobile WebKit light/dark; `p2MergeVerified: true`, `p3CommunicationsVerified: true`, `p4OperationsVerified: true`) — **PASS** (`52.3s`).
  - `ux_workspace_18`: Complete 18-project Workspace CRM-off UX matrix against preserved Workspace baselines — **18/18** projects, **1,944/1,944** expected (`0` unexpected, `0` skipped, `0` flaky, `coverage.complete: true`) — **PASS** (`8,468.9s`).
  - `ux_crm_p4_record_18`: CRM P3/P4 18-project UX matrix reference recording — **18/18** projects, **36/36** expected (`72` PNGs in `.artifacts/ux-lab/crm-p4-baselines/`, `recordMode: true`) — **PASS** (`521.9s`).
  - `ux_crm_p4_verify_18`: Independent non-record CRM P3/P4 18-project verification — **18/18** projects, **36/36** expected (`0` unexpected, `recordMode: false`) — **PASS** (`516.9s`).
  - `ux_crm_core_record_18`: CRM Core S0/P1/P2 18-project UX matrix reference recording — **18/18** projects, **108/108** expected (`162` PNGs in `.artifacts/ux-lab/crm-core-p4-baselines/`, `recordMode: true`) — **PASS** (`1,293.6s`).
  - `ux_crm_core_18`: Independent non-record CRM Core 18-project verification — **18/18** projects, **108/108** expected (`0` unexpected, `recordMode: false`) — **PASS** (`1,254.5s`).
  - `preserved_baselines_integrity`: Verified `.artifacts/ux-lab/baselines/`, `baselines-compact-a11y-fix/`, `baselines-tablet-a11y-fix/`, and P2 `crm-baselines/` unchanged (`diffs: []`) — **PASS** (`0.0s`).

### Remaining Gates, Policy Decisions & Explicit `NOT RUN` Scope (Unchanged Stop Boundary)

1. **Human visual acceptance (`GENERATED_REFERENCE_NOT_HUMAN_ACCEPTANCE`):** Separate generated references in `.artifacts/ux-lab/crm-p4-baselines/` (72 PNGs) and `.artifacts/ux-lab/crm-core-p4-baselines/` (162 PNGs) require Paul/ChatGPT visual sign-off; historical P2 `.artifacts/ux-lab/crm-baselines/` remain untouched for side-by-side comparison.
2. **Unresolved owner/provider policy gates (fail-closed until decided):** `O-04` (WhatsApp WABA/number), `O-05` (edition capacity/hold/group/confirm policy), `O-06` (cancellation/screening policy), `O-07` (Common Roots contribution/validity/identifier & benefits — benefits disabled), `O-09` (refund dual-approval threshold — independent approval always required when unconfigured), `O-10` (statutory receipts/GST not generated), `O-14`/`C-03` (foreign contributions blocked), `O-17` (retention/erasure), `O-20`/`O-21`/G3 (Zoho Mail production transport blocked outside `local-test`).
3. **External `NOT RUN` gates (out of scope at P4 boundary):** real physical hardware (Emulated WebKit is not real iOS Safari), native 400% OS zoom, human assistive-technology assessment, real payment/messaging provider APIs (P5/live providers), and remote D1 migrations / production activation / deploy.
4. **Docs-only trailing commit note:** This `docs/crm/PROGRESS.md` update is committed on top of `e7b7173` with zero application, migration, test, or harness code changes; full certification report and baseline provenance artifacts match code commit `e7b7173`.

---

## P3 Verification & Deferred Certification Checkpoint (Historical Reference, `crm/p3-communications` @ `2484fd4`)

### Verified on Current Source (`2484fd4`, fingerprint `6c2c328dc13a2c1a4dad30fab33a84ba33c8d4e7a64e57d9da84568ecb887cba`)

- **All CRM + P2/P3-Adjacent Workspace Vitest Suites:** **32/32 files, 187/187 tests passed** (`0` failed, `0` skipped, `139.74s`):
  - All 26 `tests/crm-*.test.ts` suites (S0, P1, P2 hardening & merge + all 6 P2 review closures, P3 `crm-p3-channels` (4), `crm-p3-zoho-d1` (3), `crm-p3-meta-d1` (3), `crm-p3-channels-client` (2)).
  - Adjacent Workspace suites: `tests/phase4-reminders-d1.test.ts`, `tests/phase4-forms-d1.test.ts`, `tests/website-ingest-d1.test.ts`, `tests/admin-owner-protection-d1.test.ts`, `tests/assistant-registry.test.ts`, `tests/tcg-pack.test.ts`.
  - Plus `tests/phase5-search-d1.test.ts` verified **9/9 passed** (`74.19s`) in isolation (full sequential 245-file `npm test` under `maxWorkers: 1` exceeded a 600s wait window and was replaced under A-28 by the complete 32-suite targeted regression run).
- **Deterministic P3 Gate (`node scripts/verify-p3-communications.mjs`):** Passed all steps (`typecheck`, `build`, `14` core P2/P3 Vitest suites `42/42`, `tcg-pack` validation `20` databases / `78` views / `38` pages, certification selftests).
- **Certification Selftests & Release Preflight:**
  - `node --test scripts/certification/*.test.mjs scripts/access/selftest.mjs`: **153/153 passed** (`0` failed, `0` skipped).
  - `npm run release:preflight`: **17 PASS / 0 FAIL** (including `48 immutable migration hashes`, `fifteen-minute Cron`, `secret values absent from config`, `built package matches deployment contract`).
  - `npm run db:migrate:local`: `0048_crm_communications.sql` applied cleanly (`48` total migrations).
- **Demos & Targeted Responsive Browser Verification:**
  - `npm run demo:studio -- --check`: **passed**.
  - `npm run demo:crm -- --check`: **passed** (**29** screenshots across Chromium `1440×900` light/dark, tablet `820×1180`, and WebKit mobile `390×844` light/dark; verified Parts A–E including P3 `/crm/settings/channels` Channels/Templates/Delivery tabs and zero horizontal overflow on desktop and mobile WebKit).

### Deferred / Outstanding Certification & External Gates (Per A-28)

1. **Full 18-project CRM UX visual regression matrix (`npm run qa:ux -- --crm`)** — deferred from P2 (`494fdb8`) and P3 (`2484fd4`) to the **P4** and **P6** certification milestones under **A-28** (including new P3 Channels/Templates/Delivery visual baselines when scheduled).
2. **Full 18-project Workspace CRM-off UX regression matrix (`npm run qa:ux`)** — deferred from P2 and P3 to **P4** and **P6** under **A-28** (preserved baselines untouched under `.artifacts/ux-lab/baselines/`, `baselines-compact-a11y-fix/`, and `baselines-tablet-a11y-fix/`).
3. **Full 245-file sequential `npm test` sweep** — deferred to P4 certification (all 32 CRM + adjacent Workspace suites + `phase5-search-d1` passed `196/196` on `2484fd4`).
4. **Real provider verification (NOT RUN — simulated/mocked transport only):**
   - Simulated/mocked tests verify internal adapter contracts, state transitions, signature checks, window/template/opt-out rules, backoff, and human review flows only — they do **not** establish real Zoho Mail, Meta WhatsApp Cloud, or Meta Instagram/Facebook live API compatibility.
   - Real provider activation remains blocked on unresolved owner/provider decisions **`O-04`** (WhatsApp number strategy & WABA/Phone Number ID), **`O-20`** (Zoho data centre, plan/API access, and Sent sync), **`O-21`** (Zoho polling cadence), **`O-17`** (retention/erasure policy), **`P-16`** (no open/click tracking confirmation), and **`P-20`** ("Conversations" naming & `Asia/Kolkata` default), plus Meta `HUMAN_AGENT` approval and Worker secret provisioning.
5. **External `NOT RUN` gates (unchanged):** real physical hardware, native 400% OS zoom, human assistive-technology assessment, and remote D1 migrations / production activation / deploy.

---

## P2 Verification & Deferred Certification Checkpoint (Historical Reference, `crm/p2-integrity` @ `494fdb8`)

### Verified on Current Source (`494fdb8`, fingerprint `4da6f6b0b6975684eb2fd53415a549883b97356309ab0c9413f5c1146fd9edb4`)

- **Targeted P2 Core & Hardening Vitest Suites:** **9/9 files, 80/80 tests passed** (`0` failed, `0` skipped):
  - `tests/website-ingest-d1.test.ts` (34)
  - `tests/phase4-forms-d1.test.ts` (16)
  - `tests/crm-p2-hardening-d1.test.ts` (4 — ReadGate, SC-2.2 races, frozen AI previews, messaging fences, My Work/timezone)
  - `tests/crm-p2-merge-d1.test.ts` (4 — preview, atomic merge, clean unmerge, conflict refusal, budget/race/revocation, alias resolution & MCP refusal)
  - `tests/crm-client-contract.test.ts` (10)
  - `tests/crm-isolation.test.ts` (3)
  - `tests/crm-p2-merge-client.test.ts` (3)
  - `tests/crm-p2-merge.test.ts` (4)
  - `tests/crm-routes.test.ts` (2)
- **Typecheck & Build:** `npm run typecheck` (0 errors) and `npm run build` (Worker + client + classic-script `sw.js`) passed cleanly on `494fdb8`.
- **18-Project CRM Baseline Recording (`npm run qa:ux -- --crm --record --skip-build`):** Run `.artifacts/ux-lab/2026-11-26T14-47-30.362Z` passed **18/18 projects (`108/108` tests)** across Chromium, Firefox, WebKit × compact/tablet/desktop × light/dark, exercising S0, P1, and P2 S10 merge/unmerge/conflict/320px/accessibility checks and writing **162** CRM baselines.
- **Partial Non-Record CRM Verification (`npm run qa:ux -- --crm --skip-build`):** Run `.artifacts/ux-lab/2026-11-26T15-10-08.564Z` passed `chromium-compact-light` (**6/6**) and `chromium-compact-dark` (**6/6**) at `maxDiffPixels: 0` before being intentionally paused mid-run (`chromium-tablet-light`) at owner direction to conserve model quota.

### Verified on Immediately Prior Commit (`db5482d`, prior to the 10-line `<time>` JSX wrap in `MergeHistoryTab.tsx` `494fdb8`)

- **Full Vitest suite (`npm test`):** **241/241 test files, 2,331/2,331 tests passed** (`0` failures, `0` skipped, `0` A-24 flakes).
- **Local D1 Migrations & Pack:** `npm run db:migrate:local` applied `0047_crm_merge.sql` cleanly (`47` total migrations); `node scripts/_validate-tcg-pack.mjs` passed (`20` databases, `78` views, `38` pages, `1` link).
- **Certification Scripts (`node --test scripts/certification/*.test.mjs scripts/access/selftest.mjs`):** **153/153 passed** (`0` failed, `0` skipped).
- **Demos:** `npm run demo:studio -- --check` (`Seeded 36 records and 19 views`, `.artifacts/studio-demo/run-IutvIK`) and `npm run demo:crm -- --check` (`p2MergeVerified: true`, **26** screenshots in `.artifacts/crm-demo/`) passed.

### Deferred / Outstanding Certification Checks (NOT RUN / PAUSED on `494fdb8`)

1. **Full 18-project non-record CRM visual regression matrix** (`npm run qa:ux -- --crm --skip-build`) against `494fdb8` baselines (paused cleanly during `chromium-tablet-light`; `chromium-compact-light` and `chromium-compact-dark` passed 6/6 each).
2. **Full 18-project Workspace CRM-off UX regression matrix** (`npm run qa:ux -- --skip-build`) on `494fdb8` against the untouched preserved baselines under `.artifacts/ux-lab/baselines/`, `baselines-compact-a11y-fix/`, and `baselines-tablet-a11y-fix/`.
3. **Post-`494fdb8` re-run** of full 241-file `npm test`, `node --test scripts/certification/*.test.mjs scripts/access/selftest.mjs`, `node scripts/_validate-tcg-pack.mjs`, and Studio/CRM demos (all passed on `db5482d` immediately before `494fdb8`).
4. **External `NOT RUN` gates (unchanged):** real physical hardware, native 400% OS zoom, human assistive-technology assessment, and remote D1 migrations / production activation / deploy.

---

## P1 Integrated Certification Evidence (Historical Reference, `crm/p1-core` @ `ef39f6c`)

Checks matching the final code fingerprint (`79480143868470589cfd993dda52b5c26a981588d1bf06f16a861fca46f37b74`):

- **Typecheck & Build:** `npm run typecheck` (0 errors) and `npm run build` passed cleanly (Worker + client + classic-script `sw.js`).
- **Local D1 Migrations, Pack & Certification Scripts:**
  - `npm run db:migrate:local` succeeded (`No migrations to apply!`, 46 migrations applied cleanly).
  - `node scripts/_validate-tcg-pack.mjs`: passed (`TCG Operating Pack`: `20` databases (`209` fields, `86` paired + `12` one-way relation fields), `78` views, `38` pages (`17` templates), `1` link, `103.0 KB`).
  - `node --test scripts/certification/*.test.mjs scripts/access/selftest.mjs`: **153/153 tests passed** (`0` failed, `0` skipped).
- **Demos:**
  - `npm run demo:studio -- --check`: passed (`Seeded 36 records and 19 views`, `.artifacts/studio-demo/run-tOzJhL`).
  - `npm run demo:crm -- --check`: passed (`5` accounts, `30` people, `8` organisations, `14` programmes, `6` opportunities, `3` patrons, `3` facts; `21` screenshots + `ready.json` in `.artifacts/crm-demo/`).
- **Full 18-Project CRM UX Matrix (`npm run qa:ux -- --crm --skip-build`):**
  - Run `.artifacts/ux-lab/2026-11-25T16-39-47.071Z`: **18/18 projects passed (`exitCode: 0`, `projectsComplete: true`, `90/90` expected, `0` unexpected, `0` skipped, `0` flaky)** across all 126 visual references (`maxDiffPixels: 0`), verifying S0 & P1 workflows, keyboard navigation, WCAG 2.2 AA axe checks, `320px` reflow, `200%` text scaling, and `>=44px` touch targets across Chromium, Firefox, and WebKit × compact, tablet, and desktop × light and dark.
- **Full 18-Project Workspace CRM-off UX Matrix (`npm run qa:ux -- --skip-build`):**
  - Run `.artifacts/ux-lab/2026-11-25T16-58-36.690Z`: **18/18 projects passed (`exitCode: 0`, `projectsComplete: true`, `coverage.complete: true`, `1,944/1,944` expected, `0` unexpected, `0` skipped, `0` flaky)** against untouched desktop baselines (`.artifacts/ux-lab/baselines/`) and isolated corrected compact/tablet baselines.

Prior full Vitest suite run (`npm test`, immediately prior to the final CSS/JSX/Playwright-config accessibility edits in `DatabasePage.tsx`, `crm.css`, `settings.tsx`, and `playwright.config.mjs` — none of which are imported by `tests/`):
- **237/237 test files, 2,316/2,316 tests passed** (`0` failures, `0` skipped; zero A-24 `SI-01` flakes).

---

## Backend-First S0 Execution Plan Status

| Stage | Scope | Status / Gate |
|---|---|---|
| **Stage 0** | ChatGPT reviews & freezes `crm-s0-v2.md`; Paul authorises Stage 1–2 implementation | **Complete (Checkpoint 1 @ `8aa6f53`)** |
| **Stage 1** | `shared/crm/capabilities.ts` -> `projection.ts` -> `contracts.ts` + `tests/crm-contract.test.ts` & `typecheck` | **Complete (4/4 passing)** |
| **Stage 2** | `migrations/0045_crm_foundation.sql`, `worker/sync.ts`, `worker/mutationAccess.ts`, `worker/admin.ts`, `worker/auth.ts`, `worker/index.ts`, `worker/crm/*`, certification scripts, 8 backend test suites | **Complete (Checkpoint 2 @ `98938ec`)** |
| **Stage 3** | Original `38c388a` baseline, `src/routes.tsx`, `AppSwitcher.tsx`, `crmStatus.ts`, `CrmShell.tsx`, `Home.tsx`, `AccessSettings.tsx`, `crm.css`, `scripts/crm-demo/*`, `scripts/ux-lab/crm-shell.spec.mjs`, frontend unit tests | **Complete (`e9c0102`)** |
| **Stage 4 (N4)** | Targeted N4 corrections + S0 certification (`70b8bb1`) | **Complete (`70b8bb1`; S0 compact Workspace blocker closed in P1 Milestone 0 `566615e` and full 18-project Workspace certification passed `1,944/1,944` at P1 Milestone 6)** |

---

## Verification Evidence (25 Nov 2026, `crm/s0-frontend` Historical Reference)

- **Full Vitest suite (`npm test`):** **230/230 files, 2,299/2,299 tests passed** (0 failures, 0 skipped; A-24 SI-01 tolerance not needed). Includes **69 S0 tests across 12 files**:
  - `tests/crm-contract.test.ts` (4)
  - `tests/crm-rules.test.ts` (5)
  - `tests/crm-projection-keys-d1.test.ts` (12)
  - `tests/crm-mcp-projection-d1.test.ts` (2)
  - `tests/crm-commands-d1.test.ts` (8)
  - `tests/crm-grants-d1.test.ts` (6)
  - `tests/crm-disable-revocation-d1.test.ts` (6)
  - `tests/admin-owner-protection-d1.test.ts` (6)
  - `tests/crm-api-d1.test.ts` (5)
  - `tests/crm-client-contract.test.ts` (10 — N4 additions covering retry-delay account switch, epoch bump, delayed 200/401/403 discard, stale protected read discard, same-identity `requestId` reuse, and fallback polling)
  - `tests/crm-isolation.test.ts` (3)
  - `tests/crm-routes.test.ts` (2)
- Historical N4 `typecheck`, `build`, demos, and 18-project CRM checks preserved in git history (`70b8bb1`).

---

## Blockers & Open Items

1. **Workspace cross-platform UX defects (`DatabasePage.tsx`, `settings.tsx`) — RESOLVED & CERTIFIED (`18/18`, `1,944/1,944`):**
   - Closed compact Database scroll clipping (`566615e`), tablet `ViewTabMenu`/`+ View` `shrink-0` target-size overlap (`DatabasePage.tsx` + `baselines-tablet-a11y-fix/`), and Settings AI connectors WCAG AA contrast (`settings.tsx`), achieving `18/18` project passes (`1,944/1,944` tests) across Chromium, Firefox, and WebKit × light and dark × compact, tablet, and desktop.
2. **Harness transient note:** Earlier during two N4 multi-project `qa:ux` starts, Wrangler's local dev HTTPS server returned a transient HTTP 500 `Error: Network connection lost.` on `POST /api/approvals` during fixture seeding; not observed during P1 certification runs.
3. **NOT RUN (unavailable / out-of-scope external gates):**
   - Real physical iPhone, iPad, Android, and Windows hardware (Emulated WebKit is not real iOS Safari).
   - Native 400% OS/browser zoom.
   - Human assistive-technology assessment (VoiceOver, TalkBack, NVDA).
   - Remote D1 migrations, production `CRM_ENABLED` activation, or deployment.
4. **Later-slice / production blockers (unchanged, outside S0):**
   - Production owner verification on an owner-exported D1 copy before remote activation (`S0-PLAN.md` section 5.2).
   - Pre-existing **SI-01** test stabilisation and open policy/provider decisions **O-04–O-07, O-09–O-18, O-20–O-25**; Rebirth source defect **SD-01**.
