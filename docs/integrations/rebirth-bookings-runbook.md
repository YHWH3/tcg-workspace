# Rebirth bookings → Workspace: activation and rollback runbook

Contract: [`rebirth-bookings.md`](rebirth-bookings.md). Written 1 December 2026 (P5A), revised at the P5A review
closure the same day and at the P5A reconciliation (P5A-R, 2 December 2026) against the released Rebirth corrective
release (website `main` `a388245`, PR 27). **Nothing here has been executed by the Workspace team.**
Every step that touches production needs the owner's explicit go-ahead at that step. All commands are read-only unless a
step says otherwise.

Systems:

| System | Production name | Change in P5A |
|---|---|---|
| Booking Worker | `tcg-booking-live` (`services/form-relay/wrangler.booking-live.jsonc`) | None. Sender v2 (`src/booking/sync.js`) and the leader-only resync control (`admin.js`) shipped in the Rebirth corrective release (`a388245`, deployed 2 December 2026 15:16 IST as reported by the owner) and stay off until `WORKSPACE_SYNC_*` is set |
| Booking database | D1 `tcg-bookings-live` | None. `0008_workspace_sync.sql` is one of the release's own migrations `0008`–`0010` (scoped migration configuration, see website `docs/shared-ground/FINAL-RELEASE-PREFLIGHT.md`) |
| Workspace Worker | Workspace production Worker (separate Cloudflare account) | Receiver, CRM views, migrations `0051_crm_external_bookings.sql` and `0052_crm_external_bookings_integrity.sql` |
| Razorpay, Resend, Cloudflare Access, DNS | unchanged | none |

## Prerequisites on the Rebirth side (P5A-R status)

- **SD-01 refund correction: in the release.** Explicit refund intent, collection holds, pending/failed refunds,
  explicit refund allocation (`0009`/`0010`) and legacy attendance dispositions are in website `main` `a388245`. The
  old branches `fix/rebirth-refund-integrity` (`3b5a0a2`) and local-only `b79fcc4` are superseded (website
  `docs/shared-ground/CORRECTIVE-RELEASE.md` §2; P5A-R checked each behaviour against `main`). The no-code workaround
  is no longer needed once the deployment is confirmed (§1.1).
- **Webhook subscriptions (O-28).** The owner records that the release added `refund.created` and `refund.failed`.
  Verify both signed outcomes in the isolated shadow before relying on collection-paused reports.
- **Website-intake divergence (O-30)** is unrelated to bookings and does not block this integration.

## 0. Guarantees to re-check before each step

- The booking Worker takes bookings and payments with Workspace off, paused, unreachable or misconfigured: sync runs in
  its own slot of the rotating schedule (one of 65 groups chosen by the minute), never in the same invocation as capture,
  refund, expiry, balance-link, reminder or delivery recovery, inside the shared work ceiling, and only writes
  `booking_sync_outbox`. P5A-R measured it on the released code (fictional data): peak 32 D1 + network calls with a
  healthy receiver, 12 with a failing or unreachable one (timeouts simulated as immediate errors; the real bound per
  slot is the sender's 8-second request timeout), one outbound request per slot
  (`WEBSITE_REPOSITORY_PATH=… node scripts/rebirth-sync-budget.mjs`).
- With `WORKSPACE_SYNC_URL` unset the sender does nothing. With `EXT_BOOKINGS_ENABLED` unset Workspace answers 404 and
  the sender keeps every revision pending.
- No private statement/invoice tokens, link URLs, phone numbers or raw bank references are sent.
- The booking Worker sends only to the environment matching its payment mode (`GATHERING_PROVIDER_MODE=live` →
  `live`); a mismatch switches sync off with a leader warning in the booking admin.
- Workspace refuses every request while one secret is configured for both environments.

## 1. Read-only live inventory and deployment verification

1. Record the deployed booking Worker version and compare its source with the commit you intend to deploy:
   `npx wrangler@4.158.0 deployments list --config services/form-relay/wrangler.booking-live.jsonc` (read-only; use the
   Common Ground account login described in `HANDOVER-WEBSITE.md`, never a personal login). Record the deployed cron
   trigger (Cloudflare dashboard → Worker → Settings → Triggers, read-only): the committed configuration is
   `* * * * *` (Workspace slot every 65 minutes); a `*/2` trigger doubles every timing below.
2. Confirm the release migrations `0008`–`0010` are applied, using the release's scoped migration configuration (the
   live database was bootstrapped manually and its general ledger lists `0001`–`0010` as pending; never apply the whole
   directory): `npx wrangler d1 migrations list tcg-bookings-live --remote --config <scoped config>` (read-only).
