# Native payments runbook (P5B, `crm-p5b-v1`)

Operating and activation steps for CRM-native payment links. **Nothing here is approved for production.** Every step
in §4 needs the owner's decision O-32 (after O-10, O-11 and O-14). Until then the simulated provider is used only in
local tests and demos.

## 1. What runs where

- Link creation, cancellation, recovery and review resolution: CRM commands in the browser (session-authenticated,
  `crm.finance.record`; account setup needs owner/admin with `crm.configure`).
- Provider events: `POST /api/crm/payment-webhooks/<account id>`, signature-verified, stored, answered 200.
- The 15-minute scheduler gives payment recovery its own turn in the shared rotation. Each pass attempts up to three
  ready events and link checks together. Use **Money → Payment links & review → Process waiting events** for an
  immediate pass of up to five. Both paths honour backoff and check the remaining database budget.

## 2. Daily handling

| You see | Meaning | Do |
|---|---|---|
| Link "Creating · outcome unknown" | The provider may or may not have created it | **Check with provider** (looks up by reference first). Never create a second link by hand |
| Link "Closing" with a review "Link could not be closed" | A payment may have won the race | Wait for the payment event, then refresh; the link settles as paid or cancelled |
| Review "Payment not linked…" | A CRM-referenced payment matched no link | Confirm with the payer, then **Apply to a booking or membership** (records it once) |
| Review "International or unverified payment" | Held under O-14; not in the ledger | Arrange a refund outside CRM or wait for the O-14 policy; dismiss with a note |
| Review "Payment arrived after the place … closed" | Recorded; booking moved to paid without seat if its hold expired | Transfer or request a dual-approved refund; nothing is automatic |
| Review "More received than is owed" | Recorded overpayment | Request a refund (dual control) or keep as credit per policy |
| Review "Processed provider refund not yet recorded" | Refund made at the provider | Create, approve and issue the refund request citing the `rfnd_…` id |
| Review "Provider refund reported both processed and failed" | Conflicting provider evidence | Check the provider dashboard; resolve with a note |
| Provider events waiting and oldest receipt time | Recovery backlog | Process waiting events and check whether the oldest timestamp advances. If age keeps rising, check hosted CPU outcomes, D1 rows read and retry classes |

A payment never confirms a booking, allocates a place or activates a membership. Those stay separate human steps.

## 3. Failure modes

- **Signature failures (401):** wrong or rotated secret. During rotation set `previous_webhook_secret_name` so retries
  signed with the old secret still verify.
- **Signed but unusable body (200, `accepted: false`):** another merchant account or malformed entity; a review opens.
- **Webhook disabled by the provider:** only after 24 hours of non-2xx. Stored events are always answered 200, so this
  indicates the endpoint was unreachable or CRM was disabled; re-enable in the provider dashboard and use the provider's
  event replay, then **Process waiting events**.
- **Status on a Person:** the CRM Person overview shows recent booking and membership payment states to users with
  finance access. Refresh the overview after an event backlog drains.

## 4. Test Mode assessment and live activation (O-32)

1. Apply A-30. Use operational confirmations, native INR and the existing contribution restrictions. Start the
   assessment with the existing merchant in Test Mode. Leave existing live payment and sign-in settings in place.
2. Re-read the India Payment Links create/fetch/cancel pages and webhook payloads (the 2 Dec verification was served the
   `/docs/us/` variant).
3. Bind secrets (never in records): `CRM_PAY_RZP_TEST_KEYS` = `<rzp_test_…>:<secret>`, `CRM_PAY_RZP_TEST_WEBHOOK`.
4. Configure the account in an isolated CRM test Worker. Start with partial collection off, then validate enabled
   behavior for a minimum first installment, two captures, duplicate replay, refund evidence and recovery.
5. Set `CRM_PAYMENT_TRANSPORT=razorpay-test` (variable). Without it no request leaves the Worker and webhooks return 404.
6. In the provider dashboard add the webhook URL `/api/crm/payment-webhooks/<account id>` with events `payment_link.paid`,
   `payment_link.partially_paid`, `payment_link.expired`, `payment_link.cancelled`, `payment.captured`, `refund.created`,
   `refund.processed`, `refund.failed`.
7. Exercise CRM, Rebirth and Patron with fictional Test Mode payments and signed deliveries. Check source routing,
   repeat and out-of-order delivery, local ledger effects, unresolved queues, shared provider rate limits and the
   existing merchant-key rotation policy. Live activation remains a separate decision.

Rollback: set the account mode to `disabled` (or remove `CRM_PAYMENT_TRANSPORT`). Open links stay payable at the
provider until they expire; cancel them first while transport is still on.

### Shared merchant evidence

