-- Repair the 6 December EUR capture overwritten by its later authorization.
-- Only the observation is repaired. Both signed events and the independent
-- Rebirth capture must agree on identity, mode and original payment details.
UPDATE crm_merchant_evidence AS evidence
SET status = 'captured',
    fee_minor = payment.fee_inr_paise,
    tax_minor = payment.tax_inr_paise,
    fee_currency = 'INR'
FROM crm_ext_payments AS payment
JOIN crm_merchant_webhook_events AS capture
  ON capture.mode = payment.environment AND capture.entity_id = payment.payment_ref
JOIN crm_merchant_webhook_events AS authorization
  ON authorization.mode = capture.mode AND authorization.entity_id = capture.entity_id
  AND authorization.account_id = capture.account_id
WHERE evidence.mode = 'live' AND evidence.kind = 'payment'
  AND evidence.id = evidence.payment_id AND evidence.payment_id = payment.payment_ref
  AND evidence.mode = payment.environment AND payment.source_system = 'rebirth-booking'
  AND payment.kind = 'online' AND evidence.amount_minor = payment.amount_minor
  AND evidence.currency = payment.currency AND payment.currency = 'EUR' AND payment.amount_minor = 3700
  AND evidence.payment_captured = 1 AND evidence.status = 'authorized'
  AND COALESCE(evidence.payment_refunded_minor, 0) = 0
  AND evidence.fee_currency = 'INR' AND evidence.fee_minor = 0 AND evidence.tax_minor = 0
  AND payment.fee_inr_paise = 13785 AND payment.tax_inr_paise = 2102
  AND capture.status = 'applied' AND capture.event_name = 'payment.captured'
  AND capture.entity_kind = 'payment' AND capture.event_created_at = unixepoch('2026-12-06T04:47:33Z') * 1000
  AND authorization.status = 'applied' AND authorization.event_name = 'payment.authorized'
  AND authorization.entity_kind = 'payment' AND authorization.event_created_at = capture.event_created_at + 1000
  AND authorization.received_at > capture.received_at
  AND evidence.observed_at = authorization.event_created_at
  AND NOT EXISTS (
    SELECT 1 FROM crm_merchant_webhook_conflicts conflict
    WHERE conflict.mode = evidence.mode AND conflict.event_key IN (capture.event_key, authorization.event_key)
  )
  AND NOT EXISTS (
    SELECT 1 FROM crm_merchant_evidence other
    WHERE other.mode = evidence.mode AND other.payment_id = evidence.id AND other.kind IN ('refund','dispute')
  );
