# TCG Workspace & CRM — Production Release & Operational Runbook

**Status:** Internal production operation (owner-only pilot per revised A-33)  
**Effective date:** 27 December 2026
**Companion registers:** [Integration coverage](../integrations/coverage.md) · [CRM progress](../crm/PROGRESS.md) · [Decision ledger](../crm/01-DECISIONS.md) · [Rebirth runbook](../integrations/rebirth-bookings-runbook.md) · [End-user guide](../guides/tcg-workspace-crm-user-guide.md)

---

## 1. Production Release Inventory

### Deployed Cloudflare Workers & Bindings

| Service | Cloudflare Account | Live URL | Active Version ID | Git Commit | Cron Triggers |
|---|---|---|---|---|---|
| **Workspace, CRM & Admin Center (`workspace`)** | `2790614780a00e88176289295e27a3a0` (`paulsameasow@gmail.com`) | `https://workspace.teqlume-platform-ui.workers.dev` (`/admin` Admin Center) | `5de3e0ea-8f9f-46a0-bdc2-abe25da90181` (own-tent tracking) at 100% on 27 December 2026. Previous version `8a613799-37f2-4af6-ad69-f91433ccd6bf` (Rebirth review and ticket guidance, source `a3c498d`). Before that `79b9f4ce-48e8-438c-b736-9e6e45d07567` (Admin Center approves Google sign-in by email, source `590d80a`) at 100% on 15 December 2026. Previous: `8f73cbd2-8092-469a-a714-61d689b03a9d` (page and task presentation, calendar header, source `a4d9758`), before that `1f776ec5-7580-4af4-8819-a93a194b99c8` (page presentation, source `e6c3010`), before that `a827f92f-578b-4f89-8b2d-be14cbebdf5a` (connector adds save directly, plain approval screen, source `974734b`), before that `253956c6-5974-435c-b30a-046751b28819` (connector `create_records` batching, source `8d19516`), before that `6b73c162-8b74-423b-be4c-21dcfca1baa4` (Google sign-in, source `8bb43e1`). Previous version `3781c178-aa30-43bc-911e-c93e57248dc4`, before that `4a26f441-96bf-4254-b67d-09e97b918817`, pre-release version `5c7ffb08-8a92-48ac-9a44-ec2ac939607f`. Preserve production variables on every deployment. | `YHWH3/tcg-workspace` source `a3c498d` | `*/15 * * * *` (Zoho Mail sync + CRM maintenance) |
| **Rebirth Bookings (`tcg-booking-live`)** | `fb7a0c9c2a3a9e4eebb2bfc2b0707545` (The Common Ground) | `https://bookings.thecommonground.living` | `87fcbf62-f62b-4b1b-9fb0-4abccc3fd6e5` at 100% on 26 December 2026. Previous version `8a474658-140b-411e-826d-126b01ff58ef` | `YHWH3/the-common-ground` (code `73eb2c0`, schedules `f85cd21`) | `* * * * *` (payment, untouched) · `1-59/2 * * * *` (Workspace sync) |
| **Website Form Relay & Patrons (`tcg-form-relay`)** | `fb7a0c9c2a3a9e4eebb2bfc2b0707545` (The Common Ground) | `https://tcg-form-relay.thecommongroundindia.workers.dev` | `703ba52b-8416-4f9c-acd9-c66a13e182b8` | `YHWH3/the-common-ground` (`65d3d99`) | `* * * * *` (durable delivery retry sweep) |

### Production Storage & State

