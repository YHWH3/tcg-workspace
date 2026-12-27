# Rebirth bookings → TCG Workspace and CRM: integration contract

Contract: **booking sync v2** (v1 bodies remain accepted). Written 1 December 2026 for CRM package P5A; revised the same
day at the P5A review closure (event messages, credential and environment checks, earlier money kept, append-only
payments, visibility of imports); revised 2 December 2026 at the P5A reconciliation (P5A-R) to describe the released
Rebirth corrective release (website `main` `a388245`): legacy attendance, refund intent, collection holds and the real
schedule (§1, §4, §5). The wire format did not change in P5A-R. Every revision is additive: a v2 sender built before it
is still accepted.
Identical copies: Workspace `docs/integrations/rebirth-bookings.md` and website
`docs/shared-ground/WORKSPACE-CONTRACT.md`. **Change both copies in the same change.**

Status: **sender code is part of the released booking Worker (website `main` `a388245`, deployed 2 December 2026 as
reported by the owner; not verified from Workspace) and stays off until its `WORKSPACE_SYNC_*` settings exist. The
receiver is on `crm/p5-payments`, not deployed, off by default (`EXT_BOOKINGS_ENABLED`). Tested on local disposable
fixtures only; never connected.**
Activation steps are in Workspace `docs/integrations/rebirth-bookings-runbook.md`; each needs the owner's go-ahead.

## 1. Authority (who owns what)

| Data | Authoritative system | Workspace/CRM role |
|---|---|---|
| Capacity, seat allocation, holds | Rebirth (`tcg-booking-live`, D1 `tcg-bookings-live`) | Read-only snapshot |
| Bookings, attendees, attendee status | Rebirth | Read-only import keyed by booking reference |
| Agreed prices, payment obligations | Rebirth | Read-only, integer minor units |
| Payments, refunds, credits, retained funds, bank receipts | Rebirth | Read-only, finance-gated |
| Provider reconciliation, settlements | Rebirth (and Razorpay) | Read-only; settlements "unavailable" until the source records them |
| Booking statements, invoices, private links | Rebirth | **Never synced.** Links go to the Rebirth admin only |
| People, Programmes, Events | Workspace (canonical) | CRM links imported bookings to them; no parallel contact store |
| Team coordination (assignee, arrival check, follow-up date, team note) | Workspace/CRM | Editable; never written back to Rebirth |
| CRM-native editions, bookings, ledger, memberships | CRM | Unaffected; imported money never enters `crm_ledger_entries` |

Rules both sides keep:

- The booking Worker accepts and processes payments when Workspace is offline. The P6 release candidate keeps the
  existing one-minute payment rotation and uses a separate Workspace-only trigger (`1-59/2 * * * *` UTC) with valid
  sync bindings and sender migration `0011`. Each delivery turn freezes one pending revision or sends its frozen
  bytes. Eleven delivery turns every 30 minutes leave at most four scheduled minutes between delivery turns.
  Four other turns reserve time for event changes, native and legacy backfill, and drift checks even during a backlog.
  Queue age survives retries and superseding revisions. Failed sends stay durable and are reported in booking schedule
  health. Hosted CPU, competing payment work and queue age under a representative backlog remain activation checks.
- Workspace never creates native bookings, seat allocations or ledger entries for imported records, and a Workspace
  Event mapped to an external source cannot become a CRM edition (and vice versa).
- Consequential actions (refunds, transfers, balance links, manual bookings, capacity) stay in the Rebirth admin at
  `https://bookings.thecommonground.living/admin/booking/{reference}` (Cloudflare Access). Workspace only links there.
- Not sent: private statement or invoice tokens, payment link URLs, phone numbers, country, campaign, client hashes,
  refund or note reasons, review-queue detail, medical or dietary notes.

## 2. Transport

```
PUT {WORKSPACE_ORIGIN}/api/integrations/bookings
Authorization: Bearer {per-source, per-environment service token}
Idempotency-Key: {external_id}:{revision}
Content-Type: application/json            (body ≤ 65,536 bytes)
```

