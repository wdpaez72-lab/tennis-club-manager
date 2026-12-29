# Tennis Club Manager — Implementation Plan

**Status:** Phases 0–7 implemented (latest: Phase 7 — Hardening & launch, 2026-12-29). Repository deliverables are complete and verified locally/CI; operator-owned production provisioning (hosting account, managed PostgreSQL/S3, DNS/TLS, real Wompi/email/WhatsApp/SMS credentials, first production seed and UAT sign-off) is tracked in `docs/RUNBOOK.md`, `docs/SECURITY.md` and `docs/UAT_CHECKLIST.md`.
**Date:** 2026-12-28
**Companion design:** [`docs/DESIGN.md`](./DESIGN.md)

This plan turns `DESIGN.md` into vertical, shippable phases. Every phase leaves the app in a working, deployable state and ends with passing checks, updated docs, and a commit/push.

## 0. How we will work

- **One phase at a time**, in order: Phase 0 → 7. Each phase is split into small tasks that end with lint/typecheck/tests passing and a commit.
- **Definition of Done (DoD) for every task/phase:**
  - `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:integration` (when DB/services change), and `npm run build` pass.
  - Relevant integration/E2E tests are added and passing.
  - Tenant scoping (`organization_id`) and RBAC are enforced server-side and covered by tests.
  - New UI copy uses `next-intl` message keys (no hard-coded Spanish strings).
  - Migrations are committed; `.env.example` updated for any new variable; docs updated if behavior changes.
  - Manual smoke test on desktop and a phone-width viewport.
- **Git:** commit at phase end (and after risky sub-tasks). Use `phase/<n>-<slug>` branches when a phase spans multiple sessions; merge to `main` only when the phase DoD is met. Never commit secrets.
- **No scope creep:** anything not listed in the current phase goes into the backlog section at the end.
- **Incremental docs:** update `AGENTS.md` (created in Phase 0) with commands/conventions so future sessions follow the same rules.

## 1. Cross-cutting conventions

### 1.1 Commands (scripts in `package.json`)

| Script | Purpose |
|---|---|
| `npm run dev` | Next.js dev server |
| `npm run worker:dev` | Background worker (separate terminal) |
| `npm run build` / `npm start` | Production build / run web app |
| `npm run lint`, `npm run format`, `npm run typecheck` | Quality gates |
| `npm test` | Vitest unit tests (fast, no DB) |
| `npm run test:integration` | Vitest integration tests against PostgreSQL |
| `npm run test:e2e` | Playwright E2E against a test database |
| `npm run db:generate`, `npm run db:migrate`, `npm run db:seed`, `npm run db:studio` | Drizzle migrations and seed |

### 1.2 Folder and code conventions

- Feature code lives in `src/modules/<module>/` with:
  - `schema.ts` — Drizzle tables for the module
  - `service.ts` (or `services/*.ts`) — org-aware business logic; accepts `orgId`/context; no UI imports
  - `validation.ts` — Zod schemas + inferred types (also used for API DTOs)
  - `permissions.ts` — module permission keys and role mapping additions
  - `components/` — module UI (server + client components)
  - `__tests__/` — unit and integration tests
- `src/app/` contains routes only; pages/actions are thin wrappers over module services. No DB calls directly in components.
- Shared utilities (`money`, `dates`, `errors`, `result`, `pagination`) in `src/lib/`; shared UI in `src/components/`.
- Raw SQL allowed only for constraints/indexes Drizzle cannot express (e.g., exclusion constraints), kept beside the schema and covered by integration tests.
- Naming: database `snake_case`; TypeScript `camelCase`; files `kebab-case`; Drizzle table exports plural.

### 1.3 Tenant, money, time, and permissions rules

- **Tenant:** every tenant-owned table has `organization_id uuid NOT NULL REFERENCES organizations(id)`. All services take an org-scoped context; every query filters by `organization_id`. Unique indexes on human-readable numbers/names include `organization_id`. Publish a test helper that proves cross-org reads/writes fail.
- **Org context:** v1 resolves the single seeded organization via `DEFAULT_ORGANIZATION_SLUG` (env) or the seeded default; abstraction `requireOrgContext()` is async and can later resolve from a session-selected org without changing callers.
- **Money:** integer minor units (`*_cents`, COP centavos); helper functions in `src/lib/money.ts`; never use floats; server computes totals.
- **Time:** store `timestamptz` in UTC; business logic uses organization timezone (`America/Bogota` default); `tstzrange` for scheduling; date-only values stored as `date`.
- **RBAC:** fixed permission keys (e.g., `members:read`, `invoices:create`, `payments:record`, `calendar:override`) mapped to roles in `src/modules/auth/permissions.ts`; `requirePermission(ctx, key)` enforced in actions and API route handlers. Member self-scope (`own` + linked juniors) is enforced in services.
- **IDs:** UUID v4 via PostgreSQL `gen_random_uuid()`; all tables get `created_at timestamptz default now()`, `updated_at timestamptz default now()` (trigger or app-managed).
- **Soft states:** use explicit status/archive fields rather than hard deletes for master data (members, plans, programs, facilities). `resource_blocks` rows are deleted/released on cancellation to free the slot.

### 1.4 API conventions (`/api/v1` and Better Auth)

