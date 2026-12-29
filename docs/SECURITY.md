# Security review — Tennis Club Manager (Phase 7 hardening)

Scope: the v1 web application, `/api/v1`, public Wompi endpoints and the background worker. Review performed 2026-12-29 against the Phase 0–6 codebase; findings were fixed or accepted explicitly below. Re-run the checklist before each major release.

## 1. Authentication & sessions

| Control | Status | Where |
| --- | --- | --- |
| Email + password only; accounts created via single-use, hashed, expiring invitations (no public sign-up) | Implemented | `modules/auth/auth.ts`, `modules/invitations/*` |
| httpOnly, sameSite cookies (`tennis-club.session_token`, `__Secure-` prefix in prod), 7-day expiry with daily refresh | Implemented (Better Auth) | `modules/auth/auth.ts` |
| Login rate limiting: 10 sign-in / 5 sign-up per minute per IP (Better Auth production limiter) + in-memory per-account/IP limiter on the login action | Implemented | `modules/auth/auth.ts`, `modules/auth/actions.ts` |
| Bearer tokens accepted only for `/api/v1` (reserved for native clients); CSRF-exempt because no ambient cookie | Implemented | `better-auth` `bearer()` plugin, `lib/security.ts` |
| Password reset: email only through Better Auth `sendResetPassword` → notification outbox; never stored in the in-app inbox; no account enumeration (Better Auth generic response) | Implemented | `modules/notifications/password-reset.ts` |
| Session invalidation on secret rotation (rotate `BETTER_AUTH_SECRET` → everyone signs in again) | Documented | `docs/RUNBOOK.md` §4.3 |

## 2. Authorization & tenant isolation

- **Single source of truth:** permission catalog and six-role matrix in `src/modules/auth/permissions.ts`, asserted by `tests/unit/permissions.test.ts` and documented in `docs/DESIGN.md` §3. Effective permissions are the union of all roles.
- **Server-side enforcement:** every Server Action and API route resolves the organisation context from the session (`requireOrgContext`, `requirePageOrgContext`, `resolveOrgContextFromRequest`); services call `requireStaffPermission` / `requirePermission` and never trust client-supplied organisation IDs or amounts.
- **Data scope:** members (and guardians) only reach themselves and linked juniors; juniors have no login; coaches reach their own sessions and enrolled students; staff are club-wide. Out-of-scope or cross-tenant IDs return `404`/`403`, never data (covered by integration tests across members, billing, scheduling, Wompi, expenses, reports, notifications, announcements, dashboard).
- **Tenant-ready schema:** `organization_id` on every tenant-owned table and in every query; second-organisation isolation is exercised in integration tests for each module. Two global tables are intentional: `users`/Better Auth tables (global identities) and `payment_webhook_events` (provider event idempotency log; admin counters are club-wide in v1).
- **Role assignment safeguards:** only `roles:assign` (admin) can change roles; last-administrator guard prevents locking the club out; role changes are audited.
- **Sensitive data:** `medicalNotes` requires `members:view_medical`; internal `notes` are redacted for non-staff; billing data requires `members:view_billing`; audit logs record diffs without copying restricted medical text.

## 3. CSRF, rate limiting & headers

- **CSRF for cookie-authenticated API mutations:** `withApiHandler` rejects non-safe requests (POST/PUT/PATCH/DELETE) when `Sec-Fetch-Site: cross-site` or when `Origin` does not match the request origin / `APP_URL` (`403 CSRF_BLOCKED`). Requests with `Authorization: Bearer` and requests without `Origin` (curl/server-to-server; no ambient browser cookie) pass. Server Actions use Next.js' built-in same-origin checks. Unit tests: `tests/unit/hardening.test.ts`; integration: `tests/integration/hardening.test.ts`.
- **API rate limiting:** per client IP (`X-Forwarded-For` first hop / `X-Real-IP`) and API section (first segment after `/api/v1/`), fixed window 600 req/min; responses carry `x-ratelimit-limit/remaining/reset`, blocked requests get `429 RATE_LIMITED` + `Retry-After`. `/api/wompi/webhook` is limited to 300/min per IP; `/api/wompi/mock-checkout` to 120/min. Known limitation: the limiter is in-memory per instance (documented in `modules/auth/rate-limit.ts`); swap the Map for a shared store (Postgres/Redis) when scaling web horizontally behind multiple instances. Auth limits default to 10 sign-ins / 5 sign-ups per minute per IP plus 8 failed logins per account and 20 per IP per 15 minutes; the automated Playwright suite sets `E2E_RELAX_RATE_LIMITS=true` on its own test server because it signs in dozens of times from loopback — `ops:preflight` fails in production when that flag is present. Set the proxy to overwrite/append `X-Forwarded-For` so the first hop is trustworthy.
- **Security headers (all responses, `next.config.ts`):** `Content-Security-Policy` (`default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data: blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' [ 'unsafe-eval' dev only ]; connect-src 'self'; manifest-src 'self'; worker-src 'self' blob:`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera/microphone/geolocation/payment/usb disabled), `Cross-Origin-Opener-Policy: same-origin`, `X-DNS-Prefetch-Control: off`, HSTS (`max-age=31536000; includeSubDomains`, production only). `X-Powered-By` is disabled.
  - Accepted limitation: Next.js hydration requires inline bootstrap scripts/styles, so `'unsafe-inline'` remains for scripts and styles. No third-party scripts, frames or XHR origins are allowed; Wompi checkout is a top-level redirect. A nonce-based CSP can replace `'unsafe-inline'` later without app changes.
