# Tennis Club Manager — Product & Technical Design

**Status:** Draft for review
**Date:** 2026-12-28
**Owner:** William Páez (`wdpaez72-lab`)

## 1. Overview

Tennis Club Manager is a responsive web application for running a single tennis club. It covers member administration, roles and permissions, membership plans and billing, tennis classes and court scheduling, finances, and notifications.

The first release targets a **small club in Colombia (under ~200 members, 1–3 courts)** with a **Spanish (`es-CO`) UI**, **Colombian pesos (COP)**, and the **America/Bogota** timezone.

### Goals

- Give the club one place to manage members, staff, classes, courts, and money.
- Let members self-serve: see and pay their balance, enroll in classes, join waitlists, and reserve courts.
- Reduce manual work through automatic billing schedules, reminders, receipts, and waitlist handling.
- Enforce booking and financial rules consistently (no double bookings, no unauthorized access).
- Be simple to operate and affordable to host for a small club.

### Success criteria for v1

- Staff can onboard a member, assign a membership plan, and generate a bill in a few minutes.
- Members can log in, view their own and their juniors' information, and pay online.
- Classes, private lessons, events, and court reservations share one conflict-free calendar.
- Every payment and charge is traceable to a member and appears in reports.
- Notifications are delivered through in-app, email, WhatsApp, and SMS channels with delivery logs.

## 2. Brainstorming decisions

| Topic | Decision |
|---|---|
| Platform | Responsive web app (PWA-ready later) |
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
| Charges, invoices, discounts | Full | View | Record cash payments | Full | — | View/pay own |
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

**Resources:** courts (configurable, with surface/indoor notes), coaches (users with `coach` role), and members.

**Programs**

- `group_class`: recurring weekly sessions (start/end date, weekday, start/end time, coach, court, capacity). Enrollment is for the series; tuition cadence is monthly, per term, or one-time/package.
- `clinic` / `camp` / `event`: one or more sessions with capacity, price, and optional enrollment deadline.
- `private_lesson`: one-to-one booking with a coach and a court for a chosen duration; price per lesson or package.
- `court_reservation`: member books an available court for a chosen slot; fee is configurable per court/time band or may be included (COP 0).

**Scheduling rules (configurable in club settings, overridable per program)**

- **Booking horizon:** how many days ahead members can book/enroll (e.g., 14 days).
- **Cancellation window:** minimum notice before a session/booking (e.g., 24 hours). Cancellations inside the window are marked late; staff decide whether to charge/forfeit. Late-cancelled spots may be released to the waitlist.
- **Conflict prevention:** no two active bookings may overlap for the same court, coach, or member. Enforced inside database transactions and backed by PostgreSQL exclusion constraints.
- **Capacity:** enrollments/registrations cannot exceed capacity; staff can override capacity with a warning.
- **Waitlist:** when a program is full, members join an ordered waitlist. When a spot opens, the first entry receives an offer with an expiry window (configurable, e.g., 24 hours). If not accepted, the offer moves to the next entry.
- **Staff controls:** front desk/managers can create, move, or cancel bookings for members; block court/coach time (maintenance, holidays, private use); and override conflicts with an audit-logged reason.
- **Recurring sessions:** materialized per occurrence so individual sessions can be rescheduled/cancelled without changing the series.

**Calendar views:** day and week views, filterable by court, coach, or activity type; member-facing "my schedule"; coach-facing "my sessions"; conflict warnings when creating bookings.

### 4.4 Finances

**Chart of accounts (lightweight)**

- **Charges** (money owed): generated from subscriptions, class tuition, private lessons/court fees, one-off charges, and registration fees. Each charge has a type, description, amount, due date, and optional discount.
- **Invoices:** generated in billing runs (or manually), grouping one member's due charges into a numbered invoice with issue/due dates and lines. Internal receipts/documents only.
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

Core entities and key relationships (full schema will be defined in migrations during implementation):

