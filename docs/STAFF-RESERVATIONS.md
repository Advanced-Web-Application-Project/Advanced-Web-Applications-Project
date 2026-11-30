# Staff reservation API — #66 first milestone

## Delivered boundary

This backend-first milestone adds real authenticated staff-assisted unpaid
reservations through the existing booking service. It is partial progress under
#13 → #32 → #66, coordinated by #15: use **Refs #66**, not Closes. Seat selection,
review/confirmation and retry recovery were deferred at that API milestone and
are now delivered by the [staff reservation UI](STAFF-RESERVATION-UI.md).
The original API scope did not include UI, general cancellation, settlement, company allocation, CEO release,
customer-account integration or deployment is included.

Administrator: either city. Cashier: assigned city only. Customer contact email
is independent of the trusted staff actor. Staff assistance does not require a
customer login; anonymous customer endpoints still provide only the existing
five-minute guest checkout hold and never this pay-later flow.

## Commands and migration

Migration `0013_staff_reservations.sql` is additive; migrations 0001–0012 remain
unchanged. It preserves referenced IDs, old charged amounts and deadlines.
New backend code requires 0013 **before serving requests**: availability readers
now use the row-aware shared predicate. Migration is not applied automatically at
startup. After the isolated verification, the user explicitly authorized applying
0013 to retained local `rio_dev`: only 0013 was applied, original-column snapshots
for bookings/tickets/prices/users/screenings/seats/films/screens/cities matched,
and real list/occupancy/booking reads passed. No shared/CSC database was changed.

For an explicitly isolated development database only, follow
[the migration target safeguards](../database/README.md):

```bash
cd backend
npm run db:inspect
# DATABASE_URL must identify the intended isolated local development target;
# RIO_DATABASE_MODE=isolated-development is required by the migration runner.
npm run db:migrate:dev
npm run test:postgres
```

Do not reset/reseed retained data or apply a migration to shared/production data
by assumption. Coordinate schema-before-code promotion for a hosted release;
rolling back code/migrations is not permission to remove reservation history.

The migration adds `staff_actor_user_id` (retained users FK, deletion restricted),
`staff_created_at`, `staff_expires_at` (exact instants), `staff_request_key_hash`,
`staff_request_fingerprint` and `staff_quote_snapshot`. All six are null for old
bookings. Staff reservations keep `booking_type='customer'`, `user_id=NULL`,
`guest_email` as customer contact and initial `status='reserved'`.

Snapshot/provenance/deadline/contact and staff ticket values cannot be rewritten
or deleted by ordinary SQL updates. The snapshot retains quoted film/city/screen/
start, ticket categories, place labels, internal price references and charged
amounts, plus actor identity/scope at creation. The response omits internal price
IDs and private key/fingerprint storage. No plaintext retry key is persisted.

## Protected API

```http
POST /api/staff/reservations/quote
POST /api/staff/reservations
```

Both use the existing session, staff origin and synchronized CSRF protection.
Require the current branded actor's `reservations:create` permission, the staff
session cookie and `X-CSRF-Token`; the same credentialed staff transport will be
used by the future UI. All responses are `Cache-Control: no-store`.

Quote body (illustrative IDs, not live data):

```json
{
  "screeningId": 1,
  "seatId": [
    { "seatId": 2, "category": "adult" },
    { "seatId": 101, "category": "child" }
  ],
  "clientEmail": "customer@example.invalid"
}
```

Integer seat entries default to adult; object categories are adult/child. Quote
returns film/title/city/screen IDs/names, ISO `screeningTime`, `expiresAt`, `asOf`,
`currency: "EUR"`, `tickets` with `seatId`, `displayLabel`, `isWheelchair`,
`category`, `amountCharged` (EUR cents), `totalCents` and `quoteFingerprint`.
It checks current availability and pricing but allocates nothing.

Confirmation sends the same body plus the reviewed server `expectedQuote`, and
an `Idempotency-Key` header containing a private random 32-byte value in canonical
base64url (43 characters). Generate it once per explicit confirmation and retain
that exact key/body for an unknown-outcome retry. Never use a public booking
reference, UUID, predictable key, URL parameter or log entry as the private key.
The key is required, not supplied by the server or silently regenerated on retry.

