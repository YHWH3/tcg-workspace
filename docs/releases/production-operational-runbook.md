# TCG Workspace & CRM — Production Release & Operational Runbook

**Status:** Internal production operation (owner-only pilot per revised A-33)  
**Effective date:** 4 December 2026  
**Companion registers:** [Integration coverage](../integrations/coverage.md) · [CRM progress](../crm/PROGRESS.md) · [Decision ledger](../crm/01-DECISIONS.md) · [Rebirth runbook](../integrations/rebirth-bookings-runbook.md) · [End-user guide](../guides/tcg-workspace-crm-user-guide.md)

---

## 1. Production Release Inventory

### Deployed Cloudflare Workers & Bindings

| Service | Cloudflare Account | Live URL | Active Version ID | Git Commit | Cron Triggers |
|---|---|---|---|---|---|
| **Workspace, CRM & Admin Center (`workspace`)** | `2790614780a00e88176289295e27a3a0` (`paulsameasow@gmail.com`) | `https://workspace.teqlume-platform-ui.workers.dev` (`/admin` Admin Center) | `5c7ffb08-8a92-48ac-9a44-ec2ac939607f` (deployed 7 Dec 2026, commit 6a9dcf2: CRM phantom-state fix and MCP coverage; rollback `82b9c1e1-574a-47cf-a37d-ecb237507d3a`. Incident: a plain `wrangler deploy` at 20:12 UTC on 6 Dec produced `20393ef2` without the production vars and switched the CRM off for minutes, then was rolled back. Previous: deployed 6 Dec 2026, code-only: Admin Center website-intake health; rollback target `23916760-d5c2-45f5-8a1f-753411aae42a`, guided course + migration `0064`) | `YHWH3/tcg-workspace` `feature/guided-course` @ `38ddb43` | `*/15 * * * *` (Zoho Mail sync + CRM maintenance) |
| **Rebirth Bookings (`tcg-booking-live`)** | `fb7a0c9c2a3a9e4eebb2bfc2b0707545` (The Common Ground) | `https://bookings.thecommonground.living` | `fb56132a-b83d-43e7-a5da-9c7253aad288` | `YHWH3/the-common-ground` (`65d3d99`) | `* * * * *` (payment, untouched) · `1-59/2 * * * *` (Workspace sync) |
| **Website Form Relay & Patrons (`tcg-form-relay`)** | `fb7a0c9c2a3a9e4eebb2bfc2b0707545` (The Common Ground) | `https://tcg-form-relay.thecommongroundindia.workers.dev` | `703ba52b-8416-4f9c-acd9-c66a13e182b8` | `YHWH3/the-common-ground` (`65d3d99`) | `* * * * *` (durable delivery retry sweep) |

### Production Storage & State

- **Workspace D1 (`workspace-db`):** `59b10ca8-3018-4e26-aa42-c9eeeb2fccc6` — migrations `0001–0064` applied (`64` immutable hashes verified by `npm run release:preflight`, including `0064_guide_progress.sql` for server-only guided-course progress and `0063_admin_center.sql` for TCG Admin Center, password policy, optional TOTP MFA, groups, and sensitive-action re-authentication). Preserves all `219` pre-cutover Workspace records plus the TCG Operating Pack (`20` canonical databases, `778` total records), canonical Event `ev_rebirth_2026_27`, `9` canonical People, `9` verified `crm_endpoints`, `8` recovered pre-cutover website enquiries (`1` archived verification record `verify-live-20261204-01`), `67` Zoho-synced conversations (`79` messages), and `0` `crm_ledger_entries`.
- **Workspace KV (`OAUTH_KV`):** `93e1cd3d50204666baeb2dbfb62189dc` — holds OAuth 2.1/MCP grants (preserving owner `Claude` grant `wBDz6HEHd-3bQFBb`) and the stateless 50-minute Zoho Mail OAuth access-token cache (`zoho_tok:in:*`).
- **Workspace Durable Object (`LIVE`):** `LiveRoom` (presence and instant sync).
- **Rebirth D1 (`tcg-bookings-live`):** `9e06d5d2-05aa-4fcd-8955-584b4cb69ef7` — scoped migrations `0011–0012`.
- **Website Relay / Patron D1 (`tcg-patrons`):** `38c51a79-f180-4d46-8bab-04b26e1744ba` — scoped migrations `0001–0003, 0013`.

### Production Environment Configuration (`workspace`)

- **Non-secret production vars (injected only via temporary deploy config, never committed to `wrangler.jsonc`):**
  `FILE_STORAGE=d1`, `FILE_QUOTA_MB=450`, `CRM_ENABLED=true`, `EXT_BOOKINGS_ENABLED=true`, `WEBSITE_INGEST_ENABLED=true`, `WEBSITE_PATRON_PAYMENT_ENVIRONMENT=live`, `CRM_MERCHANT_EVIDENCE_MODE=live`, `CRM_MERCHANT_EVIDENCE_FROM=2026-11-26`, `CRM_MERCHANT_WEBHOOK_ACCOUNT_ID=acc_U5IAPwIw2cJdKE`, `CRM_ZOHO_MAIL_ENABLED=true`, `AI_PROVIDER=none`.
