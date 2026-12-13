# Screening removal, unpaid cancellation and film archiving

Administrators can remove unused future screenings, cancel eligible unpaid
screenings and archive films. These are retained lifecycle transitions, not SQL
deletions. Cashiers retain city-scoped reads without lifecycle write permissions.
Local verification is separate from hosted adoption and deployment.

## Staff workflow

Open a screening's Seats or Bookings page. **Manage screening** checks current
eligibility and offers one action:

| Action           | Eligibility and result                                                                                                                                                     |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Remove screening | Future active screening with no non-CEO booking history, including expired history. Remove it from Programme/public booking choices; retain its record and CEO allocation. |
| Cancel screening | Future active screening with customer history and no financial blockers. Expire unpaid hold/reserved bookings, retain tickets/provenance and mark the screening Cancelled. |
| View bookings    | Paid bookings, invoices or unresolved payment/refund attempts block cancellation. Explain the blocker and link to bookings.                                                |

Confirmation shows film, named screen, Helsinki time and affected unpaid booking
count. An optional staff reason is limited to 240 characters and never included in
customer responses. No notification or refund is sent. Started screenings cannot
be removed/cancelled. Repeating the same completed action returns unchanged; an
opposing terminal action is rejected.

Removed and Cancelled records appear in staff **Archive** with distinct labels
alongside finished screenings. They retain Seats/Bookings views, lose Edit/Reserve
controls and free their scheduling interval. Automatic finished-screening archive
remains a derived clock-based phase rather than a persisted lifecycle change.

On a film's edit page, **Catalogue status** offers **Archive film**. Upcoming or
still-occupied active screenings block the action, with links to resolve them.
Unknown/invalid runtime requires review. Active/Archived catalogue navigation
preserves bounded search and scheduling-return context. Archiving hides a film
from public catalogue/new-screening choices. Staff details/history, owned receipts
and referenced posters remain available. Existing importer refreshes cannot clear
the archived timestamp. There is no restore, permanent delete or bulk action.

## Customer and booking behaviour

Public screening lists and screening-specific seats/availability exclude terminal
records. Old direct links cannot allocate places. Guest quotes/holds, signed-in
purchases/reservations and manual staff reservations recheck lifecycle under the
shared allocation locks. Cancellation cannot race a payment attempt past those
locks: an unresolved attempt blocks cancellation; a completed cancellation blocks
payment initiation. Existing provider/payment records are not changed.

My bookings and owned receipts retain original visit/ticket information and show
**Screening cancelled** without payment controls. Film archiving does not break
owner receipt retrieval. Open unpaid checkout checks its owned state every five
seconds, replacing the held/payment panel when cancellation is observed. A failed
read hides controls while retaining the existing payment component state. Retry
is a read, not another allocation/payment. Server eligibility remains authoritative.

Paid/invoiced/unresolved-payment cancellation, provider-session closing, refunds,
notifications, customer relocation, permanent deletion/restoration, bulk actions
and film-import redesign remain outside this milestone.

## API

Lifecycle routes use existing current staff sessions, exact origin, no-store and
administrator permissions. POST additionally requires CSRF.

| Method and path                           | Purpose                                                               |
| ----------------------------------------- | --------------------------------------------------------------------- |
| GET `/api/staff/screenings/:id/lifecycle` | Revision, state, eligible action, unpaid/history counts and blockers. |
| POST `/api/staff/screenings/:id/remove`   | Remove an unused future screening.                                    |
| POST `/api/staff/screenings/:id/cancel`   | Cancel an eligible future unpaid screening.                           |
| GET `/api/staff/films/:id/lifecycle`      | Revision, archive eligibility and blocking screenings.                |
| POST `/api/staff/films/:id/archive`       | Archive an eligible film.                                             |

POST bodies contain `{ expectedVersion, reason? }`. Unknown fields, invalid IDs/
revisions and oversized reasons fail. Responses use `{ success: true, data }`.
Data contains `id`, `entity`, `title`, `version`, `state`, `action` and `blockers`;
screenings also include screen/time and counts. Repeated same-state actions add
`unchanged: true`. Stale/blocked actions return 409, missing records 404. Staff
forms retain non-secret input and require explicit current-record review after an
unconfirmed response. Writes are never replayed automatically.

`GET /api/staff/films?view=archive` returns archived films; the default returns
active ones. Staff direct film reads retain archived access; public direct reads
return 404. The archive query is allowlisted, not an arbitrary query bypass.

`GET /api/bookings/:id` provides guest hold status/receipt facts using the existing
`Authorization: Bearer <private hold token>`. A session cookie alone does not
authorize it. Missing/malformed credentials fail; a foreign token does not expose
the record. Responses omit contact, hashes and credential echoes. This read does
not create payment attempts or contact providers. Account checkout uses its
existing owner-authorized purchase read. Cancelled owned receipts add
`screeningStatus: "cancelled"` while retaining booking `status: "expired"`.

## Transactions, schema and release

Additive `0027_programme_lifecycle.sql` adds `films.archived_at`,
`screenings.lifecycle_status` (active/removed/cancelled), lifecycle version
advancement and `programme_lifecycle_events`. Events record actor ID, target ID,
action, resulting version, optional reason, before-state/affected booking states
and database time. Booking/ticket IDs, stored amounts, quote snapshots, provenance,
film/provider identity and CEO protection are retained. Audit failure rolls back
the whole change, including unpaid booking expiry.

Writes take the existing poster-publication/schedule locks, revalidate the enabled
administrator/session revision, then lock target film and, for screenings,
screen -> screening -> bookings -> payment attempts. Eligibility is checked after
those locks. Creation/editing, allocation and payments retain their shared locking
conventions. Database guards additionally reject active bookings or new payment
attempts for terminal screenings and scheduling archived films. Schedule/runtime
checks exclude terminal records. No global CEO-release bypass or old-SQL edit.

The product chain has 26 files through 0027, deliberately skipping optional local
rehearsal 0025. A retained ledger containing optional 0025 needs a separately
reviewed reconciliation; never fabricate/edit history. Only generated disposable
databases were migrated here. Hosted release needs separately reviewed schema
adoption, audit-table/sequence access and matching backend/staff/customer builds.
A missing audit write fails the whole action. The local migration CLI stays guarded.

## Verification

[Sanitized acceptance evidence](../database/verification/programme-lifecycle.json)
separates automated checks, actual local browsers and injected failures.
`backend/tests/programmeLifecycle.test.js` uses generated PostgreSQL databases;
`programme-lifecycle-fixture.js` supplies transient accounts without logging them.
Run the documented `npm run test:postgres` against an explicitly selected isolated
source. Both frontends retain their independent test/lint/format/build scripts.

Checks cover permission/CSRF/origin, invalid/stale input, repeats, audit rollback,
history preservation, financial blockers, owner privacy, import/archive retention
and competing allocation/payment/schedule writes. Playwright uses built apps, real
Express/PostgreSQL and generated accounts/posters. Controlled provider failures
and a deliberately lost committed response are labelled as such. No actual
external-provider, shared upgrade or deployed result is claimed.
