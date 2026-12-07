# P5A-R: reconciliation with the released Rebirth backend

2 December 2026. Resumes the paused P5A work against the Rebirth corrective release (website `main` `a388245`,
PR 27, booking Worker reported deployed 2 December 2026 15:16 IST). Local evidence only: fictional records, disposable
databases, stubbed providers. No live system was read or changed. Stops at the P5A-R review boundary; P5B native
payments, the full reporting expansion and activation have not started.

## 1. Sources

| Repository | Reference | Role |
|---|---|---|
| Workspace `YHWH3/tcg-workspace` | `crm/p5-payments` `d9f0e4a0d545fc15de0c93c5d5b0b61abff9190b` (local = remote at start) | Starting point; two unfinished UI edits in the working tree |
| Website `YHWH3/the-common-ground` | `main` `a388245e766d923cf21ba5fbf32fa49f20346955` | Integration authority (released) |
| Website | `integration/rebirth-workspace` `702b0401…` | Paused sender branch, preserved |
| Website | `fix/rebirth-refund-integrity` `3b5a0a2b…` (remote) and `b79fcc4` (local only, `~/Desktop/the-common-ground-sd01`) | Earlier refund correction, preserved |

Isolated website checkout for this work: worktree `~/Desktop/the-common-ground-p5ar`, detached at `a388245`.

## 2. Branch reconciliation

| Change | Where it is now | Disposition |
|---|---|---|
| Sender v2: frozen payloads, drift pass, backfill, event messages, per-revision acknowledgements, environment = payment mode (`7da0618`…`702b040`) | `main` via `797d43b`: `WORKSPACE-CONTRACT.md` and `0008_workspace_sync.sql` byte-identical to `702b040`; `sync.js` differs only by the corrections below | **Incorporated.** Branch kept as history; no rebase or merge needed |
| Legacy refunds cancel the place (`702b040` `hostedBooking`) | `main`: status from `booking_legacy_dispositions`; refunded legacy owed becomes `null`/untracked | **Superseded** by the release (T12, D10) |
| Sender call budgeting (`bookingFetch`, `onFailure`) | `main` only | New in the release; reused |
| SD-01 correction `3b5a0a2` | `main` (applied as a patch and extended: allocation table, `0009`, `0010`, collection holds, terminal-conflict review) | **Superseded**; `git cherry` shows it as not an ancestor because it was re-applied, not merged |
| `b79fcc4` (hold refunds recorded before the correction; cancelled statements never "paid in full") | `main` covers both: `0010` opens `refund_history_review` (a hold kind) for unexplained history; `statement.js` labels cancelled bookings | **Superseded.** Local-only commit left in place in `~/Desktop/the-common-ground-sd01`, not pushed (CORRECTIVE-RELEASE §2 records it as unavailable to the release review) |
| Website migrations | `main` has `0001`–`0010`; next free identifier `0011` | P5A-R needs **no** website migration |
| Website-intake divergence (`codex/website-launch-fixes`, relay `0004_patron_receipt_recovery`) | Unchanged | Separate (O-30); nothing merged |

Website change made in P5A-R: the mirrored contract only (docs), on a fresh review branch from `a388245` (§9).

## 3. Booking and financial semantics: released source vs Workspace receiver

| Released behaviour | Reaches Workspace as | Workspace handling (P5A-R) |
|---|---|---|
| Legacy Payment Page refund, no disposition | `status: confirmed`, attendee `active`, `refunded_minor` > 0, `owed_minor: null`, `balance_state: untracked` | Accepted; "Balance not tracked by the source"; no cancellation inferred (unit + E2E) |
| Legacy attendance disposition | `status: cancelled`, `cancelled_at`, refunds unchanged | Accepted; place leaves counts (E2E, drift-detected) |
| Refund intent cancel / reduce / overpayment | Attendee/booking status, charge reversal or negative adjustment, `owed_minor` | Shown as sent; "reduce" with a remaining balance is awareness only ("Partly refunded; a balance is still owed") |
| Unexplained (Dashboard), pending, excessive, mismatched, historical or conflicting refunds | `exceptions[]` with a `HOLD_KINDS` kind, `status: open` | **New:** `collection_paused` (finance) / `source_exception` (others); report keeps `owedCollectionPausedMinor` separate (unit, D1, E2E through the real refund webhook handler) |
| Refund notification waiting in the source inbox (`pendingArrival`) | Not sent | Known limitation: shows with the next revision (contract §4) |
| Failed refund | `refund_failed`-type exception (not a hold kind) | Generic "Needs review in Rebirth" |
| Credits / transfer credit | `credit_minor`, attendee `transferred` | Unchanged; reported as credit, never cash |
| Partial booking, reviewed confirmation | `status`/`exceptions` (`partial_payment`) | Generic review indicator; money as sent |
| Expired holds, delayed capture, capacity exceptions | `status: expired`/`exception`, `exceptions` | As before; expired money excluded from outstanding |
| Collection fences, stale balance links | Not sent (links are private) | Not represented; Workspace never offers collection |
| Verified bank receipts and deductions | `payments[]` `bank_transfer` (hashed ref), `transfers[]` with `received_minor`, `deductions_minor` | As before: received + deductions, deductions separate, other currency held apart |
| Provider conversion, fees, settlement | INR paise fields, `settlement_id`, `settled_inr_paise` (null today) | As before: Razorpay conversion labelled before settlement; settlements "not recorded" |
| Grandfathered prices, mixed rates | Per-attendee `rate`, `amount_minor`, `catalogue_version` | As before (finance-gated) |
| Duplicate or reordered notifications, recovery | Frozen revision bodies; per-revision acknowledgement | As before: duplicate / ignored_older / 409 + quarantine |

