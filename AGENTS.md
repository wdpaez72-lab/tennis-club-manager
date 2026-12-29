<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# Tennis Club Manager — contributor and agent guide

This file complements the Next.js blocks above with project-specific rules. Read `docs/DESIGN.md` (approved product/technical design) and `docs/IMPLEMENTATION_PLAN.md` (phase-by-phase tasks and acceptance criteria) before implementing features. Build one phase at a time: finish tasks, add tests, run every check, then commit and push.

## Stack and language

- Next.js 16 App Router + React 19 + TypeScript (strict) under `src/`; Tailwind CSS v4; shadcn/ui-style primitives in `src/components/ui` (hand-maintained, no generator); `lucide-react` icons.
- `next-intl` v4 with a single `es-CO` catalog (`messages/es-CO.json`), `localePrefix: 'as-needed'` (URLs are unprefixed: `/login`, `/dashboard`, `/settings`). Locale routing uses `src/proxy.ts` (Next 16 renamed Middleware to Proxy) and the plugin in `next.config.ts`.
- PostgreSQL + Drizzle ORM (`src/db/schema`, migrations in `src/db/migrations`), Better Auth (`src/modules/auth/auth.ts`), Zod validation, Vitest + Playwright, npm.
- UI copy, messages, validation feedback and API errors are in Spanish (Colombia). Code, comments and docs are in English. Money is Colombian pesos (COP, stored in integer minor units), timezone `America/Bogota`.

## Commands

| Command                    | When to use                                                             |
| -------------------------- | ----------------------------------------------------------------------- |
| `npm run dev`              | Local dev server (port 3000)                                            |
| `npm run worker:dev`       | Background worker in watch mode                                         |
| `npm run build` / `start`  | Production build / serve (required before `test:e2e`)                   |
| `npm run lint`             | ESLint                                                                  |
| `npm run format`           | Prettier write (`format:check` verifies)                                |
| `npm run typecheck`        | `tsc --noEmit`                                                          |
| `npm test`                 | Unit tests (`tests/unit`, no DB)                                        |
| `npm run test:integration` | Integration tests (real PostgreSQL via `TEST_DATABASE_URL`/`.env.test`) |
| `npm run test:e2e`         | Playwright smoke tests (desktop + 375px mobile)                         |
| `npm run db:generate`      | Generate a new migration after editing `src/db/schema`                  |
| `npm run db:migrate`       | Apply pending migrations                                                |
| `npm run db:seed`          | Idempotent seed (org, settings, roles, `tennis` sport, admin)           |

Before committing a change, run: `npm run lint && npm run format:check && npm run typecheck && npm test && npm run test:integration && npm run build`, plus `npm run test:e2e` when UI/auth/API behavior changed. CI runs exactly these checks with PostgreSQL 17.

## Architecture rules