| Status | Body `error` / `outcome` | Sender action |
|---|---|---|
| 200 | `applied` / `duplicate` / `ignored_older` / `quarantined` | Mark the revision synced |
| 409 | `revision_conflict` (same revision, different body; held for review) | v2 sender bumps the revision, re-freezes and retries |
| 400 / 413 / 415 | `invalid_payload` (paths and codes only), `too_large`, `unsupported_media_type` | Keep and retry; operator investigates |
| 401 / 403 | `unauthorized`, `environment_mismatch`, `source_mismatch` | Keep and retry; operator fixes configuration |
| 404 | Integration disabled (indistinguishable from a missing route) | Keep and retry |
| 503 | `integration_paused`, `not_configured`, `busy` | Keep and retry |

Every non-2xx response leaves the revision pending in the sender outbox, so disabling or pausing Workspace never loses
an update. A 200 is returned only after the update (or its quarantine record) is committed in one D1 batch.

**Credentials.** One random token (≥ 32 characters) per source and environment, stored as a Worker secret on both sides:
Workspace `EXT_BOOKINGS_REBIRTH_LIVE_TOKEN` / `EXT_BOOKINGS_REBIRTH_TEST_TOKEN`; booking Worker `WORKSPACE_SYNC_TOKEN`.
The token decides the environment; a v2 body that declares another environment is refused. **The live and test tokens
must differ:** if one secret is configured for two environments (or sources), Workspace answers `503 not_configured`
to every request until it is fixed. The token grants nothing else: it is not a session, cannot read or write any
Workspace or CRM record, and every other route rejects it.

**Sender environment.** The booking Worker sends only to the environment that matches its own payment mode:
`GATHERING_PROVIDER_MODE=live` sends `live`, anything else sends `test`. A mismatch (for example a test variable copied
to the live Worker) switches sync off and shows a warning to leaders in the booking admin; payments are unaffected.

**Switches.** Workspace `EXT_BOOKINGS_ENABLED` (default off) and a per-source, per-environment pause in the CRM
(`ext_source.set_state`, checked inside the write batch). Booking Worker: sync runs only when `WORKSPACE_SYNC_URL`,
`WORKSPACE_SYNC_TOKEN` and `WORKSPACE_SYNC_ENVIRONMENT` are set and migration `0008` is applied.

## 3. Revisions and snapshots

- `revision` is a positive integer per `external_id`, increasing. Workspace applies a revision only when it is higher
  than the stored one. An older revision is acknowledged (`ignored_older`) without overwriting newer state.
- The v2 sender **freezes** the payload for a revision (`booking_sync_outbox.payload`, `payload_hash`) before the first
  attempt and resends exactly those bytes on retry, so a lost acknowledgement is a harmless `duplicate`.
- The snapshot is read in one `db.batch` of SELECTs, so a revision never mixes two states.
- A drift pass re-hashes current state for synced rows (bounded per run) and bumps the revision when it differs. This
  catches every state change the booking engine makes without a `bump()` (hold expiry, payments on confirmed bookings,
  overdue flags, partial-payment exceptions), without changing the payment engine.
- Backfill: scheduled maintenance pages through native bookings and legacy hosted Payment Page bookings in separate
  turns. The full resync can explicitly enqueue both classes.
- Same revision with a different `payload_hash` → `409 revision_conflict` and a quarantine row in Workspace.
- After restoring `tcg-bookings-live` from a backup, revisions may restart lower than Workspace's. Run the sender's
  full resync with a revision floor above Workspace's highest stored revision (runbook §5).
- **Acknowledgements are per revision.** `synced_revision` only moves forward, and a success or failure for revision
  *r* never resets or charges the retry state of a newer revision queued while *r* was in flight.
