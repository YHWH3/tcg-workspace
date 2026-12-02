# CRM P5B Native Payment Contract (`crm-p5b-v1`)

**Scope:** S13 Money phase 2 for **CRM-native** bookings and memberships only: provider payment links, verified provider
events, provider payment and refund evidence, and the reconciliation queue.
**Migration:** `migrations/0053_crm_native_payments.sql` (#53, additive, server-only tables; never in `shared/collections.ts`).
**Builds on:** `crm-p4-v1` (S6 bookings, S7 append-only ledger, S8 memberships) without changing its rules.
**Status:** development, local and simulated only (2 Dec 2026). Nothing is activated. The development defaults in §11 are
not resolved owner decisions.

Normative words: MUST, MUST NOT, SHOULD as in RFC 2119.

---

## 1. Authority (A-29)

- CRM is authoritative for native bookings, memberships, their payment requests and the append-only ledger.
- Rebirth stays authoritative for its own bookings, attendance, payments, refunds, credits and capacity. Imported Rebirth
  records (`crm_ext_*`) MUST NOT enter `crm_payment_*`, `crm_provider_*` or `crm_ledger_entries`.
- People, Programmes and Events stay canonical in Workspace.
- A provider is never authoritative for an obligation's amount. The amount due is the P4 authoritative due (agreed
  booking price × seats; membership frozen periods and scheme contribution).

## 2. Data (migration 0053)

| Table | Purpose | Key integrity rules |
|---|---|---|
| `crm_payment_accounts` | Provider account configuration | Secret binding NAMES only (never values); `mode` starts `disabled`; simulated provider ⇔ `simulated`/`disabled`; Razorpay ⇔ `test`/`live`/`disabled`; provider and merchant account id are immutable |
| `crm_payment_links` | One row per link intent; `id` is the provider reference | `id` ≤ 40 chars, prefix `cpl_`; owns or extends exactly one P4 payment request (`payment_request_id UNIQUE`, `owns_request`); **partial unique index: at most one open link (`creating`, `issued`, `partially_paid`, `cancelling`) per (object, currency)** |
| `crm_payment_events` | Durable acceptance of verified events | `UNIQUE(account_id, event_key)`; bounded normalised facts only (never the raw payload); `body_sha256` detects conflicting replays |
| `crm_provider_payments` | Transaction identity of verified captures | `UNIQUE(provider, provider_payment_id)`; `ledger_entry_id UNIQUE`; `disposition` `ledger` or `review`; fee/tax kept apart from the ledger |
| `crm_provider_refunds` | Provider refund evidence | `UNIQUE(provider, provider_refund_id)`; `refund_request_id UNIQUE`; `ledger_entry_id UNIQUE`; monotonic status |
| `crm_payment_reviews` | Reconciliation and exception queue | `dedupe_key UNIQUE`; human resolution only |

Ledger receipts from providers use `evidence_kind = 'provider_event'`, `evidence_ref = <provider payment id>` and
`idempotency_key = 'provider:<provider>:<provider payment id>'` (UNIQUE): a provider payment enters the ledger at most once
whichever path records it.

## 3. Provider transport

- Interface: `createLink`, `findLinksByReference`, `cancelLink`. Every failure is classified as **definite** (the provider
  did nothing) or **unknown** (it may have acted).
- `simulated`: deterministic, no network, available only when `WORKSPACE_ENV=local-test`.
- `razorpay` (candidate, O-11): Payment Links REST API, `https://api.razorpay.com/v1`, HTTPS host allowlist,
  `redirect: 'error'`, 10 s timeout, Basic auth from the credential binding (`<key_id>:<key_secret>`).
  - MUST fail closed (no network call, no webhook acceptance) unless the binding `CRM_PAYMENT_TRANSPORT` equals
    `razorpay-<mode>` for that account's mode AND the key id prefix matches the mode (`rzp_test_` / `rzp_live_`).
  - Requests MUST send `notify: { sms: false, email: false }`, `reminder_enable: false`, `reference_id` = link id,
    `expire_by` ≤ six months and ≤ the hold expiry, and no customer contact details.
  - `accept_partial` is `false` unless the account allows partial collection; then `first_min_partial_amount` is required.
  - Responses MUST be validated (link id format, reference, amount, currency, short URL host `rzp.io`/`rzp.in`).
  - A 4xx mentioning the reference/duplicate, any 429/5xx, timeouts and network failures are **unknown** outcomes.