- **Bound Worker secrets (names only — never stored in Git, D1, or logs):**
  `CRM_MERCHANT_WEBHOOK_SECRET`, `CRM_ZOHO_MAIL_OAUTH`, `EXT_BOOKINGS_REBIRTH_LIVE_TOKEN`, `WEBSITE_INGEST_SECRET`.
- **Intentionally absent / disabled:**
  `CRM_PAYMENT_TRANSPORT` (unset — native live payment creation OFF under O-32), `CRM_MERCHANT_EVIDENCE_KEYS` (unset — Basic Live Mode Razorpay API keys refused by design), `GATHERING_CHECKOUT=off` on `tcg-form-relay` (Patron checkout OFF).

---

## 2. Source Connections & Authority Boundaries

| Source | Direction & Mechanism | Authoritative Owner | CRM Boundary |
|---|---|---|---|
| **Workspace & CRM Core** | Bidirectional local-first Dexie + D1 sync (`mutate()` / `/api/sync/*`) | Workspace (`workspace-db`) | Canonical People, Organisations, Programmes (`14`), Events, Activities, Opportunities, CRM-native bookings/memberships, append-only `crm_ledger_entries` (`0` rows). |
| **Rebirth Bookings** | Read-only push `PUT /api/integrations/bookings` (`EXT_BOOKINGS_REBIRTH_LIVE_TOKEN`) every 2 minutes | Rebirth (`tcg-bookings-live`) | Server-only `crm_ext_*` tables; `rebirth-2026-27` mapped to `ev_rebirth_2026_27`; zero native bookings/allocations/ledger rows written. |
| **Website Form Relay & Patrons** | Signed HMAC `POST /api/ingest/website` (`WEBSITE_INGEST_SECRET`) + retry sweep | Website relay (`tcg-patrons`) | `website_ingest` + `board-website-inbox` + signed Patron capture identities (`0059`). |
| **Zoho Mail India (`contact@thecommonground.living`)** | Read-only REST API poll (`mail.zoho.in`, `accountId: 7658199000000002002`, `dc: in`) every 15 minutes | Zoho Mail India | Channel `ch_da5b81983dc349c283f4` (`readOnly: true`, `.READ`-only OAuth scopes); Inbox (`7658199000000002008`) + Sent (`7658199000000002012`) into `crm_conversations` / `crm_messages` with RFC 5322 threading. Outbound sending blocked. |
| **Razorpay Live Merchant Evidence** | Push-only observation webhook `POST /api/crm/merchant-webhooks/live` (18 events on `acc_U5IAPwIw2cJdKE`, atomic `0062`) + owner-only 7-report protected CSV import | Razorpay (`acc_U5IAPwIw2cJdKE`) | Server-only `crm_merchant_*` tables; PII stripped; zero `crm_ledger_entries` written; separate from existing 14-event Rebirth webhook. |
| **Unified AI / MCP (`/mcp`)** | OAuth 2.1 + PKCE + Streamable-HTTP (`102` tools, `AI_PROVIDER=none`) | Workspace capability registry & ReadGate | Scoped read access across Workspace, CRM, Rebirth, Website, Razorpay summary, and Zoho Conversations; human approval required for all consequential actions. |

---

## 3. Operational Health Indicators & Error Visibility

Check these live surfaces in the CRM UI (or D1 read-only queries) during routine operations:

1. **Zoho Mail India Sync & Token Refresh (`/crm/settings/channels` → `ch_da5b81983dc349c283f4`):**
   - Displays `healthState` badge (`Connected` / `Degraded` / `Error` / `Disconnected`), `Mode: Production`, `Secret: CRM_ZOHO_MAIL_OAUTH (bound)`, `Poll cursor`, `Last poll` timestamp (updates every 15 minutes via Cloudflare Cron), and `Last error` in red if an OAuth refresh, rate limit, or API call fails.
   - 50-minute `OAUTH_KV` access-token caching refreshes automatically on expiry and evicts cached tokens on HTTP `401`/`403` so auth errors surface immediately.
2. **Rebirth Synchronisation (`/crm/bookings/external`):**
   - Displays `Connection` state (`Receiving · Live`), `last update` timestamp, mapped Event (`rebirth-2026-27 · Workspace event: Rebirth 2026–27`), capacity (`2 / 50`), and quarantine count (backed by `crm_ext_sources` and `crm_ext_quarantine`).
   - Source-side health lives in `tcg-bookings-live.booking_sync_outbox` (`synced_revision < revision` or `last_error IS NOT NULL`).
