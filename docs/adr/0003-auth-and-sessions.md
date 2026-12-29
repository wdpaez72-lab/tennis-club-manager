# ADR 0003 — Authentication & session model

- **Status:** Accepted
- **Date:** 2026-12-29 (records the Phase 0 decision and Phase 6-7 hardening)

## Context

The club needs email + password accounts for staff and adult members, role-based access with multiple roles per user, linked junior profiles reached through guardians, secure browser sessions and a token path for future mobile clients. Invitations are the only way to get an account (no public self-registration).

## Decision

- **Better Auth** with the Drizzle adapter (`users`, `sessions`, `accounts`, `verifications` tables); email + password only (`minPasswordLength: 8`, no self sign-up UI); accounts are created through single-use hashed invitation tokens or by the seeded admin.
- Sessions use httpOnly, sameSite cookies (`tennis-club.session_token`, `__Secure-` prefix in production, 7-day expiry with daily sliding refresh) and the `bearer()` plugin so `/api/v1` also accepts `Authorization: Bearer <session token>` for future native apps.
- Login Server Actions apply an in-memory fixed-window limiter per account/IP in addition to Better Auth's built-in production limiter; password reset requests flow through Better Auth's `sendResetPassword` callback into the notification outbox (email only, never stored in the inbox).
- Authorization is always enforced server-side by resolving the organisation context from the session and checking the permission catalog (`src/modules/auth/permissions.ts`) inside services; records outside the caller's scope (self + linked juniors for members, assigned students for coaches) are reported as 404.
- Cookie-authenticated mutating API requests are protected against CSRF by a same-origin check on `Origin` / `Sec-Fetch-Site` (Bearer clients exempt); Postgres access uses Drizzle parameterised queries only.

## Consequences

- Users are global identities; roles and member links are organisation-scoped (tenant-ready for multi-club later).
- No social login/MFA in v1; the limiter is per-instance (documented; swap for a shared store when scaling web horizontally).
- Changing the role matrix requires updating `permissions.ts`, `tests/unit/permissions.test.ts` and `docs/DESIGN.md` together.

## Alternatives considered

- Auth.js/NextAuth credentials provider: fewer built-in account/invitation primitives and weaker built-in rate limiting; Better Auth's plugin model fit the bearer/mobile seam better.
- Custom JWT sessions: more security surface to maintain; httpOnly DB-backed sessions with revocation were preferred.
