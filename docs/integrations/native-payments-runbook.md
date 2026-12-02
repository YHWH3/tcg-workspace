# Native payments runbook (P5B, `crm-p5b-v1`)

Operating and activation steps for CRM-native payment links. **Nothing here is approved for production.** Every step
in §4 needs the owner's decision O-32 (after O-10, O-11 and O-14). Until then the simulated provider is used only in
local tests and demos.

## 1. What runs where

- Link creation, cancellation, recovery and review resolution: CRM commands in the browser (session-authenticated,
  `crm.finance.record`; account setup needs owner/admin with `crm.configure`).
- Provider events: `POST /api/crm/payment-webhooks/<account id>`, signature-verified, stored, answered 200.
- Recovery: inside the existing last scheduler phase (every 15 minutes, one item per run, a single probe when idle), and
  on demand with **Money → Payment links & review → Process waiting events**. No new cron, queue or Worker.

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
| "N provider events waiting" | Recovery backlog | Process waiting events; persistent backlog → check D1 health |

A payment never confirms a booking, allocates a place or activates a membership. Those stay separate human steps.

## 3. Failure modes

- **Signature failures (401):** wrong or rotated secret. During rotation set `previous_webhook_secret_name` so retries
  signed with the old secret still verify.
- **Signed but unusable body (200, `accepted: false`):** another merchant account or malformed entity; a review opens.
- **Webhook disabled by the provider:** only after 24 hours of non-2xx. Stored events are always answered 200, so this
  indicates the endpoint was unreachable or CRM was disabled; re-enable in the provider dashboard and use the provider's
  event replay, then **Process waiting events**.
- **Person record shows an old payment status:** expected after provider captures until the next human money command;
  the CRM views read the authoritative tables.

## 4. Activation (owner only, O-32; not done)

1. Decide O-10 (confirmations only), O-11 (dedicated Razorpay account recommended) and O-14.
2. Re-read the India Payment Links create/fetch/cancel pages and webhook payloads (the 2 Dec verification was served the
   `/docs/us/` variant).
3. Bind secrets (never in records): `CRM_PAY_RZP_TEST_KEYS` = `<rzp_test_…>:<secret>`, `CRM_PAY_RZP_TEST_WEBHOOK`.
4. Configure the account in CRM (mode `test`, binding names, partial collection off unless approved).
5. Set `CRM_PAYMENT_TRANSPORT=razorpay-test` (variable). Without it no request leaves the Worker and webhooks return 404.
6. In the provider dashboard add the webhook URL `/api/crm/payment-webhooks/<account id>` with events `payment_link.paid`,
   `payment_link.partially_paid`, `payment_link.expired`, `payment_link.cancelled`, `payment.captured`, `refund.created`,
   `refund.processed`, `refund.failed`.
7. Test with fictional bookings and the provider's test mode; compare **Payment links & review** with the provider
   dashboard; only then consider `live` with a separate decision.

Rollback: set the account mode to `disabled` (or remove `CRM_PAYMENT_TRANSPORT`). Open links stay payable at the
provider until they expire; cancel them first while transport is still on.

## 5. Isolation

Rebirth bookings (`crm_ext_*`) never enter these tables or the CRM ledger. Provider evidence without the CRM `cpl_`
reference (for example Rebirth or Patron payments on a shared account) is ignored after a short deferral window.