Success is HTTP 201 with quote/confirmation metadata, `bookingId` (existing
unique booking ID), `createdAt`, actual `expiresAt`, `status: "reserved"`,
`paymentStatus: "unpaid"`, stored tickets/total and `createdBy` identifying the
staff actor/scope at creation. No hold-release credential is issued.

The shared booking feature owns these methods, validation, transaction and
`insertTicket` writer. There is no independent staff ticket SQL/service. The
existing quote calculation still derives child amounts as half the current adult
EUR price with positive half cents rounded up; it preserves historical charges.

## Authoritative policy and retries

- One to five total places, including wheelchair spaces. Zero/duplicate/foreign
  or invalid places are rejected; active holds/reservations and paid/company/CEO
  allocations block selection under the existing availability rule.
- A new reservation must be created at least three actual hours before the
  existing screening instant. Equality is eligible. The database clock is
  checked after acquiring locks and again inside the insert, never from a client
  timestamp or transaction-start clock taken before a lock wait.
- Stored expiry is screening instant minus two actual hours. Neither the client
  nor a retry can extend it. Missing email, forged role/city/owner/price/deadline
  fields, nested ticket overrides and missing reviewed quote/key are rejected.
- Six or more places, or creation inside the three-hour cutoff, returns 409
  `IMMEDIATE_PAYMENT_REQUIRED`, explicitly stating that immediate payment is
  required and unavailable in this MVP. It never creates a fake paid record.
- Request identity is hashed with staff actor ID and flow namespace, separate
  from guest hold tokens. Advisory request locking precedes a shared lock/recheck
  of the actor's enabled state, session version, role and city, then the existing
  screen/screening/booking locks. Quote transactions recheck that actor too;
  concurrent account changes cannot slip between authentication and allocation. Same actor + same key + same normalized request
  returns the original active reservation/quote without repricing or another
  allocation, even after the three-hour creation gate closes. A changed body or
  reviewed fingerprint returns 409 `IDEMPOTENCY_KEY_CONFLICT`.
- Replay still authenticates and checks current city scope. An expired, released
  or otherwise non-reserved record returns `RESERVATION_NOT_ACTIVE`; it is never
  recreated or renewed. A lost session gives 401, with no server-side queued
  replay. Any retry after sign-in must be another explicit client action.
- A changed quote returns `QUOTE_CHANGED`. An invalid/stale selection returns
  `INVALID_SELECTION`. Missing/foreign screenings return 404 without details.
  Competing allocation/lock failures retain `ALLOCATION_CONFLICT`. Every failure
  rolls back booking, audit/snapshot and tickets together.

Screen locking serializes shared customer/staff selection checks, so even
concurrent different-place choices in one row cannot jointly create a new internal
single-seat gap. Existing active holds count as occupied; wheelchair spaces are
exempt from adjacency. Protected seat 1 has no ordinary staff override.

## Exact expiry and compatibility

Existing schema stores screening and legacy booking deadlines as Helsinki wall
times. This API takes existing screening IDs, not user-entered dates; it uses the
same `AT TIME ZONE 'Europe/Helsinki'` interpretation as current screening reads.
Scheduling/DST-input decisions remain #60.

For new staff reservations `staff_expires_at` retains the exact instant, alongside
the compatible `expiry_time` wall-time projection. This avoids early release in
the repeated autumn hour. `public.booking_blocks_place(booking_row, at_instant)`
selects exact UTC comparison for these rows and delegates legacy rows to the
original wall-time predicate. Both database allocation guards are replaced in
0013 to call this same predicate; customer seats, staff screening aggregates/maps
and booking reads use it too. The original four-argument function remains for
legacy compatibility; it cannot by itself express new staff exact deadlines.

At/after deadline, repeated reads stop blocking without deleting or rewriting
status/history. #65 shows the elapsed deadline and retained stored status. Paid
and company-secured allocations continue blocking under the shared rule; no
staff reservation release/payment endpoint is added here. Guest hold release
cannot release a staff reservation by passing its retry key.

## Verification

The focused suite `backend/tests/staffReservations.test.js` starts actual Express
servers and a separately created PostgreSQL database after migrations/fixtures.
Its unit tests and real HTTP/database tests are distinguished explicitly.

