# Pay an existing customer reservation — #132

> Current account UI supports purchases and reservations through the same payment service; see [My bookings](MY-BOOKINGS.md). Reservation-specific deadlines/retry rules below remain distinct from purchase holds.


## Scope and policy

#125 → #131 → #132 extends My reservations and existing owner receipts with
Stripe sandbox payment. The existing verified account session owns the reservation
by account ID. Guest/staff bookings are never claimed by matching email. Cinema
settlement, cancellation, loyalty, company booking, admission/email ticket delivery,
Tax configuration and deployment remain separate. #59 is not a dependency.

Pay now charges the existing stored EUR ticket total. A changed global price does
not reprice a reservation. Payment keeps the same booking/ticket/place IDs,
immutable quote/contact snapshot and original customer_expires_at deadline.
The three-hour cutoff applies to creation only: an existing reservation can be
paid until its stored showtime-minus-two-hours deadline. The backend clock after
allocation locks decides eligibility; neither the browser nor Stripe extends it.

Confirmed late-payment policy: if RIO can no longer confirm the original active
reservation, keep it expired and refund collected funds. Released/reallocated places
are never reclaimed. A delayed result can therefore cause a refund even when the
customer completed Stripe earlier. A redirect never proves payment. Initiated
payment processing continues independently of browser login; reads/start/resume
require a current authorised session. Signing out does not cancel payment.

## Shared implementation and migration

Payments reuses one Session creation, event verification/deduplication and durable
refund/recovery engine for guest and customer flows. The bookings service owns
actor validation, account → screen → screening → booking locks, ownership,
transaction-clock deadline checks and paid/expired transitions. Provider HTTP
calls stay outside database transactions. A verified provider API read can recover
missed notification delivery; it cannot revive a released reservation. Completed
but unpaid Sessions are checked against their PaymentIntent, so a missed terminal
failure can close an attempt without abandoning a still-valid reservation.
Processing/needs-authentication states do not permit an independent charge.

Migration `0019_customer_reservation_payments.sql` renames guest_payments in place
to booking_payments, retaining all payment IDs, values, snapshots and event foreign
keys. It adds kind (guest/customer), provider_state and provider_closed. Historical
guest records default to guest. A partial unique index allows at most one
creating/pending/paid attempt per booking. Existing 0018 remains immutable.

Closed attempts remain in the ledger. An active reservation may start a fresh
attempt only after the previous provider Session is conclusively expired/failed,
or a refund completed. A completed-but-unpaid processing Session cannot start an
independent charge while its outcome is uncertain. An expired Stripe checkout
does not expire an otherwise valid customer reservation. Customer Sessions use
Stripe's default lifetime; RIO still enforces the earlier stored deadline. Guest
creation parameters/private receipt cookies and five-minute policy stay compatible.

Unknown outcomes retry the same booking/attempt. Customer creation parameters
omit an absolute provider expiry derived from an old row, so retrying an uncertain
creation hours later does not submit an already-past expiry. Published Sessions
are retrieved by retained ID. Terminal attempts retain their own event/refund
history instead of overwriting another Session's identity.

## API and UI

All account endpoints are inside the existing customer session/origin boundary.
Writes require the current X-CSRF-Token. Booking transactions recheck enabled,
verified identity, version, email, ownership and absolute session expiry.

| Method/path                            | Meaning                                                                      |
| -------------------------------------- | ---------------------------------------------------------------------------- |
| POST /api/customer/payments            | Body: bookingId only. Start/recover payment for an active owned reservation. |
| GET /api/customer/payments/:id         | Owner-only persisted attempt receipt/status; no writes on read.              |
| POST /api/customer/payments/:id/resume | Explicitly resume/retry the original reservation while eligible.             |

Unknown/cross-account references return 404; anonymous/revoked/disabled accounts
are rejected. Guest routes cannot read account attempts. Start/resume responses
contain the validated Stripe destination or RIO return page. The public
?reservationPayment=UUID return reference grants no access by itself. Account
credentials, CSRF proofs and guest keys never enter URLs or browser storage.

Existing reservation receipts now show Pay now when active and configured. The
shared responsive payment receipt shows paid, pending, expired and refund states.
If only Stripe checkout expired, it explains that the reservation remains unpaid
until its original deadline and permits another attempt. Successful confirmation
refreshes My reservations; full reload recovers through the current account.

Session checking/loss hides private content. Account switches unmount the previous
receipt; abort/session guards ignore late replies and prevent stale redirects.
Signing back into the owner account restores read access. Writes occur only after
an explicit action, never automatically on login/reload. Unknown outcomes can be
retried safely against the same booking. RIO branding, controls and rem-based
responsive styles are reused; no separate payment design system is introduced.

## Setup and rollout

Use the existing [Stripe sandbox configuration and CLI webhook route](GUEST-PAYMENTS.md).
Both payment flows use the same test key and signing secret. No frontend secret
or publishable key is needed. Customer sessions must also be configured.

