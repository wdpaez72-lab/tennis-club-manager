# Tennis Club Manager

A responsive web application for running a tennis club: members and guardians, memberships and billing, classes and court bookings, finances, and communication. The UI ships in Colombian Spanish (`es-CO`), uses Colombian pesos (`COP`) and the club timezone (`America/Bogota`).

The product design and phased delivery plan live in [`docs/DESIGN.md`](docs/DESIGN.md) and [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md).

> **Status:** Phase 5 — Expenses, reports & dashboard is implemented on top of Phases 4 (Wompi online payments), 3 (classes, calendar, bookings), 2 (memberships, billing, invoices, payments, PDFs) and 1/0. Finance/admin manage club expenses with optional receipt attachments (stored through the existing storage adapter, served via authenticated signed-URL redirects, audited create/update/delete). A reports page and `/api/v1/reports/*` endpoints compute income by period/charge type/payment method, billed vs collected, outstanding receivables with current / 1–30 / 31–60 / 60+ aging buckets, expenses by category/method, and the collected − expenses cash summary, all scoped by organization and date range. Exports include RFC 4180 CSV files with UTF-8 BOM (invoices, payments, expenses, receivables) and a server-rendered PDF summary. The dashboard is role-aware: operations and finance cards (outstanding, overdue, month collected/expenses, pending transfers, Wompi review, recent payments), today's agenda, quick actions, a coach's sessions, and a member portal view with household invoices/balances, upcoming classes/bookings, waitlist offers and a notifications placeholder. Club managers keep the summary and a read-only expenses view; detailed reports/exports stay with finance/admin. Later phases add notifications and hardening.

## Tech stack

- **Next.js 16** (App Router, Turbopack) + **React 19** + **TypeScript** (strict)
- **Tailwind CSS v4** with shadcn/ui-style primitives (hand-maintained in `src/components/ui`) and **lucide-react** icons
- **next-intl** with `es-CO` messages in `messages/es-CO.json`
- **PostgreSQL 17** + **Drizzle ORM** / `drizzle-kit`
- **Better Auth** (email + password, httpOnly session cookies, Bearer token plugin for `/api/v1`)
- **Zod** for validation, **date-fns-tz** for timezone-aware dates
- **pdf-lib** for server-side invoice, receipt, statement and financial summary PDFs (standard fonts, no browser dependency)
- **Vitest** (unit + integration) and **Playwright** (end-to-end smoke tests)
- Background worker (`worker/index.ts`) processing a PostgreSQL-backed job queue (`billing.run`, `subscription.status` and notification outbox stubs)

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
| `npm run db:studio`        | Drizzle Studio                                                   |
| `npm run worker:dev`       | Background worker with watch mode (`worker:start` without watch) |

## Testing

