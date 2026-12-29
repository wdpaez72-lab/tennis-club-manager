# Operations runbook — Tennis Club Manager

Audience: whoever operates the production deployment (club administrator, part-time DevOps or the on-call engineer). Architecture decisions are in [`docs/adr/`](adr/README.md); security controls are summarised in [`docs/SECURITY.md`](SECURITY.md).

## 1. System at a glance

| Component | What it is | Production notes |
| --- | --- | --- |
| **web** | Next.js 16 server (`Dockerfile` target `web`, `next start`, port 3000) | Stateless; run 1+ instances behind HTTPS. Never store attachments locally in production (`STORAGE_DRIVER=s3`). |
| **worker** | `worker/index.ts` (target `worker`) polling the `jobs` table | Long-running; exactly one is required, a second one is safe (dedupe keys + `FOR UPDATE SKIP LOCKED`). |
| **migrate** | One-shot `scripts/migrate.ts` (target `migrate`) | Run on every release **before** web/worker switch to the new image. |
| **PostgreSQL 17** | Primary datastore (managed recommended) | Requires `DATABASE_SSL=true` on managed providers. Backups + PITR. |
| **Object storage** | S3-compatible bucket (R2/S3/MinIO) | Versioning + lifecycle; stores member photos, receipts, expense proofs. |
| **External providers** | Wompi, Resend/SES, Meta WhatsApp, Twilio | Optional: when unconfigured the feature degrades visibly (checkout hidden, deliveries `skipped`). |

URLs of interest: `/api/health` (public liveness/readiness), `/settings/system` (admin: jobs, deliveries, webhooks, providers), `/announcements/deliveries` (admin: per-delivery log), `/payments/wompi` (finance: Wompi review queue), `/api/v1/openapi.json` (API contract).

## 2. Configuration

All configuration is environment variables; `.env.example` is the canonical list. Required in production:

| Variable | Notes |
| --- | --- |
| `NODE_ENV=production` | Enables HSTS + strict CSP (no `unsafe-eval`) and Better Auth rate limits. |
| `DATABASE_URL`, `DATABASE_SSL=true` | Managed PostgreSQL 17 URL. |
| `BETTER_AUTH_SECRET` | ≥ 32 chars; generate with `openssl rand -base64 48`. Rotating it invalidates all sessions (users log in again). |
| `BETTER_AUTH_URL`, `APP_URL` | Public HTTPS origin (e.g. `https://club.example`); used for auth cookies and absolute links in emails. |
| `STORAGE_DRIVER=s3` + `S3_*` | Bucket, region, endpoint (for R2/MinIO), access keys, `S3_FORCE_PATH_STYLE` (MinIO: `true`). |
| `DEFAULT_ORGANIZATION_SLUG`, `SEED_*` | Only used by `db:seed` (first deploy); set a real `SEED_ADMIN_EMAIL` and a strong `SEED_ADMIN_PASSWORD`. |