- **Workspace D1 (`workspace-db`)** — `59b10ca8-3018-4e26-aa42-c9eeeb2fccc6`. Migrations 0001–0065 applied. On 12 December the pre/post comparison retained all 828 records, 12 imported bookings, 33 attendees, 5 Rebirth payments, 92 messages, 78 conversations and zero native ledger entries. The 10 merchant observations matched the replayed recovery copy, including the guarded correction of one EUR payment. No Rebirth financial record was changed.
- **Workspace KV (`OAUTH_KV`):** `93e1cd3d50204666baeb2dbfb62189dc` — holds OAuth 2.1/MCP grants (preserving owner `Claude` grant `wBDz6HEHd-3bQFBb`) and the stateless 50-minute Zoho Mail OAuth access-token cache (`zoho_tok:in:*`).
- **Workspace Durable Object (`LIVE`):** `LiveRoom` (presence and instant sync).
- **Rebirth D1 (`tcg-bookings-live`):** `9e06d5d2-05aa-4fcd-8955-584b4cb69ef7` — scoped migrations `0011–0012`.
- **Website Relay / Patron D1 (`tcg-patrons`):** `38c51a79-f180-4d46-8bab-04b26e1744ba` — scoped migrations `0001–0003, 0013`.

### Production Environment Configuration (`workspace`)

- **Non-secret production vars (injected only via temporary deploy config, never committed to `wrangler.jsonc`):**
  `FILE_STORAGE=d1`, `FILE_QUOTA_MB=450`, `CRM_ENABLED=true`, `EXT_BOOKINGS_ENABLED=true`, `WEBSITE_INGEST_ENABLED=true`, `WEBSITE_PATRON_PAYMENT_ENVIRONMENT=live`, `CRM_MERCHANT_EVIDENCE_MODE=live`, `CRM_MERCHANT_EVIDENCE_FROM=2026-11-26`, `CRM_MERCHANT_WEBHOOK_ACCOUNT_ID=acc_U5IAPwIw2cJdKE`, `CRM_ZOHO_MAIL_ENABLED=true`, `AI_PROVIDER=none`, `GOOGLE_CLIENT_ID` (public client id, Google Cloud project `tcg-workspace-517708`).
- **Bound Worker secrets (names only — never stored in Git, D1, or logs):**
  `CRM_MERCHANT_WEBHOOK_SECRET`, `CRM_ZOHO_MAIL_OAUTH`, `EXT_BOOKINGS_REBIRTH_LIVE_TOKEN`, `WEBSITE_INGEST_SECRET`, `GOOGLE_SIGNIN_ACCOUNTS`.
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
   - Displays `Connection` state (`Receiving · Live`), `last update` timestamp, mapped Event (`rebirth-2026-27 · Workspace event: Rebirth 2026–27`), capacity and currently reserved places, and quarantine count (backed by `crm_ext_sources` and `crm_ext_quarantine`).
   - Source-side health lives in `tcg-bookings-live.booking_sync_outbox` (`synced_revision < revision` or `last_error IS NOT NULL`). Also check that `booking_schedule_health.last_success_at` for step `workspace` is recent: a missing schedule leaves a waiting queue with zero attempts and no errors. This happened from 26 December 20:38 to 27 December (about six hours) when a deploy removed a trigger that existed only in Cloudflare. Both triggers are now in the booking config with a test.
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
- **Google sign-in:** `worker/googleAuth.ts` + `worker/googleAccess.ts`. A Google address can sign in only when exactly one active account carries it: the email set in Admin Center → Users (or confirmed by the person with a code), or the legacy `GOOGLE_SIGNIN_ACCOUNTS` secret (`email=username`, optional, kept so existing sign-ins keep working). Gmail dots are ignored. It never creates users, so the seven-seat limit still applies where accounts are added. No Google client secret is used.
  - **Add a person:** Admin Center → Users → **Add person** → **Google** → their Google email. No password is issued. While the Google app is in Testing, also add the address under Google Auth Platform → Audience → Test users (or publish the app).
  - **Existing person:** Edit → set their email (asks for your password). If they were given a temporary password, their first Google sign-in retires it.
  - **Remove access:** clear the email, suspend or remove the account. Clearing the email stops new Google sign-ins; suspend or revoke sessions to end current ones.
  - Anyone else sees: "This Google account isn't approved for this workspace yet…". Gmail or Google Workspace addresses only; one address belongs to one person (409 otherwise).
  - Accounts with two-factor enabled must use their password and code. Sensitive admin actions still ask for the password.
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