The signed-in Test Mode dashboard showed one existing Rebirth sandbox endpoint and no CRM or Patron Test Mode
endpoints on 2 Dec 2026. The editor exposed event subscriptions without a visible per-product filter.
Independent API secret availability was unconfirmed. Razorpay documents separate payment webhook URLs and
signing secrets on a merchant, and documents additional independently revocable API secrets where the account
supports that feature. Separate secrets do not scope a merchant-wide feed by product. See [webhook
setup](https://razorpay.com/docs/webhooks/setup-edit-payments/), [webhook
limits](https://razorpay.com/docs/webhooks/faqs/) and [API key secrets](https://razorpay.com/docs/payments/dashboard/account-settings/api-key-secrets/).

The local shared-merchant fixture recorded two CRM partial captures on one obligation and kept Rebirth and Patron
evidence out of the CRM ledger. Foreign refund envelopes still consumed bounded recovery work. Released Rebirth
persists signed refund arrivals before it can identify the booking. The uncorrected Patron branch logged an
unmatched event and would send an alert for a signed foreign payment-link event. Patron candidate `273f5ce`
keeps known link IDs authoritative, preserves native orphan alerts and records foreign or unattributed events
without sending a Patron alert. CRM `1976077` and Patron `273f5ce` also handle redirects without following them
under the current Workerd compatibility dates. [Workers Request redirect modes](https://developers.cloudflare.com/workers/runtime-apis/request/#redirect-handling)

The existing Common Ground Free account hosts the isolated CRM Worker `tcg-crm-payments-test-65121d7` with its
own D1 and KV. It currently exposes the authenticated Rebirth test receiver with payment transport off. The
separate `tcg-patron-p6-sandbox` Worker uses fresh D1, has no public route and has a separate signing secret and
sandbox-only mail sink. Secure Razorpay Test Mode API credentials are still required before enabling either
provider endpoint. The proven Rebirth Test Mode key remains bound to its existing Worker. Use an approved
secure transfer or an additional Test Mode key where supported. Preserve that existing key and registration.
The isolated Worker versions and route, binding and schedule read-back are recorded in
`.artifacts/p6-razorpay-sandbox/final-hosted-readback.json`. This directory also holds the corrected CRM and
Patron bundles. The CRM Test Mode fixture is in `.artifacts/crm-razorpay-sandbox/65121d77146b/`.

### Three-flow Test Mode rehearsal, 3 December 2026

The same Razorpay merchant served the existing Rebirth Test callback and two isolated callbacks for
CRM and Patron. Separate signing secrets were checked by signature refusal and successful provider
delivery. The CRM stage ran executable `2013d9a` with its Test Mode transport, Worker version
`10d4bee6-6f0d-4317-9010-091bf89e62e2`. The Patron Worker used its isolated `273f5ce` candidate.
No Live Mode credentials, webhooks or records were used.

- The CRM control booking received one ₹1 Test Mode capture. The ₹2 CRM membership link showed a ₹1
  first minimum, then ₹1 remaining after the first capture. A second ₹1 capture completed it. CRM
  retained three unique provider payment IDs and three receipts; the payment events did not confirm
  the test booking or activate the membership.
- Patron recorded one captured test payment, one patron record and one edition. Rebirth recorded one
  captured sandbox balance payment and one original-currency ledger receipt. Exact Razorpay payment-ID
  comparison found each of the five captures only in its source system.
- A ₹1 Test Mode refund on the CRM control was created while the CRM test callback was paused. The CRM
  store had no matching row at the pause checkpoint. Once restored, Worker Tail observed two signed
  callbacks and CRM recorded the genuine `refund.created` and `refund.processed` deliveries. The gateway
  refund was processed and linked to the exact Test Mode payment. CRM kept it as provider evidence
  pending human approval, with zero refund ledger entries. The initial failed provider attempt and the
  dashboard's replay operation were outside observed evidence.
- An earlier-dated `refund.created` fixture was signed for the same isolated CRM callback and submitted
  twice after processing. The second delivery was deduplicated. The refund remained processed and
  the existing receipts and payment identities were preserved. This was a controlled replay at the receiver.
- A separate, unpaid Test Mode link reproduced the durable state after provider acceptance and before
  the response was committed. The real CRM recovery command recovered the original Razorpay identity
  by reference. Razorpay reported one link before and after recovery, with zero captures. The local
  checkpoint was injected for the exercise. Razorpay independently confirmed the unpaid fixture was cancelled.

Evidence is retained in the protected provider-delivery folder under `.artifacts/p6-razorpay-sandbox/`.
After the rehearsal, the two new Test Mode webhook registrations were disabled, the Patron route was
closed and the CRM stage was restored to version `9222e0d6-e5b3-4468-a355-65d18b74cc64` with payment
transport off. The existing Rebirth Test Mode subscription remained active.
The shared merchant passed the tested isolation and partial-collection scenarios. Live credentials,
live scope approval, financial policy and a live cutover remain independent. The combined Patron
release candidate and CRM core retain their own production conditions.

**Release credential check (2 Dec 2026, A-31).** The existing Rebirth Test Mode API pair is a write-only Worker
secret. The authorised corrective-release storage, matching Keychain metadata and account Secret Store yielded no
reusable copy. To provision the rehearsal, put the original Test Mode key export in an owner-only local file (mode
`0600`) outside the repositories, or put the pair in a named macOS Keychain item. Share only the protected path or
item name. Use an additional Test Mode secret only if the dashboard allows it without rotating the current Rebirth
credential. The sandbox helper authenticates with a read-only provider request before binding that pair and verifies the
CRM and Patron binding names. The 3 December rehearsal above reused that protected credential and verified separate signatures. CRM staging
payment transport and Patron public routing are for the isolated rehearsal only.

The owner can place the original export in a private local directory and run `chmod 600` on that CSV. For Keychain,
create a password item under the login keychain with the service name `TCG Razorpay Test Mode` and enter the Test Mode
key ID and secret as a single value, separated by a colon. Only the pathname or service name is needed for handoff.
If the original pair is unavailable, leave the existing Test Mode credential active and the rehearsal pending.
Existing Razorpay sign-in and live settings stay in place.

## 5. Isolation

Rebirth bookings (`crm_ext_*`) never enter these tables or the CRM ledger. Provider evidence without the CRM `cpl_`
reference (for example Rebirth or Patron payments on a shared account) requires a match to a known native order.
Unmatched order captures defer briefly. Bare captures without a correlation identifier finish immediately, while a
later native link event can record the payment using its verified linkage.
