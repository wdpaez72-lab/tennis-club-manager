# ADR 0002 — Transactional email provider (Resend primary, Amazon SES alternate)

- **Status:** Accepted
- **Date:** 2026-12-29

## Context

Invitations, welcome messages, password resets, receipts, reminders and announcements must reach members and staff reliably. Different clubs/deployments may already have AWS accounts or prefer a lightweight transactional provider. The application must never crash when email credentials are missing; instead deliveries are recorded as `skipped` with a visible reason.

## Decision

- Keep a provider-agnostic `EmailProvider` interface (`src/modules/notifications/channels/types.ts`) and ship two adapters: **Resend** (`POST {RESEND_API_BASE}/emails`, Bearer API key) and **Amazon SES v2** (`POST /v2/email/outbound-emails`, SigV4 signed with `node:crypto`).
- Selection: `EMAIL_PROVIDER=resend|ses`; when unset, auto-detect from `RESEND_API_KEY`, then AWS credentials. Both require `EMAIL_FROM` (verified sender/domain). `EMAIL_REPLY_TO` is optional.
- Provider errors are classified: 4xx (except 408/425/429) → permanent `failed`; 429/5xx/network → transient retry with backoff (`1m → 5m → 15m → 60m`, max 5 attempts, then `dead`). Missing configuration or recipient → `skipped` (visible in `/announcements/deliveries` and `/settings/system`).
- Emails are rendered in Spanish from `templates/es-CO.ts` (plain-text body plus escaped minimal HTML, footer with the club name) and include absolute action links built from `APP_URL`.

## Consequences

- No code changes to switch providers; credentials are environment-only.
- Deliverability setup (SPF, DKIM, DMARC on the sending domain) is an operator task documented in the runbook; until a provider is configured, all external deliveries are visibly skipped while in-app notifications keep working.
- Resend is the default recommendation for simplicity and fast setup; SES is preferable when the deployment already runs on AWS (lower marginal cost, same region).

## Alternatives considered

- Single provider SDK: rejected to avoid lock-in and keep dependencies light (plain `fetch` + `node:crypto`).
- SMTP via nodemailer: extra dependency and connection management; HTTP APIs are simpler to retry and monitor.