- **Earlier money is never discarded.** A booking update without amounts (a v1 body) keeps the amounts, payments,
  refunds and transfers received earlier; they are shown as "from an earlier update". Payments and refunds are
  append-only at the source, so Workspace upserts them and never deletes one: a reference missing from a later
  update (for example after a restore from an older backup) is kept and shown for review. A payment or refund
  reference belongs to the booking that first sent it; another booking claiming it is held for review.

## 3a. Event messages

Capacity, places used and sales state change without any booking changing (a leader sets capacity or pauses sales,
or no booking exists yet). The sender keeps an outbox row `event:{event id}` with its own revision, checks for event
changes in its reserved maintenance turn and may check sooner on idle delivery turns. It sends:

```jsonc
PUT …/api/integrations/bookings          Idempotency-Key: event:rebirth-2026-27:4
{ "v": 2, "type": "event", "revision": 4, "source": { "system": "rebirth-booking", "environment": "live" },
  "event_state": { "id": "rebirth-2026-27", "capacity": 55, "used": 12, "remaining": 43, "sales_paused": true,
                   "observed_at": 1764567100000 } }
```

Workspace applies an event snapshot (from an event message or inside a booking body) only when its `observed_at` is
newer than the one held; older or repeated messages are acknowledged (`ignored_older`). Status codes, pause and
credentials are as for booking bodies.

## 4. Body (v2)

```jsonc
{
  "v": 2,
  "revision": 7,
  "source": { "system": "rebirth-booking", "environment": "live" },   // "live" | "test"
  "booking": {
    "external_id": "RG-27EVRTRQ",            // or "hosted:pay_…" for legacy Payment Page bookings
    "kind": "shared_ground",                 // "shared_ground" | "hosted_payment_page"
    "event": "rebirth-2026-27",
    "status": "confirmed",                   // held | confirmed | expired | cancelled | exception
    "overdue": false,
    "currency": "USD", "exponent": 2,
    "plan": "advance",                       // advance | full
    "method": "online",                      // online | bank_transfer | manual | payment_page
    "catalogue_version": "rebirth-2026-27.…",
    "lead": { "name": "…", "email": "…" },
    "attendees": [
      { "id": "RG-27EVRTRQ-P1", "position": 1, "name": "…", "rate": "high",   // low | high | legacy_fixed
        "rate_label": "Solidarity Ticket", "amount_minor": 20500, "status": "active" }  // active | cancelled | transferred
      // An own-tent guest is `rate: "low"` with exactly `rate_label: "Pitch your own tent"` (see Own tent below).
    ],
    "money": {
      "total": "$205.00", "paid": "$102.50", "balance": "$102.50", "read_only": true,   // v1 display strings, display only
      "amounts": {                           // v2: integer minor units in `currency`
        "agreed_minor": 20500,               // bookings.total_minor (the agreed obligation)
        "charges_minor": 20500, "adjustments_minor": 0,
        "captured_minor": 10250,             // online captures and verified bank receipts in the booking currency
        "refunded_minor": 0, "credit_minor": 0,
        "owed_minor": 10250,                 // the source's own ledger sum; null when untracked
        "balance_state": "tracked"           // tracked | untracked
      },
      "payments": [ { "ref": "pay_…", "kind": "online", "amount_minor": 10250, "currency": "USD",
                      "captured_at": 1764567000000, "fee_inr_paise": 21000, "tax_inr_paise": 3780,
                      "base_inr_paise": 899000, "settlement_id": null, "settled_inr_paise": null } ],
      "refunds": [ { "ref": "rfnd_…", "payment_ref": "pay_…", "amount_minor": 0, "currency": "USD" } ],
      "transfers": [ { "expected_minor": 0, "currency": "USD", "received_minor": null,
                       "received_currency": null, "deductions_minor": null, "verified": false } ]
    },
    "exceptions": [ { "kind": "late_payment_no_capacity", "status": "open" } ],
    "created_at": 1764567000000, "confirmed_at": 1764567100000, "cancelled_at": null,
    "hold_expires_at": null, "updated_at": 1764567100000
  },
  "event_state": { "id": "rebirth-2026-27", "capacity": 50, "used": 12, "remaining": 38,
                   "sales_paused": false, "observed_at": 1764567100000 }
}
```