- **Auth:** Better Auth handles email/password, sessions, invites/resets under `/api/auth/*`. Browser uses httpOnly cookies; bearer/token support is configured/reserved for future native clients. All other domain endpoints live under `/api/v1/*`.
- **JSON shape:** success `{ "data": ... }` (+ `"meta"` for pagination); errors `{ "error": { "code": "...", "message": "...", "fieldErrors"?: {...} } }` with proper HTTP status codes. User-facing messages come from the i18n catalog / error code map (Spanish default).
- **Validation:** shared Zod schemas; route handlers validate params/query/body, call org-aware services, map domain errors to HTTP codes. Never trust client-sent amounts, roles, or `organization_id`.
- **IDs/org:** org ID always derived from the authenticated org context, never from request body.
- **Pagination:** cursor-based `?limit=&cursor=` helper for list endpoints.
- **Docs/contract:** OpenAPI 3 document generated from Zod schemas and served at `/api/v1/openapi.json` (protected in production or documented-only per environment); the contract is the source for the future mobile client.
- **Versioning:** additive changes stay in `/api/v1`; breaking changes go to `/api/v2`.

### 1.5 Internationalization (i18n)

- `next-intl` with locale segment `src/app/[locale]/...`; `localePrefix: 'as-needed'` (default `es-CO` unprefixed; future locales prefixed).
- `messages/es-CO.json` is the only v1 catalog; no hard-coded UI copy.
- Organization settings hold `default_locale`, `currency`, `timezone`; `users.locale` optional override.
- Formatting helpers (`formatMoney`, `formatDate`, `formatDateTime`, `formatTime`) read org locale/timezone. Dates computed with `date-fns` + `date-fns-tz`.
- Locale-aware content columns where staff write text (announcements, template overrides) carry a `locale` column; notification templates are keyed by `event + channel + locale`.

### 1.6 Testing strategy

- **Unit (Vitest):** pure logic — money/discounts, date/time rules, scheduling rule functions, waitlist ordering, permission checks, template rendering, gateway signature helpers.
- **Integration (Vitest + real PostgreSQL):** Drizzle services, transactions, constraints (overlap exclusion, unique constraints, foreign keys), billing runs, webhook idempotency, tenant isolation.
- **E2E (Playwright):** critical user journeys per phase in Spanish, at desktop viewport; Phase 7 adds a mobile viewport pass.
- **CI (GitHub Actions):** Postgres service container; `npm ci` → lint → typecheck → unit → integration → build; Playwright smoke suite on PR/main (may run mocked/optional until Phase 7).
- Test data factories with `organization_id` helpers; each integration test runs in a transaction rollback or dedicated schema.

## 2. Phase overview

| Phase | Outcome | Key foundations | Rough size |
|---|---|---|---|
| 0 | Foundation | App shell, DB, tenant context, auth/RBAC, i18n, API conventions, PWA basics, CI, worker/jobs skeleton | M |
| 1 | Members & accounts | Staff-created members, invites, guardians/juniors, staff accounts, member portal shell | M |
| 2 | Memberships & manual billing | Plans, subscriptions, charges/invoices, discounts, cash/transfer payments, receipts | L |
| 3 | Classes, calendar & bookings | Facilities, programs, sessions, enrollments, private lessons, court bookings, rules, waitlist, calendar UI, attendance | XL |
| 4 | Online payments | Wompi checkout, webhook, reconciliation, receipt flow | M |
| 5 | Expenses & reports | Expenses, financial reports, dashboard, exports | M |
| 6 | Notifications | In-app + email, announcements, reminders/jobs, WhatsApp + SMS adapters, delivery logs | L |
| 7 | Hardening & launch | E2E, accessibility, security review, backups/observability, production deployment | M |

**External prerequisites (confirm before the phase that needs them):**
- Phase 0: cloud hosting provider + managed PostgreSQL/storage (selection can start in Phase 0 and finish before Phase 7).
- Phase 4: Wompi sandbox/production merchant credentials.
- Phase 6: transactional email sender/domain (e.g., Resend/SES), WhatsApp Business account + approved templates, SMS sender credentials.
- Phase 7: production domain and club branding/logo.

---

## 3. Phase 0 — Foundation

**Goal:** a deployable skeleton where an admin can log in, the app renders in Spanish on desktop/mobile, the database and tenant foundation exist, and CI protects every change.

### Tasks

- **0.1 Repository baseline**
  - Add `AGENTS.md` (commands, conventions, architecture rules), `.editorconfig`, `.gitignore`, `.env.example`, `README.md` quickstart.
  - Configure ESLint, Prettier, TypeScript strict (`tsconfig.json`).
- **0.2 Scaffold**
  - Next.js (current stable, App Router) + React + TypeScript under `src/`; Tailwind CSS + shadcn/ui; lucide icons; `next-intl`; `zod`, `react-hook-form`, `@hookform/resolvers`; `date-fns`, `date-fns-tz`.
  - Drizzle ORM + `drizzle-kit` + `pg`; `better-auth` + Drizzle adapter; Vitest; Playwright.
- **0.3 Database & tenant-ready schema**
  - `drizzle.config.ts`, `src/lib/db.ts` pool/client, migration runner script.
  - Migration 0001: `organizations`, `organization_settings`, `sports` (seed `tennis`), `roles`, `user_roles` (org-scoped), Better Auth tables extended with `users.locale`, `audit_logs`, `jobs`.
  - `src/db/seed.ts`: idempotent seed for default org, settings (name, `es-CO`, COP, `America/Bogota`, default booking/cancellation/horizon/grace values), roles, admin account from env or printed one-time credentials, `tennis` sport, sample facility placeholder not required yet.
- **0.4 Auth, org context & RBAC**
  - Better Auth config (`src/modules/auth/auth.ts`, route handler `/api/auth/[...all]`), login/logout, session helpers.
  - `src/modules/organizations/context.ts`: `getDefaultOrganization()`, `requireOrgContext()`, `requirePermission(ctx, key)`.
  - `src/modules/auth/permissions.ts`: permission keys + role map for all six roles from DESIGN §3; seed roles accordingly.
  - `src/modules/audit/service.ts`: `logAudit(ctx, action, entity, diff?)`.
  - Basic rate limiting helper for auth endpoints (in-memory/DB-backed per deployment; documented).
