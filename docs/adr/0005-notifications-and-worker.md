# ADR 0005 — Notification outbox, channel adapters and background worker

- **Status:** Accepted
- **Date:** 2026-12-29

## Context

The club needs transactional notifications (invitations, password resets, enrollment/booking confirmations and cancellations, waitlist offers/expiry, invoices, receipts, payment reminders) and staff announcements over in-app, email, WhatsApp and SMS, without losing events when a provider is slow/down or when a request fails. Sends must be auditable and idempotent, and members must control non-essential channels.

## Decision

- **Transactional outbox:** domain services call notification emitters inside their own DB transaction (`src/modules/notifications/events.ts`); `notify()` writes the inbox row, per-channel delivery rows and a `notification.dispatch` job atomically. A rollback removes everything.
- **Channels:** `in_app` rows are delivered immediately (status `sent`); external channels (`email` via Resend/SES, `whatsapp` via Meta WhatsApp Cloud API approved templates, `sms` via Twilio) are queued for the worker or recorded as `skipped` with a Spanish reason when the provider is unconfigured, the recipient lacks contact data, or the user opted out.
- **Templates:** es-CO code-managed templates per event + channel (`templates/es-CO.ts`) with single-pass placeholder substitution and HTML escaping; staff announcements use the `announcement` template.
- **Consent & preferences:** essential categories (account, billing, scheduling, waitlist) always deliver in-app + email; WhatsApp/SMS require explicit member opt-in; announcements (the only non-essential category) can be disabled per channel. Preferences are stored in `notification_preferences` (unique per user/category/channel).
- **Worker & retries:** `worker/index.ts` polls the PostgreSQL `jobs` queue with `FOR UPDATE SKIP LOCKED`. `notification.dispatch` claims due deliveries, retries transient errors with exponential backoff (`1m → 5m → 15m → 60m`, max 5 attempts, new scheduled job per retry), marks permanent failures `failed` and exhausted retries `dead`. Every delivery keeps attempts, last error, provider message id and timestamps.
- **Reminders & sweeps:** `booking.reminder`, `invoice.due_soon`, `invoice.overdue` (marks overdue invoices, audited) and `waitlist.expire_offers` are idempotent via deterministic dedupe keys; the worker enqueues them per organisation on time buckets (`jobs/scheduler.ts`, job dedupe keys make multiple workers safe).
- **Announcements:** club-wide staff with `announcements:send` preview audience sizes, save drafts, send (fan-out inside one transaction, audited) and admins inspect the delivery log plus provider readiness.

## Consequences

- No lost notifications on request failure; at-most-once effective sends per notification/channel thanks to unique delivery dedupe keys; retries are observable.
- Without provider credentials, external deliveries are visibly skipped and in-app notifications still work; enabling a channel is an env change plus (for WhatsApp) an approved Meta template.
- The in-memory rate limiter and single worker instance are sufficient for v1; the DB-backed job queue supports horizontal worker scaling safely.

## Alternatives considered

- Sending inline in the request: slow web responses and lost notifications on rollback/timeouts.
- Sending from DB triggers: harder to test/observe and duplicates provider logic in SQL.
- A third-party notification service: extra recurring cost and another integration for a small club.