3. Aggregate counts only (no personal data leaves the console):
   `SELECT status, COUNT(*), SUM(places) FROM bookings GROUP BY status;`
   `SELECT kind, COUNT(*) FROM hosted_bookings GROUP BY kind;`
   `SELECT COUNT(*) FROM booking_refunds;`
   `SELECT COUNT(*), SUM(synced_revision < revision) FROM booking_sync_outbox;`
   `SELECT kind, status, COUNT(*) FROM booking_reconciliation GROUP BY kind, status;`
   `SELECT COUNT(*) FROM booking_legacy_dispositions;`
   `SELECT step, last_success_at, consecutive_failures FROM booking_schedule_health WHERE step = 'workspace';`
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
3. **Booking database migration:** none for this integration. Verify (§1.2) that the release applied `0008`.
4. **Booking Worker:** none for this integration. Verify (§1.1) that the deployed version is the release and that
   `WORKSPACE_SYNC_URL`/`WORKSPACE_SYNC_ENVIRONMENT` are unset. Do not deploy a Worker for Workspace.
5. **Shadow synchronisation (test environment first):** point the sandbox booking Worker (`tcg-booking-sandbox`,
   `tcg-bookings-test`) at Workspace with `WORKSPACE_SYNC_ENVIRONMENT=test` and the test token, with
   `EXT_BOOKINGS_ENABLED=true` in Workspace. Verify in CRM → Bookings → Rebirth: counts, places, money per currency,
   hosted backfill, review lists, report completeness. Change the sandbox capacity and pause sales in the sandbox
   booking admin with no booking change: Workspace shows the new capacity and "sales paused" within one Workspace slot
   (up to about 65 minutes; event message). Plan the backfill: it sends one outbox row per slot, so N rows take about
   N × 65 minutes under the one-minute trigger (50 bookings plus legacy rows and the event row: about 2.5 days; about
   5 days under `*/2`). During the backfill the slot's
   drift pass can reach the shared ceiling and record the step as deferred in `booking_schedule_health`; that is
   expected and clears once the backfill is done (measured: 12 of 53 runs). Start the live shadow early enough that
   the backfill finishes well before anyone relies on Workspace figures. Pause/resume once from the CRM and confirm the sandbox keeps taking test bookings. Confirm a
   `WORKSPACE_SYNC_ENVIRONMENT=live` value on the sandbox Worker switches sync off with the leader warning.
6. **Live shadow:** set `WORKSPACE_SYNC_URL`, `WORKSPACE_SYNC_ENVIRONMENT=live` and the live token on `tcg-booking-live`.
   Keep CRM capabilities limited to the owner until §4 reconciles.
7. **Map the event:** an account with `crm.configure` links `rebirth-2026-27` to the canonical Workspace Event record.
   The Event must not already have a CRM edition (the command refuses).

## 4. Historical record reconciliation

Compare Workspace (CRM → Bookings → Rebirth, and `GET /api/crm/read/external-bookings/report`) with §1.3:

- bookings per status and places per status;
- hosted bookings (coverage "original-page"): cancelled only where `booking_legacy_dispositions` has a row; refunded
  hosted bookings without one stay confirmed with a balance "not tracked";
- per currency: agreed, captured, refunded; outstanding only for tracked balances (hosted advances and refunded hosted
  bookings are "not tracked"); the paused part of outstanding (`collectionPausedBookings`) equals the number of bookings
  with an open collection-hold kind in `booking_reconciliation` (contract §4);
- review lists: unmatched/ambiguous leads, unmapped events, quarantine (expected empty);
- `possible_duplicate_coverage` flags: the same email with both an original-page and a booking-system booking. Check
  each in the Rebirth admin; nothing is merged automatically.

Differences are investigated in the booking admin; Workspace is never edited to make numbers agree.

## 5. Recovery and replay of missed updates

- **Workspace was off, paused or failing:** nothing to do. Pending revisions stay in `booking_sync_outbox` and are
  resent by later Workspace slots (rows retried after 5 minutes; failing rows sort last). The booking admin overview shows
  pending and retrying counts to leaders. One pending row is sent per Workspace slot (about every 65 minutes); a failed
  row waits at least 5 minutes and sorts after rows that have not failed.