- **0.5 Job queue & worker skeleton**
  - `src/modules/jobs/service.ts`: enqueue in transaction, claim with `FOR UPDATE SKIP LOCKED`, complete/fail/retry with backoff, dedupe key.
  - `worker/index.ts` + `npm run worker:dev`: polling loop, graceful shutdown, handler registry.
- **0.6 i18n & app shell**
  - `src/i18n/*`, `messages/es-CO.json`, locale layout `src/app/[locale]/layout.tsx`; root redirect to default locale.
  - Responsive shell: desktop sidebar/topbar + mobile drawer/bottom navigation; shadcn primitives; login page, placeholder dashboard, Spanish copy via keys.
  - PWA basics: `public/manifest.webmanifest`, icons, `metadata` theme color/viewport, safe-area CSS, app name from settings.
  - Basic settings page (org name, logo placeholder/upload not yet, locale/currency/timezone display) — edit later phases as needed.
- **0.7 API conventions**
  - `src/lib/api.ts`: JSON envelope, error mapper, pagination helpers; `/api/health`; `/api/v1/openapi.json` skeleton; `/api/v1/me` returning current user + roles + org summary.
- **0.8 CI & tests**
  - Vitest configs for unit + integration; Playwright config; GitHub Actions workflow (Postgres service).
  - Tests: permissions matrix, org context scoping, money/date helpers, job claim/retry; E2E smoke: login + Spanish shell at 375px.

### Files (primary)

`package.json`, `next.config.*`, `tsconfig.json`, `drizzle.config.ts`, `.env.example`, `.github/workflows/ci.yml`, `AGENTS.md`, `README.md`, `src/app/[locale]/**`, `src/app/api/**`, `src/lib/{db,api,money,dates,errors,format}.ts`, `src/modules/{auth,organizations,jobs,audit}/**`, `src/db/{seed.ts,migrations/**}`, `src/i18n/**`, `messages/es-CO.json`, `public/manifest.webmanifest`, `worker/index.ts`, `tests/**`.

### Acceptance criteria

- Fresh clone → `npm ci` → migrate/seed → `npm run dev` works; admin can log in; dashboard and login render in Spanish and are usable at 375px width; PWA manifest/icons present.
- `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:integration`, `npm run build` pass locally and in CI.
- Tests prove permissions for all six roles, org-scoping enforcement, job idempotency/retry, and `/api/health` + `/api/v1/me` behavior.
- No hard-coded UI text in components (verified in review); no secrets committed.

---

## 4. Phase 1 — Members & accounts

**Goal:** staff can register adults and juniors, link guardians, invite members and staff, assign roles, and members can log in to see their own and their juniors' profiles.

### Tasks

- **1.1 Schema**
  - `members`: org, optional `user_id` (unique per org), names, birth date, document type/number, email, phone, address, emergency contact, medical notes (restricted), photo attachment, status (`active`, `inactive`), joined_at, notes, timestamps.
  - `member_guardians`: org, `member_id` (junior), `guardian_user_id`, relationship, timestamps; unique `(member_id, guardian_user_id)`.
  - `invitations`: org, email, intended role/member_id, token hash, expires_at, accepted_at, invited_by; plus staff invites.
  - `attachments` + storage adapter: S3-compatible client with local filesystem adapter for dev/tests; signed URL helpers.
  - Migration 0002.
- **1.2 Services**
  - Members: create/update/list/get/archive; validation (age vs junior/adult, guardian rules); medical notes visibility restricted.
  - Guardians: link/unlink guardian user to junior; list accessible members for user; access checks (`canAccessMember(ctx, memberId)`).
  - Invitations: create (member vs staff), revoke, resend, accept (Better Auth user creation/password set, link `members.user_id` or `user_roles`), expiry.
  - Staff/roles: invite staff user, assign/remove roles (org-scoped), protect last administrator, audit log on role changes.
  - Notification hook: invitation email/link via notifications outbox (minimal `invitation` template; full notifications in Phase 6); staff UI can copy invite link as fallback.
- **1.3 API (`/api/v1`)**
  - `GET /me` (extend with accessible members), `/members` (list/search/filter/create), `/members/:id` (get/update), `/members/:id/guardians`, `/invitations` (create/list/revoke), `/invitations/accept`, `/users` + role assignment (admin). Member endpoints enforce own/junior scope.
- **1.4 UI**
  - Staff: members list with search/filter/status, create/edit forms (responsive), member detail with tabs (profile, guardians/juniors, billing placeholder, bookings placeholder), invitation flow + copyable link, staff & roles admin page.
  - Member portal: invitations accepted at `/[locale]/invite/[token]` (set password), profile page, "My family" section showing linked juniors.
  - Layout nav adapts by role; account menu, logout.
- **1.5 Tests**
  - Integration: member CRUD + org isolation; guardian access matrix (guardian cannot see unrelated members; can manage linked junior); invite accept lifecycle (expired/revoked/reused token rejected); role assignment authorization + last-admin guard; profile update audit log.
  - E2E: staff creates adult + junior, links guardian, invites guardian, accepts invite, sees junior in portal.

### Acceptance criteria

- Staff can create a member, link a guardian, send/copy an invite, and the invited guardian can set a password and see the junior's profile.
- Another member or another org cannot access those records (integration tests prove it).
- All new UI copy is in `messages/es-CO.json`; screens usable on phone widths.

---

## 5. Phase 2 — Memberships & manual billing