Official Razorpay documentation checked on 2 Dec 2026:

**Verified** (India pages unless noted):
- Payment Links create and fetch-all (served as the `/docs/us/` variant): `reference_id` is unique per link, ≤ 40
  characters; links valid ≤ six months; `accept_partial` defaults to false and needs `first_min_partial_amount`; links
  can be fetched by `reference_id`.
- Cancel: `POST /v1/payment_links/:id/cancel` returns the link with `status: cancelled`; cancelling a paid, partially
  paid, expired or cancelled link is a 400, as is a concurrent update ("an update is already in progress"). Link
  statuses are `created`, `partially_paid`, `expired`, `cancelled`, `paid`.
- Payment Links webhooks: `payment_link.paid` and `payment_link.partially_paid` contain the `payment_link` entity
  (with `id`, `reference_id`, `order_id`), the `order` and the `payment` entity (`id`, `amount`, `currency`,
  `status: captured`, `international`, `fee`, `tax`, `order_id`, `method`); `payment_link.expired|cancelled` contain the
  link only. In the documented standard-link example the payment's `notes` is `[]`: link notes are **not** reliably
  copied to the payment, so captures are matched by the link `reference_id`.
- Refund webhooks: `refund.created|processed|failed` carry the refund entity (`id`, `payment_id`, `amount`, `currency`,
  `status`); the documented `refund.created` example already has `status: processed` (instant refunds), which is
  treated as processed.
- Webhook validation and best practices: `X-Razorpay-Signature` is HMAC-SHA256 of the raw body with the webhook secret
  and the body must not be parsed first; retries of older events may be signed with the previous secret;
  `x-razorpay-event-id` is unique per event; delivery is at-least-once and unordered; any non-2xx is retried with
  exponential backoff for 24 hours, after which the webhook is disabled; deliveries not answered within 5 seconds count
  as failed.

