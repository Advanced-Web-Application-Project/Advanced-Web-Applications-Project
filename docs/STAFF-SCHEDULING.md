# Staff screening administration — #60

[Programme lifecycle](PROGRAMME-LIFECYCLE.md) adds retained removal/unpaid
cancellation and film archiving. Permanent deletion, paid cancellation/refunds,
recurring schedules and moving booked customers remain deferred. Terminal
screenings free their schedule slots; archived films cannot be scheduled.

## Scope and decisions

Administrators open dedicated creation/edit pages from the staff screening list
and screening detail. See [page navigation and recovery](STAFF-SCREENING-PAGES.md). Cashiers
retain their city-scoped operational reads and manual reservations; they cannot
create or edit screenings. Both applications read the same authoritative screening IDs.
Permanent deletion, paid cancellation/refunds, recurrence and moving booked customers remain deferred.

A film needs a known runtime of 1–1000 minutes. The occupied interval is
`[start, start + runtime + 30 minutes)`; exact end-to-start boundaries are allowed.
The server requires a future start and the selected screen's actual city. It
records the authenticated administrator ID, email and creation instant. Clients
cannot supply an actor, runtime, total or occupied deadline.

The confirmed Helsinki clock-change policy is explicit choice. Ordinary dates
need only a local date and time. During the repeated autumn hour, a compact
**Time zone** selector requires **EEST (UTC+03:00)** or **EET (UTC+02:00)**.
Staff are expected to choose the intended occurrence; no default silently picks
one. Spring times that do not exist are rejected. Time options come from the
backend timezone database. Customer and staff showtime labels include the zone.

## Shared time contract and migration

Apply the complete ordered migration chain through `0023_staff_screening_editing.sql`
with the existing runner before starting this backend. 0022 owns explicit instants
and creation audit; 0023 adds revision, update audit, retained before/after events
and coordinated scheduling/runtime checks. No previous migration is rewritten.

- `screening_time` remains the retained Helsinki wall-time field, used for local
  calendar-day filters.
- New creation also writes `start_instant` as `timestamptz`. A constraint requires
  it to round-trip to the wall-time field.
- `public.screening_start(screenings)` is the shared effective instant for reads,
  ordering, overlap checks, quotes, booking eligibility and future-film guards.
- Existing rows retain null new fields. The helper falls back to the previous
  `screening_time AT TIME ZONE 'Europe/Helsinki'` interpretation. It cannot recover
  which occurrence an old ambiguous record originally intended.
- Creation audit fields are all present or all absent. No historical actor or
  creation time is invented. Existing IDs, allocations, deadlines and charged
  amounts are preserved.