- **Verified in E2E:** headers on `/login` and header-values on the Docker production image; CSP does not break hydration/login/dashboard flows.

## 4. Input validation, uploads and webhooks

- **Boundary validation:** Zod schemas on Server Actions, API bodies/query and service inputs; Drizzle parameterised SQL everywhere (no string-built queries; report grouping uses fixed expressions and an escaped timezone literal).
- **File uploads (`uploadAttachment`):** allow-list `image/jpeg`, `image/png`, `image/webp`, `application/pdf`; 5 MB limit; sanitised file names; **magic-byte sniffing** (`src/lib/file-signatures.ts`) rejects MIME spoofing (e.g. HTML/scripts renamed to `.png`, PNG declared as `.jpg`/`.pdf`, shell scripts declared as PDF); org ownership of linked attachments is validated; downloads require authentication + permission and redirect to short-lived signed URLs (HMAC local dev / S3 presign) — storage keys are never exposed in pages.
- **Wompi webhook:** raw-body SHA-256 event checksum in constant time, invalid/forged events recorded with `signature_valid=false` and rejected `401`, 128 KB body limit (`413`), per-IP rate limit (`429`), idempotent by provider event id + transaction reference, row-locked application of payments, mismatches never create payments. Structured logs record rejected/rate-limited webhooks without payload secrets.
- **Money:** integer minor units everywhere, server-side totals and full-balance-only checkout amounts, sequential per-org receipt/invoice numbers allocated in-transaction.
- **Health endpoint:** `/api/health` exposes only status, database up/down, latency, version and timestamp.

## 5. Notifications & privacy

- Templates are code-managed; dynamic values are substituted single-pass and HTML-escaped for email; `/api/wompi/webhook` and webhook logs never print signature secrets or full payloads.
- Inbox rows and deliveries are strictly per organisation; notification APIs scope every query by `ctx.user.id` (another user's notification id returns 404). Delivery log and `/settings/system` are admin-only (`settings:manage`); preferences (`notifications:manage_own`) only alter non-essential channels or WhatsApp/SMS consent, essential in-app/email cannot be disabled.
- Consent for WhatsApp/SMS is explicit (`notification_preferences.enabled=true`, `consent_source` recorded). Opt-outs are visible as `skipped` rows.
- Privacy (Ley 1581 Colombia): data minimisation (only contact, document, birth date, emergency contact, optional medical notes and billing data), restricted medical notes, audited sensitive changes, exportable/printable statements/receipts. Data-subject export/deletion requests are handled manually by the admin (documented as a post-v1 self-service gap; deleting a member cascades their linked records per schema FKs).
- Structured logs never include passwords, tokens or invitation secrets; request IDs correlate API errors; optional `ERROR_REPORTING_WEBHOOK_URL` receives only message + request id + status.

## 6. Dependency & secret audit

- `npm audit --omit=dev` (2026-12-29): **4 moderate advisories**, all in the dev-server advisory chain `better-auth → drizzle-kit → @esbuild-kit/esm-loader → @esbuild-kit/core-utils → esbuild`. Reachability: `esbuild`'s development HTTP server is never started in production (web runs `next start`; worker/migrate run `tsx` scripts; nobody runs `drizzle-kit` or imports `@esbuild-kit` at runtime). `drizzle-kit` is pulled in transitively by `better-auth`'s runtime dependencies, so it remains present in `node_modules` of the images. Accepted as low risk; track upstream `better-auth`/`drizzle-kit` releases and re-run `npm audit` monthly or in CI. No high/critical advisories; direct dependencies are on current majors (Next 16.5.3, React 19.3.1, Better Auth 1.7.32, Drizzle ORM 0.45.4, Zod 4.6.7).
- **Secrets:** never committed (`.env*` gitignored except examples; `.dockerignore` excludes `.env*` from images); validated lazily by `src/lib/env.ts`; `npm run ops:preflight` fails on weak/default secrets, non-HTTPS public URLs in production, mock payment gateway in production and mismatched Wompi sandbox/production settings. Rotation steps documented in `docs/RUNBOOK.md` §4.3.

## 7. Manual verification checklist (re-run before releases)

- [ ] `npm run lint && npm run format:check && npm run typecheck && npm test && npm run test:integration && npm run build && npm run test:e2e` green (CI runs the same).
- [ ] `npm run ops:preflight` against the production env: no `FAIL`; review every `WARN`.
- [ ] `npm audit --omit=dev` reviewed (no new high/critical; new moderates assessed for reachability).
- [ ] Production smoke: `/api/health` 200 over HTTPS with HSTS/CSP headers; admin login; `/settings/system` shows 0 failed jobs and expected providers.
- [ ] Wompi: webhook reachable over HTTPS; one sandbox payment end-to-end before switching to production keys; review queue empty.
- [ ] Backups: managed PITR enabled; latest `db:backup` object present in the backup bucket; quarterly restore drill passed and recorded.
- [ ] Access review: list staff users/roles (`/staff`), remove leavers, rotate shared provider keys, confirm last-admin safeguard.
- [ ] Member data requests: process any pending Ley 1581 requests; export/delete via admin procedures and audit log.
