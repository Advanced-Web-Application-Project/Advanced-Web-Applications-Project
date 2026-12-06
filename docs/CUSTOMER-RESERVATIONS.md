# Customer unpaid reservations — #123

Current extension: [reservation payment (#132)](CUSTOMER-PAYMENTS.md) now connects
active owner receipts to shared Stripe sandbox settlement. Earlier unpaid/list-only
milestone descriptions below are historical scope; creation rules and stored
amount/deadline contracts remain unchanged.

Approved 4 December 2026: #121 (RIO-14) → #122 → #123. This milestone adds
account-owned unpaid creation and reference-based receipt recovery. [My reservations](MY-RESERVATIONS.md) subsequently adds listing of these supported
account-owned reservations. Legacy history adoption, settlement/payment,
cancellation, company/loyalty features, broad UI polish and deployment remain separate. Unfinished #59 media is not a dependency.

## Shared authority and ownership

A current enabled, email-verified customer session is required. The session
feature supplies a branded actor; the booking transaction locks/rechecks its
role, verification, enabled state, version, verified email and absolute session
expiry. The backend derives `user_id` and contact from that account. Staff sessions
cannot act as customers. Client owner/contact/amount/deadline/status overrides
are rejected. Guest or staff reservations are never claimed by matching email.

The booking feature shares one reservation review/create path, pricing helpers,
complete-selection checks, screen/screening locks and ticket writer between
customer and staff. Private retry keys are hashed in separate customer/staff
namespaces with account ID. Guest holds retain their existing independent
five-minute contract. The staff response and actor/city policy remain compatible.

One to five total attendee places, including wheelchairs, may be reserved at
least three actual hours before showtime (equality allowed). Expiry is the
screening instant minus two actual hours. The database clock is checked after
locks and again in the insert; a client cannot choose or extend either deadline.
Six or more places or late creation returns `IMMEDIATE_PAYMENT_REQUIRED`, with
clear guidance that immediate payment is unavailable in this MVP. It never
creates a paid record. Child age 12 or under costs half the global adult price,
positive half cents rounded up. CEO protection, active holds and newly created
internal gaps use the same rules as guest/staff allocation; wheelchairs are
exempt from physical gap rules.

## API

All routes use the existing `/api/customer` exact origin/transport boundary and
HTTP-only server session cookie. Writes also require `X-CSRF-Token` from the
current session. Responses are `Cache-Control: no-store`.

| Method/path                             | Meaning                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| `POST /api/customer/reservations/quote` | Check eligibility, selection and authoritative prices; allocate nothing.             |
| `POST /api/customer/reservations`       | Confirm a reviewed quote atomically, using a required private `Idempotency-Key`.     |
| `GET /api/customer/reservations`        | [#127](MY-RESERVATIONS.md) adds owner-scoped newest-first pagination.                |
| `GET /api/customer/reservations/:id`    | Retrieve a receipt only when the current account owns this new customer reservation. |

Quote body, with illustrative IDs:

```json
{
  "screeningId": 1,
  "seatId": [
    { "seatId": 2, "category": "adult" },
    { "seatId": 101, "category": "child" }
  ]
}
```

Integer entries default to adult; categories normalize to adult/child. The quote
returns `screeningId`, `screenId`, `filmId`, retained `filmTitle`, `cityId`,
`cityName`, ISO `screeningTime`, `expiresAt`, server `asOf`, `currency: "EUR"`,
`totalCents`, `quoteFingerprint`, and `tickets` containing `seatId`, `category`,
`displayLabel`, `isWheelchair`, `amountCharged` in EUR cents.

Confirmation adds `expectedQuote` equal to the reviewed fingerprint. Generate a
random 32-byte canonical base64url key (43 characters) once for the explicit
confirmation. Keep the exact key and body for an uncertain retry. No automatic
write retry, plaintext key persistence on the server, key in a URL, client total
or independently calculated deadline is used.

HTTP 201 adds `bookingId`, `createdAt`, `contactEmail`, stored tickets/amounts,
`status: "reserved"`, `paymentStatus: "unpaid"` and current server `asOf`.
Internal price IDs and private hashes are omitted. Active same-request retries
return that booking without repricing, extending expiry or reapplying the
creation cutoff. Changed payload with the same key returns
`IDEMPOTENCY_KEY_CONFLICT`; elapsed/closed reservations return
`RESERVATION_NOT_ACTIVE` and are never recreated by retry. `QUOTE_CHANGED`
requires a new explicit review. Competing allocations roll back atomically.

Receipt GET requires ownership even when the reference is known. Other accounts,
unknown IDs and old guest/staff records return the same 404
`RESERVATION_NOT_FOUND`. A revoked/disabled/unverified customer is rejected before
retrieval. Receipt fields come from the immutable quote/contact/deadline snapshot;
expiry is derived from the stored exact instant and server clock without deleting
or rewriting history. Expired receipts remain retrievable by the owner. This is
reference recovery, not a general history list or a paid-ticket/admission feature.

## UI and recovery

After seat validation, **Continue to checkout** preserves guest checkout and
adds **Reserve now, pay later** for signed-in customers. Review category choices,
verified email, server total and deadline; confirm explicitly. The receipt is
marked unpaid and retains a reference. On reload, sign in and use **Find your
reservation** to retrieve it. Customer branding/typography, selectors, responsive
spacing and focus styles are reused. The receipt expiry display advances from a
server-time snapshot using elapsed monotonic time, not the user's wall clock.

A pending confirmation locks categories and prevents abandoning it through the
back control. Timeouts or uncertain responses retain the same private request in
component memory for an explicit retry. Background session checks hide private
data without losing that request. Session loss hides all booking data; signing
back into the original account permits the same-key recovery with its new CSRF
token. Another account cannot use the old attempt or see its result. The journal
is not written to browser storage: keep the page open until the outcome is known.
After reload, [My reservations](MY-RESERVATIONS.md) lets the owner find supported
bookings without a reference. It does not reconstruct a lost retry key or prove
that a particular unknown request failed; review existing receipts before starting
a new reservation. Keep the original page open for same-key retry recovery.

## Schema and local commands

`0017_customer_reservations.sql` is additive after immutable 0016. It adds five
nullable `customer_*` columns for exact creation/expiry, hashed request identity,
request fingerprint and immutable quote snapshot. Existing rows retain nulls;
there is no email backfill, ID change, reallocation or repricing. New reservations
use the existing customer booking type, owner `user_id`, stored verified
`guest_email` contact, and `reserved` status, with no staff actor or hold token.
Triggers protect customer ownership/provenance and ticket charges from rewrite
or deletion. An account referenced by this retained history cannot be deleted
through the old FK's nulling action. Account deletion is outside this milestone.

The row-aware `booking_blocks_place` predicate prefers the customer absolute
expiry, then staff absolute expiry, then the existing legacy wall-time fallback.
Staff booking reads use the same precedence. Apply 0017 before serving this
backend; startup never migrates automatically. No applied migration was edited.
At the initial implementation check 0017 had only been applied to disposable
databases. The user subsequently approved its retained local upgrade on 4 December
2026: private backup, restored-copy rehearsal, only-0017 application, full original
record/sequence/ledger preservation, and no-op rerun all passed. Shared/CSC or
deployed adoption remains separate. #127 adds no further migration.

For an explicitly selected isolated database, use the existing guarded commands:

```bash
cd backend
npm run db:inspect
# Set DATABASE_URL privately and RIO_DATABASE_MODE=isolated-development.
npm run db:migrate:dev
npm run test:postgres
```

Do not reseed/reset retained data. Keep the private session/SMTP configuration
from [customer accounts](API-CUSTOMER-AUTH.md); this feature needs no new secret,
email provider or environment variable. Test fixtures and commands are described
in [verification evidence](CUSTOMER-RESERVATIONS-VERIFICATION.md).