Deploy the matching migration and backend together. An older backend ignores
`start_instant` and could misinterpret a newly created first autumn occurrence;
after such records exist, a rollback requires a compatible reader. Do not clear
instants or reset data to accommodate old code. The original implementation tests used disposable databases. The subsequent
user-approved retained local upgrade to 0022 is recorded in the
[database guide](../database/README.md#0022--staff-screening-creation).
Shared/CSC upgrades and hosted deployment remain unverified.

## API and transaction

`GET /api/staff/screening-time-options?localStart=2030-10-27T03:30` requires a
current administrator session. It returns `localStart` and zero, one or two
`options` with exact ISO `instant`, human-readable `label`, and `occurrence`
(`null`, `first` or `second`). Zero options means a spring gap.

`POST /api/staff/screenings` requires the existing staff session, permitted origin
and CSRF token. JSON fields:

```json
{
  "cityId": 1,
  "screenId": 1,
  "filmId": 2,
  "filmVersion": 3,
  "localStart": "2030-10-27T03:30",
  "occurrence": "first"
}
```

Omit `occurrence` on normal dates. IDs and filmVersion are positive JSON integers.
The 201 response's `data` contains the retained IDs, title, exact ISO
`screening_time`, runtime, 30-minute turnaround, `occupied_until`, and creation
audit fields. The UI validates the response before presenting success, then
refreshes the saved city/screen/day and offers the actual detail link.

The READ COMMITTED transaction first takes `public.lock_schedule()`, then
locks/rechecks the administrator and film revision, then the affected screens in
ID order. Edits additionally lock/recheck the screening and bookings. A separate
`public.assert_screening_slot(...)` statement after locking sees committed rivals.
The shared scheduling lock serializes low-volume schedule/runtime writes across
all four screens. Customer allocation keeps its existing screen → screening →
booking locks; it does not take this scheduling lock. Thus an allocation either
commits first and blocks the edit, or reviews/allocates against the saved schedule.
Reviewed quotes fail with QUOTE_CHANGED when the screening changed.

Film administration and runtime-capable import transactions take the same lock
before film locks. Migration 0023's runtime trigger checks every affected future
or still-occupied screening using the proposed runtime, including another screening of the same
film. Active customer allocations or overlap reject the entire runtime change;
CEO-only conflict-free future screenings permit it. This supersedes 0015/0022's
blanket future-screening rejection. Provider backfill's separate conservative
skip policy is retained.
The existing CEO insertion trigger creates its protected booking/ticket in the
same transaction. Successful creation begins with 99/100 or 199/200 available
seated places and ten wheelchair places. Inventory must already be complete.

Errors include 400 invalid input/city/past time; 401/403 session or permission;
404 absent film/screen; 409 stale film, overlap, incomplete inventory or busy
schedule; and 422 missing autumn choice/nonexistent spring time. The UI preserves
the draft for correction, including through a same-account session recheck.
Drafts are memory-only, separated by screening ID, and cleared on account/session change or explicit close;
existing authentication and authorization checks remain in force.

Legacy screenings with unknown runtimes conservatively block potentially
conflicting creation; an end cannot be guessed. Staff may repair a missing
runtime only when the shared checks succeed. Direct database writers must follow
the same locking and validation contract. Application create/edit services own
screening validation; this is not a universal exclusion constraint for arbitrary
external screening SQL. Privileged writers must take the scheduling lock before
film/screen locks; lock/deadlock failures roll back rather than weaken guards.

## Editing, allocation protection and retained history

`GET /api/staff/screenings/:id/edit` is administrator-only. It returns retained
IDs, local start, the selected occurrence, screening `version`, current film
revision/runtime, creation/update audit, and `has_customer_history` /
`has_active_allocations`. Reads never change the screening.

`PATCH /api/staff/screenings/:id` uses the create fields plus required integer
`expectedVersion`. It requires the existing staff session, origin and CSRF checks.
The server checks the revision again after locking; a stale save returns
409 STALE_SCREENING_EDIT. Draft values and their original revision remain until
staff explicitly choose **Reload screening**. Refreshing options must not turn a
stale draft into an authorized overwrite.

A successful changed save keeps the screening ID, increments its revision and
records the actual actor/time with a before/after event in
`screening_change_events`. A no-op returns `unchanged: true`, keeps its revision
and adds no event. Legacy rows start at revision 1 without invented audit.
Screenings that have already started cannot be edited.

The shared `booking_blocks_place(bookings,clock_timestamp())` predicate checks
active guest holds, staff/customer unpaid reservations, paid and company-secured
records after locking. Any active non-CEO allocation prevents film/screen/start
changes; stored deadlines and charged amounts are never recalculated.

Confirmed 9 December 2026: **any customer booking history fixes the original
screen**, even after expiry/cancellation. The UI disables city/screen choices and
the server independently rejects a move with SCREENING_HISTORY_SCREEN_FIXED.
Film/time edits after allocations expire keep booking/ticket records and charges
unchanged; before/after screening events preserve the edit context.

A CEO-only screening can move to another complete screen. The same CEO booking
and ticket IDs remain; the ticket is rebound to the target screen's designated
seat in the same transaction. The old and new screens are both locked. The
protected seat is never released to a customer, ticket prices stay zero, and
ordinary CEO cancellation/deletion/repricing remains prohibited. No seat
inventory is regenerated.

Legacy start times containing seconds require explicit time review: the editor
starts with an empty time input and preserves the exact stored time until staff
choose and save a minute-precision value. Legacy local times that cannot round-trip
through the timezone database fail closed with SCREENING_TIME_UNSUPPORTED and
need separate data review; no instant is guessed or silently normalized.

`ScreeningForm.jsx` replaces the creation-only component and supplies the same
responsive controls for create/edit. Detail auto-refresh pauses while its form
has focus; same-account session remounts retain separate unsaved drafts. There is
no second implementation of time parsing, overlap rules or booking allocation.

## Repeatable verification and local use

From `backend/`, with DATABASE_URL deliberately selecting an isolated local test
cluster and RIO_DATABASE_MODE=isolated-development, run:

```bash
npm run test:postgres
```

The runner creates disposable databases and applies the complete migration chain;
it must not target shared data. Focused scheduling checks can instead use an
isolated TEST_DATABASE_URL:

```bash
node --test tests/screeningScheduling.test.js tests/screeningScheduling.postgres.test.js
```

The PostgreSQL scheduling fixture owns a single direct connection for its setup
and assertions, including deliberately rejected SQL. Cleanup awaits the server
shutdown and that connection's socket close before a non-forced database drop;
leaked connections fail cleanup rather than being terminated underneath the test.
Concurrent scheduling/allocation requests still use the real application's pool.

From each frontend, run `npm test`, `npm run lint`, and `npm run build`.
For an explicitly approved retained local upgrade, use the existing backend
`npm run db:inspect` and `npm run db:migrate:dev` process, preserving its private
configuration and taking the required backup; then restart the backend.
This milestone does not itself authorize upgrading a shared database.

The creation milestone's real local browser verification created both autumn 03:30 occurrences through
the staff UI, rejected a duplicate overlap, followed the saved screening detail,
and selected the corresponding customer showtime and seat map. PostgreSQL tests
also exercise concurrent requests, runtime-edit races, CEO allocation, legacy
preservation and shared reservation deadlines. Component tests mock transport;
they do not prove a running backend. See [sanitized evidence](../database/verification/staff-screening-creation.json).

Responsive controls use the existing staff/customer styling and a single-column
layout below 45rem. The browser tool did not apply its narrow viewport override. The user subsequently
confirmed narrow-screen editing worked on 9 December 2026; this is manual evidence,
not an automated viewport check or the full #98 responsive audit. Hosted cookies, ingress and Rahti
behaviour remain separate deployment verification; no provider test is claimed.

Editing verification created a screening, moved its CEO-only allocation from the
100-seat screen to the 200-seat screen, changed EEST to EET, rejected a conflicting
edit without losing its draft, and selected the saved EET customer showtime and
200-seat map. See [editing evidence](../database/verification/staff-screening-editing.json).
After disposable workflow tests, the user authorized the retained local upgrade
to 0023 on 9 December 2026. A full backup/restored-copy rehearsal, retained-row and
sequence comparison, installed-schema verification and no-op rerun passed. See
the [database adoption record](../database/README.md#0023--safe-staff-screening-editing).
Shared/CSC upgrades and hosted behaviour remain unverified.
