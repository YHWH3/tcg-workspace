# Rebirth bookings → Workspace: activation and rollback runbook

Contract: [`rebirth-bookings.md`](rebirth-bookings.md). Written 1 December 2026 (P5A), revised at the P5A review
closure the same day. **Nothing here has been executed.**
Every step that touches production needs the owner's explicit go-ahead at that step. All commands are read-only unless a
step says otherwise.

Systems:

| System | Production name | Change in P5A |
|---|---|---|
| Booking Worker | `tcg-booking-live` (`services/form-relay/wrangler.booking-live.jsonc`) | Sender v2 in `src/booking/sync.js`, leader-only resync control in `admin.js` |
| Booking database | D1 `tcg-bookings-live` | Additive migration `0008_workspace_sync.sql` |
| Workspace Worker | Workspace production Worker (separate Cloudflare account) | Receiver, CRM views, migrations `0051_crm_external_bookings.sql` and `0052_crm_external_bookings_integrity.sql` |
| Razorpay, Resend, Cloudflare Access, DNS | unchanged | none |

## Prerequisite (independent of this integration): the Rebirth refund correction

Source defect SD-01 chases refunded guests for the refunded amount (reminders on 20, 24 and 27 December). Its
correction is a separate website branch, `fix/rebirth-refund-integrity` (based on `main`, **no migration**), and does
not depend on Workspace. Deploy it first, on its own approval, following website
`docs/shared-ground/REFUND-INTEGRITY.md` §3: code review → read-only detection queries (§4 there) on
`tcg-bookings-test` and `tcg-bookings-live` → sandbox deploy and one Test Mode journey per scenario → live deploy
before 20 December → repairs through the admin only. The integration branch `integration/rebirth-workspace` is based
on the earlier `main` and must be rebased onto `main` after the correction lands (a throwaway local merge of the two
passes the relay suite: see `docs/crm/PROGRESS.md`). Until the correction is live, pair every approved refund with an
approved "Cancel attendee, no refund" request.

## 0. Guarantees to re-check before each step

- The booking Worker takes bookings and payments with Workspace off, paused, unreachable or misconfigured: sync is the
  last schedule step, wrapped in `try/catch`, and only writes `booking_sync_outbox`.
- With `WORKSPACE_SYNC_URL` unset the sender does nothing. With `EXT_BOOKINGS_ENABLED` unset Workspace answers 404 and
  the sender keeps every revision pending.
- No private statement/invoice tokens, link URLs, phone numbers or raw bank references are sent.
- The booking Worker sends only to the environment matching its payment mode (`GATHERING_PROVIDER_MODE=live` →
  `live`); a mismatch switches sync off with a leader warning in the booking admin.
- Workspace refuses every request while one secret is configured for both environments.

## 1. Read-only live inventory and deployment verification

1. Record the deployed booking Worker version and compare its source with the commit you intend to deploy:
   `npx wrangler@4.158.0 deployments list --config services/form-relay/wrangler.booking-live.jsonc` (read-only; use the
   Common Ground account login described in `HANDOVER-WEBSITE.md`, never a personal login).
2. Confirm the live database has migrations `0001`–`0007` and not `0008`:
   `npx wrangler d1 migrations list tcg-bookings-live --remote --config …` (read-only).
3. Aggregate counts only (no personal data leaves the console):
   `SELECT status, COUNT(*), SUM(places) FROM bookings GROUP BY status;`
   `SELECT kind, COUNT(*) FROM hosted_bookings GROUP BY kind;`
   `SELECT COUNT(*) FROM booking_refunds;`
   `SELECT COUNT(*), SUM(synced_revision < revision) FROM booking_sync_outbox;`
   `SELECT kind, status, COUNT(*) FROM booking_reconciliation GROUP BY kind, status;`
   Record the numbers; they are the reconciliation baseline in §4.
4. Workspace: confirm production is at the migration before `0051` (neither `0051` nor `0052` applied), `CRM_ENABLED` state, and that
   `EXT_BOOKINGS_ENABLED` and the token secrets are absent.

## 2. Backup and restore rehearsal (before any migration)

1. Export both databases with D1 Time Travel bookmarks noted and an owner-held SQL export
   (`npx wrangler d1 export … --remote --output <owner-only path>`). Never commit exports.
2. Rehearse on fresh local D1: apply the export, then the new migration (`0008` for bookings, `0051` for Workspace),
   run the booking Worker tests and `node scripts/verify-rebirth-integration.mjs` against the restored copy, then restore
   the bookmark/export again and confirm row counts match §1.3.
3. Workspace already has `scripts/prod-copy-rehearsal.mjs` for owner-exported copies; extend its migration list with
   `0051` when the rehearsal is approved.

## 3. Staged activation (each step separately approved)

1. **Workspace migrations and code** (switch stays off): deploy Workspace with `0051` and `0052` applied and
   `EXT_BOOKINGS_ENABLED` unset. Verify `PUT /api/integrations/bookings` returns 404.
2. **Credentials:** generate one random token (≥ 32 characters) **per environment, never the same value twice**
   (Workspace refuses every request while one secret serves two environments). Store it as the Workspace secret
   `EXT_BOOKINGS_REBIRTH_LIVE_TOKEN` (or `_TEST_TOKEN`) and as the booking Worker secret `WORKSPACE_SYNC_TOKEN`. Never
   put it in a var, a file in Git, a log or chat.
3. **Booking database migration:** apply `0008_workspace_sync.sql` to `tcg-bookings-live`. It only adds nullable/defaulted
   columns and an index to `booking_sync_outbox`.