- Every amount is an integer in minor units of its own `currency`. Fee, tax, base and settled amounts are INR paise as
  Razorpay reports them and may be `null`. A bank receipt in another currency appears only in `transfers` in its own
  currency, never in `captured_minor`. A verified bank receipt is recorded by the source as received amount plus
  intermediary deductions (deductions absorbed by TCG), so its `captured_minor` can exceed what the bank paid over;
  `transfers[].deductions_minor` shows the difference.
- `event_state` also travels with every booking revision; an event-level change alone travels as an event message
  (§3a).
- Workspace never parses `money.total`/`paid`/`balance`. A v1 body (no `amounts`) is stored with money "unavailable".
- **Legacy hosted Payment Page bookings** (`kind: "hosted_payment_page"`, from `hosted_bookings`): one attendee,
  `rate: "legacy_fixed"`, INR, `agreed_minor: 750000` (the fixed full price), `captured_minor` the captured amount.
  Advance balances were collected through separate, unreconciled Razorpay links, so an advance booking has
  `balance_state: "untracked"` and `owed_minor: null`; so does any legacy booking with a refund (what remains owed is
  then unknown). **Refunds alone never release a legacy place** (released `main`): the booking and its attendee stay
  `confirmed`/`active` until a leader records an attendance disposition (`booking_legacy_dispositions`), which sets
  `status: "cancelled"`, `cancelled_at` and frees the place, independently of any money. `external_id` is
  `hosted:{payment_id}`; no Rebirth admin page exists for these.
- **Refund intent (released `main`).** A Shared Ground refund changes what the guest owes or who attends only through a
  leader's recorded intent: **cancel** (attendee or booking cancelled, place freed, charge reversed once per attendee),
  **reduce** (place kept, a negative adjustment, a smaller balance may remain and stays collectible) or
  **overpayment** (nothing else changes). Pending (`refund.created`) and failed refunds change no money. Workspace
  never infers an intent.
- **Collection holds.** While an exception of one of these kinds is `open`, Rebirth sends no balance link, reminder or
  overdue flag for the booking: `refund_unreconciled` (a refund with no approved request, for example one made in the
  Razorpay Dashboard), `refund_pending`, `refund_exceeds_payment`, `refund_mismatch`, `refund_history_review`,
  `refund_terminal_conflict` (`HOLD_KINDS` in `services/form-relay/src/booking/refunds.js`). `owed_minor` then remains
  an obligation, but its collection is paused; Workspace reports it as such and never as money to chase. Rebirth also
  pauses collection while a verified refund notification waits in its inbox; that short state is not sent and shows
  up with the next revision. Other `exceptions` kinds are reviews that do not pause collection. A balance alone is never
  permission to collect: only Rebirth sends payment requests.
- P6 adds optional `money.amounts.retained_minor` in the booking currency. It is the net of approved retained-funds
  and release decisions on a cancelled booking. It is separate from ordinary adjustments, refunds, credits and new
  income. Current Shared Ground snapshots send zero when no retention is recorded. Original Payment Page snapshots
  send null because they have no operational ledger. A missing value from an older sender is unavailable. In a
  complete tracked snapshot, owed is charges plus adjustments and retained funds, less captures, plus refunds
  and credits. A cancellation does not start collection. CRM preserves an earlier received value for reconciliation
  and reports it as unavailable until the sender confirms it in the current revision (receiver migration `0055`).
- Payment references are unique across all imported bookings of a source and environment. A revision that claims a
  reference already held by another booking is acknowledged as `quarantined` and held for review, not applied.
- The legacy `gathering_bookings` flow (form relay, `tcg-patrons`, `GATHERING_CHECKOUT=off`) is not a booking source.

## 5. What Workspace does with it

