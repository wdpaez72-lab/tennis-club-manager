# ADR 0006 — Attachment storage: local filesystem (dev) / S3-compatible (prod)

- **Status:** Accepted
- **Date:** 2026-12-29 (Phase 1 adapter, hardened in Phase 7)

## Context

Member photos/documents and expense receipts are uploaded by staff. Files must not be stored in PostgreSQL, must be tenant-scoped, must only be downloadable by authorised users, and production must survive container redeploys and provide backup/versioning.

## Decision

- **`StorageAdapter` interface** (`put`, `get`, `delete`, `getSignedUrl`) with a local filesystem adapter (`STORAGE_LOCAL_DIR`, default `.storage`; dev/CI/tests) and an S3-compatible adapter using `@aws-sdk/client-s3` + presigner (`STORAGE_DRIVER=s3`, `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT` for R2/MinIO, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`). Production uses S3-compatible storage (Cloudflare R2, AWS S3 or MinIO) with bucket versioning and lifecycle rules.
- **Metadata in PostgreSQL:** the `attachments` table stores organisation id, storage key (`orgs/<orgId>/<year>/<uuid>-<sanitised-name>`), original file name, content type, size and uploader. Storage keys are never exposed directly to browsers: `/api/storage/[...key]` verifies an HMAC + expiry for local dev, while S3 returns managed presigned URLs; domain routes (`/api/documents/...`) authenticate and authorise the caller before redirecting to the short-lived signed URL.
- **Upload validation:** allow-list of content types (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`), 5 MB limit, sanitised file names and **magic-byte sniffing** (`src/lib/file-signatures.ts`) so a file is accepted only when its bytes match the declared type.
- **Tenant isolation:** every attachment lookup includes `organization_id`; linking an attachment to an expense or member validates it belongs to the same organisation.

## Consequences

- Local development and tests need no cloud credentials; production requires a bucket and credentials, and `ops:preflight` warns when `STORAGE_DRIVER=local` in production.
- Database backups do **not** include files: production runbook requires bucket versioning plus object replication/backup (RPO aligned with database backups); the local restore drill covers the database only.
- Orphaned files (e.g. replaced member photos or deleted expenses) are cleaned up by the domain actions on a best-effort basis; a periodic bucket inventory is recommended for reconciliation.

## Alternatives considered

- Storing binaries in PostgreSQL (`bytea`): bloats backups and the database; rejected.
- Public bucket URLs: leaks personal documents/receipts; signed, authorised access was required instead.
