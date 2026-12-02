-- P6: lookup due payment work by ready time without sorting all retained events or links.
-- Partial indexes retain only work eligible for recovery.
CREATE INDEX crm_payment_events_ready
  ON crm_payment_events(COALESCE(next_attempt_at, received_at), id)
  WHERE state = 'received';
CREATE INDEX crm_payment_links_ready
  ON crm_payment_links(COALESCE(next_check_at, created_at), id)
  WHERE (state = 'creating' AND attempts > 0) OR state = 'cancelling';
CREATE INDEX crm_payment_links_provider_order
  ON crm_payment_links(provider_order_id)
  WHERE provider_order_id IS NOT NULL;