4. **Booking Worker deploy** with the sender v2 code and `WORKSPACE_SYNC_URL`/`WORKSPACE_SYNC_ENVIRONMENT` still
   unset. Confirm a test checkout in Test Mode still confirms and emails (sandbox first).
5. **Shadow synchronisation (test environment first):** point the sandbox booking Worker (`tcg-booking-sandbox`,
   `tcg-bookings-test`) at Workspace with `WORKSPACE_SYNC_ENVIRONMENT=test` and the test token, with
   `EXT_BOOKINGS_ENABLED=true` in Workspace. Verify in CRM → Bookings → Rebirth: counts, places, money per currency,
   hosted backfill, review lists, report completeness. Change the sandbox capacity and pause sales in the sandbox
   booking admin with no booking change: Workspace shows the new capacity and "sales paused" within one run (event
   message). Pause/resume once from the CRM and confirm the sandbox keeps taking test bookings. Confirm a
   `WORKSPACE_SYNC_ENVIRONMENT=live` value on the sandbox Worker switches sync off with the leader warning.
6. **Live shadow:** set `WORKSPACE_SYNC_URL`, `WORKSPACE_SYNC_ENVIRONMENT=live` and the live token on `tcg-booking-live`.
   Keep CRM capabilities limited to the owner until §4 reconciles.
7. **Map the event:** an account with `crm.configure` links `rebirth-2026-27` to the canonical Workspace Event record.
   The Event must not already have a CRM edition (the command refuses).

## 4. Historical record reconciliation

Compare Workspace (CRM → Bookings → Rebirth, and `GET /api/crm/read/external-bookings/report`) with §1.3:

- bookings per status and places per status;
- hosted bookings (coverage "original-page") and refunded hosted bookings shown as cancelled;
- per currency: agreed, captured, refunded; outstanding only for tracked balances (hosted advances are "not tracked");
- review lists: unmatched/ambiguous leads, unmapped events, quarantine (expected empty);
- `possible_duplicate_coverage` flags: the same email with both an original-page and a booking-system booking. Check
  each in the Rebirth admin; nothing is merged automatically.

Differences are investigated in the booking admin; Workspace is never edited to make numbers agree.

## 5. Recovery and replay of missed updates

- **Workspace was off, paused or failing:** nothing to do. Pending revisions stay in `booking_sync_outbox` and are
  resent every ten minutes (rows retried after 5 minutes; failing rows sort last). The booking admin overview shows
  pending and retrying counts to leaders.
- **A booking changed without a revision bump:** the drift pass re-hashes up to 10 synced rows per run and bumps the
  ones that differ; a full pass over N bookings takes about N/10 runs (ten minutes each).
- **Resend everything:** booking admin → "TCG Workspace sync" → "Resend everything to Workspace" (leader only; audited).
- **After restoring `tcg-bookings-live` from a backup:** revisions may restart below Workspace's. Read the highest stored
  revision from `GET /api/crm/read/external-bookings/report` (`maxRevision`) and enter it as the floor in "Resend
  everything". Revisions restart above it; Workspace applies them. Without the floor, older revisions are acknowledged
  as `ignored_older` and conflicting ones answer 409, which the sender resolves one bump at a time.
- **References only Workspace still holds after a restore:** bookings created after the backup point exist in
  Workspace but no longer in the restored source. List them (CRM → Bookings → Rebirth, newest first, compare with the
  source) and resolve each in the source admin before relying on Workspace figures; Workspace never deletes them itself.
- **Quarantined updates** (same revision, different body; or a payment reference claimed by two bookings): review in
  CRM → Bookings → Rebirth → Review, check against the Rebirth admin, then "Mark reviewed". Marking reviewed records
  the review only: the booking keeps "Newer update held for review" and its money stays labelled as possibly out of
  date until the source sends a revision at least as new (use "Resend everything" if needed). A later revision of
  the booking applies normally.
- **Payments missing after a restore:** a payment or refund Workspace imported earlier but missing from the restored
  source's later update is kept (never deleted) and shown as "A recorded payment or refund is missing from the latest
  source update". Check it in Razorpay and the Rebirth admin; nothing is merged or removed automatically.

## 6. Independent kill switches

| Switch | Where | Effect | Payments affected? |
|---|---|---|---|
| CRM "Pause receiving" (`ext_source.set_state`) | Workspace CRM, `crm.configure` | 503 `integration_paused`; sender keeps revisions | No |
| `EXT_BOOKINGS_ENABLED` unset | Workspace var | 404; CRM views hide the Rebirth tab and slots | No |
| Rotate/remove the Workspace token secret | Workspace secret | 401/503; sender keeps revisions | No |
| Unset `WORKSPACE_SYNC_URL` | Booking Worker var | Sender stops; outbox keeps changing | No |
| Mismatched `WORKSPACE_SYNC_ENVIRONMENT` | Booking Worker var | Sender refuses to run; leader warning | No |

Verify each in the sandbox before live: take a Test Mode booking with the switch engaged and confirm it confirms, emails
and appears in Workspace after the switch is released.

## 7. Rollback

- Workspace: unset `EXT_BOOKINGS_ENABLED` (immediate). Keep migrations `0051` and `0052` and their tables (additive;
  the CRM never writes ledger or booking rows from them). Dropping them is unnecessary and loses the revision log.
- Booking Worker: unset `WORKSPACE_SYNC_URL`, or redeploy the previous version. Migration `0008` stays (additive; the
  previous code ignores the new columns).
- Nothing in Razorpay, Resend, Cloudflare Access or DNS changes in either direction.

## 8. Not covered here

Real-device checks, production data inventory results, owner policy decisions (see `docs/crm/12-OPEN-DECISIONS.md`
O-17, O-22–O-25) and any P5B native payment-provider work.
