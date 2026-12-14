/**
 * Contract for a future OFFICIAL payment provider. No implementation on purpose: live payments stay disabled.
 *
 * createPayment(invoice)            -> { provider_reference, checkout_url }
 * getStatus(provider_reference)     -> { status, amount }
 * verifyWebhook(headers, rawBody)   -> boolean   (provider's official signature spec, with replay window)
 * normalizeEvent(payload)           -> { provider_event_id, event_type, external_reference, amount, status, occurred_at }
 *
 * A webhook handler must: verify the signature first; insert into payment_events (unique event id = dedupe);
 * lock the invoice row; require exact amount and reference; only move PENDING -> PAID; ignore out-of-order events.
 */
export function getProvider() { return null; }