Ledger balance alone is never treated as permission to collect: Workspace has no collection action, and the contract
now says so (§4).

## 4. Synchronisation and resource evidence (released `a388245`, fictional data)

The ten-minute description was stale. The released Worker runs one of 65 workload groups per invocation
(`SCHEDULE_GROUPS`, chosen by the minute); `["workspace"]` is one group, calling `syncOutbox(..., { limit: 1 })`
inside a shared ceiling of 32 work units (D1 + network). The committed trigger is `* * * * *` (one Workspace slot per
65 minutes); the preflight described the candidate's trigger as `*/2` (130 minutes), so the deployed trigger is a
read-only activation check (runbook §1). Measured with the real scheduler over the website's `node:sqlite` D1 stand-in:
`WEBSITE_REPOSITORY_PATH=../the-common-ground-p5ar node scripts/rebirth-sync-budget.mjs` (timeouts are simulated as
immediate errors; the real per-slot bound is the sender's 8-second request timeout):

| Scenario (40 manual bookings + 12 legacy rows + event row = 53 outbox rows) | Result |
|---|---|
| Healthy receiver, backfill | 53 Workspace slots to drain (≈ 57 hours at 65 minutes per slot, ≈ 115 at 130); peak 32 combined calls; 12 slots reached the ceiling during the drift pass (recorded as deferred), then cleared |
| Healthy receiver, steady state (20 slots) | 0 deferred; peak 28; a capacity change reached Workspace in the next slot, a change found only by the drift pass in the second or third (two runs) |
| Receiver HTTP 500 / unreachable / timing out (80 runs each) | 12 combined calls per run, 1 outbound request, revision kept pending, step recorded as failed, no other group affected |

Each scheduler group runs in its own invocation, so sync cannot starve capture, refund, expiry, balance-link, reminder or
delivery recovery. The cost is latency, now documented (contract §1, runbook §0, §3.5, §5) and an activation decision
(O-22, runbook §7a). No schedule, frequency or cost was added.

## 5. Workspace work completed

- Person tab (paused edit finished): the unclosed fragment fixed; withheld, truncated and failed-read states; "Paid"
  is net of refunds with the refunded amount shown.
- Event panel (paused edit finished): this event's bookings only; a coverage box listing withheld, truncated and every
  partial-report reason in plain language (shared `EXT_COMPLETENESS_LABELS`; event-wide counts vs listed-booking counts stated when the list is cut); last source update.
- Review lists: `coverage` (limit, truncated, withheld) per list from the Worker; counts shown with "+" when cut, a
  "newest 20" note, withheld counts only.
- Collection holds: indicator, finance-aware visibility, report split, list/detail notes.
- Linked-record authority, final finance revalidation, canonical record kinds and environment checks: unchanged from
  the review closure (`ef1824a`); re-verified by `crm-p5a-authorization-d1` (19/19, both permission modes) with a new
  withheld-count assertion.
- Timeline and Home/My Work plan: §7.

## 6. Unified AI / MCP: coverage and gaps

One registry (`shared/aiCapabilities.ts`, enforced by `tests/assistant-registry.test.ts`), one MCP server
(`createWorkspaceServer`), the embedded assistant as an MCP client over `InMemoryTransport`, frozen previews with
browser approval. P5A changed none of it.

| Area | Existing (read / proposal) | Gap |
|---|---|---|
| Website intake | `website_query`, `website_digest`, `website_read_answers`; `propose_website_triage`; `inbox_reply` draft action | None for P5A |
| Workspace | Search, records, dashboards, `attention_queue`, `operating_review_context`, approvals, history | None for P5A |
| CRM | `crm_find_people`, `crm_person_profile`, `crm_conversations`, `crm_home`, `crm_facts`; proposals `crm_draft_message`, `crm_propose_triage`, `crm_propose_fact` (executor allows only `message.save_draft`, `fact.propose`) | No CRM-native bookings, memberships or money reads |
| Imported Rebirth records | None. The contract keeps them out of AI context (§5) | No read at all; changing that is an owner decision (proposed O-31) |
| Reporting | Workspace dashboards only | No permission-checked CRM/booking report for AI |

Smallest next extensions (none built; no provider activated, no model called):

1. `crm_external_bookings_report` (read): wraps `readExternalEventReport` with the same read gate, finance decided at
   the final boundary, completeness/freshness included, counts-only for non-finance. Needs O-31.
2. Extend `crm_person_profile` with a counts-only "external bookings" summary (status, places, indicator labels;
   money only with `crm.finance.read`).
3. `crm_operational_summary` (read) for Home/My Work: follow-ups due, arrivals unchecked, collection-paused counts.
4. Source-grounded pre-arrival drafts through the existing `crm_draft_message` proposal and preview executor; sending
   stays human-only.

All four are reads or existing proposals; no write, approval, refund, capacity or permission action is proposed.

## 7. Relationship timeline and Home/My Work (plan only)

- Timeline: render imported bookings as read-only timeline entries derived at read time from `crm_ext_bookings`
  (created, confirmed, cancelled, arrival), through the same visibility gate; no copies in activity tables, no
  notifications. P5B/P6 scope.
- Home/My Work: add a "Rebirth follow-ups" card reusing the coordination fields (assignee, follow-up date) and the
  collection-paused count for finance holders; P6 alongside the reporting dashboards.

## 8. Verification

See `PROGRESS.md` "P5A-R Reconciliation Checkpoint" for commands and results.

## 9. Pushes

Workspace: `crm/p5-payments`. Website: review branch `review/p5a-r-workspace-contract` from `a388245`, docs only.
Before each push: GitHub workflows, check runs and deployments checked; no production branch touched.
