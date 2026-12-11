# My reservations — #127

> Current UI: [My bookings](MY-BOOKINGS.md) now combines supported reservations and owned purchases. This guide retains the reservation-only API and historical verification scope.


Current extension: [reservation payment (#132)](CUSTOMER-PAYMENTS.md) now connects
active owner receipts to shared Stripe sandbox settlement. Earlier unpaid/list-only
milestone descriptions below are historical scope; creation rules and stored
amount/deadline contracts remain unchanged.

Approved 4 December 2026: #125 (RIO-15) → #126 → #127. This milestone lists
supported account-owned online reservations and opens their existing receipts.
Payment/settlement, cancellation, company/loyalty and deployment remain separate.
The full view-and-pay requirement #125 is not completed by this read milestone.

## Current behaviour

After sign-in, **My reservations** in the customer header links to the account
list below browsing/checkout. Reservations appear newest first, 20 per page;
**Load more reservations** appends older records. **Refresh reservations** resets
paging and discovers newer records. An acknowledged creation refreshes the list
automatically; loading or listing never repeats a booking write. Loading, empty,
initial/incremental failure, explicit retry and keyboard focus are handled.
**Open receipt** fetches the existing owner-authorised receipt; **Back to
reservations** returns focus to the originating control. Manual reference lookup
remains available under **Find a reservation by reference**.

The list shows retained title/city/time, place labels, stored charged total,
status and exact payment deadline. It does not recalculate prices or infer a
paid result. Shared customer presentation helpers format EUR/Helsinki dates and
advance expiry displays from server snapshots using monotonic elapsed time.
Reopening a receipt cannot restart that clock. Cards/receipts use the existing
customer typography, controls, focus styles and responsive spacing.

A customer can create → reload → list → open a receipt without remembering the
reference. After an unknown creation outcome the list can help find an existing
reservation; it does not reconstruct a lost private retry key or prove that a
particular request failed. Review existing receipts before starting another
reservation. A similar listing alone is not proof of request identity.

## Ownership and supported records

Only a current enabled, verified customer session may list or retrieve records.
Every list page revalidates the trusted actor, version, verified contact and
session expiry under the existing shared user lock. Repository SQL always filters
by that authenticated account ID. No owner/email filter is accepted from a client.
Guest/staff bookings are never attached to an account by matching contact email.

Supported records are bookings created by the #123 online reservation flow:
`user_id` matches the account and `customer_quote_snapshot` is present. The same
condition protects receipt lookup. It includes reserved, elapsed/expired and
persisted paid states. Legacy rows without this supported snapshot, guest holds,
system CEO and staff-assisted bookings are excluded. This milestone does not
fabricate historic snapshots or adopt legacy ownership. Existing rows remain
unchanged. Payment is not implemented by a list/receipt read; paid test fixtures
are explicitly synthetic and are not provider verification.

Logout, failed/revoked sessions and account switches remove private list/detail
UI. Background checks hide private data while revalidating; late/aborted replies
cannot restore another identity's data. A new session identity starts a fresh
list. No reservation list/receipt cache is persisted in browser storage.

## API and pagination

```http
GET /api/customer/reservations
GET /api/customer/reservations?before=123
GET /api/customer/reservations/:id
```

The existing exact customer origin/transport boundary, HTTP-only session and
`Cache-Control: no-store` apply. GET reads need no CSRF token; the customer
transport still includes its existing session header. Creation and other writes
retain their current CSRF protection.

List response in the existing success envelope:

```json
{
  "reservations": [],
  "nextBefore": null,
  "asOf": "2026-12-04T12:00:00.000Z"
}
```

Each reservation uses the existing public receipt projection, with its
`bookingId`, stored screening/title/city/place fields, EUR cents, contact,
creation/deadline, current effective state and page server `asOf`. No internal
price IDs, actor provenance or private retry hashes are returned. Each page
reads at most 21 rows, returns at most 20, and uses the extra row only to decide
whether another page exists. `nextBefore` is the last returned ID when more
records exist; otherwise it is null. IDs sort descending and further requests
use strict `id < before`. Newer records therefore do not duplicate or shift
loaded older pages; refresh restarts from the newest records.

Only optional `before` is accepted: one positive integer string within the
PostgreSQL integer-ID range. Arrays, repeated values, nested values, zero,
negative/decimal/oversized values and unsupported filters return 400
`INVALID_RESERVATION_FILTER`. A syntactically valid cursor is an ordering boundary,
not a credential or reference lookup: a number belonging to another account or
no booking has the same owner-scoped semantics and discloses no foreign records
or existence. Empty/final pages are successful and bounded. Repeating a cursor
is a safe read of that range, not a write. The UI validates ordered unique IDs,
page size, totals/receipt fields and cursor continuity before rendering.

The existing `/api/customer/reservations/:id` lookup remains unchanged: unknown,
unsupported and cross-account references return the same 404. Invalid/revoked
customer sessions return 401; unconfigured customer auth remains a safe 503.

## Integration and schema

The route/controller/service/repository remain inside the bookings feature.
The list transaction uses the existing customer actor lock and receipt projector,
including server-time expiry derived from the stored exact instant. It neither
allocates tickets nor changes statuses, snapshots, prices or history.
`bookings_customer_owner_idx` from migration 0017 already supports owner/ID reads
with the snapshot predicate. No new dependency, migration or environment variable
is required; applied migrations remain unchanged.

Customer `features/bookings/` owns `MyReservations`, session-scoped list/receipt
hooks, transport validation and presentation helpers. Home composes the feature
and refreshes it after an acknowledged reservation. The existing receipt
component/manual lookup and allocation services are reused rather than copied.

## Local setup and verification

The user subsequently approved the retained local 0017 upgrade on 4 December:
a private backup was restored/rehearsed before applying only 0017. All original
149 bookings/159 tickets, other table fingerprints, sequence states and ledger
entries were preserved. Rerun applied nothing; the ledger now has 18 entries
(17 canonical plus retained alternate 0014). Separate approved local demo setup
then appended 120 future screenings for 4–13 December, with only 120 system CEO
bookings/tickets added. No customer allocation or price/film change was seeded.
See [presentation data](PRESENTATION-DATA.md). Private backups/evidence remain
ignored; never commit or share them. No CSC/shared/deployed upgrade is implied.

From the customer worktree, use normal backend/frontend `npm run dev` commands
and existing private customer-session configuration. No further migration is
needed for #127. Test using a verified account and **Reserve now, pay later**;
choosing guest checkout does not create an account-owned reservation.

[Verification evidence](MY-RESERVATIONS-VERIFICATION.md) distinguishes mocked UI,
real isolated HTTP/PostgreSQL/browser checks, existing baseline failures and
unverified provider/deployment behaviour.
