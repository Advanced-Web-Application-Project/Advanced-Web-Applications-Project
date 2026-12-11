# Account-owned immediate purchases — backend slice of #62

> Current integration: [signed-in checkout and My bookings](MY-BOOKINGS.md) now use these backend APIs. Local browser, responsive and keyboard acceptance is now recorded there; older future-work notes below describe the backend-only milestone.


Verified customers can create an immediate purchase owned by their account, with
five actual minutes to pay. Ownership is fixed at creation; guest email matching
never claims a booking. This implements the backend allocation/payment boundary.
The current customer UI still starts guest purchases. Frontend wiring and a
unified My bookings list are separate follow-on work; My reservations stays scoped
to supported pay-later reservations. Use Refs #62 for this partial delivery.

## API contract

All paths use the existing success/error envelopes, no-store responses, exact
customer origin and verified customer session. Writes also require CSRF.

| Method and path                              | Request and result                                                                                                   |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| POST /api/customer/purchases/quote           | screeningId and seatId entries; validates and prices without allocating.                                             |
| POST /api/customer/purchases                 | Same selection plus required expectedQuote and private Idempotency-Key; atomically creates the purchase and tickets. |
| GET /api/customer/purchases/:id              | Owner-only retained purchase receipt and effective expiry state.                                                     |
| DELETE /api/customer/purchases/:id           | Idempotently releases an unpaid owned purchase hold; retains history. Paid bookings cannot be released.              |
| POST /api/customer/payments                  | Existing bookingId-only account payment start/recovery now supports purchases and reservations.                      |
| GET /api/customer/payments/:id               | Existing owner-only attempt status, verified settlement/refund state and receipt.                                    |
| POST /api/customer/payments/:id/resume       | Explicit recovery of the original attempt; never renews a purchase hold.                                             |
| POST /api/customer/payments/:id/confirmation | Existing owner/CSRF-protected confirmed-paid email request.                                                          |

Example quote input (IDs are illustrative):

```json
{ "screeningId": 123, "seatId": [2, { "seatId": 101, "category": "child" }] }
```

Creation additionally requires the returned 64-character quote fingerprint as
expectedQuote. Idempotency-Key uses the existing canonical base64url encoding of
32 random bytes. It is scoped to account ID and purchase purpose, hashed at rest
and never returned as a guest bearer token. A timeout must be recovered using the
same account, body and key. Changed inputs conflict. An expired/released/paid key
never creates or extends an allocation. Reads never replay a write.

Only screening, places/categories and the reviewed quote are accepted. Owner,
contact, deadline, price and status overrides are rejected, including extra ticket
fields. Verified contact comes from the current actor, revalidated under the user
lock with session version, enabled/verified state and absolute session expiry.
Unknown, guest and cross-owner purchase references are unavailable to account
reads. Existing guest bearer routes cannot read/release/pay an owned purchase.

Purchase selection retains 1–210 adult/child entries, duplicate rejection and the
shared physical adjacency/protection/availability rules. It does not import the
pay-later reservation's five-place limit or three-hour creation cutoff. A future
screening is still required. Quote fingerprint changes require explicit review.

The purchase response includes kind=purchase, bookingId, status, paymentStatus,
createdAt, expiresAt, asOf, stored visit/contact/total and tickets without internal
price IDs. Elapsed unpaid holds project expired even before a recovery write
persists that status. Allocation receipts' paymentStatus reflects booking paid
versus unpaid; detailed refund/processing state belongs to the payment receipt.
No list or automatic adoption of historical records is introduced here.

## Allocation, storage and compatibility

Migration 0024_owned_purchases.sql adds nullable purchase timestamps, scoped request
hash/fingerprint and immutable quote snapshot, with owner/index/provenance checks.
The exact deadline is created by the database as creation +300 seconds. Quote
reads do not start a deadline. Old rows are not backfilled, re-timed or reassigned.
Applied migrations remain unchanged, including guest-only absolute hold checks.
Booking/contact/owner/quote/deadline and charged ticket history are protected.

Creation follows request advisory lock → current customer lock → screen → screening
locks, shared full-selection validation/pricing, booking and ticket insertion in
one READ COMMITTED transaction. Failure rolls back allocation and request identity
together. Shared occupancy and SQL guards see the absolute purchase deadline;
staff booking reads expose the same instant. No browser selection alone allocates.

## Shared payment lifecycle

Ledger kind=customer continues to describe authenticated access. Booking purpose
selects lifecycle: purchase uses status hold and the five-minute deadline;
reservation uses status reserved and its existing stored reservation deadline.
Existing guest and reservation endpoints/records retain their contracts.

Owned purchase attempts carry purpose=purchase in the retained payment snapshot.
They use stored ticket amounts and stable provider parameters/idempotency keys;
provider calls remain outside allocation locks. Stripe's provider session lifetime
is independently one hour from attempt creation; it does not extend RIO's hold.
Reservation provider defaults and closed-attempt retry rules remain unchanged.

Closed/failed provider sessions and amount/currency mismatch expire purchases;
there is no new purchase attempt on the same closed hold. Processing sessions do
not create another provider session. Signed test-mode webhook events and trusted
provider reconciliation share the locked booking transition. A return URL is never
proof of payment. Paid transition checks the database clock again at commit time;
equality is expired. Late collection goes to the existing idempotent refund path,
and released places are never reclaimed. Sign-out does not stop reconciliation.

Account payment receipts add purpose=purchase and purchaseActive for purchases;
reservationActive remains false for them. canPay reflects the applicable purpose.
Existing reservationPayment return links remain authenticated references and do
not grant access. Confirmation delivery reuses the paid-booking outbox and owner
receipt; no guest proof is issued for an account purchase.

## Setup and verification boundary

Apply 0024 before running the matching backend, using the existing guarded
migration workflow and an explicitly authorized target. This delivery only
migrates disposable test databases. No retained local, shared/CSC or hosted upgrade
is implied or authorized. No new environment variable or dependency is required.

From backend, with an explicit disposable loopback TEST_DATABASE_URL:

```sh
TZ=Europe/Helsinki node --test --test-concurrency=1 tests/customerPurchases.test.js tests/ownedPurchaseMigration.test.js tests/customerPayments.test.js tests/absoluteCheckoutExpiry.test.js
npm run test:postgres
```

The complete PostgreSQL command requires DATABASE_URL pointing to an isolated
local target and RIO_DATABASE_MODE=isolated-development. It creates/removes its
own databases; never point it at retained/shared data. See database/README.md.

Acceptance evidence is recorded in
[owned-purchases.json](../database/verification/owned-purchases.json). Automated
workflows use actual loopback HTTP, Express, PostgreSQL and signed simulated
Stripe events; confirmation transport is captured locally. This is not a new
external-provider payment/refund, inbox, browser UI or deployed verification.

Final local acceptance: **310 backend tests passed, zero failures or skips**.
Formatting and whitespace checks passed. No frontend or staff UI source changed.
