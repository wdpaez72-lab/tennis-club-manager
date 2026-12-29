# Tennis Club Manager

A responsive web application for running a tennis club: members and guardians, memberships and billing, classes and court bookings, finances, and communication. The UI ships in Colombian Spanish (`es-CO`), uses Colombian pesos (`COP`) and the club timezone (`America/Bogota`).

The product design and phased delivery plan live in [`docs/DESIGN.md`](docs/DESIGN.md) and [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md).

> **Status:** Phase 7 — Hardening & launch is complete: all seven phases of the plan are implemented. Production deployment artifacts (multi-stage `Dockerfile` with `web` / `worker` / `migrate` targets, `docker-compose.prod.yml` reference stack, GHCR image publishing workflow, ADRs in `docs/adr/`) are in the repository; the `web`, `worker` and `migrate` images were built and smoke-tested against PostgreSQL 17, and a database backup + restore drill succeeded locally. The application adds CSRF protection for cookie-authenticated mutations, per-IP/per-section API rate limits, CSP and security headers (HSTS in production), magic-byte upload validation, Wompi webhook body/rate limits, structured JSON logs with request IDs and an optional error-reporting webhook, an admin system-status page (`/settings/system`, `/api/v1/system/status`) for jobs/deliveries/webhooks/providers, a skip-to-content link, axe accessibility scans in E2E across desktop, tablet and 375px phone viewports, and operator documentation (`docs/RUNBOOK.md`, `docs/SECURITY.md`, `docs/UAT_CHECKLIST.md`). Provisioning the real production URL, managed database/storage and provider credentials remains an operator step with documented commands and acceptance checks.

## Tech stack

- **Next.js 16** (App Router, Turbopack) + **React 19** + **TypeScript** (strict)
- **Tailwind CSS v4** with shadcn/ui-style primitives (hand-maintained in `src/components/ui`) and **lucide-react** icons
- **next-intl** with `es-CO` messages in `messages/es-CO.json`
- **PostgreSQL 17** + **Drizzle ORM** / `drizzle-kit`
- **Better Auth** (email + password, httpOnly session cookies, Bearer token plugin for `/api/v1`)
- **Zod** for validation, **date-fns-tz** for timezone-aware dates
- **pdf-lib** for server-side invoice, receipt, statement and financial summary PDFs (standard fonts, no browser dependency)
- **Vitest** (unit + integration) and **Playwright** + **axe-core** (end-to-end and accessibility tests on desktop, tablet-768 and mobile-375 projects)
- Background worker (`worker/index.ts`) processing a PostgreSQL-backed job queue (`billing.run`, `subscription.status`, `wompi.reconcile`, `waitlist.expire_offers`, `notification.dispatch`, `booking.reminder`, `invoice.due_soon`, `invoice.overdue`) plus a lightweight scheduler that enqueues the periodic jobs idempotently

## Prerequisites

- Node.js 24+ and npm 11+
- Docker Desktop (or any PostgreSQL 17 instance) on port `5433`

## Quickstart

```bash
# 1. Install dependencies
npm ci

# 2. Start PostgreSQL (two databases: app + tests)
docker run --name tennis-pg \
  -e POSTGRES_USER=tennis -e POSTGRES_PASSWORD=tennis -e POSTGRES_DB=tennis_club \
  -p 5433:5432 -d postgres:17-alpine
docker exec tennis-pg createdb -U tennis tennis_club_test

# 3. Configure environment
cp .env.example .env
# Generate a strong secret and paste it into BETTER_AUTH_SECRET:
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"

# For integration tests, copy the test example too:
cp .env.test.example .env.test

# 4. Create the schema and seed the club + admin user
npm run db:migrate
npm run db:seed   # prints the seeded admin credentials once

# 5. Start the web app
npm run dev       # http://localhost:3000
```