**Goal:** staff can manage membership plans, assign subscriptions, generate invoices (nightly or manual runs), apply discounts/scholarships, and record cash/bank-transfer payments with receipts; members view invoices and balances.

### Tasks

- **2.1 Schema (migration 0003)**
  - `membership_plans`: org, name, description, price_cents, currency (COP), billing_period (`monthly`, `annual`), joining_fee_cents, grace_period_days, active/archived.
  - `subscriptions`: org, member_id, plan_id, start_date, end_date?, billing_day, status (`pending`, `active`, `grace`, `suspended`, `cancelled`, `expired`), next_invoice_date, timestamps.
  - `discounts`: org, name, type (`percentage`, `fixed`), value, reason, active; `subscription_discounts` link + scope; optional promo/scholarship indicator.
  - `charges`: org, member_id, type (`membership`, `class_tuition`, `private_lesson`, `facility_fee`, `one_off`, `registration`), description, amount_cents, discount_cents, due_date, source_type/source_id, status (`open`, `invoiced`, `cancelled`), dedupe_key unique per org.
  - `invoices`: org, member_id, number (unique per org), issue_date, due_date, status (`draft`, `issued`, `partially_paid`, `paid`, `overdue`, `void`), subtotal_cents, discount_cents, total_cents, balance_cents, timestamps.
  - `invoice_lines`: invoice_id, charge_id?, description, quantity, unit_amount_cents, discount_cents, line_total_cents, source_type/source_id.
  - `payments`: org, member_id, invoice_id?, method (`cash`, `bank_transfer`, `wompi`), status (`pending`, `confirmed`, `failed`, `void`), amount_cents, currency, reference, receipt_number, received_by, confirmed_by, paid_at, notes, gateway_transaction_id (nullable until Phase 4), timestamps.
  - `payment_allocations`: payment_id, invoice_id, amount_cents.
  - `document_sequences`: org, prefix/type, next_number (allocate inside transaction with `FOR UPDATE`).
- **2.2 Money, discounts, and billing services**
  - `src/lib/money.ts`: integer-cent arithmetic, COP formatting, percentage/fixed discount calculators with rounding rules.
  - Plans/subscriptions/discounts services (CRUD, archive, status transitions, validation).
  - Charges service: `createCharge` (idempotent via dedupe key), cancel charge.
  - Invoice service: build invoice from open charges for a member; allocate sequential invoice number per org; recalc totals/balance; void rules.
  - Billing run: nightly/manual job `billing.run` generates invoice for subscriptions due by `next_invoice_date` (respecting `billing_day`, monthly/annual cadence, join date, prorating rule = none in v1 unless added later), applies subscription discounts, advances `next_invoice_date`; idempotent; job log/result record for staff review.
  - Subscription status job: mark grace/suspended based on overdue invoices + settings; never auto-delete data.
  - Payments service: record cash, record pending bank transfer + confirm/cancel, allocate payment (oldest open invoices first or chosen invoice), partial payment, overpayment to account credit, receipt numbering, void with audit (refund out of scope—correction/credit note notes only).
  - Receipt/statement rendering: HTML printable route + PDF via server-side library; invoice/statement templates in Spanish; totals in COP.
- **2.3 API (`/api/v1`)**
  - `/membership-plans`, `/subscriptions`, `/discounts`, `/invoices` (list/get/create from charges/issue/void), `/members/:id/statement`, `/payments` (record/confirm/void), `/invoices/:id/payments`; member-scoped filtering for `member` role.
- **2.4 Jobs & hooks**
  - Register `billing.run` and `subscription.status` job handlers in worker; staff UI triggers manual "Run billing now" with preview/result.
  - Export service function `createCharge` for Phase 3 enrollment/booking fees.
- **2.5 UI**
  - Staff: plans list/edit; member "Membership" tab assign/edit subscription, apply discount; invoices list with status filters; invoice detail (lines, payments, record payment modal, confirm transfer); payment list/confirm queue; manual charge form on member; billing run page.
  - Member portal: membership card, invoices list/detail, balance, payment history, printable/PDF receipt; "Pay online" button placeholder/disabled until Phase 4 (or shows instructions).
  - Notification stubs: queue invoice issued/receipt events through the outbox hooks built in Phase 1 (templates finalized Phase 6).
