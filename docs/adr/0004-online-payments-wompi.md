# ADR 0004 — Online payments with Wompi Web Checkout

- **Status:** Accepted
- **Date:** 2026-12-29 (Phase 4, hardened in Phase 7)

## Context

Members should be able to pay an open invoice online in Colombian pesos. The club must never handle raw card data, needs to support the payment methods Wompi offers on its hosted page (cards, PSE, etc.), and must reconcile payments reliably even when webhooks are delayed, duplicated or report mismatches.

## Decision

- **Gateway abstraction** (`PaymentGateway`: `createCheckout`, `verifyWebhook`, `fetchTransaction`) with three adapters: `WompiGateway`, `MockGateway` (local/E2E simulated checkout, never in production preflight) and `DisabledGateway` (no keys → checkout hidden/disabled, manual cash/transfer payments keep working). Selection: `PAYMENT_GATEWAY=wompi|mock`, or auto-detect from Wompi keys.
- **Wompi Web Checkout** via top-level redirect (no iframe). Checkout URL parameters: `public-key`, `currency`, `amount-in-cents`, `reference`, `redirect-url`, `customer-data:email` and `signature:integrity = SHA-256(reference + amountInCents + currency + integritySecret)` (verified against the official docs test vector in unit tests). Amount is always the full current invoice balance, computed server-side.
- **Webhook** `POST /api/wompi/webhook`: raw body, event checksum `SHA-256(values of signature.properties in order + timestamp + eventsSecret)` compared case-insensitively; invalid signatures are recorded (`signature_valid=false`) and rejected with 401. Valid events are stored idempotently (`payment_webhook_events`, unique provider+event id) and applied in a row-locked transaction.
- **Application rules:** exact match of reference, gateway transaction id, currency, amount and current invoice balance creates one confirmed `wompi` payment with receipt, allocation, notification and audit; any mismatch (amount, currency, already paid, transaction id) never creates a payment and flags the transaction `approved` without payment for staff review (`/payments/wompi`), where finance can resolve it using the amount Wompi actually reported (excess becomes account credit). Declined/voided/error events only update the transaction status. Replays return `already_processed`.
- **Reconciliation:** `wompi.reconcile` job (scheduled by the worker) and a manual retry poll pending/created transactions older than `WOMPI_RECONCILE_AGE_MINUTES` through the transaction lookup API (`GET {WOMPI_API_BASE}/transactions/:id` with `Bearer WOMPI_PUBLIC_KEY`).
- **Return page** `/payments/result` reads only our ledger (never trusts query parameters), stores the gateway transaction id from the redirect and refreshes via the gateway while still pending; it is scoped to the payer's own members.
- **Hardening (Phase 7):** webhook rate limit per IP (429), 128 KB body limit (413), structured logging of rejected/limited webhooks; `ops:preflight` fails when mock gateway or sandbox/test keys are mixed with production.

## Consequences

- No card data touches application servers; PCI scope stays with Wompi.
- Webhooks are the primary confirmation path; the reconciliation job covers missed deliveries; staff have explicit queues for pending review and mismatches.
- Real charges require the club's Wompi merchant account (`WOMPI_PUBLIC_KEY`, `WOMPI_INTEGRITY_SECRET`, `WOMPI_EVENTS_SECRET`; `WOMPI_API_BASE=https://sandbox.wompi.co/v1` for sandbox). Without keys checkout stays disabled and manual payments continue to work.

## Alternatives considered

- PayU/Mercado Pago: Wompi is the most common Colombian gateway with a clean hosted checkout and documented SHA-256 integrity/event checksums; the adapter interface keeps a future swap cheap.
- Stored cards / recurring charges: explicitly out of scope for v1.