- **A booking changed without a revision bump:** the drift pass re-hashes up to 10 synced rows per slot and bumps the
  ones that differ; a full pass over N bookings takes about N/10 slots (65 minutes each), and the bumped revision is
  sent in a later slot.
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

## 7a. P6 shadow and activation checklist

1. Apply sender `0011`/`0012` and receiver migrations through `0056` to approved isolated copies first. Verify
   the local shadow against each source system and confirm paused, unreachable and replay behavior.
2. Keep the hosted `* * * * *` payment trigger. Candidate `0332818` reads the actual trigger expression and runs
   sync only for `1-59/2 * * * *` (odd UTC minutes). It has 11 delivery and four maintenance turns per 30 minutes.
   Delivery freezes one revision or sends its frozen bytes. Event checks, drift and native and hosted backfill retain
   reserved turns. Check the account trigger count, hosted CPU, queue age and competing payment work before activation.
   Add the Workspace trigger only with verified sender/receiver bindings and source migration `0011` in place.
3. In the `0332818` local 50-refund outage fixture, refunds completed by simulated minute 721 and both queues
   by minute 723 after three injected Workspace failures. The separate Workspace trigger used up to six combined
   D1 and network calls (peak across both triggers was 12 per invocation). The exact test process recorded a peak
   8.099 ms of Node CPU for Workspace. The local budget probe also discovered and delivered 53 native, legacy and
   event rows and verified durable pending work during HTTP 500, unavailable host and timeout fixtures. Hosted CPU
   is measured separately. The earlier interleaved `20e7f29` needed simulated minute 782 for refunds and 1,171
   for both queues, with a peak of 17 calls.
4. The isolated hosted run used `tcg-rebirth-p6-shadow-sender` and `tcg-crm-payments-test-65121d7` on the existing
   Free account with distinct synthetic D1 databases. Four bookings and one event were queued. An intentional
   mismatched token produced HTTP 401 and left the complete queue durable. After restoring the token and moving
   from `9daa908` to `20e7f29`, the queue drained in 55 minutes. The receiver showed the event and four bookings
   under `test`, INR and USD separately, and settlements unavailable. Exact replay preserved the four booking
   revisions. Missing credentials received 401 and the test token with a live envelope received 403. No native
   bookings, allocations, ledger rows or canonical records were created. The first HTTP probe received 403 at
   login. The rerun used the established Node client and completed against the same synthetic records. The
   hosted probe and Cron analytics are under `.artifacts/p6-razorpay-sandbox/rebirth-shadow/`. The sender was
   paused after the check and its empty schedule was verified by read-back.