- **Database and tenant isolation.** Every tenant-owned table has `organization_id` (currently: `organization_settings`, `sports`, `roles`, `user_roles`, `audit_logs`, `jobs`, `members`, `member_guardians`, `invitations`, `attachments`, `membership_plans`, `subscriptions`, `discounts`, `subscription_discounts`, `charges`, `invoices`, `invoice_lines`, `payments`, `payment_allocations`, `document_sequences`, `billing_runs`, `facilities`, `programs`, `program_sessions`, `enrollments`, `waitlist_entries`, `bookings`, `resource_blocks`, `staff_blocks`, `attendance_records`, `wompi_transactions`, `payment_webhook_events`); `users` and Better Auth tables are global identities. Resolve the tenant server-side (`requireOrgContext()` in Server Actions, `requirePageOrgContext()` in authenticated pages, `resolveOrgContextFromRequest(request)` in route handlers) and filter every query by `ctx.organizationId`. Never accept an organization ID from the client. v1 is single-organization and has no org switcher; keep the schema tenant-ready.
- **Members, guardians and invitations.** `src/modules/members/service.ts` is the only path to member data: it applies club-wide vs own scope (self + linked juniors), redacts `medicalNotes` without `members:view_medical` and internal `notes` for non-staff, and audits changes without copying restricted text. Better Auth user ids are opaque strings (never validate them as UUIDs); member, guardian-link, invitation and attachment ids are UUIDs. Invitation tokens are stored only as SHA-256 hashes, returned once on creation/resend, and checked for state (expired/used/revoked) before acceptance. Role changes go through `src/modules/users/service.ts` (`roles:assign`, last-admin guard, audit).
- **Memberships and billing.** Member-scoped billing services (`src/modules/memberships/*`, `src/modules/finance/*`) accept a `BillingActor` (a full `OrgContext` or the worker's system actor with `user.id = null`), enforce club-wide staff scope plus the specific permission (`plans:*`, `subscriptions:*`, `discounts:manage`, `charges:*`, `invoices:*`, `payments:*`) and otherwise fall back to own scope (self + linked juniors) with out-of-scope ids reported as 404. Discounts store percentages in basis points and fixed values in minor units and are applied sequentially (`calculateDiscountsMinor`). Billing runs are serialized per organization (advisory lock), idempotent via charge `dedupe_key` (`membership:<subscriptionId>:<scheduledDate>`), advance `next_invoice_date` and record a `billing_runs` row. Invoice/receipt numbers come from `document_sequences` allocated atomically inside the same transaction. Payments take a per-member advisory lock before allocating oldest-open-first (or to one invoice), keep overpayments as account credit and auto-apply credit to new invoices. Billable modules call the exported `createChargeRecord` with a deterministic dedupe key (Phase 3 enrollment/booking fees). Multi-role staff without `members:view_billing` do not see billing tabs/statements; `front_desk` holds `invoices:view` so they can open an invoice and record cash payments without manage/reconcile rights.
- **Scheduling & bookings.** `src/modules/scheduling/*` reuses the `BillingActor` shape (system worker actor has `user.id = null`). Program sessions are materialized on create/update (conflicting occurrences skipped); **every physical occupancy** (session facility/coach, enrolled member across sessions, booking facility/coach/member, staff block) is a row in `resource_blocks` with `time_range tstzrange` and must only be inserted/deleted through `src/modules/scheduling/resource-blocks.ts`. Migration `0003_scheduling` adds `btree_gist` and the exclusion constraint `resource_blocks_no_overlap` — never edit an applied migration; add future changes as new migrations. Physical conflicts (`23P01`, see `isExclusionViolation`) can never be overridden; only policy rules (horizon, capacity, late-cancellation flag) may be overridden by club-wide staff with `bookings:override` and an audited `overrideReason`. Enrollment capacity is checked under a `FOR UPDATE` lock on the program; waitlist ordering is `(position, createdAt)`; offers expire via `waitlist.expire_offers`. Booking/attendance permissions follow the existing matrix (`classes:manage`/`classes:manage_own` for attendance, `bookings:book_for_members` for staff bookings, `bookings:self` + own scope for members). Billable enrollments/bookings use `createChargeRecord` with deterministic dedupe keys so reruns stay idempotent.
- **Authorization.** `src/modules/auth/permissions.ts` is the single source of truth for the permission catalog and the six-role matrix (`admin`, `club_manager`, `front_desk`, `finance`, `coach`, `member`). Users may hold multiple roles; effective permissions are the union. Services call `requirePermission(ctx, key)`; API routes rely on the same services. UI hiding is cosmetic only. When changing the matrix, update `tests/unit/permissions.test.ts` and `docs/DESIGN.md` together.
- **Services and errors.** Put domain logic in `src/modules/<domain>/` service functions that accept `OrgContext` (or explicit `organizationId` + actor). Throw typed errors from `src/lib/errors.ts`; API route handlers use `withApiHandler`, `apiSuccess`, `apiError`, `parseJsonBody`, `parsePagination` and `buildPaginationMeta` so every response follows `{ data, meta? }` / `{ error: { code, message, details?, requestId } }`. Never expose stack traces or raw DB errors.
- **Auth.** Better Auth config lives in `src/modules/auth/auth.ts`; `bearer()` enables `Authorization: Bearer <session token>` for `/api/v1` (future native clients), `nextCookies()` must stay last in the plugin list. Session cookie is httpOnly (`tennis-club.session_token`; `__Secure-` prefix in production). Never log passwords, tokens or secrets. Auth actions rate-limit with `src/modules/auth/rate-limit.ts` (in-memory fixed window; documented single-instance limitation).
- **Money, dates and locale.** Store money as integer minor units and use `src/lib/money.ts` (`toMinorUnits`, `fromMinorUnits`, `formatMoney`, `applyPercentage`, `calculateDiscountMinor`, `calculateDiscountsMinor`, `parseMajorAmountToMinor`, `minorUnitsToInput`). Billing dates are organization-local calendar dates (`YYYY-MM-DD` strings) with helpers in `src/modules/memberships/schedule.ts` (month-end/leap-year clamping, annual cadence, grace days). PDFs use `pdf-lib` in `src/modules/finance/pdf.ts` and print pages live in the `[locale]/(print)` route group. Timestamps are `timestamptz` (UTC); all day boundaries, horizons and displays use the organization timezone via `src/lib/dates.ts` with `ctx.settings.timezone` and `ctx.settings.locale`.
- **Migrations and seed.** Edit Drizzle schema files, run `npm run db:generate`, review and commit the generated SQL under `src/db/migrations`; never edit an applied migration. Keep `src/db/seed.ts` idempotent (conflict-safe inserts, never overwrite existing admin passwords or edited club settings).
- **Audit trail.** Sensitive mutations (role changes, discounts, refunds/voids, invoice edits, booking overrides/blocks, settings changes) must call `logAudit(ctx, action, entity, diff, tx)` inside the same transaction as the mutation.
- **Background jobs.** Enqueue inside the domain transaction with `enqueueJob(tx, { organizationId, type, payload, dedupeKey })`. Dedupe keys are unique per organization and permanent while the row exists. Claim via `claimNextJob` (`FOR UPDATE SKIP LOCKED`), register handlers in `src/modules/jobs/handlers.ts`, and make handlers idempotent because jobs retry with exponential backoff (`failJob`, `recoverStaleJobs`). The worker is `worker/index.ts`; keep graceful shutdown intact.
- **UI.** Server Components by default; add `'use client'` only for interactivity (forms with `useActionState`, Radix wrappers, shell state). All visible text must come from `messages/es-CO.json` via `useTranslations`/`getTranslations` (server actions may return Spanish validation messages, which the catalog also exposes where shared). Components under `src/components/ui` are shadcn-style primitives; compose screens from them. Design mobile-first and verify at 375px (mobile top bar + drawer + bottom nav, desktop sidebar). Respect safe-area utilities (`pt-safe`, `pb-safe`, `bottom-safe`) and keep pages free of horizontal overflow.
- **API and mobile readiness.** `/api/v1` is the shared contract for web and future native apps; document every route in `src/modules/api/openapi.ts` (served at `/api/v1/openapi.json`). Additive changes stay in v1; breaking changes require `/api/v2`. Use `/api/v1/me` as the reference pattern.
- **i18n and future seams.** v1 ships only `es-CO`. To add a language, add `messages/<locale>.json` and list it in `src/i18n/routing.ts`. Scheduling/facilities/programs must remain sport-agnostic via `sport_key` (seeded `tennis` sport) rather than hard-coding tennis. Do not build v1 out-of-scope features, but preserve seams for the confirmed future features in `docs/DESIGN.md`: multi-club tenancy UI, mobile apps (PWA + native), more languages, other sports, online store.
- **Out of scope for v1:** payroll, DIAN e-invoicing, native apps, advanced PWA offline mode/service worker/push, multi-club UX, online store.

## Testing conventions

- Unit tests live in `tests/unit/*.test.ts` and must not touch the database.
- Integration tests live in `tests/integration/*.test.ts` with the shared helpers in `tests/integration/helpers.ts`: `resetAndSeed()` truncates all tables and runs the real seed; call `closeDb()` in `afterAll`. `tests/integration/global-setup.ts` applies migrations to the test database. Tests run sequentially against `TEST_DATABASE_URL` (never point it at the dev database).
- E2E tests live in `tests/e2e/*.spec.ts`, run against the production build via `playwright.config.ts` on `desktop-chromium` and `mobile-375` projects. Credentials come from `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` (defaults match `.env`: `admin@tennisclub.local` / `ChangeMe123!`).
- Add or update tests for every behavior change. When a bug is fixed, add the regression test first where practical.

## Environment and secrets

- Copy `.env.example` to `.env` and `.env.test.example` to `.env.test`. `.env*` is gitignored except the examples — never commit real secrets, tokens or production credentials.
- Required server env: `DATABASE_URL`, `BETTER_AUTH_SECRET` (≥ 32 chars), `BETTER_AUTH_URL`. Optional: `DATABASE_SSL`, `DEFAULT_ORGANIZATION_SLUG`, `SEED_ORGANIZATION_NAME`, `SEED_ADMIN_NAME`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `WORKER_POLL_MS`, `TEST_DATABASE_URL`, `STORAGE_DRIVER` (`local` default or `s3`), `STORAGE_LOCAL_DIR` (default `.storage`), and for `s3`: `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`. Online payments: `APP_URL` (falls back to `BETTER_AUTH_URL`), `PAYMENT_GATEWAY` (`wompi` or `mock`; unset auto-detects Wompi from keys or stays disabled), `WOMPI_PUBLIC_KEY`, `WOMPI_INTEGRITY_SECRET`, `WOMPI_EVENTS_SECRET`, `WOMPI_API_BASE` (default production; use `https://sandbox.wompi.co/v1` for sandbox), `WOMPI_CHECKOUT_URL`, `WOMPI_RECONCILE_AGE_MINUTES`. Playwright starts the server with `PAYMENT_GATEWAY=mock` unless overridden. Parsing lives in `src/lib/env.ts` (lazy so `next build` works without runtime secrets).
- Local development uses the Docker container `tennis-pg` (PostgreSQL 17 on port 5433, databases `tennis_club` and `tennis_club_test`).
