# Architecture Decision Records (ADRs)

Short, immutable records of the significant technical decisions for Tennis Club Manager. Supersede an ADR with a new one rather than editing the decision in place.

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](0001-hosting-and-deployment.md) | Hosting topology & deployment pipeline | Accepted (provider-neutral artifacts; platform provisioning pending) |
| [0002](0002-email-provider.md) | Transactional email provider: Resend primary, Amazon SES alternate | Accepted |
| [0003](0003-auth-and-sessions.md) | Authentication & session model (Better Auth) | Accepted |
| [0004](0004-online-payments-wompi.md) | Online payments with Wompi Web Checkout | Accepted |
| [0005](0005-notifications-and-worker.md) | Notification outbox, channel adapters and background worker | Accepted |
| [0006](0006-object-storage.md) | Attachment storage: local filesystem (dev) / S3-compatible (prod) | Accepted |

## Template

```markdown
# ADR NNNN — Title

- **Status:** Proposed | Accepted | Superseded by ADR-XXXX
- **Date:** YYYY-MM-DD
- **Deciders:** ...

## Context
## Decision
## Consequences
## Alternatives considered
```
