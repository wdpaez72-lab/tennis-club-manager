# UAT / go-live checklist — Tennis Club Manager

Walk through this checklist with the club owner (or a staff representative) on the staging/production URL before go-live and after major changes. Companion details: `docs/RUNBOOK.md` (operations) and `docs/SECURITY.md` (security review). All journeys are also exercised automatically by the Playwright suite (desktop, tablet and phone viewports) on every push.

## 0. Access & shell

- [ ] Open the public URL: redirects to `/login` in Spanish with the club branding; no console errors.
- [ ] Sign in as admin: dashboard shows greeting, quick actions, finance overview, today's agenda, operations counters, own roles.
- [ ] Bell icon is visible in the header (desktop and phone) and opens **Notificaciones**.
- [ ] Without a session, opening `/members`, `/invoices`, `/reports`, `/announcements` redirects to `/login`.
- [ ] On a phone (≈375 px): navigation drawer, bottom bar with account sheet, no horizontal scrolling on dashboard, lists, forms, reports, inbox.

## 1. Members, guardians & invitations (admin / front desk)

- [ ] Create an adult member (names, birth date, email, document) → appears in **Miembros** with search/filter.
- [ ] From the member profile, **Enviar invitación** and open the link in a private window → accept form creates the account and lands on the member dashboard ("Tu portal de miembro").
- [ ] Create a junior member, link a guardian, invite the guardian; after acceptance the guardian sees the junior in their portal and dashboard ("Mi agenda").
- [ ] Medical notes are only visible to roles with medical permission; staff without billing permission do not see billing tabs.
- [ ] Admin can edit member data; changes appear in **Ajustes → Auditoría** (audit trail).

## 2. Memberships, billing & payments (finance / front desk)

- [ ] Finance creates a membership plan (monthly or annual, price COP).
- [ ] Finance assigns a subscription to a member and applies a discount (e.g. 50 % scholarship or fixed amount).
- [ ] **Cobranza → Vista previa** shows the expected invoice; **Ejecutar cobranza ahora** creates the invoice(s) and is idempotent when run again.
- [ ] The member receives a "Nueva factura" in-app notification (email if a provider is configured; otherwise visibly skipped in the delivery log).
- [ ] Front desk records a partial cash payment on the invoice → status "Parcialmente pagada", receipt number assigned; receipt page and PDF open.
- [ ] Finance records the remaining balance (cash) or confirms a pending bank transfer → invoice "Pagada", balance 0; member sees the paid invoice, receipt and printable statement.
- [ ] Overpayment becomes account credit and is automatically applied to the next invoice.

## 3. Online payments — Wompi (sandbox before production)

- [ ] With Wompi keys configured, the member opens an unpaid invoice and sees **Pagar en línea** (without keys the button is disabled with a clear message and manual payments still work).
- [ ] Redirect to Wompi checkout shows the invoice amount; after approval, the member returns to `/payments/result` showing "Pago aprobado", receipt link and PDF.
- [ ] Invoice is marked paid (balance 0) and shows the Wompi payment; receipt/in-app notification reaches the member.
- [ ] Staff **Pagos en línea (Wompi)** shows the approved transaction and the webhook event as valid; replaying the webhook does not duplicate payments.
- [ ] (Optional sandbox drill) Force an amount mismatch: transaction stays in review, staff resolves it from the queue and the received amount is applied.

## 4. Classes, waitlist & court bookings (staff / coach / members)

- [ ] Admin creates a facility (court) and a weekly group class with capacity and price.
- [ ] Member enrolls from **Clases**; a second member joins the waitlist when full.
- [ ] First member cancels → second member receives a seat offer (in-app notification + banner with countdown); accepts within the window → enrollment active, confirmation notification delivered.
- [ ] A lapsed offer expires automatically (worker job) and the next waiting member is offered the seat.
- [ ] Member books a court from **Calendario → Nueva reserva** → "Reserva confirmada" notification; a conflicting booking is rejected with a clear message.
- [ ] Staff blocks a court for maintenance; it appears in the agenda and prevents bookings.
- [ ] Coach marks attendance (present/absent/late) for their session roster.

## 5. Expenses, reports & dashboard (finance / club manager)

- [ ] Finance records an expense with category, vendor, amount, date, method and a receipt attachment → appears in **Gastos** with a working "Ver comprobante" link.
- [ ] Editing the expense updates the amount; deleting requires confirmation and removes the receipt.
- [ ] **Reportes** reflects the expense in the category/method tables and summary; changing the date range updates all sections; "Exportar gastos CSV" downloads a file that opens correctly in Excel (accents/quotes), and the PDF summary downloads/prints.
- [ ] Club manager sees the financial summary and read-only expenses, but no detailed reports/exports; front desk/coach/member cannot open `/reports` or `/expenses`.
- [ ] Dashboard cards match each role: admin/finance (finance overview, agenda, operations), coach (own classes), member (invoices/balances, upcoming classes/bookings).

## 6. Notifications, preferences & announcements

- [ ] Member's bell shows the unread count; **Notificaciones** lists events newest first; "Marcar como leída" and "Marcar todas como leídas" update the badge and persist after reload.
- [ ] Member opens **Preferencias de notificación**: essential in-app/email channels are locked on; turns off "Anuncios del club → Correo electrónico", saves, reloads → persists.
- [ ] Admin/manager composes an announcement in **Anuncios**: selects audience (whole club / role / program / members), **Vista previa** shows recipient count and sample names, **Confirmar y enviar** is enabled only after preview → history shows "Enviado" with the recipient count.
- [ ] Member receives the announcement in the inbox (in-app); the email is recorded as "Omitido — Desactivado por preferencia del usuario".
- [ ] With no email provider configured, member emails show "Omitido — Correo no configurado…" in **Anuncios → Registro de entregas** (admin); in-app deliveries show "Enviado".
- [ ] Invitation and booking/enrollment notifications arrive in-app/email as expected; reminders are produced by the worker within the configured lead hours.

## 7. Administration & operations (admin)

- [ ] **Ajustes**: edit club name, contact data and rules (booking horizon, cancellation window, waitlist offer expiry, grace period, reminder lead hours) → saved with confirmation; changes reflected elsewhere; audit entry created.
- [ ] **Personal y roles**: invite a staff user, change roles, verify the last-admin guard prevents removing the final administrator.
- [ ] **Ajustes → Estado del sistema**: job queue counts (no failed jobs), delivery counts, Wompi webhook counters, provider readiness, storage driver and payment gateway flags match the environment.
- [ ] `/api/health` returns `{"data":{"status":"ok","database":"up",...}}`.
- [ ] Run `npm run ops:preflight` with production env values → no `FAIL` entries.

## 8. Launch readiness sign-off

- [ ] Backups: managed PostgreSQL backups/PITR enabled; latest `db:backup` uploaded to the backup bucket; restore drill completed and recorded (see runbook §4.1).
- [ ] Domain/TLS active; security headers visible (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`).
- [ ] Wompi production credentials configured, webhook URL registered and verified with a real low-value payment.
- [ ] Email domain authenticated (SPF/DKIM/DMARC) and a test email delivered; WhatsApp template approved if enabled.
- [ ] Staff trained on daily operations (runbook §7) and admin owns the production secrets.
- [ ] Club owner sign-off: name / date / notes: ______________________________________