Log in at [http://localhost:3000/login](http://localhost:3000/login) with the seeded administrator (`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`, defaults `admin@tennisclub.local` / `ChangeMe123!` — change these outside local development). Re-running `npm run db:seed` is idempotent and never overwrites an existing admin password.

To process background jobs, run the worker in another terminal:

```bash
npm run worker:dev
```

## Scripts

| Script                     | Purpose                                                          |
| -------------------------- | ---------------------------------------------------------------- |
| `npm run dev`              | Start the Next.js dev server                                     |
| `npm run build` / `start`  | Production build / serve the build                               |
| `npm run lint`             | ESLint (`eslint-config-next`)                                    |
| `npm run format`           | Format with Prettier (`format:check` verifies in CI)             |
| `npm run typecheck`        | `tsc --noEmit`                                                   |
| `npm test`                 | Unit tests (Vitest)                                              |
| `npm run test:integration` | Integration tests against real PostgreSQL (Vitest)               |
| `npm run test:e2e`         | Playwright smoke tests (desktop + 375px mobile; needs a build)   |
| `npm run db:generate`      | Generate a Drizzle migration from schema changes                 |
| `npm run db:migrate`       | Apply pending migrations                                         |
| `npm run db:seed`          | Idempotent seed: organization, settings, roles, sport, admin     |
| `npm run db:backup`        | Custom-format `pg_dump` backup + SHA-256 + metadata + retention  |
| `npm run db:restore`       | Verified restore / restore drill into a target database          |
| `npm run ops:preflight`    | Production environment & configuration readiness checklist       |
| `npm run db:studio`        | Drizzle Studio                                                   |
| `npm run worker:dev`       | Background worker with watch mode (`worker:start` without watch) |

## Production & operations

- **Containers:** `Dockerfile` has three targets — `web` (Next.js `next start`, non-root, healthcheck), `worker` (background jobs + periodic scheduler) and `migrate` (one-shot migrations) — with production-only dependencies in the runtime images. `.github/workflows/publish.yml` builds and pushes `ghcr.io/<owner>/<repo>/{web,worker,migrate}` on release tags (`v*`) or manual dispatch; CI (lint, format, types, unit, integration, build, E2E) remains the gate on `main`. `docker-compose.prod.yml` is a reference single-host stack (PostgreSQL 17 + migrate + web + worker).
- **Release:** run `npm run ops:preflight` with the production env → run the `migrate` image → seed once on a fresh database → deploy `web` and `worker` with the same tag → verify `/api/health` and `/settings/system`. Rollback = redeploy the previous tag. Full steps, incident playbook, secret rotation and operator routines are in [`docs/RUNBOOK.md`](docs/RUNBOOK.md).
- **Backups & restore:** managed PostgreSQL daily backups/PITR plus `npm run db:backup` (custom-format dump, SHA-256 sidecar, row-count metadata, retention) copied to object storage; restore/drill with `npm run db:restore -- --file <dump> --target-db <db> --recreate --confirm` verifies the checksum and compares key table row counts against the metadata. A local drill against PostgreSQL 17 succeeded (`ok: true`, no mismatches; see RUNBOOK §4.1). Bucket versioning covers attachments.
- **Observability:** `GET /api/health` (public: database status + latency), `/settings/system` and `GET /api/v1/system/status` (admin: job counts + recent failed jobs, delivery outcomes, Wompi webhook counters, provider readiness, storage/payment flags), `/announcements/deliveries` (per-delivery log), structured JSON logs with `x-request-id` correlation, optional `ERROR_REPORTING_WEBHOOK_URL`.
- **Hardening:** see [`docs/SECURITY.md`](docs/SECURITY.md) for CSRF guard, API/webhook rate limits, CSP/HSTS/security headers, upload magic-byte checks, webhook limits, dependency-audit notes and the release security checklist. Decisions are recorded in [`docs/adr/`](docs/adr/README.md); go-live verification for the club owner is in [`docs/UAT_CHECKLIST.md`](docs/UAT_CHECKLIST.md).

## Testing

- **Unit tests** (`tests/unit`) cover pure logic: the RBAC permission matrix for all six roles, rate limiter, money and timezone/date helpers (including discount basis points, stacking and rounding), API envelope/error/pagination helpers, job retry backoff, formatting helpers, member age/category validation, invitation tokens, billing schedule date math (month-end, leap year, annual, grace/suspension), invoice/payment allocation calculations, billing validation schemas, scheduling recurrence/session expansion (weekly/daily boundaries), horizon/cancellation-window/overlap helpers, scheduling validation schemas, Wompi checkout integrity signature (official docs test vector), webhook checksum verification, status mapping, gateway transaction lookup with stubbed fetch, the local storage adapter, report date-range rules and CSV escaping/BOM output (plus rendering of the summary report PDF), notification template rendering/HTML escaping/per-locale fallback, preference & consent decisions (essential vs opt-in channels), the channel decision matrix, delivery backoff schedule, and the Resend, Amazon SES (SigV4), Meta WhatsApp Cloud API and Twilio SMS adapters against mocked HTTP (payloads, auth headers, permanent vs transient error mapping), plus Phase 7 hardening helpers (CSRF same-origin decisions, API rate-limit bucket/remaining logic, attachment magic-byte sniffing).
- **Integration tests** (`tests/integration`) run against the database in `TEST_DATABASE_URL` (via `.env.test`), apply migrations once in global setup, then truncate and run the real seed per test file. They cover `/api/health`, `/api/v1/me` (cookie + Bearer), organization/tenant scoping, the multi-role permission union, settings updates with audit logging, seed idempotency, job dedupe/claim/complete/retry/recovery and transaction rollback, member CRUD and isolation, the guardian access matrix, invitation lifecycle (expired/revoked/reused) and role assignment with the last-administrator guard. Billing tests cover plans, discounts, subscriptions, idempotent billing runs (monthly/annual/full scholarship), sequential document numbers under concurrency, charge dedupe keys, cancel/issue/void rules, partial/overpayment credit allocation, bank-transfer confirmation/voids, subscription grace/suspension/expiry, member/tenant isolation, statements/PDFs and the `/api/v1` billing endpoints. Scheduling tests cover session generation with conflict skipping, enrollment capacity/charges under concurrency, waitlist ordering/promotion/expiry (including the worker handler), concurrent booking races proven by the PostgreSQL exclusion constraint, rebooking after cancellation, horizon/late policies with audited overrides, staff blocks, attendance upserts, scoped calendars, billing sweep of enrollment/booking charges, tenant isolation and the `/api/v1` scheduling endpoints. Wompi tests use a mock-signature gateway: checkout → approved webhook via the public route → payment confirmed + invoice paid + receipt + notification/audit; replayed and concurrent webhooks create exactly one payment; forged/malformed signatures return 401; declined/pending leave the invoice open; amount/currency mismatches are flagged for review and resolved by finance (or rejected for members); reconciliation and manual retry catch missed webhooks; return-page/ledger scope and disabled-gateway fallback to manual payments are covered. Expenses tests cover CRUD, receipt upload/signed download/removal, validation, tenant isolation, audit diffs and the `/api/v1/expenses` + receipt endpoints. Report tests seed a mixed ledger (membership and class charges, a discounted invoice, partial cash/transfer payments, a Wompi payment, account credit, an out-of-range invoice paid on a later date, three expenses in range and one outside) and assert every report total against hand-computed values, aging-bucket boundaries, org isolation, role permissions (finance/admin full, manager summary only, front desk/coach/member forbidden), CSV contents and the report API/CSV/PDF routes. Dashboard tests assert each role's scoped payload (admin/finance/manager, front desk, coach, member household) and the `/api/v1/dashboard` endpoint. Notification tests cover the transactional outbox (inbox row + deliveries + dispatch job committed with the domain change, rolled back on failure), dedupe keys, worker dispatch (sent with provider ids, immediate skip when unconfigured, transient retry with backoff and scheduled retry job, permanent failure, dead-lettering after `maxAttempts`), WhatsApp/SMS consent gating, preference updates and locking, essential vs non-essential behaviour, booking/session reminders, invoice due-soon/overdue sweeps (overdue marking audited, reruns idempotent), waitlist offer/expiry/promotion notifications, invitation → welcome → password-reset delivery flows through the real auth callback, inbox ownership/org isolation, and the notifications/preferences/delivery-log API routes. Announcement tests cover audience resolution (all/roles/program/members incl. guardians and dedupe), preview (read-only), audited drafts, fan-out honouring preferences, duplicate-send conflicts, empty-audience validation, org isolation, and the announcements + delivery-log API routes. Hardening tests cover the CSRF guard (cross-site Origin/Sec-Fetch-Site blocked, same-origin and Bearer allowed), per-IP/per-section rate limiting (429 + Retry-After + rate headers), Wompi webhook 413/429 limits, MIME-spoofed upload rejection vs valid PNG/PDF acceptance, the health probe latency payload, and the admin-only system-status service/API (job counts, sanitized failed jobs, delivery/webhook counters, providers, infrastructure).
- **E2E tests** (`tests/e2e`) start the production server (`npm run start`) or reuse a running one locally. They require a migrated and seeded database that matches `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` (defaults: `admin@tennisclub.local` / `ChangeMe123!`). Install Chromium once with `npx playwright install chromium`. The members and billing flows create timestamped records, so they can run repeatedly against the same database. The billing flow walks an admin through creating a plan and a 50% scholarship, assigning the membership and running billing, then has a front desk user record a partial cash payment, finance record the remainder and open the receipt, and the member sees the paid invoice, downloads the PDF and opens their statement. The scheduling flow creates a court and a capacity-1 group class, has two members enroll/waitlist/cancel/accept an expiring offer, books a court, proves double-booking and staff-block conflicts are rejected, and has the coach mark attendance. The online payments flow runs with `PAYMENT_GATEWAY=mock`: a member pays an invoice from the invoice detail, the simulated checkout emits a signed webhook and redirects to the result page, the invoice becomes paid with a receipt, and staff see the approved transaction and webhook event in `/payments/wompi`. The expenses/reports flow starts on the role-aware admin dashboard, records an expense with a PNG receipt, edits it, verifies the receipt download, checks the reports page totals and date filtering, downloads CSV (BOM + escaped vendor) and the summary PDF, and finally invites a new member whose dashboard shows the household cards instead of staff finance sections. The notifications flow has a new member book a court, open the bell/inbox from the welcome + booking-confirmation notifications, mark notifications read, opt out of announcement emails in the preferences page, watches an admin preview and send a targeted announcement (in-app stays on), and verifies the admin delivery log shows in-app rows as sent and the announcement email as skipped with the preference reason (other emails skipped for the unconfigured provider). The hardening/accessibility spec checks security headers (CSP, HSTS, nosniff, frame denial, permissions policy), runs axe-core WCAG A/AA scans on the login page and ten authenticated admin pages with zero serious/critical violations, exercises the keyboard skip-to-content link, and verifies the admin system-status page; every spec runs on the desktop, tablet-768 and mobile-375 Playwright projects.

```bash
npm run build
npm run test:e2e
```

## Project layout

```
src/
  app/
    [locale]/            Spanish UI: login, invite acceptance, authenticated shell, dashboard,
                         members, invitations, staff & roles, plans, discounts, invoices,
                         payments, expenses, reports, notifications inbox/preferences,
                         announcements + admin delivery log, billing run, member portal, settings
                         (incl. /settings/system admin observability),
                         printable documents (print route group without the app shell),
                         facilities, programs, classes catalog, calendar, bookings
    api/                 /api/auth/[...all], /api/health, /api/storage/[...key], /api/documents/* (PDFs,
                         expense receipt redirects), /api/wompi/webhook, /api/wompi/mock-checkout, /api/v1/*
  components/            UI primitives, layout shell, forms, billing, expense, scheduling, notifications,
                         announcements, print and brand components
  db/
    schema/              Drizzle tables (auth, organizations, RBAC, platform, members, memberships,
                         finance, wompi, scheduling, expenses, notifications, storage)
    migrations/          Generated SQL migrations (committed; 0002_memberships_billing, 0003_scheduling,
                         0004_wompi_online_payments, 0005_expenses_reports, 0006_notifications,
                         0007_hardening_indexes, 0008_retire_legacy_notification_jobs)
    seed.ts, migrate.ts  Idempotent seed and migration runner
  i18n/                  next-intl routing, navigation and request config
  lib/                   db, env, errors, api envelope helpers, security (CSRF + rate limits), logger/error reporting,
                         file-signature sniffing, money, dates, format
  modules/
    auth/                Better Auth config, session helpers, permissions, rate limiter, actions
    organizations/       Org context, RBAC enforcement, settings service, actions
    members/             Member profiles, guardians, access scope, validation, server actions
    memberships/         Plans, discounts, subscriptions, billing schedule helpers, actions
    finance/             Charges, invoices, payments, billing run, subscription status sync,
                         statements, PDF rendering, Wompi checkout/webhook/reconciliation,
                         gateway adapters (wompi/mock/disabled), actions
    scheduling/          Facilities, programs + session generation, enrollments, waitlist,
                         bookings, staff blocks, attendance, calendar queries, actions
    expenses/            Club expenses CRUD, receipt attachment handling, validation, actions
    reports/             SQL financial reports (summary, income, receivables/aging, expenses),
                         CSV builders, summary PDF, validation and Spanish labels
    dashboard/           Role-aware dashboard data service (operations, finance, coach, member)
    system/              Admin observability snapshot (job queue, failed jobs, deliveries, webhooks, providers)
    notifications/       Event catalogue, es-CO templates, notification engine + preferences,
                         channel adapters (Resend/SES, Meta WhatsApp, Twilio SMS), dispatch worker,
                         reminder/invoice job processors, announcements, password-reset helper, actions
    invitations/         Invitation lifecycle, single-use tokens, acceptance, server actions
    users/               Staff directory and organization-scoped role management
    storage/             Storage adapter (local filesystem / S3-compatible) and attachments
    jobs/                Queue service, retry backoff, handler registry, periodic job scheduler
    audit/               Audit-log service
    api/                 OpenAPI document
  proxy.ts               Locale routing (Next.js 16 proxy)
.env.example             All configuration variables with comments (.env.test.example for tests)
worker/index.ts          Background worker loop (+ periodic job scheduler)
Dockerfile               Production images: web / worker / migrate targets
docker-compose.prod.yml  Reference single-host production stack
scripts/                 Seed, migrate, db:backup, db:restore, ops:preflight, icon generation
messages/es-CO.json      All UI copy
tests/                   unit/, integration/, e2e/ (desktop, tablet-768, mobile-375)
docs/                    Product design, implementation plan, ADRs, runbook, security review, UAT checklist
```

## API

All `/api/v1` endpoints return a stable envelope: `{ "data": ..., "meta"?: ... }` on success and `{ "error": { "code", "message", "details"?, "requestId" } }` on failure. Tenant data is always resolved from the authenticated session (cookie or `Authorization: Bearer <session token>`), never from client-supplied organization IDs.

- `GET /api/health` — liveness/readiness probe including database connectivity.
- `GET /api/v1/me` — current user, roles, effective permissions, organization summary and accessible members (self + linked juniors).
- `GET/POST /api/v1/members`, `GET/PATCH /api/v1/members/:id` — list/search/filter and manage member profiles (own/junior scope enforced for non-staff).
- `GET/POST /api/v1/members/:id/guardians`, `DELETE /api/v1/members/:id/guardians/:guardianId` — link, list and unlink guardians of a junior.
- `GET/POST /api/v1/invitations`, `POST /api/v1/invitations/:id/revoke`, `POST /api/v1/invitations/:id/resend` — member, guardian and staff invitations with single-use hashed tokens.
- `POST /api/v1/invitations/accept` — public endpoint that creates the account, assigns the role and links the member/guardian.
- `GET /api/v1/users`, `POST/DELETE /api/v1/users/:id/roles` — staff directory and organization-scoped role assignment (protected against removing the last administrator).
- `GET/POST /api/v1/membership-plans`, `GET/PATCH/DELETE /api/v1/membership-plans/:id` — membership plans (archive instead of delete).
- `GET/POST /api/v1/discounts`, `GET/PATCH/DELETE /api/v1/discounts/:id` — discounts (percentage in basis points or fixed minor units; scholarship/promo category).
- `GET/POST /api/v1/subscriptions`, `GET/PATCH /api/v1/subscriptions/:id`, `POST /api/v1/subscriptions/:id/discounts`, `DELETE /api/v1/subscriptions/:id/discounts/:discountId` — subscriptions and applied discounts (own-scope for members).
- `GET/POST /api/v1/charges`, `POST /api/v1/charges/:id/cancel` — manual and module charges (idempotent via per-organization `dedupeKey`).
- `GET/POST /api/v1/invoices`, `GET /api/v1/invoices/:id`, `POST /api/v1/invoices/:id/issue`, `POST /api/v1/invoices/:id/void`, `GET/POST /api/v1/invoices/:id/payments` — invoices, issuing/voiding and invoice payment recording.
- `GET/POST /api/v1/payments`, `GET /api/v1/payments/:id`, `POST /api/v1/payments/:id/confirm`, `POST /api/v1/payments/:id/void` — payments, transfer confirmation and audited voids.
- `GET /api/v1/members/:id/statement` — member account statement (own scope or staff with `members:view_billing`).
- `GET /api/v1/billing/preview`, `POST /api/v1/billing/run`, `GET /api/v1/billing/runs`, `POST /api/v1/billing/subscription-status` — dry-run preview, idempotent billing run, run history and subscription status sync (finance/admin).
- `GET /api/documents/invoices/:id`, `GET /api/documents/payments/:id/receipt`, `GET /api/documents/members/:id/statement` — printable PDFs with the same session and scope checks (the HTML print pages live at `/invoices/:id/print`, `/payments/:id/receipt` and `/members/:id/statement`).
- `GET/POST /api/v1/facilities`, `GET/PATCH/DELETE /api/v1/facilities/:id` — facilities (courts, fees, archive).
- `GET/POST /api/v1/programs`, `GET/PATCH/DELETE /api/v1/programs/:id`, `GET /api/v1/programs/:id/sessions` — programs and materialized sessions (session generation skips conflicting occurrences).
- `GET/POST /api/v1/programs/:id/enrollments`, `GET/POST /api/v1/programs/:id/waitlist`, `POST /api/v1/enrollments/:id/cancel`, `POST /api/v1/waitlist-entries/:id/accept|cancel` — enrollment, waitlist and offer lifecycle (own-scope for members).
- `GET/POST /api/v1/bookings`, `GET /api/v1/bookings/:id`, `POST /api/v1/bookings/:id/cancel` — court reservations and private lessons with conflict prevention, price snapshots and charges.
- `GET/POST /api/v1/staff-blocks`, `DELETE /api/v1/staff-blocks/:id` — facility/coach blocks (maintenance, holidays, private use).
- `GET /api/v1/calendar?from=&to=&facilityId=&coachUserId=&memberId=&programId=&kind=` — scoped calendar events (sessions, bookings, blocks).
- `GET/POST /api/v1/sessions/:id/attendance` — roster attendance (session coach or `classes:manage`).
- `POST /api/v1/invoices/:id/checkout` — start a Wompi Web Checkout for the full invoice balance (requires `invoices:pay`; 503 with a clear message when the gateway is not configured).
- `POST /api/wompi/webhook` — Wompi `transaction.updated` events (outside `/api/v1`): raw body, SHA-256 event checksum verification, idempotent `payment_webhook_events` + `wompi_transactions` processing, 401 for forged/invalid signatures.
- `GET /api/wompi/mock-checkout` — local simulated checkout used only when `PAYMENT_GATEWAY=mock` (emits a signed webhook through the same pipeline and redirects to `/payments/result`).
- `GET/POST /api/v1/expenses`, `GET/PATCH/DELETE /api/v1/expenses/:id` — club expenses (list/detail require `expenses:view`; mutations require `expenses:manage` and are audited). `GET /api/documents/expenses/:id/receipt` redirects to a short-lived signed storage URL for the receipt.
- `GET /api/v1/reports/summary?from=&to=` — billed vs collected, expenses, net cash and outstanding/overdue totals (`reports:view`).
- `GET /api/v1/reports/income?from=&to=&groupBy=day|week|month`, `GET /api/v1/reports/receivables?asOf=`, `GET /api/v1/reports/expenses?from=&to=&groupBy=` — detailed reports for finance/admin.
- `GET /api/v1/reports/export?type=invoices|payments|expenses|receivables&from=&to=&asOf=` — CSV download (UTF-8 BOM, RFC 4180 escaping); `GET /api/v1/reports/summary.pdf?from=&to=` — printable PDF summary report (finance/admin).
- `GET /api/v1/dashboard` — role-aware dashboard payload for the signed-in user (scoped operations, finance, coach and member areas).
- `GET /api/v1/notifications?unread=1&page=&pageSize=`, `GET /api/v1/notifications/unread-count`, `POST /api/v1/notifications/:id/read`, `POST /api/v1/notifications/read-all` — the caller's own inbox, unread badge count and read state (strictly per user; other users' or other organizations' notifications are not found).
- `GET/PUT /api/v1/notification-preferences` — the caller's effective preference matrix and updates (requires `notifications:manage_own`; essential in-app/email channels cannot be disabled, WhatsApp/SMS are opt-in consent, announcements can be toggled per channel).
- `GET/POST /api/v1/announcements`, `POST /api/v1/announcements/preview`, `POST /api/v1/announcements/:id/send` — staff announcements: history, draft creation, audience preview (recipient count + sample names) and fan-out send (`announcements:send`, club-wide staff).
- `GET /api/v1/notification-deliveries?channel=&status=` — admin delivery log with per-status counts and channel provider readiness (`settings:manage`).
- `GET /api/v1/system/status` — admin observability snapshot for the club: job queue counts + recent failed jobs (no payloads), delivery outcomes, Wompi webhook events/invalid signatures in the last 24 h, channel provider readiness, storage driver and payment-gateway flag (`settings:manage`).
- `GET /api/v1/openapi.json` — OpenAPI 3.1 contract for the versioned API (includes plans, discounts, subscriptions, charges, invoices, online checkout, payments, statements, billing runs, facilities, programs, enrollments, waitlist, bookings, blocks, calendar, attendance, expenses, reports, exports, dashboard, notifications, preferences, announcements, delivery log and system status).
- Every `/api/v1` response carries `x-request-id` and `x-ratelimit-*` headers; cookie-authenticated mutations are checked for same-origin `Origin`/`Sec-Fetch-Site` (403 `CSRF_BLOCKED`) and per-IP/per-section limits return 429 with `Retry-After`.

## Architecture highlights

- **Tenant-ready from day one:** every tenant-owned table carries `organization_id`. v1 seeds a single organization (`default-club`) and exposes no organization switcher, but all queries and RBAC checks are scoped by the resolved organization context.
- **RBAC:** permission keys and the six-role matrix live in `src/modules/auth/permissions.ts` and are enforced server-side (`requireOrgContext`, `requirePermission`) and by the database-backed role assignments.
- **Jobs:** `src/modules/jobs/service.ts` provides transactional enqueue, deduplicated jobs per organization, atomic claim with `FOR UPDATE SKIP LOCKED`, exponential backoff retries, stale-run recovery and a worker with graceful shutdown. Handlers register in `src/modules/jobs/handlers.ts`; `billing.run` and `subscription.status` reuse the same services as the staff UI, and `notification.invoice_issued` / `notification.payment_receipt` are outbox stubs pending the Phase 6 notification transport.
- **Online payments (Wompi):** `src/modules/finance/gateways/*` defines a `PaymentGateway` interface with three adapters: `WompiGateway` (Web Checkout URL signed with SHA-256 of `reference + amountInCents + currency + integritySecret`, event checksum `SHA-256(propertyValues + timestamp + eventsSecret)`, transaction lookup at `WOMPI_API_BASE/transactions/:id`), `MockGateway` (local simulated checkout for dev/E2E) and `DisabledGateway` (no keys → checkout hidden/disabled, manual payments still work). `src/modules/finance/wompi.ts` owns `startCheckout` (member-scoped, full balance only, unguessable reference per organization), `applyGatewayTransaction` (row-locked, idempotent: exact amount/currency/invoice match creates a confirmed `wompi` payment with receipt, allocation, notification job and audit; mismatches mark the transaction `approved` without payment for staff review), `processWompiWebhook` (verifies before recording; invalid signatures stored with `signatureValid=false` and rejected with 401), `reconcilePendingWompiTransactions` (`wompi.reconcile` job) and `resolveWompiMismatch` (finance/admin applies the received amount to the invoice and any excess as credit). The return page `/payments/result` never trusts query parameters: it reads our ledger, stores Wompi's transaction id when the member returns, and refreshes via the gateway if still pending.
- **Expenses, reports & dashboard:** `expenses` stores category (controlled enum), vendor, description, integer minor-unit amount, currency, `expense_date` (date), payment method, reference, notes, optional receipt `attachment_id` and creator; services enforce `expenses:view` / `expenses:manage`, check that attachment ids belong to the organization, and audit `expense.create` / `expense.update` (changed fields, before/after) / `expense.delete`. Receipts reuse `uploadAttachment` (allowed types, 5 MB max, local or S3 driver); the UI never exposes raw storage keys — `/api/documents/expenses/:id/receipt` authenticates and 302-redirects to a short-lived signed URL. Report queries are SQL aggregates scoped by `organization_id` and date range (calendar dates for invoices/expenses, UTC instants for payment timestamps using the organization timezone; `to_char` grouping by day/week/month; the timezone is rendered as an escaped literal so the payment-period expression is valid in `GROUP BY`). Summary and detailed reports are permission-split: `reports:view` gives every staff role the summary, while detailed reports and CSV/PDF exports additionally require `expenses:manage` or `invoices:manage` (finance/admin). CSV output uses CRLF rows, quotes fields containing commas/quotes/new lines/edge whitespace, and prefixes a UTF-8 BOM for Excel; the PDF summary is rendered server-side with `pdf-lib`. The dashboard service composes the caller's existing scoped services (`getCalendar`, waitlist offers, member scope, invoice/payment aggregates) so each role only receives what its permissions and data scope allow.
- **Notifications & announcements:** `src/modules/notifications/*` implements an outbox engine. Domain services call transactional emitters (`emitInvoiceIssued`, `emitPaymentReceipt`, `emitBookingConfirmed`, `emitEnrollmentConfirmed`, `emitWaitlistOffer`, `emitWelcome`, …) inside their own DB transaction; `notify()` resolves recipients (linked member account, else linked guardians, else the member's contact email), evaluates every channel against organization channel toggles, category essentiality (all categories except `announcements` are essential and always deliver in-app + email), user preferences/consent (WhatsApp/SMS require explicit opt-in; announcement opt-outs are recorded as `skipped` rows so they are visible), contact availability and provider readiness — creating the inbox row, `in_app`/external delivery rows and one `notification.dispatch` job atomically. Templates live in `templates/es-CO.ts` per template key and channel (in-app title/body, email subject/body, compact SMS/WhatsApp text) with single-pass `{placeholder}` substitution, es-CO fallback for unsupported locales and HTML escaping for email. Channel adapters share a `DeliveryProvider` contract: Resend and Amazon SES (SigV4) for email, Meta WhatsApp Cloud API (approved template with sanitized body parameter) and Twilio SMS, selected from env; missing credentials leave the channel unconfigured. `dispatchNotificationDeliveries` claims due queued rows with `FOR UPDATE SKIP LOCKED`, sends, and records `sent` (provider id + timestamp), `skipped` (terminal, visible reason), `failed` (permanent 4xx) or re-queues transient failures with exponential backoff (`1m → 5m → 15m → 60m`) and a scheduled retry job until `maxAttempts`, then `dead`. Periodic jobs (`notification.dispatch`, `booking.reminder`, `invoice.due_soon`, `invoice.overdue`, `waitlist.expire_offers`) are registered in the worker; the worker also enqueues them on time buckets per organization (`jobs/scheduler.ts`, deduped via job dedupe keys), so reruns and multiple workers stay idempotent. Booking creation/cancellation, enrollment create/cancel, waitlist offers/expiry/promotion, invoice issue, payment receipts (manual, transfer confirmation, Wompi + mismatch resolution), payment due-soon/overdue reminders, invitations, welcome and password resets (Better Auth `sendResetPassword` callback) all flow through the engine. Announcements are drafted/sent by club-wide staff with `announcements:send`; audiences are OR-ed selectors (`all`, `roles`, `programIds` via active enrollments, `memberIds` incl. guardians) resolved at preview and again under a row lock at send time; drafts and sends are audited. The bell polls `/api/v1/notifications/unread-count`, and `notification_preferences` stores explicit consent/preference overrides with `consentSource`.
- **Scheduling & conflicts:** programs materialize sessions (weekly for group classes, daily for clinics/camps/events) with facility/coach occupancy rows. Every occupancy (program session, booking, staff block, enrolled member) lives in `resource_blocks` as a half-open `tstzrange`; a PostgreSQL GiST exclusion constraint (`organization_id =, resource_type =, resource_id =, time_range &&`, backed by `btree_gist`) is the final arbiter under concurrency, while pre-flight checks provide friendly 409 messages. Cancelling deletes the occupancy rows so slots can be rebooked. Capacity is enforced under a `FOR UPDATE` program lock; waitlist offers expire via the `waitlist.expire_offers` job and promote the next waiting entry. Horizon, capacity and late-cancellation rules can be overridden by staff with `bookings:override` and an audited reason; physical overlaps can never be overridden. Enrollment and booking charges use the Phase 2 `createChargeRecord` dedupe keys (`enrollment:<id>`, `booking:<id>`) and are swept into invoices by the next billing run.
- **Membership billing:** money stays in integer minor units (COP centavos); discount percentages are stored in basis points and applied sequentially on the running base. Invoices and receipts use per-organization sequences allocated atomically inside the transaction (`FAC-000001`, `REC-000001`). Billing runs are serialized per organization with an advisory lock, lock subscriptions `FOR UPDATE`, use deterministic charge dedupe keys (`membership:<subscriptionId>:<scheduledDate>`) and can be rerun safely. Payments allocate to the chosen invoice or oldest-open-first, keep overpayments as account credit and auto-apply credit to newly issued invoices; voids and invoice edits are audited.
- **Hardening & operations (Phase 7):** `next.config.ts` sends CSP (self-only scripts/styles, no frames/objects, `unsafe-inline` required by Next hydration; `unsafe-eval` dev only), HSTS in production, `nosniff`, `X-Frame-Options: DENY`, referrer and permissions policies. `withApiHandler` enforces the CSRF same-origin guard, per-IP/per-section fixed-window rate limits (600/min; webhook 300/min, mock checkout 120/min) and request IDs; errors are logged as JSON through `lib/logger.ts` and optionally posted to `ERROR_REPORTING_WEBHOOK_URL`. Uploads are verified by magic bytes (`lib/file-signatures.ts`) in addition to MIME allow-list/size checks. The admin `/settings/system` page and `/api/v1/system/status` surface job/delivery/webhook/provider state for on-call staff. Deployment uses one multi-target `Dockerfile` (`web`, `worker`, `migrate`), GHCR publishing on tags, `docker-compose.prod.yml` as a reference stack, and `scripts/db-backup.ts` / `scripts/db-restore.ts` (checksum + row-count verification) for backups and restore drills; see `docs/RUNBOOK.md`, `docs/SECURITY.md`, `docs/adr/` and `docs/UAT_CHECKLIST.md`.
- **Audit:** sensitive mutations write an append-only `audit_logs` row in the same transaction.
- **Future features** (multi-club tenancy UI, mobile apps, more languages, other sports, online store) are documented in `docs/DESIGN.md`; the schema, API, i18n, sport-keyed catalog and PWA foundations keep those doors open.

## CI

`.github/workflows/ci.yml` runs on pushes to `main` and pull requests with a PostgreSQL 17 service container: install, lint, format check, typecheck, unit tests, integration tests, production build, seed, Playwright Chromium install and the E2E/accessibility suite across desktop, tablet-768 and mobile-375 projects. The Playwright report is uploaded on failure. `.github/workflows/publish.yml` builds and pushes the `web`, `worker` and `migrate` images to GitHub Container Registry on release tags `v*` or manual dispatch.

## Documentation

- [`docs/DESIGN.md`](docs/DESIGN.md) — product scope, roles, modules, data model, architecture, future features.
- [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md) — phased plan, tasks, acceptance criteria.
- [`docs/RUNBOOK.md`](docs/RUNBOOK.md) — deployment, rollback, backups/restore (RPO/RTO), monitoring, incident playbook and operator routines.
- [`docs/SECURITY.md`](docs/SECURITY.md) — security review, hardening controls, dependency-audit notes and release checklist.
- [`docs/UAT_CHECKLIST.md`](docs/UAT_CHECKLIST.md) — go-live acceptance checklist for the club owner.
- [`docs/adr/`](docs/adr/README.md) — architecture decision records (hosting, email, auth, Wompi, notifications, storage).
- [`AGENTS.md`](AGENTS.md) — commands, conventions and architecture rules for contributors and AI agents.
