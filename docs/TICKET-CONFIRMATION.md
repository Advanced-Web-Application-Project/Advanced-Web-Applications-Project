# Ticket confirmation and retrieval — #64

## Approved scope — 7 December 2026

The user approved both emailed private receipt links and browser print/save.
This extends the existing guest/account payment receipts; it does not allocate
places again, reprice tickets, simulate payment, or add an admission scanner.
Door-opening/advertising wording remains unresolved (O-12) and is omitted.

## Confirmation email details — 14 December 2026

The email now includes the stored film title, city, capacity-identifiable screen,
showtime in Helsinki local time, seat/wheelchair labels, adult/child categories,
booking reference and paid total. It explicitly says it is a booking confirmation,
not an admission ticket. Facts and amounts come from the retained paid payment
snapshot, never current catalogue prices or browser-supplied email content.
Existing private guest-link expiry and account sign-in requirements remain.

[Checkout polish acceptance](../database/verification/checkout-ui-polish.json)
includes a real local SMTP capture/retry test and a separate built-app captured
transport workflow. No external inbox delivery or new live Stripe checkout is
claimed by this checkpoint.

## Payment, delivery and ownership

A verified payment transition to paid queues one confirmation in the same SQL
transaction. Duplicate events retain one job per payment. SMTP runs after commit,
outside allocation/payment locks. Rejection, timeout or restart cannot undo a paid
booking. A worker atomically leases jobs for two minutes with SKIP LOCKED, tries up
to eight times with exponential backoff (30 seconds to one hour), and exposes
queued/sending/sent/failed. Exhausted jobs can be retried explicitly by the owner.
SMTP acceptance is reported as acceptance, not proof of inbox delivery.
An SMTP response lost after acceptance can produce a repeated email; delivery is
at least once and uses the same private link. Payment remains idempotent.

The recipient is the retained booking contact, never a request-supplied email.
Account reservations already use the verified account email. Guest email is the
contact supplied at checkout; guest inbox ownership is not separately verified.

Guest email contains a random receipt ID and 256-bit bearer proof in the URL
fragment. The page removes the fragment from history and exchanges the proof in
a JSON POST for a path-scoped HttpOnly SameSite=Lax cookie (Secure on HTTPS).
Receipt IDs, booking references and email addresses alone never grant access.
Proofs are hashed for lookup; a separate AES-256-GCM encrypted copy supports
repeatable email retries. Proofs/ciphertext/contact details never appear in API
receipt responses or controlled errors/logs. Private API responses use no-store.
The guest proof expires 24 hours after the screening. Reopening its email link
restores access on another browser until that deadline; a reload uses the cookie.

Account emails link to the existing reservation-payment receipt. They require the
current enabled/verified owner session on every read; email links do not bypass
account authentication or adopt guest bookings by matching email. Logout and
account changes retain the existing private-view protections.

Both paid receipt views use the same TicketDetails component. It renders the
retained reference, film, city, capacity-identifiable screen, Helsinki showtime,
places, categories, total and paid status. Print / Save PDF opens the browser's
print dialog; choosing Save as PDF is a browser/OS capability. Print CSS includes
only the paid receipt. An unpaid hold, pending payment, expired booking or refund
is never rendered as a printable paid confirmation. Existing controls, scalable
units, responsive wrapping and keyboard focus are reused.

## API

- POST /api/tickets/open: exact {token: "receipt-id.proof"}, same configured RIO
  Origin; validates a guest paid receipt, sets its private cookie, returns ID only.
- GET /api/tickets/:id: requires its private cookie, unexpired proof and persisted
  paid booking/payment. It grants read-only receipt access, no payment or mutation.
- POST /api/payments/guest/:id/confirmation: existing guest payment cookie and
  Origin required; queues/retries delivery only for a paid receipt.
- POST /api/customer/payments/:id/confirmation: current owner session, Origin and
  CSRF required; queues/retries the account confirmation.
- Existing authorized payment reads add confirmation delivery status for paid
  receipts. The UI polls queued/sending states and refreshes after explicit sends.

Repeated email requests preserve the job and proof and cannot redirect delivery.
Explicit requeue is limited to once per minute and never steals an active lease.
References to recipient overrides in a request have no effect. Email is unavailable
without mail configuration, while paid receipt display and printing still work.
No automatic emails are backfilled to historical paid customers. An authorized
owner can explicitly request one from the existing paid receipt.

## Setup and migration