3. **Razorpay Observation-Only Webhook (`/crm/money` → `Razorpay evidence` → `Sync coverage` & MCP `crm_merchant_evidence_summary`):**
   - Displays `Signed merchant webhooks: Configured (push-only observation) · acc_U5IAPwIw2cJdKE`, `Applied`, `Duplicates skipped`, `Conflicting event IDs flagged` (`conflictCount` / `crm_merchant_webhook_conflicts`), `Last applied` timestamp + event name (or `No deliveries received yet`), and per-stream CSV scan checkpoints (`History starts`, `Scanned through`, `Last successful sync`, `Sync error`).
4. **Website Form Relay (`tcg-form-relay /health` & `tcg-patrons.relay_deliveries`):**
   - `/health` returns HTTP `200`; failed forwards retry automatically every minute via `relay_deliveries`.
   - Admin Center → Integrations → Website now runs the same authority check (since `82b9c1e1`): **Error** with a recovery hint when forms cannot be filed; last activity = last accepted delivery.
   - `/health` only proves the relay is up. Workspace intake also needs `GET /api/admin/website-ingest` → `available: true`; it is false (and every forward gets HTTP `503 ingest_authority_unavailable`) when the grant's Website inbox or People database is archived, deleted or outside the grant's space.
   - **Incident 4–6 Dec 2026:** the cutover archived `board-website-people` in favour of the Operating Pack People database (`inst_3627ac373ec00f16`) without repointing the grant, so forms reached contact@ only. Fixed 6 Dec via `PUT /api/admin/website-ingest {spaceId:'space-core', peopleId:'inst_3627ac373ec00f16'}` (grant version 2). The two held deliveries were replayed (`relay_deliveries` → pending, attempts 0) and were accepted on the first attempt. Before archiving or replacing either destination, repoint the grant first.

---

## 4. Recovery Procedures

### Owner Credential Access & Recovery (`commongroundadmin`)
- **Retrieve stored credential (macOS Keychain):**
  - Open **Keychain Access** → search **`TCG Workspace Owner (commongroundadmin)`**, or run:
    ```bash
    security find-generic-password -a commongroundadmin -s workspace.teqlume-platform-ui.workers.dev -w
    ```
- **Rotate password:** Sign in to Workspace → Settings → Change password (rotates PBKDF2-SHA256 hash, revokes other sessions and OAuth grants, then update Keychain entry).

### Database Backups & Point-in-Time Recovery
- **Owner-only pre-cutover SQL exports (`chmod 600`, outside Git):**
  - `.artifacts/production-readiness/cutover-20261203/workspace-pre-cutover.sql` (SHA-256 `8d3ee3b2…`, D1 Time Travel bookmark `00000122-00000000-00005136-c18c3003b5898e2d9883beac557e0e75`)
  - `.artifacts/production-readiness/cutover-20261203/rebirth-pre-cutover.sql` (SHA-256 `c4932286…`, D1 Time Travel bookmark `00000183-00000028-00005136-696c88a8dd18b748f0ccdf9cf84c6079`)
  - Pre-owner-password-reset `workspace-db` Time Travel bookmark (initial recovery): `00000143-00000000-00005136-207d5afa606535e6914990baf56d2200`
  - Pre-owner-handover-reset `workspace-db` Time Travel bookmark (4 Dec 2026): `00000178-00000000-00005137-34719eaaa7807145e382cfb0381b048c`
  - Pre-migration `0063_admin_center.sql` `workspace-db` Time Travel bookmark (4 Dec 2026): `00000178-00000040-00005137-1be1ae3c4766ee412e50ce92e724ec11`
  - Pre-migration `0064_guide_progress.sql` `workspace-db` Time Travel bookmark (5 Dec 2026): `000001f4-00000000-00005138-c2c57167874469a681b05705fd1e7ec0`
- **Admin Center (`/admin`):** Centralised owner/admin console (`Overview`, `Users`, `Roles and permissions`, `Groups and teams`, `Workspace and programme access`, `Authentication and security`, `Active sessions`, `Connected applications`, `AI and MCP access`, `Integrations`, `Audit logs`, `System health`, `Organisation settings`, `Backup and recovery`), guarded by server-side `owner`/`admin` checks, sensitive-action password re-authentication, non-escalation & last-owner SQL fences, and safe record-preserving user removal.
- **D1 Time Travel:** `npx wrangler d1 time-travel info workspace-db --json` before any future schema or administrative operation.

