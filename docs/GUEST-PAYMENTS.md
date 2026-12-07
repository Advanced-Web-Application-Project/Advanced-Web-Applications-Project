# Guest Stripe payments — #41

Current #63 correction: [absolute five-minute guest deadlines](CHECKOUT-EXPIRY.md)
uses migration0021 while preserving existing history. Dated verification below
retains its original scope.

Current shared extension: [#132 customer reservation payments](CUSTOMER-PAYMENTS.md)
adds migration 0019, renaming guest_payments to booking_payments in place while
preserving guest IDs/events and API behavior. Apply the full current migration set
before enabling payments. The 0018/guest verification below remains historical evidence.

## Scope and confirmed decisions

Guest checkout now uses Stripe-hosted Checkout in a **sandbox only**. RIO owns
its existing five-minute hold, stored ticket amounts and seat allocation. Stripe
handles payment details; no secret/publishable API key or card data enters the RIO
frontend bundle. No account is required. Account-reservation settlement (#125),
loyalty, admission/QR validation and emailed ticket delivery (#64) remain separate.
No Stripe Tax calculation or extra tax is enabled; the exact reviewed EUR total
is the amount sent to Stripe. Live payments and deployed operation are unverified.

Confirmed 5 December 2026: if payment arrives after the booking deadline, keep the
booking expired and automatically refund any collected funds. Released places
must never be reclaimed. Confirmation must reach RIO while the hold remains active;
a delayed notification after release can therefore produce a refund even if the
customer completed Stripe earlier. A verified API read can recover a missed
notification, but cannot revive an expired hold. The original deadline is never
extended. The same policy is agreed for account reservations; their payment UI
is not part of this guest milestone.

Stripe's Session expiry minimum is 30 minutes. We create a one-hour provider
session, but RIO still stops accepting payment at its original five-minute
booking deadline. Recovery expires open provider sessions after that deadline.
An in-flight or delayed success is refunded. Leaving Stripe via its Back link
returns to the private receipt; it does not mark paid or release an active hold.
The receipt can continue the same session while the hold remains active.

## Data and feature contracts

Migration `0018_guest_payments.sql` adds `guest_payments` and `payment_events`.
It does not rewrite applied migrations, existing records or charged amounts.
One payment row belongs to one guest hold, retains its original EUR total and
visit/place snapshot, and has unique Stripe Session/PaymentIntent references.
Event IDs are deduplicated transactionally. No full provider payload or contact
information is added to the event ledger.

The payments service uses the bookings service's `withGuestPaymentBooking`
transaction interface. Bookings owns private-token authorization, screen →
screening → booking locks, the final clock check, expiry and paid transition.
Payments owns its repository, Stripe adapter calls and recovery. No provider
HTTP request runs inside a database transaction; no tickets are allocated again.
Price/settings changes after hold creation do not change the stored payment.
A mismatched provider amount/currency cannot confirm a booking and triggers a
full refund instead. Successful/failed/out-of-order notifications cannot downgrade
paid/refunded states or award loyalty. Existing staff/customer flows are retained.

Payment states: `creating`, `pending`, `paid`, `expired`, `refund_pending`,
`refunded`, `refund_failed`. `paid` is a confirmed booking; refund states do not
secure places. A pending refund is never displayed as completed. Provider network
failures retry automatically; a definitive failed/cancelled refund remains visibly
`refund_failed` and needs operator resolution. Post-purchase manual refunds and
disputes do not yet have an agreed booking-cancellation workflow.

Recovery runs every five seconds, checking at most 20 due rows per batch and
spacing successful checks by 30 seconds. Work is persisted in PostgreSQL and
resumes after restart. Stripe idempotency keys protect creation/refunds; an existing
provider refund is retrieved by its retained ID or RIO metadata after an uncertain
response. Permanently expired unpaid sessions stop polling. Multiple backend
instances may reconcile the same row; shared booking locks, Stripe idempotency
and full-refund limits prevent duplicate effects. Recovery requires the backend
to remain running; this is not a browser timer or an external queue.

## HTTP boundary

- `GET /api/payments/config`: public `{ enabled }`, no keys.
- `POST /api/payments/guest`: `{ bookingId }` only, private hold bearer credential,
  exact configured frontend Origin. Returns the same checkout destination on retry.
- `POST /api/payments/guest/:id/resume`: private receipt cookie and exact Origin;
  resumes only an active original hold.
- `GET /api/payments/guest/:id`: owner-only receipt/status, no-store. An ID alone
  grants no access. Wrong/missing cookies receive 404.
- `POST /api/payments/stripe/webhook`: raw JSON (256 KB maximum), Stripe signature
  required before business handling. Registered before global JSON parsing.
  Handles `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
  `checkout.session.async_payment_failed`, and `checkout.session.expired`.
  An unpaid completed session is never treated as paid. Processing failures return
  a retryable error; event insertion rolls back with failed booking confirmation.

A seven-day HttpOnly, SameSite=Lax cookie scoped to the particular payment receipt
retains private access across the Stripe redirect/reload. HTTPS uses Secure cookies.
The public `?payment=<uuid>` return reference contains no credential. Private hold
keys never enter URLs or browser storage. Clearing cookies loses receipt access;
other-browser/email-based guest recovery is deferred to #64. The frontend and API
must share the same site, preferably `/api` through the frontend proxy. Independent
cross-site cookie deployment has not been verified.

## Local sandbox setup

Install backend dependencies with `npm ci`; apply the full migration set to an
explicit isolated development target following [the database guide](../database/README.md).
The retained local `rio_dev` database was upgraded on **6 December 2026**, after a private backup and restored-copy rehearsal. Shared/CSC databases remain untouched; back up and review those targets separately before any upgrade.

In a separate terminal, authenticate the Stripe CLI to **RIO Cinema sandbox** and run:

```bash
stripe listen --forward-to http://localhost:3000/api/payments/stripe/webhook \
  --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired
```

Put configuration directly in the ignored backend `.env`, preserving database,
origins, customer/staff sessions and SMTP settings. Never paste real values into
chat, source, shell arguments or screenshots:

```dotenv
STRIPE_PAYMENTS_ENABLED=true
STRIPE_SECRET_KEY=<private sandbox API key>
STRIPE_WEBHOOK_SECRET=<local listener signing secret>
```

Prefer a restricted test key with the required Checkout Sessions, PaymentIntents,
events and refund permissions; test these permissions against the sandbox.
The CLI listener's signing secret is distinct from a deployed Workbench destination
secret. Keep the listener running. Restart the backend after configuring it, then
run the customer frontend using its matching `FRONTEND_URL` origin and proxy.
Without explicit enablement, other customer flows work and payment stays unavailable.
Enabled payments reject live API keys and require a webhook secret. No frontend
publishable key is needed for hosted Checkout.

Use Stripe's test cards, never a real card. The sandbox browser check used the
declining `4000 0000 0000 0002` followed by successful `4242 4242 4242 4242`, a future
expiry, any three-digit test CVC and synthetic contact data. Quote/review first,
start the hold, choose Pay securely, then check the RIO receipt after returning.

Replay a captured local event by repeating its original raw body and valid
Stripe-Signature header within the signature tolerance. After that interval,
retrieve the sandbox Event and generate a fresh **local test signature** with
`stripe.webhooks.generateTestHeaderString`; this is a replay test, not a new Stripe
payment. Do not log payloads, private keys or signing headers. `stripe trigger`
uses generic fixtures and does not prove that a particular RIO booking was paid.

## Verification — 5 December 2026

- Full backend: **238 tests passed, zero skipped**, disposable native PostgreSQL18.
  Payment coverage uses a simulated provider with real PostgreSQL/HTTP and real
  SDK signature validation: wrong ownership/origin, raw-body signature rejection,
  exact stored total, lost Session response, duplicate/out-of-order events,
  immutable tickets, cancellation race, expiry, mismatch refund and lost refund
  response recovery. Migration upgrades/reruns preserve retained rows and history.
- Actual Stripe sandbox through browser → local Express → PostgreSQL → Stripe CLI:
  Oulu/100, seat2 adult + W1 child, €18; decline then successful retry; one signed
  event confirms one booking. Full reload restores the cookie-owned receipt.
- Actual Tampere/200 session: the **disposable fixture deadline was advanced** to
  exercise expiry without waiting five minutes. Real sandbox payment then succeeds,
  RIO keeps the booking expired, and one real sandbox refund succeeds. After a
  simulated lost local refund acknowledgement and process restart, RIO recovers
  that same provider refund without creating another.
- An actual provider Event replayed with a fresh local test signature returns200,
  retaining exactly one ledger event. A390-pixel receipt check found no page overflow.
- [Sanitized provider evidence](../database/verification/guest-payments.json) records
  these distinctions. No real money moved; no shared/retained database changed.

Run backend `npm run test:postgres` with the explicit disposable development URL
and `RIO_DATABASE_MODE=isolated-development`; run frontend `npm test`, `npm run lint`,
`npm run format:check`, and `npm run build`. Frontend verification passed **122 tests** (27 transport/unit +95 React), ESLint, Prettier and the production build. Rahti webhook/ingress, restart behaviour, deployed
cookies, actual delayed alternative methods and production release remain unverified.

Primary references: [Session expiry](https://docs.stripe.com/api/checkout/sessions/create),
[webhook signatures and retries](https://docs.stripe.com/webhooks),
[Checkout fulfilment](https://docs.stripe.com/checkout/fulfillment),
[refunds](https://docs.stripe.com/refunds).

## Retained local upgrade — 6 December 2026

The user explicitly authorized applying 0018 to the existing local `rio_dev`.
PostgreSQL 18.7 was started using the retained cluster. A private custom-format
backup restored successfully into a disposable database, and migration/re-run
verification passed there before touching the source. Only 0018 then applied to
`rio_dev`; a second source run applied nothing.

All existing public-table row fingerprints, counts, sequence values and old ledger
rows matched before/after. Retained counts: 270 bookings, 282 tickets, 12 films,
264 screenings, 640 places and 3 users. Both new payment tables are empty. The
ledger has 19 entries, including the preserved alternate 0014 history. No account,
booking, payment fixture, price or credential was added/changed by the upgrade.

The protected backup and verification evidence are under ignored
`.local/backups/migration-0018-2026-12-06-4be589c5/`. No shared/CSC database or
Stripe configuration was changed. The retained local server remains running.