Never set `E2E_RELAX_RATE_LIMITS=true` in production: it only exists for the Playwright test server (many scripted logins from loopback) and `ops:preflight` fails when it is present. Optional integrations: Wompi (`PAYMENT_GATEWAY=wompi`, `WOMPI_PUBLIC_KEY`, `WOMPI_INTEGRITY_SECRET`, `WOMPI_EVENTS_SECRET`, `WOMPI_API_BASE`), email (`EMAIL_PROVIDER=resend|ses`, `EMAIL_FROM`, `RESEND_API_KEY` or `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`/`AWS_REGION`), WhatsApp (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_API_VERSION`), SMS (`SMS_ACCOUNT_SID`, `SMS_AUTH_TOKEN`, `SMS_FROM_NUMBER`), error webhook (`ERROR_REPORTING_WEBHOOK_URL`), `BACKUP_RETENTION_DAYS` (default 14), `PG_DOCKER_CONTAINER` (local Docker backups).

Run the preflight before every deploy: `npm run ops:preflight` (fails on weak/default secrets, non-HTTPS URLs in production, mock gateway or mixed sandbox/production Wompi settings; warns about optional integrations that will fall back to manual/skipped behaviour).

## 3. Deployment

Images are built by `.github/workflows/publish.yml` (release tag `v*` or manual run) and pushed to `ghcr.io/<owner>/<repo>/{web,worker,migrate}`. CI (`.github/workflows/ci.yml`) must be green on `main` first.

### 3.1 First production deployment

1. Provision managed PostgreSQL 17 (same region as the app; enable automated backups/PITR), an S3-compatible bucket with versioning, and a container service for `web` and `worker` (see ADR-001; Render/Fly.io/Railway/AWS).
2. Configure environment variables/secrets on the platform (web, worker and migrate share the same values).
3. Run the migration job once: `migrate` image with `DATABASE_URL` → expect `Migraciones aplicadas correctamente.`
4. Seed once: run the `migrate` image overriding the command with `./node_modules/.bin/tsx scripts/seed.ts` (or locally `npm run db:seed` against the production `DATABASE_URL`). It creates the organisation, settings, six roles, `tennis` sport and the admin user. Copy the printed password, log in, and change it immediately (or pre-set `SEED_ADMIN_PASSWORD`).
   - Note: the password-change screen is not part of v1; use a strong unique `SEED_ADMIN_PASSWORD` at seed time.
5. Configure SPF/DKIM/DMARC for `EMAIL_FROM`, the Wompi webhook URL `https://<domain>/api/wompi/webhook`, and (for WhatsApp) an approved `club_notification` template with one body parameter.
6. Deploy `web` and `worker` with the release tag; open `https://<domain>/api/health` (expect `status: ok`) and log in as admin → **Ajustes → Estado del sistema** (no failed jobs, providers configured as expected).
7. Verify TLS/HSTS and security headers: `curl -sI https://<domain>/login | grep -iE 'content-security-policy|strict-transport|x-frame|x-content-type'`.
8. Complete the UAT checklist in [`docs/UAT_CHECKLIST.md`](UAT_CHECKLIST.md) with the club owner.

### 3.2 Release

```bash
git checkout main && git pull            # CI must be green
git tag v1.2.0 && git push origin v1.2.0 # publish.yml builds web/worker/migrate images
# 1) run the new migrate image (one-shot) against production
# 2) deploy web and worker with the same image tag, in any order after migrate succeeds
# 3) smoke: /api/health, admin login, /settings/system, one test notification
```

### 3.3 Rollback

Redeploy the previous image tag for `web` and `worker`. Migrations are additive and safe to leave in place; if a bad migration must be undone, write a new forward migration and release it rather than editing applied migration files (the runner records applied migrations in `drizzle.__drizzle_migrations`). Rollback drill: deploy `vPREVIOUS`, verify `/api/health` and admin login.

## 4. Backups, restore and disaster recovery

Targets: **RPO ≤ 24 h** (daily managed snapshot + daily logical dump to object storage; managed PITR can reduce RPO to minutes), **RTO ≤ 2 h** (redeploy images + restore dump + verify).

### 4.1 Database

- Managed PostgreSQL automated daily backups + PITR: enable on the provider (mandatory). Keep 14+ days.
- Logical backups (portable, encrypted at rest by the bucket): `npm run db:backup` (needs `pg_dump` ≥ 17 on PATH or `--docker <container>` / `PG_DOCKER_CONTAINER`). It writes `backups/<db>-<UTC>.dump` (custom format), `.sha256` and `.json` metadata (row counts for key tables), prunes dumps older than `BACKUP_RETENTION_DAYS` (default 14) and prints a JSON summary. Upload the files to the backup bucket (`aws s3 cp backups/ s3://<bucket>/db-backups/ --recursive` or provider equivalent; schedule daily via cron/CI/platform scheduler).
- **Restore / drill** (never restore over the source database unless intentional):
  ```bash
  npm run db:restore -- --file backups/tennis_club-<UTC>.dump \
    --target-db tennis_club_restore_drill --recreate --confirm [--docker tennis-pg]
  ```
  The script verifies the SHA-256 checksum, refuses to overwrite the source database without `--force`, restores with `--no-owner --no-privileges --exit-on-error` and compares row counts of key tables (`organizations`, `users`, `roles`, `members`, `membership_plans`, `subscriptions`, `invoices`, `payments`, `expenses`, `programs`, `bookings`, `notifications`, `announcements`) with the backup metadata; exit code 1 on mismatch. Drop the drill database afterwards.
- **Recorded drill (2026-12-29, local PostgreSQL 17 in Docker):** `db:backup --docker tennis-pg` produced a 466,793-byte dump (SHA-256 `25da1e6a…57`) with metadata for 13 tables; `db:restore --target-db tennis_club_restore_drill --recreate --confirm --docker tennis-pg` reported `ok: true`, `mismatches: []` for all 13 tables (e.g. 1 organisation, 152 users, 112 members, 56 invoices, 36 payments, 74 notifications). The drill database was dropped afterwards. Follow the same procedure quarterly and after major upgrades.
- **Production restore procedure:** scale `web` and `worker` to zero (or set maintenance mode at the proxy) → create a fresh managed database from the snapshot (or `pg_restore` the latest logical dump into a new database) → point `DATABASE_URL` at it → run the `migrate` image (applies any missing migrations, e.g. from a newer dump) → start `worker`, then `web` → verify `/api/health`, admin login, `/settings/system`, and a recent invoice/payment. Record the incident timeline and RPO/RTO achieved.

### 4.2 Object storage

- Enable bucket **versioning**; add a lifecycle rule to expire non-current versions after ~30–90 days. Keep a cross-region replica or scheduled sync if the club needs geographic redundancy.
- Restoring a deleted attachment: restore the object version in the bucket; the PostgreSQL metadata row is restored by the database restore. Orphaned objects are harmless; missing objects surface as 404 when opening the attachment.

### 4.3 Secrets

Store env vars in the platform secret manager, never in git/images. Rotate on suspicion or staff departure: `BETTER_AUTH_SECRET` (logs everyone out), Wompi secrets (update the Wompi dashboard webhook secret at the same time), provider API keys, S3 keys, `DATABASE_URL` password (rotate in DB then update env). After rotation redeploy web + worker together.

## 5. Monitoring & alerting

- **Health probe:** `GET /api/health` → `200 { data: { status: "ok", database: "up", databaseLatencyMs } }` or `503` when PostgreSQL is unreachable. Point the platform healthcheck/monitor here. Rate limit: 600 req/min per IP and API section.
- **Admin status page:** `/settings/system` (API `GET /api/v1/system/status`, admin only): job counts by status + the 10 most recent permanently failed jobs (type, attempts, last error), delivery counts, Wompi webhook events in the last 24 h + invalid signatures, provider readiness, storage driver and payment gateway flag. Also linked from Ajustes.
- **Logs:** JSON lines on stdout/stderr (`{"time","level","msg",...}`) for API errors, health, webhook rejections/rate limits, worker job completions/failures and scheduler runs. Request IDs (`x-request-id`) correlate API error responses with `api.unhandled_error` log lines.
- **Error webhook:** set `ERROR_REPORTING_WEBHOOK_URL` (Slack/Discord/custom JSON endpoint) to receive unhandled API errors, health DB outages and unexpected action failures (deduplicated per message for 60 s).
- **Suggested alerts:**
  - `/api/health` non-200 for 2 minutes → page.
  - `/settings/system`: failed jobs > 0 or queued jobs older than 15 minutes → investigate worker.
  - Email deliveries `failed`/`dead` rising or all `skipped` after configuring email → provider/credentials issue.
  - `webhooks.invalidLast24h` rising → possible forged traffic or wrong `WOMPI_EVENTS_SECRET`.
  - Wompi review queue (`/payments/wompi` "Requiere revisión") non-empty → finance action.
  - Daily backup missing in the backup bucket or `db:restore` drill failing → ops action.
  - Expiring domain/TLS certificate and Wompi/WhatsApp template approval reminders.

## 6. Common incidents & remediation

| Symptom | Likely cause | What to do |
| --- | --- | --- |
| Worker logs `No hay un manejador registrado…` | Old stub `notification.*` jobs from a pre-Phase-6 deployment | Migration `0008_retire_legacy_notification_jobs` removes them; confirm migrate ran. |
| Many jobs `failed` or queue grows | Worker down, DB unreachable, or a handler bug | Check worker logs/platform status; `/settings/system` shows failed jobs + last error. Fix cause, redeploy; re-run the failing operation (billing run, reconciliation) — handlers are idempotent. |
| Emails `skipped`: "Correo no configurado…" | Missing `EMAIL_PROVIDER`/`EMAIL_FROM`/API key | Configure env, redeploy web+worker (deliveries are decided at creation time; old skipped rows stay as history). |
| Emails `skipped`: "Desactivado por preferencia…" | Member opted out of announcements for that channel | Expected; in-app was delivered unless also opted out. |
| Emails `failed` (4xx) | Invalid address, unverified sender/domain | Verify `EMAIL_FROM` domain (SPF/DKIM), fix recipient; retry is manual by re-sending the action (e.g. resend invitation). |
| Emails `dead` after retries | Provider outage sustained > ~1 h | Check provider status page; once resolved resend the underlying action (invitation resend, resend receipt is not automatic — contact member). |
| WhatsApp `failed` "template…" | Template not approved / wrong name or language | Create/approve `WHATSAPP_TEMPLATE_NAME` in Meta Business Manager (one body parameter, language `es`), update env. |
| Online checkout missing/disabled | Wompi keys not configured (or `PAYMENT_GATEWAY` unset without keys) | Set Wompi keys and `PAYMENT_GATEWAY=wompi`; `ops:preflight` validates sandbox/production consistency. Manual payments keep working meanwhile. |
| Webhook 401 / invalid signatures | Wrong `WOMPI_EVENTS_SECRET` or forged requests | Check secret against Wompi dashboard; review `/settings/system` invalid counter and `/payments/wompi` events. Valid Wompi events are idempotent, re-delivery is safe. |
| Member paid but invoice open | Missed webhook or amount mismatch | `/payments/wompi`: pending/created transactions → **Reconciliar** (calls Wompi lookup); approved without payment ("Requiere revisión") → **Resolver y aplicar pago** (applies the received amount; excess becomes credit). |
| Pending bank transfers waiting | Transfer recorded by front desk, not confirmed | Finance/Admin → `/payments?status=pending&method=bank_transfer` → confirm or void. |
| Waitlist offer not received | Email skipped/disabled but in-app still delivered | Member sees it in **Notificaciones** and on the Classes page banner; offer expiry sweeps run every ~5 minutes via the worker scheduler. |
| API returns 429 | Per-IP/per-section rate limit (600/min) | Expected under abuse; check proxy `X-Forwarded-For` handling. Auth endpoints have stricter limits. |
| `ops:preflight` fails | Weak secret, non-HTTPS URL, mock gateway or mixed Wompi environments | Fix the flagged variable before deploying. |

## 7. Operator playbook (day-to-day club administration)

- **Roles:** Admin (everything incl. settings, users, system status, delivery log) · Club manager (members, classes, bookings, plans, expenses view, reports summary, announcements) · Front desk (members, enrollments, bookings, invoices view, record cash/transfer payments) · Finance (billing, invoices, payments, reconciliation, expenses, detailed reports/exports) · Coach (own classes, attendance, scoped calendar) · Member (own + linked juniors). Users can hold several roles (union of permissions).
- **Members & invitations:** create the member → **Enviar invitación** → share the copyable link (or let the email deliver it). Juniors have no login; link guardians from the junior's profile and invite them.
- **Billing run:** define plans → assign subscription (optional discounts) → **Cobranza → Ejecutar cobranza ahora** (or schedule `billing.run` via API/worker). Preview first; the run is idempotent and records open charges due, generates invoices and applies credit. Subscription status job derives grace/suspension from overdue invoices (`subscription.status`).
- **Payments:** manually record cash (confirmed instantly) or bank transfer (pending until finance confirms) → receipt is available as HTML/PDF and emailed/in-app. Voiding requires a reason and is audited.
- **Wompi:** members pay from the invoice detail; finance monitors `/payments/wompi` (pending/created → Reconcile, amount/currency mismatches → review queue). The worker's `wompi.reconcile` job polls every few minutes.
- **Expenses & reports:** finance records expenses (optional receipt) → `/reports` shows summary/income/receivables/expenses; export CSV/PDF. Club manager sees the summary and read-only expenses.
- **Classes/waitlist:** create facilities, programs (weekly/daily recurrence), enroll members, manage waitlist; offers expire automatically; attendance is taken per session by the coach.
- **Announcements:** **Anuncios** → compose → choose audience → **Vista previa** (required before sending) → confirm. Drafts can be sent later from the history. Admin checks **Registro de entregas** for sent/skipped/failed rows.
- **Preferences & inbox:** users see the bell + **Notificaciones**; members (and admin) manage their matrix in **Preferencias de notificación** (WhatsApp/SMS require explicit opt-in; announcements can be disabled per channel; essential in-app/email is locked on).
- **Settings:** club identity/contact, booking horizon, cancellation window, waitlist offer expiry, grace period and **reminder lead hours** (default 24 h). Changes are audited.

## 8. Verification & maintenance cadence

- After each deploy: `ops:preflight` output, CI green, `/api/health`, `/settings/system` (0 failed jobs), one smoke login.
- Weekly: review `/settings/system` and `/announcements/deliveries` for failed/dead deliveries, check Wompi review queue.
- Quarterly: restore drill (§4.1) into a scratch database; rotate provider keys if due; `npm audit` review; verify TLS/domain expiry.
- CI stability: `npm run test:e2e` runs desktop, tablet-768 and mobile-375 projects (Playwright retries once in CI); flaky failures upload the report artefact.