### Zoho Mail OAuth Token Recovery / Rotation
- If `ch_da5b81983dc349c283f4` enters `Error` with `zoho_oauth_http_401` / `zoho_poll_auth_401`:
  1. Sign into `https://api-console.zoho.in/` as `contact@thecommonground.living` → open the Self Client → **Generate Code** with strict read-only scopes `ZohoMail.accounts.READ,ZohoMail.folders.READ,ZohoMail.messages.READ`.
  2. Exchange the code at `https://accounts.zoho.in/oauth/v2/token` (`grant_type=authorization_code`) silently without echoing secrets.
  3. Upload `{ "clientId": "...", "clientSecret": "...", "refreshToken": "..." }` via `npx wrangler secret put CRM_ZOHO_MAIL_OAUTH --name workspace`.
  4. Click **Poll now** in `/crm/settings/channels` to verify return to `Connected`.

### Razorpay Merchant Webhook Secret Rotation (Zero Downtime)
1. Copy the current signing secret to `CRM_MERCHANT_WEBHOOK_PREVIOUS_SECRET` (`npx wrangler secret put CRM_MERCHANT_WEBHOOK_PREVIOUS_SECRET --name workspace`).
2. Generate a new signing secret, bind it to `CRM_MERCHANT_WEBHOOK_SECRET`, and update the Live Mode webhook (`https://workspace.teqlume-platform-ui.workers.dev/api/crm/merchant-webhooks/live`) in Razorpay Dashboard (restore Dashboard to Test Mode afterward).
3. Once verified, remove `CRM_MERCHANT_WEBHOOK_PREVIOUS_SECRET`.
4. To recover any missed delivery window or inspect Settlement Recon / Payment Page attribution, download Live Mode CSVs directly from Razorpay Dashboard → Reports (no email delivery) and upload via `/crm/money` → **Razorpay evidence** → **Import protected Razorpay CSV export**.

### Safe Redeployment Rule
- Never add production feature flags or secrets to `wrangler.jsonc` in Git (`npm run release:preflight` enforces `17/17` local safety invariants). Always generate an ephemeral `dist/workspace/wrangler.prod.json` from `dist/workspace/wrangler.json`, deploy with `--config`, and delete the temporary file immediately.

---

## 5. Routine Maintenance Requirements

- **Razorpay CSV reconciliation (monthly or after settlements clear):** Upload Razorpay Live Mode Reports CSVs via Money → Razorpay evidence → *Import protected Razorpay CSV export* to capture Settlement Recon line items, Payment Page item attribution, and cross-check webhook completeness.
- **Cloudflare Free tier monitoring:** Periodically check Worker requests, D1 storage (`workspace-db` currently ~3.8 MB), and `OAUTH_KV` usage in Cloudflare Dashboard.
- **Optional deeper Zoho Inbox backfill:** If pre-12 Oct 2026 Inbox history is ever needed, invoke `channel.poll_now` with bounded `backfillStart` offsets (`limit: 8`, `folder: 'inbox'`); deduplication is atomic via `crm_inbound_events`.
- **Retention reviews (A-32):** Review inactive relationship records at 24 months, sensitive screening records at programme conclusion + 90 days, and purge resolved Rebirth quarantine payloads after 30 days.

---

## 6. Known Limitations & Intentionally Deferred Scope

- **Zoho Mail Inbox history is PARTIAL, not full-mailbox:** Synced Inbox history covers the **64 most recent Inbox messages** (`12 Oct 2026` – `04 Dec 2026`, including all `8/8` genuine pre-cutover `forms@thecommonground.living` website enquiries) out of `1,323+` unread/older mailbox items. **Sent history is complete** (`15/15` messages back to `3 May 2025`). Ongoing new Inbox and Sent emails sync automatically every 15 minutes.
- **Razorpay Live Mode webhook is push-only observation from activation onward:** Configured and armed since `04 Dec 2026 00:55:19 IST` with **`0` deliveries received yet** (no genuine live financial event has occurred since activation; zero synthetic transactions manufactured). Webhooks do **not** backfill prior history, do **not** supply Settlement Recon line items or Payment Page item attribution, and do **not** confirm bank cash receipts.
- **Canara Bank statement reconciliation:** Intentionally deferred by owner (stateless owner-only preview `POST /api/crm/read/bank-reconciliation/preview` preserved for future use alongside accountant guidance under O-10).
- **CRM-native live payment creation:** Disabled (`CRM_PAYMENT_TRANSPORT` unset under O-32; accepted Test Mode rehearsal `4bcb894` preserved).
- **Patron public checkout:** Disabled (`GATHERING_CHECKOUT=off`; checkout secrets intentionally unbound).
- **Zoho Mail outbound sending:** Disabled (`readOnly: true` + `.READ`-only OAuth scopes) to preserve human outbound approval and marketing consent restrictions.
- **Broader multi-user rollout:** Restricted to the internal owner account (`commongroundadmin`) until human macOS Safari + VoiceOver confirmation and unavailable physical-device cases `H01–H08` are completed under revised A-33.