- Server-only CRM tables (migrations `0051_crm_external_bookings.sql`, `0052_crm_external_bookings_integrity.sql`).
  Imports stay out of sync, search and notifications. Financial columns require `crm.finance.read` at the final
  authority check of every read.
- **Unified AI (O-31, approved 2 Dec 2026).** The shared MCP and embedded Assistant can read aggregate reports
  for mapped Events and count bookings on a Person profile. These reads require readable canonical Person and
  Event links and omit attendee and contact data, checkout and provider references, and raw payloads. Report money
  is scoped to `crm.finance.read` and stays in the original currencies. A confirmed linked booking can ground
  a pre-arrival draft proposal through the existing human approval flow. Sending and booking changes remain human
  actions. Browser reconciliation still has its existing access rules for unmapped or unmatched rows.
- **Who sees an import.** A booking is visible only when every Workspace record it is linked to (its Person, its
  source event's Event) is readable now and is a record on a People or Events database. With Workspace permissions on,
  imports without a linked Person (unmatched, ambiguous, unlinked) or whose event is not mapped are visible only to
  `crm.configure` holders, who review them; with permissions off (A-19) every CRM account sees every import. A booking
  that is not visible is absent everywhere: list, detail, person panel, review lists, report totals (reports then say
  they are partial and how many bookings were left out).
- **Identity:** the lead's exact normalised email is matched against active `crm_endpoints` and the website
  `form_people_keys`, through merge aliases. One live Person links automatically; two or more is `ambiguous`, none is
  `unmatched`; both go to the review list for a person to link. Names are never matched. Attendees without an email
  stay separate attendee identities. Workspace never creates People from a sync request.
- **Events:** each source event is mapped to a canonical Workspace Event by a person with `crm.configure`. An
  unmapped event is shown for review. Only a readable record on an Events database can be the target, and a person
  who cannot read the currently mapped Event cannot remap it.
- **Held updates.** Marking a held update reviewed records the review only: the booking keeps its "newer update held"
  marker, and its money stays labelled as possibly out of date, until the source sends a revision at least as new.
- Views: CRM Bookings → "Rebirth (managed externally)" with registrations, participants, coordination, read-only money
  and exceptions; the person panel lists their Rebirth bookings; the mapped Workspace Event record shows
  registrations, places, arrivals (with an arrival check), team follow-ups and outstanding actions to accounts with CRM
  access while the integration is enabled. Imported bookings are not yet in the CRM relationship timeline. Each of
  these says when it is incomplete: bookings left out for permissions (counts only), lists cut at their limit, a source
  that could not be read, and partial report figures. Review lists report `coverage` (limit, truncated, withheld).
- **Collection holds in Workspace.** An open hold kind (§4) shows as "Collection paused in Rebirth" to
  `crm.finance.read` holders, and as "Needs review in Rebirth" to everyone else (it reveals a refund). Report
  outstanding totals keep the paused part separate (`owedCollectionPausedMinor`, `collectionPausedBookings`). "Partly
  refunded; a balance is still owed" marks a confirmed booking with a refund and a collectible balance (the "reduce"
  intent) for awareness only.
- **Own tent.** `rate_label: "Pitch your own tent"` is the only marker of an own-tent ticket; the rate and the amount
  never decide it. Workspace counts active guests with that exact label: an "Own tent" figure, filter and guest names
  in CRM Bookings, a figure on the mapped Event, and counts only in the assistant report. Changing the label in Rebirth
  is a contract change: update `EXT_OWN_TENT_LABEL` in Workspace first.
- **Reports** say whether they are complete (`completeness.state`, with reasons: rows over a limit, restricted
  bookings left out, amounts unavailable or from an earlier update, untracked balances, held updates) and how fresh
  the source information is (`freshness`: source paused or receiving, last update, when the places snapshot was
  observed, whether any settlement is recorded). Money that moved is reported per original currency, split into online
  captures, bank receipts (with the absorbed deductions inside them), refunds and transfer credits; Razorpay's INR
  conversion and fees cover Razorpay payments only.