| Area | Entities |
|---|---|
| Identity | `users`, `roles`, `user_roles`, `invitations`, auth sessions/accounts (managed by Better Auth) |
| Members | `members`, `member_guardians`, `member_notes` |
| Settings | `club_settings` (single row: name, logo, contact, currency, timezone, booking/cancellation/horizon settings, grace period, notification channel toggles) |
| Memberships | `membership_plans`, `subscriptions`, `discounts`, `subscription_discounts` |
| Scheduling | `courts`, `programs`, `program_sessions`, `enrollments`, `waitlist_entries`, `bookings` (private lessons & court reservations), `resource_blocks` (unified occupancy intervals for courts/coaches/members), `staff_blocks` |
| Finance | `charges`, `invoices`, `invoice_lines`, `payments`, `payment_allocations`, `refunds` (optional later), `expenses`, `wompi_transactions` |
| Notifications | `notifications`, `notification_deliveries`, `notification_preferences`, `announcements` |
| Platform | `audit_logs`, `jobs` (outbox/background jobs), `attachments` (S3 object keys) |

**Relationship highlights**

- `users` 1—N `user_roles`; `members.user_id` is optional and unique.
- `member_guardians` links a guardian `user_id` to a junior `member_id` (and optionally an adult member acting as guardian).
- A subscription belongs to one member and one plan; an enrollment belongs to one member and one program.
- `resource_blocks` stores time ranges (`tstzrange`) per resource (`court`, `coach`, `member`) with a source reference; PostgreSQL GiST exclusion constraints prevent overlaps. One calendar event may produce multiple resource blocks atomically.
- An invoice has many invoice lines; payments are applied to invoices through payment allocations. Account credit is represented as unallocated payment balance.
- All money columns are integers in minor units; all timestamps are `timestamptz` in UTC, rendered in `America/Bogota`.

## 6. Technical architecture

### 6.1 Stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript (strict) | One language end-to-end; chosen by user |
| Framework | Next.js (App Router) + React | Full-stack server rendering, server actions/route handlers, strong ecosystem, single deployable |
| UI | Tailwind CSS + shadcn/ui (Radix primitives), lucide icons | Accessible, fast to build a clean Spanish UI; responsive by default |
| Forms/validation | React Hook Form + Zod (shared schemas) | Consistent client/server validation |
| Database | PostgreSQL | Relational integrity, transactions, exclusion constraints |
| ORM/migrations | Drizzle ORM + drizzle-kit | Typed SQL-first schema; explicit migrations; good fit for exclusion constraints and reporting queries |
| Auth | Better Auth (email/password, sessions, admin/invite support) integrated with Drizzle | Own the data, supports invites/reset, avoids rolling auth crypto |
| Dates | `date-fns` + `date-fns-tz` | Timezone-safe calculations for America/Bogota |
| Calendar | Custom day/week resource calendar built on Tailwind + date-fns | No paid resource-timeline license; tailored to courts/coaches/members |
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
    api/                    # /api/wompi/webhook, /api/health, /api/jobs/tick (if needed)
  modules/
    auth/                   # auth config, session helpers, RBAC policies
    members/                # profiles, guardians, invitations
    memberships/            # plans, subscriptions, discounts
    scheduling/             # courts, programs, sessions, bookings, waitlist, rules
    finance/                # charges, invoices, payments, expenses, reports
    notifications/          # templates, outbox handlers, channel adapters
    settings/               # club settings
    audit/
  lib/                      # db client, env config, money, dates, errors, result helpers
  components/               # shared UI (shadcn/ui wrappers, layout, forms)
  db/
    schema/                 # Drizzle schema files per module
    migrations/
    seed.ts