- **2.6 Tests**
  - Unit: discount math/rounding, money formatting, invoice balance calculations, partial/overpayment credit allocation, billing schedule date math (month-end, annual, grace).
  - Integration: invoice number concurrency (two transactions get distinct sequential numbers), billing run idempotency (rerun doesn't duplicate charges/invoices), duplicate dedupe_key rejected, cancel/void rules, org isolation, permissions (finance/admin vs front desk vs member).
  - E2E: admin creates plan + discount → assigns subscription → runs billing → invoice appears → front desk records cash partial payment → balance updates → finance records remainder → receipt generated; member sees paid invoice.

### Acceptance criteria

- End-to-end staff billing flow works for monthly and annual plans, including a full scholarship (zero-balance invoice line still recorded).
- Rerunning billing is safe; partial payments and overpayments allocate correctly; receipts are numbered per organization.
- Members can only see/pay their own (and linked juniors') invoices; tests prove isolation.

---

## 6. Phase 3 — Classes, calendar & bookings

**Goal:** staff configure courts/facilities, group classes, private lessons, clinics/camps/events, and court booking rules; members self-enroll/book; waitlists, cancellation windows, booking horizon, conflict prevention, staff overrides, and attendance work.

> Suggested sub-milestones: **3A** facilities, programs, sessions, staff calendar, private lessons & court bookings; **3B** member self-service, rules (horizon/cancellation), waitlist & jobs; **3C** staff blocks/overrides, attendance, coach views, mobile agenda polish.

### Tasks

- **3.1 Schema (migration 0004)**
  - `facilities`: org, name, sport_key (FK `sports.key`), facility_type (court/field/track/etc.), surface?, indoor boolean?, hourly_fee_cents (for reservations), active, notes.
  - `programs`: org, kind (`group_class`, `clinic`, `camp`, `event`, `private_lesson`, `facility_reservation`), sport_key, name, description, coach_user_id?, facility_id?, capacity?, price_cents, billing_cadence (`one_time`, `monthly`, `term`, `package`), start_date/end_date, recurrence rule (weekday/time for group_class), booking_horizon_days?, cancellation_window_hours?, waitlist_enabled, waitlist_offer_expiry_hours?, active, timestamps.
  - `program_sessions`: org, program_id, starts_at, ends_at, facility_id?, coach_user_id?, capacity override?, status (`scheduled`, `cancelled`, `completed`), timestamps.
  - `enrollments`: org, program_id, member_id, enrolled_by, status (`active`, `waitlisted` handled separately, `cancelled`, `completed`), billing_cadence snapshot, price snapshot, start/end, auto_renew? (v1 monthly semantics via billing), timestamps; unique active enrollment per member+program (where not cancelled).
  - `waitlist_entries`: org, program_id, member_id, position/created_at, status (`waiting`, `offered`, `accepted`, `expired`, `cancelled`), offer_expires_at, timestamps.
  - `bookings`: org, kind (`private_lesson`, `facility_reservation`), member_id, coach_user_id?, facility_id, starts_at, ends_at, status (`scheduled`, `cancelled`, `completed`, `no_show`), price_cents snapshot, charge_id?, created_by, cancellation metadata (`cancelled_at`, `cancelled_by`, `late` boolean, reason), timestamps.
  - `resource_blocks`: org, resource_type (`facility`, `coach`, `member`), resource_id uuid, time_range `tstzrange`, source_type (`program_session`, `booking`, `staff_block`), source_id uuid, created_at; GiST exclusion constraint `(organization_id, resource_type, resource_id, time_range WITH &&)` using `btree_gist`; only active occupancy rows exist (released/deleted on cancellation).
  - `staff_blocks`: org, created_by, reason, resource_type/resource_id or facility/coach refs, starts_at/ends_at, timestamps; creates matching `resource_blocks` atomically.
  - `attendance_records`: org, program_session_id, member_id, status (`present`, `absent`, `late`), marked_by, timestamps; unique (session, member).
- **3.2 Scheduling domain services**
  - Org settings additions: `slot_minutes` (default 60), default `booking_horizon_days` (14), `cancellation_window_hours` (24), `waitlist_offer_expiry_hours` (24).
  - Facilities service (CRUD/archive) and program service (create/update/publish/archive; snapshot price/terms for enrollees).
  - Session generator: materialize group class sessions from recurrence within start/end dates (skip conflicts, rollback batch if any session conflicts, or report conflict list for correction); individual session reschedule/cancel; regenerate rules.
  - Enrollment service (transaction): validate program active, member eligible, horizon, member time conflicts, capacity via program/session row lock; create enrollment + resource_blocks for member across sessions; create initial charge via finance `createCharge` if price > 0; queue confirmation notification.
  - Waitlist service: join when full; cancellation frees blocks and creates offer to first `waiting` entry with expiry; accept offer converts to enrollment atomically (recheck conflicts), expire moves to next; member can leave waitlist; staff can remove/promote with audit.
  - Booking service: private lesson & facility reservation create/cancel; validate horizon, staff/member conflict, facility conflict; insert `resource_blocks` (facility, coach, member) atomically → DB exclusion constraint is final arbiter; price snapshot + charge via finance if > 0; cancellation late flag per window (no auto-charge; staff can add manual charge); staff can override **policy rules** (horizon, cancellation window, capacity) with an audit-logged reason, while physical resource overlaps remain blocked by the exclusion constraint (staff must move/replace a conflicting booking instead).
  - Staff blocks service: create/cancel blocks for facility/coach (maintenance/holidays), prevents new bookings via exclusion constraint.
  - Attendance service: coaches/managers mark roster attendance per session.
  - Calendar query service: list sessions/bookings/blocks in date range filtered by facility/coach/program/member; returns timezone-aware events; member view only accessible members.
- **3.3 Jobs**
  - `waitlist.expire_offers` (runs every few minutes): expire offers and promote next; queue notifications.
  - Session generation triggered on program save; daily `sessions.generate` optional for rolling horizons if programs are long-running.
- **3.4 API (`/api/v1`)**
  - `/facilities`, `/programs`, `/programs/:id/sessions`, `/programs/:id/enrollments`, `/programs/:id/waitlist` (+ `POST /waitlist-entries/:id/accept`), `/bookings` (list/create/cancel), `/staff-blocks`, `/calendar?from=&to=&facilityId=&coachId=&memberId=`, `/sessions/:id/attendance`.
  - All endpoints validate member scope and permissions; calendar returns only allowed scope.
- **3.5 UI**
  - Staff: calendar day/week view (resource columns for facilities or coaches; filter chips; color by kind; click event detail; create booking/block modal; conflict warnings); facilities admin; programs list/create/edit (recurrence builder, pricing, rules); program detail with sessions, roster, waitlist, attendance; bookings list/search; overrides with audit reason.
  - Member: class catalog (filters by kind/sport/age group), program detail with sessions and availability, enroll/join waitlist, my bookings/my schedule, book private lesson or court (date/time picker respecting horizon/slots), cancel with late-cancellation warning, waitlist offer banner with countdown; phone-friendly calendar list view.
  - Coach: my sessions, roster, mark attendance.
- **3.6 Tests**
  - Unit: recurrence/session generation incl. date boundaries; horizon/cancellation-window checks; waitlist ordering; slot overlap helpers.
  - Integration (real Postgres): exclusion constraint blocks overlapping facility/coach/member blocks; concurrent booking race (two parallel requests → exactly one succeeds); concurrent enrollment capacity; waitlist promotion on cancel and expiry; staff block blocks bookings; cancellation releases blocks so slot can be rebooked; enrollment generates correct charge; cross-org isolation.
  - E2E: staff creates courts/class; member sees catalog, enrolls; class fills, second member joins waitlist; first cancels → offer → accept; member books court; conflict prevented; staff blocks holiday; coach marks attendance; phone-width smoke.

### Acceptance criteria

- All four offering types work end-to-end (group classes, private lessons, clinics/camps/events, court reservations).
- Conflict prevention holds under concurrent requests (proven by integration tests); members cannot double-book themselves; staff can block time; waitlist offers expire and promote automatically.
- Pricing/charges from enrollments/bookings appear in Phase 2 invoices; members can view/pay later via Phase 4.
- Calendar is usable on desktop and phone (agenda/list fallback).

---

## 7. Phase 4 — Online payments (Wompi)

**Goal:** members can pay an invoice online through Wompi (cards/PSE), webhooks update payment status safely, staff can reconcile, and receipts are issued automatically.

### Tasks

- **4.1 Schema (migration 0005)**
  - `wompi_transactions`: org, invoice_id, reference (unique per org, unguessable), amount_cents, currency, status (`created`, `pending`, `approved`, `declined`, `voided`, `error`), wompi_transaction_id?, checkout_url?, status_message?, payload jsonb?, timestamps.
  - `payment_webhook_events`: provider, event_id unique, received_at, processed_at, payload jsonb, signature_valid boolean, processing_result.
  - `payments` gets `gateway`, `gateway_transaction_id`, `checkout_reference` fields (or linked via `wompi_transactions`).
- **4.2 Payment gateway abstraction**
  - `src/modules/finance/payments/gateway.ts`: interface `createCheckout`, `verifyWebhook`, `fetchTransaction`, `parseEvent`.
  - `wompi-gateway.ts`: Wompi Web Checkout URL with integrity signature (SHA-256 of reference + amount in cents + currency + integrity secret); verify event checksum per Wompi docs; fetch transaction by ID; map statuses. **At implementation time, confirm exact parameters/signature algorithm against current official Wompi documentation and sandbox.**
  - Config from env (`WOMPI_PUBLIC_KEY`, `WOMPI_INTEGRITY_SECRET`, `WOMPI_EVENTS_SECRET`, `WOMPI_API_BASE`, `APP_URL`); mock gateway for dev/CI tests.
- **4.3 Checkout & webhook services**
  - `startCheckout(ctx, invoiceId)`: member-scoped; invoice must be issued/partially paid/unpaid and have balance > 0; compute amount = current invoice balance; create `wompi_transaction` with reference; call gateway; return checkout URL; store pending transaction. Full-balance payment in v1 (partial online is out of scope; staff can record partial manual payments).
  - Webhook route `/api/wompi/webhook` (outside `/api/v1`): read raw body, verify signature/checksum, record `payment_webhook_events` idempotently, process status change inside transaction: if approved and amount/currency/reference match expected balance/transaction, confirm payment, allocate to invoice, set invoice status, generate receipt, queue receipt notification, audit log. On mismatch, mark event for review, do not apply payment.
  - Return/redirect page `/[locale]/payments/result?reference=...`: shows current status by looking up transaction, triggers reconciliation call to gateway if still pending, no trust in query params.
  - Reconciliation job `wompi.reconcile`: poll gateway for transactions pending/created older than N minutes; apply same idempotent transition function.
  - Staff UI: transactions list, resolve mismatches, retry reconciliation; audit log.
- **4.4 UI**
  - Member invoice detail: "Pay online" button (disabled for zero balance/void), redirect to Wompi; return page; payment receipts; clear Spanish messaging for pending/declined/approved.
  - Staff: payments list includes Wompi status/reference; reconciliation page.
- **4.5 Tests**
  - Unit: checkout URL/signature test vectors from Wompi docs; webhook checksum verification; status mapping.
  - Integration: full mocked checkout → webhook approved → payment confirmed + invoice paid + receipt; webhook replay does not duplicate payment; amount mismatch/reference mismatch rejected; declined keeps invoice open; expired/cancelled transaction handled; concurrent webhooks idempotent; reconciliation catches missed webhook; org/member scope.
  - E2E (mock gateway): member pays invoice via mock Wompi checkout redirect → return page → approved webhook → invoice marked paid and receipt visible.

### Acceptance criteria

- A member can pay an unpaid invoice with Wompi sandbox credentials; webhook is signature-verified and idempotent; payment/audit/receipt records are correct.
- Duplicate or forged webhooks cannot mark an invoice paid; missed webhooks are reconciled; card data never touches our servers.
- Gateway config missing → checkout hidden/disabled with clear message; app still works with manual payments.

---

## 8. Phase 5 — Expenses, reports & dashboard

**Goal:** finance/admin manage expenses, view accurate financial reports, export CSV/PDF, and each role sees a useful dashboard.

### Tasks

- **5.1 Schema (migration 0006)**
  - `expenses`: org, category, vendor, description, amount_cents, currency, expense_date (date), payment_method (`cash`, `bank_transfer`, `card`, `other`), reference, notes, attachment_id?, created_by, timestamps.
  - Optional `expense_categories` if staff-editable categories are desired (v1 can use controlled enum/seed list).
- **5.2 Services**
  - Expenses CRUD with attachment upload/removal (reuse attachments/storage), audit log.
  - Report queries (SQL aggregates with org + date filters, indexes supporting invoice/payment dates):
    - Income by period, charge type, payment method; billed vs collected.
    - Outstanding receivables + aging buckets (current, 1–30, 31–60, 60+ days overdue).
    - Expenses by category/period; simple cash summary (collected − expenses).
    - Member balances/statement data reuse.
  - Exports: CSV (proper escaping/UTF-8 BOM for Excel) for invoices, payments, expenses, receivables; PDF for invoice/receipt/statement and summary reports (server-side).
  - Dashboard service: role-specific cards (today's sessions/bookings, overdue invoices total, payments recent, waitlist offers, new invites, etc.).
- **5.3 API (`/api/v1`)**
  - `/expenses` CRUD; `/reports/income`, `/reports/receivables`, `/reports/expenses`, `/reports/summary` (query params from/to, groupBy); `/dashboard` role-aware summary. Raw report data for mobile reuse.
- **5.4 UI**
  - Staff: expenses list/create/edit with receipt attachment; reports page with date range/grouping and export buttons; dashboard with role-specific cards and quick actions (invite member, record payment, create class, block court).
  - Member dashboard: upcoming sessions/bookings, next payment due, unpaid invoices, notifications placeholder.
- **5.5 Tests**
  - Integration: seeded scenario verifies each report total against hand-computed expected values; org isolation; permissions (finance/admin full, manager summary, front desk/coach restricted); CSV output assertions; expense audit.
  - E2E: record expense with attachment; report reflects it; export CSV downloads; dashboard cards visible per role.

### Acceptance criteria

- Reports match ledger data for mixed scenario (monthly/annual, discounts, partial payments, credit, Wompi, cash, transfers, expenses).
- Finance/admin can export reports; non-finance roles see only permitted data.
- Dashboard is role-aware and mobile-friendly.

---

## 9. Phase 6 — Notifications

**Goal:** in-app and email notifications work for all events; staff send announcements; waitlist/booking/payment jobs deliver reminders; WhatsApp and SMS adapters integrate with delivery logs and provider readiness.

### Tasks

- **9.1 Schema (migration 0007)**
  - `notifications`: org, user_id, type/key, category, title, body, data jsonb, read_at?, created_at, dedupe_key? unique per org/user.
  - `notification_deliveries`: org, notification_id?, channel (`in_app`, `email`, `whatsapp`, `sms`), recipient, template_key, locale, status (`queued`, `sent`, `failed`, `skipped`, `dead`), attempts, last_error, provider_message_id, scheduled_at, sent_at, timestamps.
  - `notification_preferences`: org, user_id, category, channel, enabled boolean, consent_source?, updated_at; unique (user, category, channel).
  - `announcements`: org, title, body, audience jsonb (all, roles, program_ids, member_ids), created_by, sent_at, status (`draft`, `sending`, `sent`).
- **9.2 Notification engine**
  - `src/modules/notifications/service.ts`: `notify(ctx, eventKey, recipients, data, options)` in a DB transaction → creates in-app notification rows + delivery rows + jobs (`notification.dispatch`) via outbox; dedupe key support; recipient resolution for roles/members/program cohorts.
  - Event catalogue + typed payloads in `events.ts`; Spanish (`es-CO`) templates in `templates/es-CO.ts` keyed by `eventKey + channel` with placeholder rendering/escaping; locale lookup falls back to org default.
  - Channel adapters (`email`, `whatsapp`, `sms`, `in_app`) with provider interfaces; provider selection via env (email: Resend or SES; WhatsApp: Meta Cloud API; SMS: configured provider such as Twilio/Colombian provider); missing credentials → delivery marked `skipped` with reason (no crash); permanent vs transient errors; exponential backoff/max attempts in `notification.dispatch`.
  - Preferences & consent: defaults; essential transactional categories always include in-app/email; members can toggle non-essential channels (announcements, reminders via SMS/WhatsApp); opt-out/consent recorded; sending checks consent.
  - Announcements service: create draft, resolve audience (roles/program/member selection), send → fan-out via notifications; audit log; staff can preview recipient count before sending.
  - Wire all event sources across modules: invite/reset, enrollment/booking confirmed/changed/cancelled, session reminders, waitlist offer/expiry/promotion, invoice issued, payment due soon, overdue, payment received/receipt, announcements. Replace placeholders/stubs from earlier phases with canonical events/templates.
- **9.3 Jobs**
  - `notification.dispatch`: claim queued deliveries, render, send, record status/retries.
  - `booking.reminder`: create reminder notifications (e.g., 24h before sessions/bookings; configurable default in settings).
  - `invoice.due_soon` / `invoice.overdue`: generate payment reminder/overdue notifications and mark invoices overdue.
  - Confirm existing `waitlist.expire_offers` and billing jobs register notification events; job dedupe avoids duplicate sends.
- **9.4 API (`/api/v1`)**
  - `/notifications` (list, unread count), `/notifications/:id/read`, `/notifications/read-all`; `/notification-preferences` GET/PUT; `/announcements` (staff create/list/send).
- **9.5 UI**
  - In-app notification center/bell with unread badge (polling/refresh), mark read/all read; notification preferences page in member/staff account.
  - Staff announcements composer (audience selector, preview recipient count, send confirmation, history); admin delivery log (filters by channel/status, retry failed where appropriate).
  - Email/WhatsApp/SMS notification content in Spanish; message links point to appropriate app pages.
- **9.6 Tests**
  - Unit: template rendering/escaping per event+channel+locale; preference/consent decisions; recipient resolution; backoff schedule; provider adapters with mocked HTTP.
  - Integration: domain action creates outbox rows transactionally (e.g., booking + notification + job atomically); worker dispatch success/failure/retry/skipped missing credentials; dedupe prevents duplicate reminders; announcement fan-out; member cannot read others' notifications; org isolation.
  - E2E: in-app notification appears after booking; announcement sent to member shows in inbox; preferences toggle persists; admin delivery log shows sent/skipped.

### Acceptance criteria

- Invites, booking updates, waitlist offers, payment reminders/receipts, and announcements produce correct Spanish notifications via configured channels; unconfigured providers are skipped cleanly and visibly.
- No duplicate deliveries on job rerun/webhook replay; retries work; all sends logged per organization.
- Members control non-essential preferences; essential transactional messages behave per DESIGN §4.5.

---

## 10. Phase 7 — Hardening & launch

**Goal:** production-ready deployment with verified backups, security review, accessibility/mobile polish, and a documented runbook.

> **Delivery status (2026-12-29):** repository-side tasks are complete — ADRs (`docs/adr/0001`–`0006`, hosting decision + alternatives), multi-target `Dockerfile` (`web`/`worker`/`migrate`, built and smoke-tested locally against PostgreSQL 17), `docker-compose.prod.yml`, GHCR image publishing workflow, `db:backup`/`db:restore` scripts with a successful local restore drill (checksum + row-count verification, recorded in `docs/RUNBOOK.md`), `ops:preflight`, CSRF guard + API/webhook rate limits + security headers (CSP/HSTS/others) + magic-byte upload checks + webhook body limits, structured logs/request IDs/error webhook, admin observability (`/settings/system`, `/api/v1/system/status`, `/api/health` latency), indexes migration `0007` and legacy-job cleanup `0008`, axe accessibility scans + tablet Playwright project, `docs/SECURITY.md`, `docs/RUNBOOK.md`, `docs/UAT_CHECKLIST.md`, updated README/AGENTS/DESIGN. **Operator-owned before go-live:** create the production URL and managed services, configure real secrets/providers, run the first production migrate + seed, execute the documented backup/restore drill on the managed database, and complete the UAT checklist with the club owner.

### Tasks

- **7.1 Deployment**
  - Choose cloud provider (PaaS + managed PostgreSQL + S3-compatible storage; compare cost, region latency for Colombia, backups, env/worker support). Document decision in `docs/adr/`.
  - Production Dockerfiles for `web` and `worker`; migrations release step; seed production admin/org/settings; custom domain + HTTPS; set env vars.
  - CI/CD: main deploy pipeline, preview/staging if provider supports; automated migration on deploy or documented step.
- **7.2 Security & reliability**
  - Authorization audit across all actions/API routes (esp. member self-scope, coach scope, org scoping); rate limiting on auth/API; secure headers; CSRF; webhook hardening; file upload checks; dependency audit; secret rotation/backup of keys.
  - Backups: managed Postgres backups + storage backup policy; test restore into staging; document RPO/RTO and recovery steps.
  - Observability: structured logs, request IDs, error reporting hook, `/api/health`, worker job monitoring, Wompi/email failure alerts or admin visibility.
- **7.3 QA & polish**
  - Full E2E regression on desktop + phone viewport (375px) + tablet; accessibility pass (keyboard nav, labels, contrast, focus, aria; axe/lighthouse checks), Spanish copy review across all screens/messages.
  - Performance sanity: calendar/month queries, member/invoice lists pagination; add missing DB indexes found from query review.
  - Playwright/CI stable (flake check), all suites green.
- **7.4 Documentation & handover**
  - `README.md`: architecture summary, setup, env vars, scripts, deployment, backup/restore, operator runbook (roles, billing run, payments, waitlist, announcements, Wompi reconciliation).
  - Update `DESIGN.md`/`IMPLEMENTATION_PLAN.md` statuses, `AGENTS.md`; record ADRs (hosting, email provider, auth, gateway details, versions).
  - UAT checklist with club owner covering core journeys.

### Acceptance criteria

- Production URL accessible; admin login works; full core journey verified on production/staging: invite member → subscription/invoice → cash/transfer/Wompi payment → enrollment/waitlist → court booking → reminders/receipt → expense/report.
- Backups configured and a restore drill succeeded; rollback/redeploy runbook exists.
- CI green; security and accessibility checklists complete; mobile viewport E2E passes.

---

## 11. First implementation session (after plan approval)

1. Create `AGENTS.md` and Phase 0 checklist; scaffold Next.js + tooling.
2. Commit early and push after each coherent task (scaffold, DB migration/seed, auth/RBAC/tenant, i18n/shell/PWA, CI).
3. Report progress and demo the running app at the end of Phase 0 before starting Phase 1.

## 12. Backlog / post-v1 (explicitly deferred)

- Multi-club activation UI and platform administration (schema is tenant-ready from Phase 0).
- PWA service worker/offline/push and native Expo/React Native app (API/token/PWA foundations from Phase 0).
- Additional languages beyond `es-CO`; content translations for staff-entered text.
- Sports beyond tennis; sport-specific rules/formats.
- Online store/commerce module (products, inventory, orders, shipping).
- DIAN electronic invoicing / tax breakdowns; payroll; coach payouts.
- Refunds/credit notes as formal documents; card-on-file recurring charges.
- CSV data import/migration from legacy systems.
- Tournament brackets/leagues, bar POS, gym access control.
- Automated database RLS policies (service-layer scoping first).
- SMS/WhatsApp template management UI, advanced message scheduling.