The 12 December recovery set is under the protected local directory `.artifacts/production-readiness/forms-release-20261212.c8f117/`. Use `cutover-bookmark.json` for point-in-time reference and `cutover.sql` (SHA-256 `e64f0272ee448ada2c953869470fec234e30803018d770372beb9df36d36dee8`) with `cutover-schema.json` for the pre-0065 rehearsal. Never import a rehearsal over a live database.

### Recovery with full-text search enabled

Create a fresh D1 Time Travel bookmark before cutover. Full SQL export of this database fails with virtual tables. Preserve the live index. Export every ordinary application table together using a scoped remote export. Save the corresponding schema (indexes, views, triggers, virtual table definition and sequence high-water marks) in the same protected location. Keep customer data and credentials out of Git and logs.

Restore to a disposable database, rebuild the index from `search_documents` using the restored rowids, restore triggers and check foreign keys and integrity. For 0065, require one matching observation before the first repair, no further changes on replay and identical contents of other tables. On an already repaired database expect zero changes. Compare the protected result with actual production after migration.

### Safe Redeployment Rule
- Never add production feature flags or secrets to `wrangler.jsonc` in Git (`npm run release:preflight` enforces `18/18` local safety invariants). Always generate an ephemeral `dist/workspace/wrangler.prod.json` from `dist/workspace/wrangler.json`, deploy with `--config`, and delete the temporary file immediately.

---

Prefer a version upload with retained variables. Compare the candidate bindings against the prior active version, including exact database and KV targets, plain variables and secret names. Check the schedule separately. Route traffic only after these checks pass. Confirm the active version, feature availability and anonymous denials afterwards. Roll back code to the previous verified version if needed. Leave the corrected observation intact during a code rollback.

## 5. Routine Maintenance Requirements

- **Razorpay CSV reconciliation (monthly or after settlements clear):** Upload Razorpay Live Mode Reports CSVs via Money → Razorpay evidence → *Import protected Razorpay CSV export* to capture Settlement Recon line items, Payment Page item attribution, and cross-check webhook completeness.
- **Cloudflare Free tier monitoring:** Periodically check Worker requests, D1 storage (`workspace-db` currently ~3.8 MB), and `OAUTH_KV` usage in Cloudflare Dashboard.
- **Optional deeper Zoho Inbox backfill:** If pre-12 Oct 2026 Inbox history is ever needed, invoke `channel.poll_now` with bounded `backfillStart` offsets (`limit: 8`, `folder: 'inbox'`); deduplication is atomic via `crm_inbound_events`.
- **Retention reviews (A-32):** Review inactive relationship records at 24 months, sensitive screening records at programme conclusion + 90 days, and purge resolved Rebirth quarantine payloads after 30 days.

---

## 6. Known Limitations & Intentionally Deferred Scope

- **Zoho Mail** — Inbox history before 12 October is incomplete. At the 12 December cutover, 75 incoming and 15 outgoing messages had processed Zoho evidence. Do not count every CRM message as an imported email. See the live mailbox and poll state in Admin Center.
- **Razorpay** — 15 signed deliveries applied at cutover. Three settlements lacked explicit currencies and settlement detail linking payments. Obtain protected settlement and reconciliation exports before matching to bank evidence. Historical exports are snapshots. Native collection remains off.
- **Canara Bank statement reconciliation:** Intentionally deferred by owner (stateless owner-only preview `POST /api/crm/read/bank-reconciliation/preview` preserved for future use alongside accountant guidance under O-10).
- **CRM-native live payment creation:** Disabled (`CRM_PAYMENT_TRANSPORT` unset under O-32; accepted Test Mode rehearsal `4bcb894` preserved).
- **Patron public checkout:** Disabled (`GATHERING_CHECKOUT=off`; checkout secrets intentionally unbound).
- **Zoho Mail outbound sending:** Disabled (`readOnly: true` + `.READ`-only OAuth scopes) to preserve human outbound approval and marketing consent restrictions.
- **Broader multi-user rollout:** Restricted to the internal owner account (`commongroundadmin`) until human macOS Safari + VoiceOver confirmation and unavailable physical-device cases `H01–H08` are completed under revised A-33.
