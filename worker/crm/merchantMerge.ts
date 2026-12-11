// Capture can precede authorization in both delivery order and provider time.
// A weaker observation must never replace a completed payment or its costs.
// Dashboard files have no trustworthy per-row update time. They can fill gaps
// or establish a stronger state, never replace evidence solely by upload time.
const captureAdvance = `(excluded.kind = 'payment' AND excluded.payment_captured = 1
  AND COALESCE(crm_merchant_evidence.payment_captured, 0) = 0)`;
const terminalAdvance = `(
  (excluded.kind = 'payment' AND excluded.status = 'refunded'
    AND excluded.payment_captured = 1 AND crm_merchant_evidence.status IS NOT 'refunded')
  OR (excluded.kind = 'refund' AND excluded.status = 'processed' AND crm_merchant_evidence.status IS NOT 'processed')
  OR (excluded.kind = 'settlement' AND excluded.status = 'processed' AND crm_merchant_evidence.status IS NOT 'processed')
)`;

export function merchantObservationMerge(source: 'dashboard' | 'provider') {
  const preferIncoming = source === 'dashboard'
    ? `(${captureAdvance} OR ${terminalAdvance})`
    : `(${captureAdvance} OR ${terminalAdvance} OR excluded.observed_at >= crm_merchant_evidence.observed_at)`;
  return `ON CONFLICT(mode, kind, id) DO UPDATE SET
    payment_id = COALESCE(payment_id, excluded.payment_id),
    status = CASE WHEN ${preferIncoming} THEN COALESCE(excluded.status, status)
      ELSE COALESCE(status, excluded.status) END,
    currency = CASE WHEN currency = 'XXX' THEN excluded.currency ELSE currency END,
    payment_captured = CASE WHEN excluded.payment_captured = 1 THEN 1
      ELSE COALESCE(payment_captured, excluded.payment_captured) END,
    payment_refunded_minor = CASE WHEN payment_refunded_minor IS NULL THEN excluded.payment_refunded_minor
      ELSE MAX(payment_refunded_minor, COALESCE(excluded.payment_refunded_minor, 0)) END,
    fee_minor = CASE WHEN ${preferIncoming} THEN COALESCE(excluded.fee_minor, fee_minor)
      ELSE COALESCE(fee_minor, excluded.fee_minor) END,
    tax_minor = CASE WHEN ${preferIncoming} THEN COALESCE(excluded.tax_minor, tax_minor)
      ELSE COALESCE(tax_minor, excluded.tax_minor) END,
    fee_currency = COALESCE(fee_currency, excluded.fee_currency),
    base_amount_minor = CASE WHEN ${preferIncoming} THEN COALESCE(excluded.base_amount_minor, base_amount_minor)
      ELSE COALESCE(base_amount_minor, excluded.base_amount_minor) END,
    base_currency = COALESCE(base_currency, excluded.base_currency),
    reference = COALESCE(reference, excluded.reference),
    observed_at = CASE WHEN ${preferIncoming} THEN MAX(excluded.observed_at, observed_at) ELSE observed_at END
  WHERE excluded.amount_minor = crm_merchant_evidence.amount_minor
    AND (excluded.currency = currency OR excluded.currency = 'XXX' OR currency = 'XXX')
    AND (excluded.payment_id IS NULL OR payment_id IS NULL OR excluded.payment_id = payment_id)
    AND (excluded.fee_currency IS NULL OR fee_currency IS NULL OR excluded.fee_currency = fee_currency)
    AND (excluded.base_currency IS NULL OR base_currency IS NULL OR excluded.base_currency = base_currency)
    AND NOT (kind = 'payment' AND COALESCE(payment_captured, 0) = 1
      AND (COALESCE(excluded.payment_captured, 0) <> 1 OR COALESCE(excluded.status, '') IN ('created', 'authorized', 'failed')))
    AND NOT (kind = 'payment' AND status IS 'refunded' AND excluded.status IS NOT 'refunded')
    AND NOT (kind IN ('refund', 'settlement') AND status IS 'processed' AND excluded.status IS NOT 'processed')`;
}