**Not verified** (taken from Rebirth's released client or assumed; activation checks under O-32):
- whether the create response includes `order_id` (needed only to match a bare `payment.captured`; without it such an
  event is deferred and then ignored, and the `payment_link.paid` event records the payment);
- error `reason`/`description` wording used to classify a 4xx as definite;
- `payment.captured` payloads for link payments (assumed to lack the `payment_link` entity);
- rate limits (429 is treated as an unknown outcome).

## 4. Native payment links

Commands (session-authenticated browser channel only; MCP and the embedded assistant cannot call them):

| Command | Capability | Effect |
|---|---|---|
| `payment_account.configure` | owner/admin + `crm.configure` | Create or update an account (binding names, mode, partial policy) |
| `payment_link.create` | `crm.finance.record` | Commit the intent, then (after revalidation) call the provider |
| `payment_link.cancel` | `crm.finance.record` | Close locally if never sent; otherwise `cancelling` then provider cancel |
| `payment_link.recover` | `crm.finance.record` | Human retry: lookup by reference first; creation only if absent |
| `payments.process_now` | `crm.finance.record` | One bounded recovery pass (never creates links) |

`payment_link.create` MUST, at plan time and under commit fences:
1. refuse foreign currencies (`foreign_contribution_blocked_pending_policy`) and inactive transport (`provider_disabled`);
2. resolve the booking or membership through the ReadGate (Person, and Event for bookings);
3. require a collectible state: booking `held`, `awaiting_payment` or `confirmed`; membership `approved`,
   `awaiting_contribution`, `renewal_due` or `active`;
4. refuse when a link is open (`open_link_exists`), a refund is pending (`refund_pending`) or an unresolved payment review
   pauses collection (`collection_paused_for_review`);
5. compute the amount as authoritative due − net paid (`nothing_outstanding`, `no_authoritative_amount`); a smaller
   amount or `acceptPartial` only when the account allows partial collection;
6. reuse an open, unpaid payment request of exactly that amount (`owns_request = 0`), otherwise create one;
7. move a `held` booking to `awaiting_payment` (as P4 does for payment requests);
8. fence: actor capability, the object's financial snapshot, the account revision and the booking/membership revision.

The stored command result describes the **intent** (`state: 'creating'`, no URL). Clients MUST re-read
`GET /api/crm/read/payments` for the outcome. Immediately before any provider call the session, grant and record
readability are re-checked; a change refuses with `authority_changed_before_provider_call` and makes no provider call.

Link lifecycle: `creating → issued → partially_paid → paid`; `issued|partially_paid|creating → cancelling →
cancelled|expired|paid`; `creating → failed` only after a definite refusal when nothing can exist at the provider.
A link's received amount is the sum of its verified captures recorded in the ledger, never the provider's
`amount_paid`. A cancellation that the provider refuses (or answers "already closed") is followed by a read-only lookup
and settles from the provider's real status; a capture that covers a `cancelling` link settles it as `paid`.

Private checkout URLs are returned only to `crm.finance.record` holders and only for `issued`/`partially_paid` links.
Staff copy and share them; nothing is sent automatically.

## 5. Verified provider events

`POST /api/crm/payment-webhooks/:accountId` (no session; outside the authenticated CRM router):

1. 404 unless CRM is enabled and the account's transport is accepted (§3).
2. Body bounded to 64 KiB; signature verified over the exact raw bytes against the current and previous webhook
   secrets (constant time) **before** parsing; failure → 401, nothing stored.
3. A correctly signed body that cannot be normalised or names another merchant account is answered **200**
   (`accepted: false`), not stored as an event, and opens a review.
4. The event key is `x-razorpay-event-id` (validated) or `sha256:<body hash>`. Insert-or-ignore; a repeat with a different
   body hash opens `conflicting_event`.
5. Once stored, the response is always 200; processing happens inline when budget allows, otherwise by recovery.

Processing (lease per event, attempt recorded before work, exponential backoff, never dropped):
- `payment_link.paid|partially_paid`, `payment.captured`, `order.paid` → capture (§6).
- `payment_link.expired|cancelled` → close the native link (`cpl_` references only); close its own unpaid request.
- `refund.created|processed|failed` → refund evidence (§7).
- Anything else → `ignored`. Events for references without the `cpl_` marker are ignored (A-29 isolation).

## 6. Captures and the ledger

Only `status = captured` payment entities from verified events count. Redirects, callbacks, screenshots, customer claims
and cumulative link totals are never evidence.

Matching order: link reference, provider link id, payment notes `crm_link` (when present; not reliable per the documentation), provider order id. A link belonging to
another account, or a reference/provider-id disagreement, is a `payment_identity_conflict`.

Classification (`classifyCapture`, pure):

| Case | Ledger | Review |
|---|---|---|
| Bare capture without a reference or order identifier, or without native linkage after the deferral window | no (ignored) | none |
| Native marker, no link/object | no | `unmatched_payment` |
| Currency differs from the link | no | `currency_mismatch` |
| `international` true or missing | no | `residency_unverified` (O-14 / C-03) |
| Booking hold expired | yes; booking → `paid_without_seat`, hold allocation released, **no seat allocated** | `late_payment` |
| Booking/membership closed | yes; state unchanged | `late_payment` |
| Amount ≠ link amount (non-partial link) | yes | `amount_mismatch` |
| Second capture on a non-partial link | yes | `multiple_payments` |
| Net paid would exceed due | yes | `overpayment` |

Recorded captures reuse the P4 receipt effect builder (`buildReceiptLedgerEffects`): ledger receipt, payment-request
allocation, booking/membership `payment_status`, hold-expiry decision at database time, frozen membership-period fence.
The provider payment identity, ledger entry, link state, reviews and event mark commit in **one D1 batch** under the
object's financial snapshot fence. A concurrent manual receipt or capture aborts the batch; the event is retried.

A capture never confirms a booking, allocates a seat, activates or renews a membership. Those remain human commands.

P6 reads recent native payment states from each booking and membership for the CRM Person overview. The read requires
`crm.finance.read` and current access to the linked Person and Event. CRM hides the legacy `_crm_payment_status`
projection from this overview. Provider processing remains confined to server-only tables.

Manual receipts (`ledger.record_receipt`) are refused while a link is open for the object and currency
(`open_provider_link`, also fenced at commit) and when the evidence cites a provider payment id
(`provider_payment_reference`).

## 7. Refunds

- Provider refund events are **evidence only**: they never write the ledger and never change attendance or cancellation.
- Status is monotonic (`created < pending < processed|failed`); processed vs failed is `refund_terminal_conflict`;
  refunds exceeding the payment open a review; a refund before its payment is deferred, then ignored if not native.
- `refund.issue` (P4, dual control unchanged) MAY cite `providerRefundId`. It MUST be processed, for the same object,
  currency and exact amount, unused, and its payment MUST have been recorded in the ledger for that object. It is then
  linked to the refund request and ledger entry exactly once. A typed `rfnd_…` reference without the citation is refused.
- No automatic refunds, payouts or provider refund API calls in P5B.

## 8. Reconciliation queue and money states

`payment_review.resolve` (resolve or dismiss with a note) never moves money. `payment_review.apply_unmatched` records a
held, native-marked, domestic (`international = false`), INR payment once against a chosen booking or membership, with
the provider identity key.

Money states kept distinct in reads: received (ledger receipts), owed (due − net paid), blocked from collection (open
link, pending refund or open review), refunds (ledger refund entries; provider refund evidence separately), credits
(none native in P5B), gateway deductions (provider `fee`/`tax`, never netted), bank settlements (**not recorded**;
`settlementsRecorded: false`).

## 9. Read service

`GET /api/crm/read/payments[?objectType=&objectId=]` → `readNativePayments(env, actorId, tokenHash, filter)`:
`crm.finance.read` required; object-bound rows shown only when their Person (and Event) pass the ReadGate; final
authority re-check; per-list coverage (`limit` 100, `truncated`, `withheld`); `pendingEvents` and the timestamp of
the oldest waiting event. The same
function is the only path any future AI/MCP read may use (§10).

## 10. Unified AI / MCP

P5B introduced no MCP tools or providers. P6 adds `crm_native_payments_summary`, which wraps `readNativePayments`
and returns a bounded count-by-state sample for one account mode and readable native CRM objects. The tool requires
`crm.finance.read`, excludes unmatched records and exposes no payment amounts, provider IDs or private URLs. The
separate Rebirth tools use only source-owned figures under O-31. See [CRM AI security](../10-AI-MCP-SECURITY.md#p6-crm-reporting-and-drafts)
for the shared Assistant controls. Approval, execution, refunds and link creation stay human-only.

## 11. Development defaults (not owner decisions)

| ID | Default used in P5B development | Still needs |
|---|---|---|
| O-10 | Operational payment confirmations only; no tax invoice, statutory receipt or numbering | Owner policy |
| O-11 | Razorpay as candidate adapter; simulated provider by default; no account reuse or activation | Owner choice of account (dedicated vs shared), activation approval, India-specific doc re-read |
| O-14 / C-03 | INR only; international or unknown residency held without ledger effect | Foreign-contribution policy |
| O-22 | Rebirth synchronisation stays disabled | Unchanged (P5A-R) |
| O-31 | Read service prepared; no AI exposure | Owner approval |

P6 gives native payment recovery a turn in the existing 15-minute scheduler rotation. Indexed event and link reads dispatch
the oldest ready work first across both queues, up to three attempts per scheduled pass or five in a human "process now"
pass. Backoff advances failed attempts' ready time. A separate small batch records stale links for human review. The lease
generation fences transactional event effects, and duplicate webhook deliveries honour the scheduled backoff. Signed
events are stored before applying inline. The local budget fixture records binding calls and rounds to drain a mixed
51-event backlog in `.artifacts/crm-p5b/budget.json`. Hosted acceptance checks actual CPU, D1 rows, pending event age
and recovery alongside other scheduled work under the [Workers Free CPU limit](https://developers.cloudflare.com/workers/platform/limits/#cpu-time).
