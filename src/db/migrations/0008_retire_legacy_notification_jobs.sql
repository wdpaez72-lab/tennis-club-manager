-- Phase 6 replaced the Phase 1-3 notification outbox stub jobs (which only
-- logged the pending event and emitted nothing) with the real notification
-- engine: notifications + deliveries + `notification.dispatch` are now written
-- transactionally by the domain services. Any leftover stub jobs queued by an
-- older deployment have no handler anymore, so retire them instead of letting
-- the worker retry them until they dead-letter.
DELETE FROM "jobs"
WHERE "type" IN (
  'notification.invitation',
  'notification.invoice_issued',
  'notification.payment_receipt',
  'notification.enrollment_confirmed',
  'notification.waitlist_offer',
  'notification.booking_confirmed',
  'notification.booking_cancelled'
);
