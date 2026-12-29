# ADR 0001 — Hosting topology & deployment pipeline

- **Status:** Accepted (provider-neutral artifacts are in the repository; provisioning the hosting account, domain and managed services requires the club's operator/credentials)
- **Date:** 2026-12-29

## Context

Tennis Club Manager is a Next.js 16 server-rendered web app plus a long-running background worker (`worker/index.ts`) that share one PostgreSQL 17 database. The worker processes billing, notifications, reminders, waitlist expiry and Wompi reconciliation; it must run continuously and independently of web requests. The club is in Colombia (Spanish UI, `America/Bogota`, COP) and file attachments (member photos, receipts, expense proofs) need durable storage. The production URL must serve HTTPS, run migrations safely on each release and have verified backups with a tested restore path.

Requirements that shape the decision:

- Two processes from one codebase (web + worker) with the same env and database.
- Persistent PostgreSQL 17 with automated backups / point-in-time recovery where available; S3-compatible object storage with versioning/lifecycle.
- Low operational overhead for a small club; predictable monthly cost; region latency acceptable from Colombia; no vendor lock-in in code.
- Deployments only after CI is green, migrations are an explicit release step, rollback = redeploy previous image tag.

## Decision

1. **Single Docker image definition, three targets** (`Dockerfile`): `web` (Next.js `next start`, non-root user, `/api/health` healthcheck), `worker` (tsx running `worker/index.ts`) and `migrate` (one-shot `scripts/migrate.ts`). No runtime secrets are baked into images; configuration is injected via environment variables (`.env.example` documents every variable).
2. **Images are published to GitHub Container Registry** by `.github/workflows/publish.yml` for release tags (`v*`) and manual runs (`web`, `worker`, `migrate`, tagged with the release tag, `sha-<commit>` and `latest`). CI (`.github/workflows/ci.yml`) remains the quality gate on every push/PR.
3. **Runtime topology:** one `web` service behind the platform HTTPS proxy, one `worker` service (single instance is sufficient; jobs use `FOR UPDATE SKIP LOCKED` and the periodic scheduler uses dedupe keys, so a second worker is safe), managed PostgreSQL 17 and an S3-compatible bucket.
4. **Recommended platform:** a container PaaS with managed PostgreSQL and private networking — Render (primary recommendation for v1) or Fly.io/Railway — with region `us-east` (lowest latency to Colombia, ~60–90 ms) or São Paulo (~100 ms). AWS (ECS Fargate + RDS + S3) is the documented alternative when the club needs enterprise controls; the same three images deploy there without code changes. A single-host Docker Compose stack (`docker-compose.prod.yml`) is the reference for self-hosting and local production-like trials.
5. **Release procedure (see `docs/RUNBOOK.md`):**
   - merge to `main` with green CI → tag `vX.Y.Z` → publish workflow builds/pushes images;
   - run the `migrate` image with the new image tag (the migration job exits 0 before new code receives traffic);
   - first deploy only: run `seed` once (creates the organisation, roles, `tennis` sport, settings and the admin user; change the admin password immediately);
   - deploy `web` and `worker` with the same tag; verify `/api/health` and `/settings/system`;
   - rollback: redeploy the previous image tag (migrations are additive; roll back forward with a fix if a migration must be undone).
6. **Backups:** managed PostgreSQL automatic daily snapshots + point-in-time recovery (target **RPO ≤ 24 h**, **RTO ≤ 2 h**); an operator cron/CI schedule runs `db:backup` daily to the S3 bucket (or a backup volume) with 14-day retention; the bucket keeps versioning for attachments. Restore procedure and local drill are documented in `docs/RUNBOOK.md`.

### Provider comparison (summary)

| Option | Web + worker support | Managed Postgres / backups | Storage | Region latency to Colombia | Ops effort / cost signal |
| --- | --- | --- | --- | --- | --- |
| **Render** (recommended) | Native Docker services; web + background worker | Managed PostgreSQL (daily backups, PITR on higher plans) | Any S3-compatible (e.g. Cloudflare R2, AWS S3) | `us-east` (Virginia) / `us-east-4` | Low; small fixed instance + managed DB |
| **Fly.io** | Machines from Docker images; worker as a second process group | Managed Postgres / Fly Postgres volumes (self-managed backups unless using MPG) | S3-compatible external (R2/S3) | `iad` / `gru` (São Paulo) | Medium; more control over volumes/networking |
| **AWS (ECS Fargate + RDS + S3 + ALB)** | Full control, autoscaling | RDS PostgreSQL with automated backups/PITR | S3 with versioning/lifecycle | `us-east-1` / `sa-east-1` | Higher complexity and cost; best for enterprise/compliance |
| **Vercel (web only)** | Serverless; no always-on worker | External Postgres needed | External S3 | `iad`/`gru` edge | Rejected as sole target: worker and DB pooling do not fit the request model; would require splitting hosting |

## Consequences

- No provider-specific code or SDKs in the application; moving between PaaS/AWS/self-hosted is an infrastructure change only.
- The repository's automated gates cover build, migrations (CI integration tests), images (`web`/`worker`/`migrate` built and run locally) and the restore drill (local PostgreSQL 17). **Creating the real production URL, managed database and DNS/TLS records is an operator step** that depends on account access and cannot be completed from the repository alone; the runbook lists the exact commands and acceptance checks.
- Worker and web must be deployed with the same image tag and env; `/settings/system` (admin) is the first stop for verifying queued/failed jobs after a deploy.

## Alternatives considered

- Splitting worker logic into cron/serverless functions: more moving parts, weaker transactional outbox guarantees, harder local parity.
- Embedding the worker inside the web process: would not survive serverless sleeps/restarts and couples deploys.
- Provider-specific database/auth APIs: rejected to keep the code portable and testable against plain PostgreSQL 17.