```bash
cd backend
# With the explicit isolated development connection configured:
npm run test:postgres
# Focused real integration, with the same isolated URL explicitly set:
node --test tests/staffReservations.test.js
```

The focused command needs `TEST_DATABASE_URL`; otherwise its database test is
skipped. The full runner supplies all isolated integration targets. Fixture
accounts use private generated passwords, not a shipped/default staff account.
Expired/paid/company fixtures are labelled as such; provider or hosted behavior
is not inferred from them.

### Final results — 29 November 2026

Started from clean main `9dde5c1` on the user-created
`feature/66-staff-reservation-api`. **193 backend tests passed, zero failures or
skips**, on a separate disposable PostgreSQL 18 cluster. Modified JavaScript and
this feature guide pass the repository's Prettier style; `git diff --check` passes.
There is no backend lint/build script, and no frontend source was changed.

The focused suite contains two unit tests and a real Express/PostgreSQL test with
nine subtests. Real checks cover administrator/both cashiers, session/CSRF/current
scope, both capacities, wheelchair/child prices, private concurrent retries,
changed-body conflicts, stale quotes, public-guest flow separation, session loss
and explicit retry, staff/staff and staff/customer races, same-row gap races,
late-ticket rollback and immutable audit/charges. It also simulates revocation
after middleware authentication and verifies the transaction fails closed.
Migration/catalog/adoption regressions verify the new version and null additive
fields while preserving legacy values and ticket references.

A separate real HTTP → Express → PostgreSQL workflow provisioned a disposable
Oulu cashier, quoted/reserved two adult seats plus child W1 for €30, explicitly
retried to the same booking reference, read the correct customer contact/stored
amounts through #65, and verified those places unavailable through the customer
API. It compared the shared database predicate just before and exactly at the
stored deadline; stored status and €30 remained unchanged. This expiry check uses
explicit controlled timestamps, not an elapsed one-hour real-time wait or a
modified application clock. The integration suite separately verifies retained
expired fixtures remain visible/nonblocking and can be safely reallocated.

DST checks include the repeated autumn hour (a first-occurrence 03:45 must not
expire a second-occurrence 03:30 deadline), spring transition and exact
microsecond boundary equality. Supported reads and SQL guards use the same
predicate; legacy wall-time behavior remains covered by the regression suite.

| Agreed API milestone criterion              | Result                                                                                                                            |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Protected quote/create endpoints            | Implemented with origin/session/CSRF, branded actor and transactional live-authority checks.                                      |
| City, contact, 1–5 places and timing policy | Real both-cashier scope/creation, count/foreign/CEO/held-place errors and exact database three-hour boundary tests pass.          |
| Atomic stored quote, actor and deadline     | Shared writer/locks; immutable snapshot/history and late-ticket rollback checks pass.                                             |
| Idempotency and competing allocations       | Same-key concurrent replay produces one reservation; altered request, session loss, customer/staff/staff and same-row races pass. |
| Preserve customer flows and old records     | Full guest/CEO/price/history regressions pass; public guest route still creates only holds; additive migration adoption checked.  |
| Documentation and isolated workflow         | Contracts/examples/conflicting backlog policies updated; separate real HTTP workflow and sanitized evidence recorded.             |

All required work for this API milestone is complete. Temporary server, generated
fixture accounts and databases were removed with the whole disposable cluster;
the initial API verification changed no retained database. The subsequent
user-authorized local `rio_dev` upgrade applied only 0013 and preserved all
original record values. No CSC/shared database, live account, GitHub field,
branch, commit, push or deployment was changed by the implementation agent.
[Sanitized evidence](../backend/verification/staff-reservation-api.json) contains
no passwords, session/CSRF values or private retry credentials.

Deferred at the original API milestone (subsequently delivered by the UI guide):
staff selection/review/confirmation and session-expiry retry UX. Remaining separate work: applying 0013 to other environments; external-provider/deployed
verification; settlement, general cancellation, company and CEO operations.
At this API milestone #66 remained open (**Refs #66, #15**). The subsequent
[UI milestone](STAFF-RESERVATION-UI.md) supplies the selection/review/recovery
scope and its own acceptance evidence.
