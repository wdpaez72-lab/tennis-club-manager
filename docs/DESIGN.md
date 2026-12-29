# Tennis Club Manager — Product & Technical Design

**Status:** Approved (2026-12-28) · Implemented through Phase 7 — Hardening & launch (2026-12-29); production provisioning and provider credentials are operator follow-ups documented in [`docs/RUNBOOK.md`](./RUNBOOK.md)
**Date:** 2026-12-28
**Owner:** William Páez (`wdpaez72-lab`)

## 1. Overview

Tennis Club Manager is a responsive web application for running a single tennis club. It covers member administration, roles and permissions, membership plans and billing, tennis classes and court scheduling, finances, and notifications.

The first release targets a **small club in Colombia (under ~200 members, 1–3 courts)** with a **Spanish (`es-CO`) UI**, **Colombian pesos (COP)**, and the **America/Bogota** timezone.

The architecture is deliberately built with **extensibility seams** (see [§6.6](#66-extensibility--future-features)): UI copy and notification templates are localized from day one, scheduling uses sport-agnostic facilities/resources, and billing documents are decoupled from their source. Adding more languages, other sports, or an online store later is additive rather than a rewrite.

**Multi-club tenancy and mobile apps are explicitly planned future features** (see [§9](#9-future-roadmap-post-v1)). v1 ships a **mobile-responsive, single-club web experience** with PWA basics, but uses a tenant-ready data model (`organizations` + `organization_id` + org-scoped services), an API-first service layer with a versioned `/api/v1` JSON API, and mobile-capable auth so both multi-club and native/PWA mobile can be introduced without a rewrite.

### Goals

- Give the club one place to manage members, staff, classes, courts, and money.
- Let members self-serve: see and pay their balance, enroll in classes, join waitlists, and reserve courts.
- Reduce manual work through automatic billing schedules, reminders, receipts, and waitlist handling.
- Enforce booking and financial rules consistently (no double bookings, no unauthorized access).
- Work smoothly on phones and tablets as well as desktops, with the backend ready for a future mobile app.
- Be simple to operate and affordable to host for a small club.

### Success criteria for v1

- Staff can onboard a member, assign a membership plan, and generate a bill in a few minutes.
- Members can log in, view their own and their juniors' information, and pay online.
- Classes, private lessons, events, and court reservations share one conflict-free calendar.
- Every payment and charge is traceable to a member and appears in reports.
- Notifications are delivered through in-app, email, WhatsApp, and SMS channels with delivery logs.
- Members can complete their core tasks from a phone browser, and the member/staff API is exposed through the versioned API that future mobile clients will consume.

## 2. Brainstorming decisions

| Topic | Decision |
|---|---|
| Platform (v1) | Responsive, mobile-first web app with PWA basics (manifest, icons, theme, installable shell) |
| Mobile (confirmed future feature) | PWA enhancements + native iOS/Android app as a new client of the versioned `/api/v1` API |
| Tenancy | Single club |
| Accounts in v1 | Staff + members (adults); juniors managed by guardians |
| Language / locale | Spanish UI, COP, America/Bogota |
| Roles | Administrator, Club manager/Staff, Coach, Member, Finance/Treasurer, Front desk/Reception |
| Member structure | Adult members + junior members linked to parent/guardian accounts |
| Modules | Users & roles, memberships, classes & enrollments, calendar & court bookings, finances, notifications |
| Class/activity types | Group classes, private lessons, clinics/camps/events, open court reservations |
| Member self-service | Self-book courts and classes; staff can override or block time |
| Scheduling rules | Waitlist for full classes, cancellation window, conflict prevention, booking horizon |
| Charges | Recurring memberships, class tuition, private lessons & court fees, one-off charges, discounts & scholarships |
| Payment methods | Cash, bank transfer, online card/PSE via Wompi |
| Notification channels | In-app, email, WhatsApp, SMS |
| Notification events | Invites/password resets, class & booking updates, waitlist promotions, payment reminders & receipts, staff announcements |
| Account creation | Staff invite members; guardians get access to their juniors |
| Deployment | Cloud hosting |
| Club size | Small (under 200 members) |
| Confirmed future roadmap | Multi-club tenancy, mobile apps (PWA + native), additional UI languages, other sports, online store — see [§9](#9-future-roadmap-post-v1) |

## 3. Roles and permissions

A user can hold **multiple roles** (for example, a club manager who also plays tennis has `club_manager` + `member`).

| Capability | Admin | Club manager | Front desk | Finance | Coach | Member |
|---|---|---|---|---|---|---|
| Club settings & role assignment | Full | View | — | — | — | — |
| Users & invitations | Full | Manage members/staff invites | Invite members | — | — | — |
| Member profiles & guardians | Full | Manage | Manage | View billing info | View assigned students | Own + linked juniors |
| Membership plans & subscriptions | Full | Manage | Assign/view | Manage | — | View own |
| Classes & events | Full | Manage | Manage enrollments | — | Manage own sessions, attendance | View, enroll, join waitlist |
| Court calendar & bookings | Full | Manage, override, block | Book/cancel for members | — | View own schedule | Book/cancel own |
| Charges, invoices, discounts | Full | View | View invoices; record cash payments | Full | — | View/pay own |
| Online payment reconciliation | Full | — | — | Full | — | Pay own |
| Expenses & financial reports | Full | View summary | — | Full | — | — |
| Announcements | Full | Send | — | — | — | Receive |
| Notification preferences | Full | — | — | — | — | Own |

**Rules**

- Authorization is enforced **server-side** on every action and query. UI hiding is for usability only.
- A member's "own scope" includes themselves and any junior linked as their guardian.
- Sensitive actions (role changes, discounts, refunds/payment voids, invoice edits, blocks/overrides) are written to the audit log.
- Coaches can view only students enrolled in their sessions plus basic contact/emergency information.

## 4. Functional design

### 4.1 Users, authentication, and onboarding

- Email + password login with secure, httpOnly session cookies. Passwords hashed with the auth library's recommended algorithm (Argon2/scrypt).
- Staff create member profiles and send an invitation (email, optionally WhatsApp/SMS). The invite link lets the member set a password and activates their account.
- Password reset via single-use, expiring email link.
- Adult member = member profile linked to one user account.
- Junior member = member profile with no login in v1; one or more guardians (users) are linked and can manage the junior's bookings, enrollments, and payments.
- Staff accounts (admin, manager, front desk, finance, coach) can exist without a member profile; a user can optionally link both.
- Account states: invited, active, suspended, disabled.

### 4.2 Members and memberships

**Member profile:** first/last name, document ID (optional), birth date, contact email/phone, address (optional), emergency contact, medical notes (optional, restricted visibility), photo (optional), status (active/inactive), join date, guardian links for juniors, internal notes.

**Membership plans**

- Name, description, price in COP, billing period (`monthly`, `annual`), grace period days, optional joining fee.
- Plan can be active or archived (archived plans remain on historical subscriptions).

**Subscriptions**

- Links a member to a plan with start date, end date (optional), billing day, and status: `pending`, `active`, `grace`, `suspended`, `cancelled`, `expired`.
- Status changes can be manual (staff) or automatic (nightly job based on unpaid balance and grace period).
- Renewal generates charges on schedule; no automatic card charges.

**Discounts and scholarships**

- Discount types: percentage or fixed amount.
- Scope: membership plan, specific class/program, or one-off charge.
- Apply to a subscription/enrollment or an individual invoice line, with reason and authorizing user.
- A 100% scholarship produces a zero-balance invoice line and still records the benefit for reporting.

### 4.3 Classes, events, and scheduling

**Facilities and resources:** courts are stored as generic `facilities` records with a `sport_key` (seeded as `tennis` in v1), a facility type (court, field, track, rink, …), name, surface, indoor/outdoor, and active flag. Other schedulable resources are coaches (users with `coach` role) and members. In the v1 tennis UI, facilities are labelled "canchas/courts"; the model does not hard-code tennis.

**Programs**

- `group_class`: recurring weekly sessions (start/end date, weekday, start/end time, coach, facility, capacity). Enrollment is for the series; tuition cadence is monthly, per term, or one-time/package.
- `clinic` / `camp` / `event`: one or more sessions with capacity, price, and optional enrollment deadline.
- `private_lesson`: one-to-one booking with a coach and a facility for a chosen duration; price per lesson or package.
- `facility_reservation` (court reservation in v1): member books an available facility for a chosen slot; fee is configurable per facility/time band or may be included (COP 0).

**Scheduling rules (configurable in club settings, overridable per program)**

- **Booking horizon:** how many days ahead members can book/enroll (e.g., 14 days).
- **Cancellation window:** minimum notice before a session/booking (e.g., 24 hours). Cancellations inside the window are marked late; staff decide whether to charge/forfeit. Late-cancelled spots may be released to the waitlist.
- **Conflict prevention:** no two active bookings may overlap for the same facility, coach, or member. Enforced inside database transactions and backed by PostgreSQL exclusion constraints.
- **Capacity:** enrollments/registrations cannot exceed capacity; staff can override capacity with a warning.
- **Waitlist:** when a program is full, members join an ordered waitlist. When a spot opens, the first entry receives an offer with an expiry window (configurable, e.g., 24 hours). If not accepted, the offer moves to the next entry.
- **Staff controls:** front desk/managers can create, move, or cancel bookings for members; block court/coach time (maintenance, holidays, private use); and override conflicts with an audit-logged reason.
- **Recurring sessions:** materialized per occurrence so individual sessions can be rescheduled/cancelled without changing the series.

**Calendar views:** day and week views, filterable by court, coach, or activity type; member-facing "my schedule"; coach-facing "my sessions"; conflict warnings when creating bookings.

### 4.4 Finances

**Chart of accounts (lightweight)**

- **Charges** (money owed): generated from subscriptions, class tuition, private lessons/court fees, one-off charges, and registration fees. Each charge has a type, description, amount, due date, and optional discount.
- **Invoices:** generated in billing runs (or manually), grouping one member's due charges into a numbered invoice with issue/due dates and lines. Internal receipts/documents only. Invoice lines reference a generic `source_type`/`source_id` (subscription, enrollment, booking, manual charge), so future billable modules (e.g., store orders) can generate invoices without changing the finance core.
- **Payments:** recorded against invoices (or as account credit). Supports partial payments and overpayment credit.
  - `cash`: recorded by front desk/finance with receipt number and received-by user.
  - `bank_transfer`: recorded with reference and optional proof; status `pending` until confirmed by finance.
  - `wompi`: online checkout; status follows Wompi webhook/verification.
- **Payment gateway (Wompi):**
  - Member opens an unpaid invoice and starts checkout (Wompi Web Checkout, card/PSE).
  - Wompi redirects back and calls a signed webhook. Webhook signatures are verified; events are idempotent (unique Wompi event/transaction ID).
  - Payment is applied to the invoice only after approval; receipt notification is sent.
  - Reconciliation job polls Wompi for pending transactions older than a few minutes.
  - No card data is stored or processed by the app.
- **Expenses:** category, vendor, date, amount, payment method, notes, optional receipt attachment; managed by finance/admin.
- **Billing runs:** nightly job generates pending charges and issues invoices according to each subscription/enrollment's billing schedule. Staff can preview and retry failed runs.
- **Reports:** income by period/type/payment method, outstanding receivables and aging, collected vs billed, expenses by category, and simple cash summary. Export to CSV; printable/PDF receipts and statements.
- **Formatting/money:** amounts stored as integer minor units (COP centavos) in the database; displayed with `Intl.NumberFormat('es-CO', { currency: 'COP' })`. All calculations server-side.

### 4.5 Notifications

- **Channels:** in-app inbox, email, WhatsApp (Meta WhatsApp Business Cloud API), SMS (provider adapter).
- **Event catalogue:**
  - account invited, password reset, welcome
  - booking/enrollment confirmed, changed, cancelled, upcoming reminder
  - waitlist offer, offer expiring, promotion confirmed
  - invoice issued, payment due soon, payment overdue, payment received/receipt
  - staff announcement (to all, a role, a class/program, or selected members)
- **Templates:** per event + channel + locale (`es-CO`), with typed variables (member name, class, date/time, amount, link). Staff can edit announcement content; transactional templates are code-managed.
- **Preferences:** members can opt out of non-essential categories per channel (e.g., announcements via SMS), but essential transactional messages (receipts, booking confirmations, security emails) are always sent on at least in-app/email. Consent/opt-out is recorded for WhatsApp/SMS.
- **Delivery:** outbox pattern — domain actions create notification records inside the same DB transaction; a worker renders and sends via channel adapters with retry/backoff and logs status/provider message IDs/errors. In-app notifications are polled/refreshed in the UI with unread counts.
- **Provider readiness:** WhatsApp and SMS adapters ship complete but require provider credentials and (for WhatsApp) approved message templates; they can be enabled per channel in settings once ready. In-app and email work from day one.

### 4.6 Dashboard

Role-aware home showing relevant cards: today's sessions and bookings, unpaid/overdue invoices, new members/invites, waitlist offers, recent payments, and quick actions (invite member, record payment, create class, block court).

## 5. Data model (conceptual)

Core entities and key relationships (full schema will be defined in migrations during implementation). **Every tenant-owned table below includes a non-null `organization_id` FK to `organizations`**, even though v1 seeds and uses a single organization:

| Area | Entities |
|---|---|
| Tenancy & settings | `organizations` (one seeded row in v1), `organization_settings` (1:1 with organization: name, logo, contact, default locale, currency, timezone, enabled sports/terminology labels, booking/cancellation/horizon rules, grace period, notification channel toggles), `sports` (seeded with `tennis`) |
| Identity | `users` (global identity, including `locale` preference), `roles`, `user_roles` (organization-scoped), `invitations`, auth sessions/accounts (managed by Better Auth) |
| Members | `members`, `member_guardians`, `member_notes` |
| Memberships | `membership_plans`, `subscriptions`, `discounts`, `subscription_discounts` |
| Scheduling | `facilities` (tennis courts in v1), `programs` (`sport_key`), `program_sessions`, `enrollments`, `waitlist_entries`, `bookings` (private lessons & facility reservations), `resource_blocks` (unified occupancy intervals for facilities/coaches/members), `staff_blocks` |
| Finance | `charges`, `invoices`, `invoice_lines`, `payments`, `payment_allocations`, `refunds` (optional later), `expenses`, `wompi_transactions` |
| Notifications | `notifications`, `notification_deliveries`, `notification_preferences`, `announcements` |
| Platform | `audit_logs`, `jobs` (outbox/background jobs), `attachments` (S3 object keys) |

**Relationship highlights**

- `organizations` is the club/tenant. In v1 exactly one organization is seeded and the UI never exposes switching or creation; the same schema supports many organizations later.
- `users` are global identities. `user_roles` and `members` are scoped to an organization, so one person can later be a member of one club and a coach at another; `members.user_id` is optional and unique per organization.
- `member_guardians` links a guardian `user_id` to a junior `member_id` (and optionally an adult member acting as guardian), within the same organization.
- Every service/repository function receives an organization context resolved from the authenticated session (or the seeded default organization for public flows); no tenant-owned query runs without an `organization_id` filter. Human-readable unique values (invoice numbers, receipt numbers, facility names) are unique **per organization**. PostgreSQL row-level security can be layered on later as defense in depth.
- A subscription belongs to one member and one plan; an enrollment belongs to one member and one program.
- `resource_blocks` stores time ranges (`tstzrange`) per resource (`facility`, `coach`, `member`) with a source reference; PostgreSQL GiST exclusion constraints prevent overlaps. One calendar event may produce multiple resource blocks atomically.
- An invoice has many invoice lines; each line may reference a billable source (`source_type`, `source_id`). Payments are applied to invoices through payment allocations. Account credit is represented as unallocated payment balance.
- All money columns are integers in minor units; all timestamps are `timestamptz` in UTC, rendered in the organization's configured timezone (America/Bogota in v1). Display currency, locale, and timezone come from organization settings, never hard-coded constants.

## 6. Technical architecture

### 6.1 Stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript (strict) | One language end-to-end; chosen by user |
| Framework | Next.js (App Router) + React | Full-stack server rendering, server actions/route handlers, strong ecosystem, single deployable |
| UI | Tailwind CSS + shadcn/ui (Radix primitives), lucide icons | Accessible, mobile-first, fast to build a clean Spanish UI; responsive by default |
| Mobile / PWA | Mobile-first layouts, web app manifest, icons, theme color, viewport/safe-area handling, installable PWA baseline in v1 | Works in phone browsers from day one; PWA upgrades and native mobile become additive |
| Future mobile client | Expo / React Native (TypeScript) consuming the versioned `/api/v1` JSON API | Reuses the backend and API contract; added post-v1 without rewriting business logic |
| i18n | `next-intl` message catalogs with ICU placeholders (`messages/es-CO.json`) | Spanish v1; adding a language is a translation file + locale setting, not a code rewrite |
| Forms/validation | React Hook Form + Zod (shared schemas) | Consistent client/server validation |
| Database | PostgreSQL | Relational integrity, transactions, exclusion constraints |
| ORM/migrations | Drizzle ORM + drizzle-kit | Typed SQL-first schema; explicit migrations; good fit for exclusion constraints and reporting queries |
| Auth | Better Auth (email/password, sessions, admin/invite support) integrated with Drizzle | Own the data, supports invites/reset, avoids rolling auth crypto |
| Dates | `date-fns` + `date-fns-tz` with locale-aware formatting | Timezone/locale-safe calculations using the club timezone |
| Calendar | Custom day/week resource calendar built on Tailwind + date-fns | No paid resource-timeline license; tailored to facilities/coaches/members |
| PDF/CSV | Server-side PDF generation for receipts/statements; CSV exports | No external invoicing service required in v1 |
| File storage | S3-compatible object storage (e.g., Cloudflare R2 / AWS S3) | Receipts, proofs of transfer, member photos |
| Background jobs | DB-backed `jobs` table + separate worker process (`FOR UPDATE SKIP LOCKED`) | No extra infra; reliable retries; one codebase |
| Testing | Vitest (unit/integration), Playwright (E2E) | Critical booking and payment flows covered |
| Quality | ESLint + Prettier, TypeScript strict, GitHub Actions CI | Consistent, verifiable changes |
| Packaging | Docker images for `web` and `worker`; cloud PaaS + managed PostgreSQL | Portable cloud deployment |

### 6.2 Architecture style

A **modular monolith** in one Next.js codebase:

```text
src/
  app/                      # App Router pages, layouts, route handlers (webhooks/cron/health)
    (auth)/                 # login, invite acceptance, password reset
    (staff)/                # admin/manager/front desk/finance/coach views
    (member)/               # member portal (own + juniors)
    api/
      v1/                   # versioned JSON API for future mobile clients (same services as web)
      wompi/                # payment webhook
      health/               # health check
  modules/
    auth/                   # auth config, session helpers, org context resolution, RBAC policies
    organizations/          # organizations, organization settings, staff invites, tenant helpers
    members/                # profiles, guardians, invitations
    memberships/            # plans, subscriptions, discounts
    scheduling/             # facilities, programs, sessions, bookings, waitlist, rules
    finance/                # charges, invoices, payments, expenses, reports
    notifications/          # templates, outbox handlers, channel adapters
    settings/               # club-level config, sports/facilities catalog
    audit/
  lib/                      # db client, env config, money, dates, errors, result helpers
  components/               # shared UI (shadcn/ui wrappers, layout, forms)
  i18n/                     # locale config, next-intl helpers, formatting utilities
  messages/                 # es-CO.json (and future locale catalogs)
  db/
    schema/                 # Drizzle schema files per module
    migrations/
    seed.ts
public/                     # manifest.webmanifest, icons, PWA assets
worker/                     # background worker entrypoint (billing runs, reminders, waitlist expiry, delivery)
tests/                      # integration + e2e
docs/                       # DESIGN.md, IMPLEMENTATION_PLAN.md, ADRs
```

**Principles**

- Each module exposes a service layer with explicit, typed functions; server actions and route handlers are thin wrappers that authenticate, resolve organization context, authorize, validate, and call services.
- **API-first for client parity:** the same org-aware services are exposed through a versioned `/api/v1` JSON API with Zod-validated DTOs and an OpenAPI contract, so the future mobile app consumes the same backend as the web UI. Web pages use server actions calling the same services. API changes are additive within a version; breaking changes go to `/api/v2`.
- Every org-owned query and mutation is scoped by `organization_id`; cross-org access is denied and covered by isolation tests.
- Domain rules live in services/DB constraints, not in UI components.
- Every mutating service runs inside a DB transaction where multiple records must stay consistent (e.g., booking + resource blocks + notification outbox).
- User-friendly errors: typed domain errors mapped to clear Spanish messages; no stack traces shown to users.
- All UI copy is referenced through `next-intl` message keys — no hard-coded strings in components. v1 ships `messages/es-CO.json`; adding a locale means adding a catalog and enabling it in config. Database-backed content that staff write (plan names, announcements, templates) stores a locale tag and can gain a `translations` table later if staff want bilingual content.

### 6.3 Integrations and adapters

- **Payments:** `PaymentGateway` interface (`createCheckout`, `verifyWebhook`, `fetchTransaction`). Wompi implementation first. Handle idempotency, signature verification, and reconciliation.
- **Messaging:** `NotificationChannel` interface per channel (`email`, `whatsapp`, `sms`, `in_app`). Provider implementations configured via env/settings. Failed sends retry with exponential backoff; permanent failures surface in an admin delivery log.
- **Email:** transactional provider (e.g., Resend or Amazon SES) chosen during implementation based on account availability and cost; adapter avoids lock-in.
- **WhatsApp:** Meta WhatsApp Business Cloud API; message templates managed in Meta Business Manager; template names mapped to event keys.
- **SMS:** provider adapter (e.g., Twilio or a Colombian SMS provider) configured via env.
- **Storage:** S3-compatible client; signed URLs for uploads/downloads; file type/size validation.
- **Mobile push (future):** the notification outbox/channel abstraction reserves a `push` channel; a future Expo/FCM/APNs adapter plugs in without changing domain events. Device registration endpoints and a CORS allowlist for the mobile/web origins are added when the mobile client starts.

### 6.4 Job processing

The worker polls the `jobs` table and processes types:

- `billing.run` (nightly): generate charges/invoices for due subscriptions/enrollments; apply grace/suspension rules.
- `notification.dispatch`: render and send queued notifications with retries.
- `booking.reminder`: send upcoming session/booking reminders.
- `waitlist.expire_offers`: expire lapsed offers and offer to the next member.
- `wompi.reconcile`: verify pending online payments.
- `invoice.overdue`: mark overdue invoices and trigger reminders.

Jobs are idempotent (unique dedupe keys), retried with backoff, and observable (status, attempts, last error). The worker and web app share the same database and code.

### 6.5 Environment and configuration

- Environment variables validated at startup with Zod (`DATABASE_URL`, auth secret, base URL, Wompi keys, email/WhatsApp/SMS credentials, storage credentials).
- Secrets are never committed; `.env.example` documents required variables.
- Seed script creates the default organization, roles, a default admin (credentials printed once), default Spanish templates, the `tennis` sport, sample facilities (courts), and default organization settings for local development.

### 6.6 Extensibility & future features

These are **not built in v1**, but the design keeps seams so they can be added later without rewriting the core:

| Future feature | What we do now (cost is small) | What gets added later | Effort / caveats |
|---|---|---|---|
| **More UI languages** (e.g., English) | All UI copy in `next-intl` message catalogs; user + club locale preference; notification templates keyed by `event + channel + locale`; locale/timezone/currency from settings | Translation catalogs, locale switcher, enabling locales in config, translated notification templates; optional content-translation table for staff-entered content | Low–medium. Main work is translating copy and verifying layouts for longer text |
| **Other sports** (soccer, skating, running, etc.) | Facilities are generic (`facility` + `sport_key` + type) instead of a hard-coded `courts` table; programs carry `sport_key`; scheduling occupies generic resources; sport-specific UI labels come from message catalogs/terminology settings | Admin UI to manage sports/facilities, sport-specific labels/rules, coach-sport assignments, filters by sport; possibly sport-specific attributes (e.g., court surface, lane count) | Low–medium for another sport using time-slot resources; higher for sports needing very different formats (e.g., race timing, team leagues) which would be new modules |
| **Online store** (rackets, grips, apparel, etc.) | Invoices/lines reference generic billable sources; Wompi payment adapter; notification outbox; S3 storage; audit log; RBAC — all reusable | New `catalog`/`commerce` module: products, variants, prices, stock, cart, orders, order lines, shipping/pickup, order invoices, stock movements, store admin and member/public storefront; new permission keys | Medium–large. Additive module, but needs decisions on inventory, taxes, shipping, returns, and whether the store is members-only or public |
| **Multi-club tenancy — confirmed future feature** | **Tenant-ready schema and services from Phase 0:** `organizations` table with a seeded default club, non-null `organization_id` on every tenant-owned table (settings, members, memberships, scheduling, finance, notifications, audit), org-scoped role assignments, per-org uniqueness constraints, and org-aware service/repository signatures. v1 hides organization switching/creation behind a single-club UI | Organization signup/onboarding, org switcher, org-scoped invitations and admin UI, per-org branding/terminology/currencies, per-org payment and messaging credentials, platform-owner/super-admin role, PostgreSQL RLS, cross-tenant isolation test suite, optional per-org subscription billing | **Low incremental cost now; large and invasive retrofit later.** Shipping single-club UX first keeps v1 simple while preserving a direct path to multi-club |
| **Mobile app & PWA — confirmed future feature** | **Mobile-ready from Phase 0:** mobile-first responsive layouts verified on phone viewports; PWA manifest, icons, theme color, viewport/safe-area handling; business logic in org-aware services exposed through versioned `/api/v1` JSON endpoints with shared Zod DTOs + OpenAPI; cookie sessions for web plus bearer/session-token support reserved for native clients; notification channel abstraction ready for a `push` adapter | **PWA track:** service worker/offline caching for schedule/member pass, install prompt, push notifications. **Native track:** Expo/React Native app consuming `/api/v1` (member-first: login, bookings/classes, waitlist, invoices + Wompi checkout, push notifications, member QR/pass; staff workflows later), device registration, Expo/FCM/APNs push adapter, deep links, secure storage, store release and mobile QA | **Low–medium for v1 foundations; medium for PWA upgrades; medium–large for the native app.** Adding mobile after business logic is trapped in web-only server actions would be a rewrite — keeping service/API/token seams now avoids that |

**Rule of thumb:** keep v1 focused on the tennis club, but never hard-code the things that are cheap to parameterize now: organization/tenant ID, language, locale, timezone, currency, sport key, facility type, billable source, payment/notification providers, client surface (web/mobile), and API contracts.

## 7. Security, privacy, and operations

- **AuthN/AuthZ:** secure httpOnly/sameSite cookies and CSRF protections for web; bearer/session tokens with expiry and revocation for future native clients; rate limiting on login/invite/reset/API endpoints; server-side permission checks on every action, API route, and data query.
- **Input validation:** Zod schemas at the boundary; parameterized queries via Drizzle; file upload validation.
- **Webhooks:** verify Wompi signatures and timestamp/nonce; reject unknown or malformed events; idempotent processing.
- **Privacy:** minimize collected data; restrict medical notes and documents to appropriate roles; record consent for WhatsApp/SMS; support member data export/deletion requests consistent with Colombian data-protection practices (Ley 1581); audit log for sensitive access/changes.
- **Money handling:** integer minor units; all totals computed server-side; no client-trusted amounts; receipts numbered sequentially.
- **Observability:** structured server logs with request IDs, `/api/health`, worker job status page for admins, error reporting hook.
- **Backups:** managed PostgreSQL automatic backups; storage versioning/backups; documented restore procedure.
- **Testing:** unit tests for scheduling rules, money math, discount/charge generation, waitlist ordering; integration tests against real PostgreSQL for overlap constraints and billing runs; Playwright E2E for login/invite, enrollment + waitlist, court booking, cash payment, Wompi webhook (mocked), member isolation.
- **CI/CD:** GitHub Actions runs lint, typecheck, tests, and build on PRs; main deploys via platform pipeline (to be chosen during Phase 0).

## 8. Non-goals (v1)

- Multi-club tenancy in the v1 UX/behavior (franchise management, org switching, org signup) — **confirmed as a planned future feature**; tenant-ready schema/services are built from Phase 0 (see [§9](#9-future-roadmap-post-v1)).
- Native iOS/Android app in v1, and advanced PWA features (offline mode, push) — **mobile is a confirmed future roadmap feature**; v1 ships mobile-responsive web + PWA basics + mobile-ready API/auth foundations (see [§9](#9-future-roadmap-post-v1)).
- DIAN electronic invoicing, tax declarations, or payroll.
- Full accounting (general ledger, balance sheet) or bank feed integration.
- Bar/restaurant POS, online store/product catalog/inventory/shipping, tournament brackets/league management, or gym access control (store is an additive future module; see §6.6).
- Automated card-on-file recurring charges (members pay online per invoice; no stored cards).
- Coach payouts or commission calculations.
- Junior direct logins (guardians manage juniors in v1).
- Migration from an existing system (can be CSV-imported in a later phase if needed).
- Additional UI languages beyond Spanish and other sports' dedicated workflows in v1 (extensibility seams are built now — see §6.6 and §9).
- Native mobile app store deployment and offline-first native features in v1.

## 9. Future roadmap (post-v1)

The club owner has confirmed the following as **planned future capabilities** (not v1 scope). They guide architecture decisions now so they can be added without a rewrite:

1. **Multi-club tenancy (confirmed, first-class roadmap item)**
   - **Vision:** one deployment serves multiple clubs/organizations, each with isolated members, staff, plans, schedules, finances, notifications, branding, and settings. Users may belong to more than one organization with different roles; platform owners can manage organizations.
   - **v1 foundation (tenant-ready, single-club UX):** exactly one seeded organization; `organization_id` on every tenant-owned table; `organization_settings` per organization; org-scoped `user_roles`, invitations, unique constraints, and service/repository context; cross-org access denied in services; audit logs carry `organization_id`. The UI, seed data, and flows behave as a single club.
   - **Later work to activate multi-club:** organizations signup/onboarding and platform-owner admin; organization switcher and per-org session context; org-scoped member/staff invitations; per-org branding, terminology, locale/currency/timezone, and credentials for Wompi/email/WhatsApp/SMS; optional PostgreSQL row-level security as defense in depth; cross-tenant isolation tests; optional platform billing for clubs.
   - **Why now:** adding `organization_id` and org context later is a large, invasive data migration across every module; adding the columns/context now is cheap and invisible to single-club users.
2. **Mobile access — web browsers now, mobile apps later (confirmed, first-class roadmap item)**
   - **Vision:** the app works in any web browser on desktop and phone from v1. Later, the club can offer an **installable PWA** (home-screen app, offline-friendly schedule/member pass, push notifications) and a **native iOS/Android app** built with Expo/React Native: member-first (login, classes/bookings, waitlist, invoices + Wompi checkout, push notifications, member QR/pass), with staff workflows added afterwards if desired.
   - **v1 foundation (mobile-ready, web delivered):** mobile-first responsive UI verified on small viewports; PWA manifest, icons, theme color, viewport/safe-area setup; business logic in org-aware services; versioned `/api/v1` JSON API with shared Zod DTOs and an OpenAPI contract; cookie sessions for web plus bearer/session-token support reserved for native clients; notification channel abstraction ready for a `push` adapter.
   - **Later work to activate mobile:** PWA service worker/offline caching/install prompt/push; native Expo app as a separate project consuming `/api/v1`; device registration and push adapter (Expo/FCM/APNs); deep links, biometric/secure storage, mobile QA, app store release; API versioning/compatibility tests.
   - **Why now:** if business logic lives only in web server actions and auth is cookie-only, adding a native app later becomes a rewrite. Clean service boundaries, a versioned API, and token-capable auth keep mobile additive.
3. **More UI languages** — `next-intl` catalogs from day one; adding a locale is additive (see §6.6).
4. **Other sports** — sport-agnostic facilities/resources/programs from day one; new sports and facility types are additive (see §6.6).
5. **Online store** — new commerce module reusing invoices, Wompi adapter, notifications, storage, RBAC, audit (see §6.6).
6. **Other candidates** (not yet confirmed): tournament brackets, SMS/WhatsApp template management UI, CSV import from legacy systems.

## 10. Assumptions and open questions

These were not explicitly answered during brainstorming; reasonable defaults are assumed and can be changed before or during implementation:

1. **Club identity/branding:** club name, logo, and colors are placeholders until provided; settings support uploading a logo and editing club details.
2. **Taxes:** v1 records prices as final COP amounts without VAT breakdown; invoices/receipts are internal documents, not DIAN electronic invoices.
3. **Junior logins:** juniors do not log in during v1; parents/guardians manage them. An adult junior could be converted later.
4. **Late cancellations:** whether a late cancellation is charged is configurable. Proposed default: late cancellation does not automatically charge in v1; staff can add a manual charge if the club policy requires it. **Confirm before Phase 3.**
5. **Partial payments:** supported (invoice balance tracked), with account credit for overpayments.
6. **Court fees:** configurable per court/time band; may be COP 0 if included in membership.
7. **Expenses:** included as a simple module for finance/admin (no payroll).
8. **Hosting provider:** cloud PaaS + managed PostgreSQL provider to be selected in Phase 0; architecture stays portable via Docker.
9. **Provider accounts:** Wompi merchant account, email sender domain, WhatsApp Business account with approved templates, and SMS sender credentials are prerequisites for their integration phases; the app works without them until enabled.
10. **Calendar slot granularity:** configurable (e.g., 30/60-minute increments) with a default of 60 minutes.
11. **Mobile roadmap details:** v1 includes responsive mobile web and PWA basics; the native client technology (proposed Expo/React Native) and exactly which member/staff features ship first will be confirmed before mobile work starts.

## 11. High-level delivery phases

Detailed tasks, files, and acceptance criteria live in `docs/IMPLEMENTATION_PLAN.md`.

1. **Phase 0 — Foundation:** project scaffold, tooling, CI, database, tenant-ready organizations/`organization_id` foundation, i18n scaffolding, auth/org-context/RBAC foundation, versioned `/api/v1` conventions, mobile-first app shell + PWA baseline, settings.
2. **Phase 1 — Members & accounts:** staff-created members, invitations, guardians, staff/coach accounts, member portal shell.
3. **Phase 2 — Memberships & manual billing:** plans, subscriptions, charges/invoices, discounts, cash/cash-transfer payments, receipts.
4. **Phase 3 — Classes, calendar & bookings:** facilities (courts), programs, sessions, enrollments, private lessons, court reservations, rules, waitlist, staff overrides, calendar UI.
5. **Phase 4 — Online payments:** Wompi checkout, webhook processing, reconciliation, receipts.
6. **Phase 5 — Expenses & reports:** expenses module, financial reports, dashboard, CSV/PDF exports.
7. **Phase 6 — Notifications:** in-app + email, announcement composer, reminder/billing/waitlist jobs, then WhatsApp and SMS adapters with delivery logs.
8. **Phase 7 — Hardening & launch:** E2E coverage, accessibility/responsive polish, security review, backups/observability, production deployment and seed/admin runbook.