Apply additive migration 0020_ticket_confirmations.sql through the ordered runner
on an explicitly approved local database after backup and restored-copy rehearsal.
Applied migrations through 0019 are unchanged. The new table is empty on upgrade;
existing booking/payment/event/ticket rows, charged amounts and IDs are untouched.
The user authorized the retained local upgrade to0020 on 7 December 2026. A private full backup was restored and migrated first; the source upgrade preserved every existing row fingerprint, sequence value and earlier ledger entry, and its rerun was a no-op. The new confirmation outbox was empty; no historical emails were queued.
Shared/CSC database changes and Rahti rollout remain separate operator work.

Reuse CUSTOMER_SMTP_* and CUSTOMER_MAIL_FROM plus CUSTOMER_SESSION_SECRET and the
trusted FRONTEND_URL origin; no additional provider credentials are introduced.
The established account mailer and receipt mailer share bounded transport creation,
not account link logic. SMTP credentials remain backend-only and ignored locally.
CUSTOMER_SESSION_SECRET also derives a domain-separated outbox encryption key.
Keep it stable while outstanding delivery jobs exist. Rotation requires an
operator plan for pending encrypted jobs; previously emailed proofs remain valid
until expiry because receipt reads compare stored hashes. Do not silently rotate
secrets or log raw mail bodies, SMTP errors or private links in production.

## Verification

Focused commands (from backend, with an explicit disposable test connection):

```bash
node --test tests/payments.test.js tests/customerPayments.test.js tests/migrations.test.js tests/customerPaymentsMigration.test.js
npm run test:postgres
```

From frontend:

```bash
npm test
npm run lint
npm run format:check
npm run build
```

The PostgreSQL/HTTP tests exercise signed simulated Stripe events, real local SMTP
rejection/acceptance, persisted queue restart recovery, competing workers, stable
IDs/amounts, cross-browser cookie exchange, wrong/absent/expired proofs, origin,
account ownership and CSRF. Component tests cover paid facts, email failure/retry,
print invocation, invalid/expired links and discarding late responses on unmount.
They do not prove external inbox delivery, fresh live Stripe processing or Rahti.
Browser and responsive/print inspection results are recorded separately in
[verification evidence](../database/verification/ticket-confirmation.json).

Actual admission validation, QR/barcode scanning, teacher timing copy, cancellation,
company/loyalty and deployment are separate scopes. This document does not claim
those requirements complete.

## Results — 7 December 2026

- Complete backend suite: 242 passed, zero failed/skipped on disposable PostgreSQL18.
- Customer frontend: 135 passed (27 unit/transport +108 React), lint/build passed.
  Cloud-offloaded files caused empty reads/timeouts in the original working path;
  the final frontend run used an exact Git HEAD plus current-edits temporary copy
  with lockfile-installed dependencies outside cloud storage. No source versions
  or dependency versions were changed to bypass a failure.
- Browser: captured local SMTP link → private paid receipt → reload; proof removed
  from the address, stored €18 and seat2/W1 retained, 390px without horizontal
  overflow. Original receipt email resend progressed queued → SMTP accepted.
- Print button invocation is component-tested. Native print/save dialog inspection
  and an actual saved PDF were unverified during the initial automated run because
  browser control could not inspect the native print surface. The user subsequently
  confirmed receiving the email, opening its receipt link and saving a readable
  PDF on 7 December 2026; this is user-verified manual acceptance.
- No real mail was sent, no fresh Stripe-provider call was made, and no retained
  local/shared/CSC database or deployment changed during feature verification. The subsequent user-authorized local upgrade to0020 is recorded above. Door/admission wording and actual admission validation are deferred.
- Installing the unchanged lockfiles reported existing transitive dependency
  advisories (including cross-spawn in frontend development tooling). Dependency
  upgrades remain separate maintenance; no forced audit fix or lockfile rewrite
  was made during this feature.

## Final local acceptance — 7 December 2026

A read-only check of the actual latest Stripe sandbox session and PaymentIntent
confirmed livemode=false, completed/succeeded payment, EUR7200 cents, and a matching
local paid booking/payment for three places. Stored ticket amounts match, with one
recorded checkout.session.completed event. SMTP accepted the confirmation on its
first attempt. The user confirmed receipt of the actual email, opening its private
receipt link and saving a readable PDF. No real-money payment or deployment is
claimed. These outcomes supersede the initial external-delivery/PDF verification
limits above; detailed provenance remains in the verification JSON.

The scoped #64 acceptance checks have passed. Use Closes #64 when the reviewed
implementation and final evidence update merge. Rahti, admission scanning and
teacher door/advertising wording remain separate; no unsupported timing copy was
introduced.