- **Unit tests** (`tests/unit`) cover pure logic: the RBAC permission matrix for all six roles, rate limiter, money and timezone/date helpers (including discount basis points, stacking and rounding), API envelope/error/pagination helpers, job retry backoff, formatting helpers, member age/category validation, invitation tokens, billing schedule date math (month-end, leap year, annual, grace/suspension), invoice/payment allocation calculations, billing validation schemas, scheduling recurrence/session expansion (weekly/daily boundaries), horizon/cancellation-window/overlap helpers, scheduling validation schemas, Wompi checkout integrity signature (official docs test vector), webhook checksum verification, status mapping, gateway transaction lookup with stubbed fetch, the local storage adapter, report date-range rules and CSV escaping/BOM output (plus rendering of the summary report PDF).
- **Integration tests** (`tests/integration`) run against the database in `TEST_DATABASE_URL` (via `.env.test`), apply migrations once in global setup, then truncate and run the real seed per test file. They cover `/api/health`, `/api/v1/me` (cookie + Bearer), organization/tenant scoping, the multi-role permission union, settings updates with audit logging, seed idempotency, job dedupe/claim/complete/retry/recovery and transaction rollback, member CRUD and isolation, the guardian access matrix, invitation lifecycle (expired/revoked/reused) and role assignment with the last-administrator guard. Billing tests cover plans, discounts, subscriptions, idempotent billing runs (monthly/annual/full scholarship), sequential document numbers under concurrency, charge dedupe keys, cancel/issue/void rules, partial/overpayment credit allocation, bank-transfer confirmation/voids, subscription grace/suspension/expiry, member/tenant isolation, statements/PDFs and the `/api/v1` billing endpoints. Scheduling tests cover session generation with conflict skipping, enrollment capacity/charges under concurrency, waitlist ordering/promotion/expiry (including the worker handler), concurrent booking races proven by the PostgreSQL exclusion constraint, rebooking after cancellation, horizon/late policies with audited overrides, staff blocks, attendance upserts, scoped calendars, billing sweep of enrollment/booking charges, tenant isolation and the `/api/v1` scheduling endpoints. Wompi tests use a mock-signature gateway: checkout → approved webhook via the public route → payment confirmed + invoice paid + receipt + notification/audit; replayed and concurrent webhooks create exactly one payment; forged/malformed signatures return 401; declined/pending leave the invoice open; amount/currency mismatches are flagged for review and resolved by finance (or rejected for members); reconciliation and manual retry catch missed webhooks; return-page/ledger scope and disabled-gateway fallback to manual payments are covered. Expenses tests cover CRUD, receipt upload/signed download/removal, validation, tenant isolation, audit diffs and the `/api/v1/expenses` + receipt endpoints. Report tests seed a mixed ledger (membership and class charges, a discounted invoice, partial cash/transfer payments, a Wompi payment, account credit, an out-of-range invoice paid on a later date, three expenses in range and one outside) and assert every report total against hand-computed values, aging-bucket boundaries, org isolation, role permissions (finance/admin full, manager summary only, front desk/coach/member forbidden), CSV contents and the report API/CSV/PDF routes. Dashboard tests assert each role's scoped payload (admin/finance/manager, front desk, coach, member household) and the `/api/v1/dashboard` endpoint.
- **E2E tests** (`tests/e2e`) start the production server (`npm run start`) or reuse a running one locally. They require a migrated and seeded database that matches `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` (defaults: `admin@tennisclub.local` / `ChangeMe123!`). Install Chromium once with `npx playwright install chromium`. The members and billing flows create timestamped records, so they can run repeatedly against the same database. The billing flow walks an admin through creating a plan and a 50% scholarship, assigning the membership and running billing, then has a front desk user record a partial cash payment, finance record the remainder and open the receipt, and the member sees the paid invoice, downloads the PDF and opens their statement. The scheduling flow creates a court and a capacity-1 group class, has two members enroll/waitlist/cancel/accept an expiring offer, books a court, proves double-booking and staff-block conflicts are rejected, and has the coach mark attendance. The online payments flow runs with `PAYMENT_GATEWAY=mock`: a member pays an invoice from the invoice detail, the simulated checkout emits a signed webhook and redirects to the result page, the invoice becomes paid with a receipt, and staff see the approved transaction and webhook event in `/payments/wompi`. The expenses/reports flow starts on the role-aware admin dashboard, records an expense with a PNG receipt, edits it, verifies the receipt download, checks the reports page totals and date filtering, downloads CSV (BOM + escaped vendor) and the summary PDF, and finally invites a new member whose dashboard shows the household cards instead of staff finance sections.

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
                         payments, expenses, reports, billing run, member portal, settings,
                         printable documents (print route group without the app shell),
                         facilities, programs, classes catalog, calendar, bookings
    api/                 /api/auth/[...all], /api/health, /api/storage/[...key], /api/documents/* (PDFs,
                         expense receipt redirects), /api/wompi/webhook, /api/wompi/mock-checkout, /api/v1/*
  components/            UI primitives, layout shell, forms, billing, expense, scheduling, print and brand components
  db/
    schema/              Drizzle tables (auth, organizations, RBAC, platform, members, memberships,
                         finance, wompi, scheduling, expenses, storage)
    migrations/          Generated SQL migrations (committed; 0002_memberships_billing, 0003_scheduling,
                         0004_wompi_online_payments, 0005_expenses_reports)
    seed.ts, migrate.ts  Idempotent seed and migration runner
  i18n/                  next-intl routing, navigation and request config
  lib/                   db, env, errors, api envelope helpers, money, dates, format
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
    invitations/         Invitation lifecycle, single-use tokens, acceptance, server actions
    users/               Staff directory and organization-scoped role management
    storage/             Storage adapter (local filesystem / S3-compatible) and attachments
    jobs/                Queue service, retry backoff, handler registry
    audit/               Audit-log service
    api/                 OpenAPI document
  proxy.ts               Locale routing (Next.js 16 proxy)
worker/index.ts          Background worker loop
messages/es-CO.json      All UI copy
tests/                   unit/, integration/, e2e/
docs/                    Product design and implementation plan
scripts/                 Seed, migrate and icon generation scripts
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
- `GET /api/v1/openapi.json` — OpenAPI 3.1 contract for the versioned API (includes plans, discounts, subscriptions, charges, invoices, online checkout, payments, statements, billing runs, facilities, programs, enrollments, waitlist, bookings, blocks, calendar, attendance, expenses, reports, exports and dashboard).

## Architecture highlights

- **Tenant-ready from day one:** every tenant-owned table carries `organization_id`. v1 seeds a single organization (`default-club`) and exposes no organization switcher, but all queries and RBAC checks are scoped by the resolved organization context.
- **RBAC:** permission keys and the six-role matrix live in `src/modules/auth/permissions.ts` and are enforced server-side (`requireOrgContext`, `requirePermission`) and by the database-backed role assignments.
- **Jobs:** `src/modules/jobs/service.ts` provides transactional enqueue, deduplicated jobs per organization, atomic claim with `FOR UPDATE SKIP LOCKED`, exponential backoff retries, stale-run recovery and a worker with graceful shutdown. Handlers register in `src/modules/jobs/handlers.ts`; `billing.run` and `subscription.status` reuse the same services as the staff UI, and `notification.invoice_issued` / `notification.payment_receipt` are outbox stubs pending the Phase 6 notification transport.
- **Online payments (Wompi):** `src/modules/finance/gateways/*` defines a `PaymentGateway` interface with three adapters: `WompiGateway` (Web Checkout URL signed with SHA-256 of `reference + amountInCents + currency + integritySecret`, event checksum `SHA-256(propertyValues + timestamp + eventsSecret)`, transaction lookup at `WOMPI_API_BASE/transactions/:id`), `MockGateway` (local simulated checkout for dev/E2E) and `DisabledGateway` (no keys → checkout hidden/disabled, manual payments still work). `src/modules/finance/wompi.ts` owns `startCheckout` (member-scoped, full balance only, unguessable reference per organization), `applyGatewayTransaction` (row-locked, idempotent: exact amount/currency/invoice match creates a confirmed `wompi` payment with receipt, allocation, notification job and audit; mismatches mark the transaction `approved` without payment for staff review), `processWompiWebhook` (verifies before recording; invalid signatures stored with `signatureValid=false` and rejected with 401), `reconcilePendingWompiTransactions` (`wompi.reconcile` job) and `resolveWompiMismatch` (finance/admin applies the received amount to the invoice and any excess as credit). The return page `/payments/result` never trusts query parameters: it reads our ledger, stores Wompi's transaction id when the member returns, and refreshes via the gateway if still pending.
- **Expenses, reports & dashboard:** `expenses` stores category (controlled enum), vendor, description, integer minor-unit amount, currency, `expense_date` (date), payment method, reference, notes, optional receipt `attachment_id` and creator; services enforce `expenses:view` / `expenses:manage`, check that attachment ids belong to the organization, and audit `expense.create` / `expense.update` (changed fields, before/after) / `expense.delete`. Receipts reuse `uploadAttachment` (allowed types, 5 MB max, local or S3 driver); the UI never exposes raw storage keys — `/api/documents/expenses/:id/receipt` authenticates and 302-redirects to a short-lived signed URL. Report queries are SQL aggregates scoped by `organization_id` and date range (calendar dates for invoices/expenses, UTC instants for payment timestamps using the organization timezone; `to_char` grouping by day/week/month; the timezone is rendered as an escaped literal so the payment-period expression is valid in `GROUP BY`). Summary and detailed reports are permission-split: `reports:view` gives every staff role the summary, while detailed reports and CSV/PDF exports additionally require `expenses:manage` or `invoices:manage` (finance/admin). CSV output uses CRLF rows, quotes fields containing commas/quotes/new lines/edge whitespace, and prefixes a UTF-8 BOM for Excel; the PDF summary is rendered server-side with `pdf-lib`. The dashboard service composes the caller's existing scoped services (`getCalendar`, waitlist offers, member scope, invoice/payment aggregates) so each role only receives what its permissions and data scope allow.
- **Scheduling & conflicts:** programs materialize sessions (weekly for group classes, daily for clinics/camps/events) with facility/coach occupancy rows. Every occupancy (program session, booking, staff block, enrolled member) lives in `resource_blocks` as a half-open `tstzrange`; a PostgreSQL GiST exclusion constraint (`organization_id =, resource_type =, resource_id =, time_range &&`, backed by `btree_gist`) is the final arbiter under concurrency, while pre-flight checks provide friendly 409 messages. Cancelling deletes the occupancy rows so slots can be rebooked. Capacity is enforced under a `FOR UPDATE` program lock; waitlist offers expire via the `waitlist.expire_offers` job and promote the next waiting entry. Horizon, capacity and late-cancellation rules can be overridden by staff with `bookings:override` and an audited reason; physical overlaps can never be overridden. Enrollment and booking charges use the Phase 2 `createChargeRecord` dedupe keys (`enrollment:<id>`, `booking:<id>`) and are swept into invoices by the next billing run.
- **Membership billing:** money stays in integer minor units (COP centavos); discount percentages are stored in basis points and applied sequentially on the running base. Invoices and receipts use per-organization sequences allocated atomically inside the transaction (`FAC-000001`, `REC-000001`). Billing runs are serialized per organization with an advisory lock, lock subscriptions `FOR UPDATE`, use deterministic charge dedupe keys (`membership:<subscriptionId>:<scheduledDate>`) and can be rerun safely. Payments allocate to the chosen invoice or oldest-open-first, keep overpayments as account credit and auto-apply credit to newly issued invoices; voids and invoice edits are audited.
- **Audit:** sensitive mutations write an append-only `audit_logs` row in the same transaction.
- **Future features** (multi-club tenancy UI, mobile apps, more languages, other sports, online store) are documented in `docs/DESIGN.md`; the schema, API, i18n, sport-keyed catalog and PWA foundations keep those doors open.

## CI

`.github/workflows/ci.yml` runs on pushes to `main` and pull requests with a PostgreSQL 17 service container: install, lint, format check, typecheck, unit tests, integration tests, production build, seed, Playwright Chromium install and E2E smoke tests. The Playwright report is uploaded on failure.

## Documentation

- [`docs/DESIGN.md`](docs/DESIGN.md) — product scope, roles, modules, data model, architecture, future features.
- [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md) — phased plan, tasks, acceptance criteria.
- [`AGENTS.md`](AGENTS.md) — commands, conventions and architecture rules for contributors and AI agents.