5. The initial hosted delivery succeeded, but sustained Free-plan CPU headroom remained open. The four Workspace slots on
   `9daa908` peaked at 17.564 ms. Two slots on `20e7f29` measured 19.544 and 11.897 ms. All 56 sampled Cron
   invocations reported success, including the handled 401. Two of the scheduled slots used the optimized
   build and worked on different remaining revisions. The comparison cannot establish a CPU improvement.
   Cloudflare's 10 ms Free limit can tolerate occasional overages, so a successful run alone does not establish
   headroom. Prove the CPU budget and accepted queue delay under a representative workload before live sync.
   [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/#cpu-time)
6. The `0332818` sender ran in the same isolated shadow with both triggers on 2 December. Five synthetic bookings
   reached CRM in 11.75–33.75 minutes from enqueue, including trigger propagation. Replay returned `duplicate`
   without adding a revision, no token returned 401, and a test token with a live envelope returned 403. The CRM
   held three INR and two USD bookings in `test`. Native bookings, allocations, ledger and canonical records stayed
   empty. The Tail captured 15 successful Workspace invocations including all four maintenance turns and 31
   successful invocations of the otherwise idle payment schedule. Workspace used at most six D1 plus network calls.
   Fourteen Workspace invocations used at most 6 ms CPU, and one snapshot freeze reached 11 ms. GraphQL minute
   p99 peaked at 11.050 ms. The sample shows improved performance and no termination. It does not establish
   hosted headroom under concurrent provider work. Live sync remains off. Both test schedules were removed and
   read back empty. Evidence is under `.artifacts/p6-razorpay-sandbox/rebirth-shadow/dual-trigger-0332818c4efe/`.
7. `a408079` keeps the separate triggers, caches a successful schema probe, aggregates ledger entries in one
   pass and avoids returning the frozen body again from D1. The 3 December isolated rehearsal exercised
   concurrent payment recovery and sync. A booking freeze used 12 ms CPU with five binding calls and no
   outbound request. The earlier 11 ms payment confirmation observation came from the fixture's missing
   synthetic email recipient. Both observations stay in the evidence. Read-only live aggregates showed
   six native bookings, no hosted bookings and six pending outbox entries that had never been attempted.
   Live payment Cron already had three over-limit minutes in a separate two-hour sample, consistent with
   its existing balance-link slots. That read-back does not attribute the cause within the payment step.
8. `df2a410` avoids cold `Intl.NumberFormat` work for the legacy display values in Workspace snapshots.
   The checkout and payment formatter is unchanged. Local Workerd at compatibility date `2026-11-11`
   matched 8,493 wire and display comparisons across the catalogue and legacy cases. The cross-repository
   contract checks passed 10/10. In an isolated hosted run against Workspace source `2013d9a`, 26 sync
   invocations peaked at 8 ms Worker Tail CPU with at most five combined binding calls. The 53 concurrent
   payment invocations peaked at 9 ms with at most seven calls. Aggregate p99 peaked at 9.181 ms across the
   sampled minutes. Five capture recovery jobs completed, both refund jobs cleared with their ledger entries
   recorded, and no external message was sent. The run was paused with four of the five final sync revisions
   still waiting alongside earlier fixture work. The queue remained durable. Both triggers read back empty.
   Evidence is under `.artifacts/p6-razorpay-sandbox/rebirth-shadow/headroom-df2a410fbb05/`.
9. `5baa08d` orders unsent work by the start of its current pending period. A new revision no longer resets
   that priority. A failed revision rejoins at the end of its own backoff. This changes the candidate's
   selection order without changing the wire bytes or the stored retry policy. The relay suite passed 137/137,
   cross-repository checks passed 10/10, and the local 53-row budget probe verified durable work during
   receiver failure. Isolated Worker `198b6017-4fa7-476c-997a-9bab3a4a7217` acknowledged the older revised
   booking, then the newer booking, then the eligible retry. The upper bounds from enabling the schedules
   were 5.3, 11.6 and 17.8 minutes. Nine sync invocations peaked at 8 ms and 18 payment invocations peaked
   at 2 ms in this targeted run. Exact replay was a duplicate, missing credentials returned 401, and the test
   credential on a live envelope returned 403. The CRM created no native bookings, allocations, ledger rows
   or People links. Both temporary schedules were removed and read back empty. Evidence is under
   `.artifacts/p6-razorpay-sandbox/rebirth-shadow/queue-age-5baa08d5fbb2/`. This focused queue proof and the
   longer `df2a410` concurrent recovery sample each retain their own source and measurements.
10. Apply O-22 and G4–G6 separately to activate live receiving or grant finance visibility. Record source
   deployment evidence and reconcile against a protected export and initial real settlements. Retention actions
   stay in the Rebirth admin, require distinct approval, and need their own production release.

## 8. Not covered here

Real-device checks, production data inventory results, owner policy decisions (see `docs/crm/12-OPEN-DECISIONS.md`
O-17, O-22–O-25) and any P5B native payment-provider work.

## 9. Quarantine retention and escalation

A-32 and O-23 approve the scheduled purge of resolved Rebirth quarantine content. Keep disputes and evidence
preservation cases open while the content is needed. Review the oldest cases first. The CRM marks an open case
for escalation after seven days. The CRM owner and Rebirth lead review the cause and agree the next action or
record a justified hold and another review date. Use a restricted reference in the existing review task.

Migration `0056` adds the purge index and timestamp without changing existing rows. The Workspace retention
sweep clears the body and free-text resolution from up to 25 eligible cases per pass, 30 days after resolution.
It preserves the reason code, review attribution and timestamps, revision ID, body hash and append-only revision
log. Deactivating incoming sync leaves retention of already resolved cases in place. Replaying an identical held
update retains its original audit row. Keep legal evidence in its authorised system of record when required.

After a restore, recheck resolved quarantine content before resuming traffic. Apply the same retention rules to any
eligible bodies present in the restored copy. Backup and audit metadata retention follow O-17. This sweep applies to
the CRM copy and leaves authoritative booking, ledger and payment records with Rebirth.
