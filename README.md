# Tennis Club Manager

A responsive web application for running a tennis club: members and guardians, memberships and billing, classes and court bookings, finances, and communication. The UI ships in Colombian Spanish (`es-CO`), uses Colombian pesos (`COP`) and the club timezone (`America/Bogota`).

The product design and phased delivery plan live in [`docs/DESIGN.md`](docs/DESIGN.md) and [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md).

> **Status:** Phase 1 — Members & accounts is implemented: staff register adult and junior members, link guardians, invite members/guardians/staff, assign roles and manage invitations; members and guardians sign in to a portal with their own profile and linked juniors. Phase 0 (foundation: authentication, organization context, RBAC, audit log, job queue, app shell, settings, PWA basics) is the base. Later phases add billing, scheduling, finance and notifications.

## Tech stack

- **Next.js 16** (App Router, Turbopack) + **React 19** + **TypeScript** (strict)
- **Tailwind CSS v4** with shadcn/ui-style primitives (hand-maintained in `src/components/ui`) and **lucide-react** icons
- **next-intl** with `es-CO` messages in `messages/es-CO.json`
- **PostgreSQL 17** + **Drizzle ORM** / `drizzle-kit`
- **Better Auth** (email + password, httpOnly session cookies, Bearer token plugin for `/api/v1`)
- **Zod** for validation, **date-fns-tz** for timezone-aware dates
- **Vitest** (unit + integration) and **Playwright** (end-to-end smoke tests)
- Background worker (`worker/index.ts`) processing a PostgreSQL-backed job queue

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

- **Unit tests** (`tests/unit`) cover pure logic: the RBAC permission matrix for all six roles, rate limiter, money and timezone/date helpers, API envelope/error/pagination helpers, job retry backoff, formatting helpers, member age/category validation, invitation tokens and the local storage adapter.
- **Integration tests** (`tests/integration`) run against the database in `TEST_DATABASE_URL` (via `.env.test`), apply migrations once in global setup, then truncate and run the real seed per test file. They cover `/api/health`, `/api/v1/me` (cookie + Bearer), organization/tenant scoping, the multi-role permission union, settings updates with audit logging, seed idempotency, job dedupe/claim/complete/retry/recovery and transaction rollback, plus member CRUD and isolation, the guardian access matrix, invitation lifecycle (expired/revoked/reused) and role assignment with the last-administrator guard.
- **E2E tests** (`tests/e2e`) start the production server (`npm run start`) or reuse a running one locally. They require a migrated and seeded database that matches `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` (defaults: `admin@tennisclub.local` / `ChangeMe123!`). Install Chromium once with `npx playwright install chromium`. The members flow creates timestamped records, so it can run repeatedly against the same database.

```bash
npm run build
npm run test:e2e
```

## Project layout

```
src/
  app/
    [locale]/            Spanish UI: login, invite acceptance, authenticated shell, dashboard,
                         members, invitations, staff & roles, member portal, settings
    api/                 /api/auth/[...all], /api/health, /api/storage/[...key], /api/v1/*
  components/            UI primitives, layout shell, forms and brand mark
  db/
    schema/              Drizzle tables (auth, organizations, RBAC, platform, members, storage)
    migrations/          Generated SQL migrations (committed)
    seed.ts, migrate.ts  Idempotent seed and migration runner
  i18n/                  next-intl routing, navigation and request config
  lib/                   db, env, errors, api envelope helpers, money, dates, format
  modules/
    auth/                Better Auth config, session helpers, permissions, rate limiter, actions
    organizations/       Org context, RBAC enforcement, settings service, actions
    members/             Member profiles, guardians, access scope, validation, server actions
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
- `GET /api/v1/openapi.json` — OpenAPI 3.1 contract for the versioned API.

## Architecture highlights

- **Tenant-ready from day one:** every tenant-owned table carries `organization_id`. v1 seeds a single organization (`default-club`) and exposes no organization switcher, but all queries and RBAC checks are scoped by the resolved organization context.
- **RBAC:** permission keys and the six-role matrix live in `src/modules/auth/permissions.ts` and are enforced server-side (`requireOrgContext`, `requirePermission`) and by the database-backed role assignments.
- **Jobs:** `src/modules/jobs/service.ts` provides transactional enqueue, deduplicated jobs per organization, atomic claim with `FOR UPDATE SKIP LOCKED`, exponential backoff retries, stale-run recovery and a worker with graceful shutdown. Handlers register in `src/modules/jobs/handlers.ts`.
- **Audit:** sensitive mutations write an append-only `audit_logs` row in the same transaction.
- **Future features** (multi-club tenancy UI, mobile apps, more languages, other sports, online store) are documented in `docs/DESIGN.md`; the schema, API, i18n, sport-keyed catalog and PWA foundations keep those doors open.

## CI

`.github/workflows/ci.yml` runs on pushes to `main` and pull requests with a PostgreSQL 17 service container: install, lint, format check, typecheck, unit tests, integration tests, production build, seed, Playwright Chromium install and E2E smoke tests. The Playwright report is uploaded on failure.

## Documentation

- [`docs/DESIGN.md`](docs/DESIGN.md) — product scope, roles, modules, data model, architecture, future features.
- [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md) — phased plan, tasks, acceptance criteria.
- [`AGENTS.md`](AGENTS.md) — commands, conventions and architecture rules for contributors and AI agents.