Apply the full ordered migration set through 0019 to an explicitly approved local
development target before enabling payments from this branch. On 6 December 2026,
the user authorized migration 0019 on retained local `rio_dev`. A private backup
was restored and migrated successfully first. The source upgrade preserved every
existing row fingerprint, sequence value and earlier migration entry; the payment
table retained its identity, and a rerun was a no-op. Its payment/event tables were
empty, so populated-history preservation is evidenced by the isolated upgrade test.
No shared/CSC migration or deployment was performed. Because the table is renamed, stop old
payment workers before migrating and start only the matching backend version;
a rolling mixed-version deployment is not supported by this local milestone.

## Verification — 6 December 2026

- Full backend: 240 tests pass with native disposable PostgreSQL 18, zero skipped.
  The provider double tests actual HTTP/session/CSRF and database locking:
  cross-account and revoked access, stored amounts after price changes, concurrent
  retry, creation-cutoff versus payment-cutoff, provider expiry/retry, processing
  alternatives, duplicate/out-of-order events, natural deadline expiry,
  reallocation and refund recovery. Mocked provider results are not live evidence.
- Upgrade rehearsal migrates a populated 0018 fixture. Existing paid guest payment,
  event and ticket IDs/values/history survive 0019, event foreign keys still work,
  deletion remains restricted, active-attempt uniqueness is enforced, rerun is a no-op.
- Customer verification: 128 tests (27 transport/unit + 101 React), lint, formatting
  and production build pass. New UI tests cover login gating, account switches,
  late reads, explicit retry, processing/expired/refund states and list refresh.
- Actual Stripe sandbox browser workflow: a disposable enabled/verified fixture
  account signs in, selects Oulu/100 seat 2 adult + W1 child, reviews/confirms an
  unpaid €18 reservation, reloads and opens it from My reservations, pays in Stripe,
  and sees the same reservation paid in both return receipt and list. Reload,
  logout privacy and original-account reauthentication succeed. This does not
  reverify SMTP/activation delivery, which is an earlier account milestone.
- The separate historical near-deadline fixture exercises actual sandbox late
  payment/refund. No immutable deadline or database guard is changed. Provider
  recovery polling is postponed for that disposable attempt so a payment in flight
  can arrive after its real stored deadline. The real sandbox refund succeeded once; the owner saw both the refunded
  attempt and the expired reservation. A replay of the actual provider event with
  a fresh local test signature retained one ledger event.
- Final implementation calls also verified Stripe's observed default 86400-second
  customer Session lifetime, deliberate provider expiry → renewed attempt while
  the reservation/deadline stayed intact, and real sandbox PaymentIntent reads.
  Those supplemental Sessions were closed unpaid; no extra charge was collected.
- [Sanitized provider evidence](../database/verification/customer-payments.json)
  records each of these results separately. At 390px the receipt had no page overflow.

External delayed methods, Rahti ingress/cookies/restart behaviour, real-money
payments and deployment remain unverified. Provider refund failures stay explicit
and need operator resolution; no failed refund is presented as completed.

Commands: backend npm run test:postgres against an explicit disposable development
URL with RIO_DATABASE_MODE=isolated-development; frontend npm test, npm run lint,
npm run format:check and npm run build. No source changes have been committed/pushed.

## Acceptance review

| #132 criterion                              | Verified evidence                                                                                                                                                  |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Payment control, responsive UI and keyboard | Actual My reservations → Pay now → paid/refund receipts; 390px no overflow; Enter-key activation test.                                                             |
| Current customer authorization              | HTTP/PG anonymous, cross-account, revoked/version and CSRF tests; transaction actor/owner checks; real logout hides details.                                       |
| Original amount, booking and deadline       | Changed-price test, exact before/after ticket/booking comparison; real €18 payment and unchanged stored deadline.                                                  |
| Shared verified provider handling           | Shared engine regression suite, real signed sandbox events, replayed actual event retaining one ledger entry.                                                      |
| Atomic expiry/refund                        | Concurrent late notification/reallocation transactions; naturally elapsed fixture deadline and one actual Stripe refund.                                           |
| Return/reload/session recovery              | Real reload, paid list refresh, logout and owner reauthentication; account-switch/late-read tests.                                                                 |
| Guest/staff/history preservation            | Complete backend regression suite and populated 0018 upgrade rehearsal preserving payment/event/ticket IDs and values.                                             |
| Focused plus representative verification    | 240 backend and 128 customer tests; separate actual sandbox success/refund/renewal evidence. External delayed methods and deployment remain explicitly unverified. |
| Documentation and examples                  | Updated account/reservation/payment guides, architecture, backlog, READMEs and sanitized verification artifact.                                                    |

## Account-owned purchases extension

The shared account payment routes now also accept supported immediate purchases.
Their five-minute lifecycle is distinct from pay-later reservation retries. See
[owned purchase contracts and verification](OWNED-PURCHASES.md). The reservation
behaviour and historical evidence above remain scoped to reservations.