worker/                     # background worker entrypoint (billing runs, reminders, waitlist expiry, delivery)
tests/                      # integration + e2e
docs/                       # DESIGN.md, IMPLEMENTATION_PLAN.md, ADRs
```

**Principles**

- Each module exposes a service layer with explicit, typed functions; server actions/route handlers are thin wrappers that authenticate, authorize, validate, and call services.
- Domain rules live in services/DB constraints, not in UI components.
- Every mutating service runs inside a DB transaction where multiple records must stay consistent (e.g., booking + resource blocks + notification outbox).
- User-friendly errors: typed domain errors mapped to clear Spanish messages; no stack traces shown to users.
- All UI strings are in Spanish (`es-CO`) through a central copy approach so Spanish/English can be added later.

### 6.3 Integrations and adapters

- **Payments:** `PaymentGateway` interface (`createCheckout`, `verifyWebhook`, `fetchTransaction`). Wompi implementation first. Handle idempotency, signature verification, and reconciliation.
- **Messaging:** `NotificationChannel` interface per channel (`email`, `whatsapp`, `sms`, `in_app`). Provider implementations configured via env/settings. Failed sends retry with exponential backoff; permanent failures surface in an admin delivery log.
- **Email:** transactional provider (e.g., Resend or Amazon SES) chosen during implementation based on account availability and cost; adapter avoids lock-in.
- **WhatsApp:** Meta WhatsApp Business Cloud API; message templates managed in Meta Business Manager; template names mapped to event keys.
- **SMS:** provider adapter (e.g., Twilio or a Colombian SMS provider) configured via env.
- **Storage:** S3-compatible client; signed URLs for uploads/downloads; file type/size validation.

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
- Seed script creates roles, a default admin (credentials printed once), default Spanish templates, sample courts, and default club settings for local development.

## 7. Security, privacy, and operations

- **AuthN/AuthZ:** secure httpOnly/sameSite cookies, CSRF protections from framework/server actions, rate limiting on login/invite/reset endpoints, server-side permission checks on every action and data query.
- **Input validation:** Zod schemas at the boundary; parameterized queries via Drizzle; file upload validation.
- **Webhooks:** verify Wompi signatures and timestamp/nonce; reject unknown or malformed events; idempotent processing.
- **Privacy:** minimize collected data; restrict medical notes and documents to appropriate roles; record consent for WhatsApp/SMS; support member data export/deletion requests consistent with Colombian data-protection practices (Ley 1581); audit log for sensitive access/changes.
- **Money handling:** integer minor units; all totals computed server-side; no client-trusted amounts; receipts numbered sequentially.
- **Observability:** structured server logs with request IDs, `/api/health`, worker job status page for admins, error reporting hook.
- **Backups:** managed PostgreSQL automatic backups; storage versioning/backups; documented restore procedure.
- **Testing:** unit tests for scheduling rules, money math, discount/charge generation, waitlist ordering; integration tests against real PostgreSQL for overlap constraints and billing runs; Playwright E2E for login/invite, enrollment + waitlist, court booking, cash payment, Wompi webhook (mocked), member isolation.
- **CI/CD:** GitHub Actions runs lint, typecheck, tests, and build on PRs; main deploys via platform pipeline (to be chosen during Phase 0).

## 8. Non-goals (v1)

- Multi-club tenancy / franchise management.
- Native iOS/Android apps.
- DIAN electronic invoicing, tax declarations, or payroll.
- Full accounting (general ledger, balance sheet) or bank feed integration.
- POS/bar/shop inventory, tournament brackets/league management, or gym access control.
- Automated card-on-file recurring charges (members pay online per invoice; no stored cards).
- Coach payouts or commission calculations.
- Junior direct logins (guardians manage juniors in v1).
- Migration from an existing system (can be CSV-imported in a later phase if needed).
- Multi-language UI beyond Spanish (architecture allows adding later).

## 9. Assumptions and open questions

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

## 10. High-level delivery phases

Detailed tasks, files, and acceptance criteria live in `docs/IMPLEMENTATION_PLAN.md`.

1. **Phase 0 — Foundation:** project scaffold, tooling, CI, database, auth/RBAC foundation, app shell, settings.
2. **Phase 1 — Members & accounts:** staff-created members, invitations, guardians, staff/coach accounts, member portal shell.
3. **Phase 2 — Memberships & manual billing:** plans, subscriptions, charges/invoices, discounts, cash/cash-transfer payments, receipts.
4. **Phase 3 — Classes, calendar & bookings:** courts, programs, sessions, enrollments, private lessons, court reservations, rules, waitlist, staff overrides, calendar UI.
5. **Phase 4 — Online payments:** Wompi checkout, webhook processing, reconciliation, receipts.
6. **Phase 5 — Expenses & reports:** expenses module, financial reports, dashboard, CSV/PDF exports.
7. **Phase 6 — Notifications:** in-app + email, announcement composer, reminder/billing/waitlist jobs, then WhatsApp and SMS adapters with delivery logs.
8. **Phase 7 — Hardening & launch:** E2E coverage, accessibility/responsive polish, security review, backups/observability, production deployment and seed/admin runbook.
