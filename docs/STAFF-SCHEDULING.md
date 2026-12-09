# Staff screening creation — #60 first milestone

## Scope and decisions

Administrators can create a screening from the staff screening list. Cashiers
retain their city-scoped operational reads and manual reservations; they cannot
create screenings. Both applications read the same authoritative screening IDs.
This slice does not implement editing, deletion or recurring schedules. #60 stays
open for safe editing and its acceptance checks.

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

Apply ordered `0022_staff_screening_creation.sql` through the existing migration
runner before starting this backend. No previous migration is rewritten.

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

The READ COMMITTED transaction locks/rechecks the administrator, locks the film
for sharing and checks its revision, then locks the screen. A separate overlap
statement after that lock sees a waiting creator's newly committed screening.
Concurrent creation on the same screen therefore cannot both claim an overlapping
interval. Runtime edits share the film-lock contract; the existing database
trigger still conservatively rejects runtime changes with future screenings.
The existing CEO insertion trigger creates its protected booking/ticket in the
same transaction. Successful creation begins with 99/100 or 199/200 available
seated places and ten wheelchair places. Inventory must already be complete.

Errors include 400 invalid input/city/past time; 401/403 session or permission;
404 absent film/screen; 409 stale film, overlap, incomplete inventory or busy
schedule; and 422 missing autumn choice/nonexistent spring time. The UI preserves
the draft for correction, including through a same-account session recheck.
Drafts are memory-only and cleared on account/session change or explicit close;
existing authentication and authorization checks remain in force.

Legacy screenings with unknown runtimes conservatively block potentially
conflicting creation; an end cannot be guessed. Because the current runtime-edit
guard also blocks films with future screenings, repairing that case belongs to
the safe-edit slice. Direct database writers must follow the same locking and
validation contract: this slice supplies the application creation service, not a
universal exclusion constraint for arbitrary external SQL.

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

From each frontend, run `npm test`, `npm run lint`, and `npm run build`.
For an explicitly approved retained local upgrade, use the existing backend
`npm run db:inspect` and `npm run db:migrate:dev` process, preserving its private
configuration and taking the required backup; then restart the backend.
This milestone does not itself authorize upgrading a shared database.

Real local browser verification created both autumn 03:30 occurrences through
the staff UI, rejected a duplicate overlap, followed the saved screening detail,
and selected the corresponding customer showtime and seat map. PostgreSQL tests
also exercise concurrent requests, runtime-edit races, CEO allocation, legacy
preservation and shared reservation deadlines. Component tests mock transport;
they do not prove a running backend. See [sanitized evidence](../database/verification/staff-screening-creation.json).

Responsive controls use the existing staff/customer styling and a single-column
layout below 45rem. The browser tool did not apply its narrow viewport override,
so actual mobile rendering remains unverified. Hosted cookies, ingress and Rahti
behaviour remain separate deployment verification; no provider test is claimed.
