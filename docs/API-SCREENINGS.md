# Screening read API

Implemented by #53. Existing city and film filters are retained; screen filtering
and the `film_id` response field were additive without a migration at that milestone.
The current shared instant reader requires migration 0022; see below.

## Request

```http
GET /api/screenings?cityId=1&screenId=1&filmId=1
```

All three filters are optional and combine with **AND**:

| Parameter  | Meaning                                                      |
| ---------- | ------------------------------------------------------------ |
| `cityId`   | City database ID, compared with the screening screen's city. |
| `screenId` | Screen database ID.                                          |
| `filmId`   | Film database ID.                                            |

Each provided value must be one decimal integer from 1 through 2147483647,
matching the existing PostgreSQL integer IDs. Leading zeros are accepted and
normalized. Empty values, signs, whitespace, decimals, exponent notation,
out-of-range values, repeated keys and bracket/array notation are rejected.
Validation finishes before querying the repository. Other unrecognized query
keys remain ignored for compatibility; they are not additional filters.

Unfiltered calls still return all screenings, including past screenings.
This change does not introduce a future-only rule, date filter or pagination.
Customer browsing must choose eligible future showtimes separately.
Results are ordered by `screening_time`, then `id` for deterministic ties.

## Response and identities

Captured from the isolated M0 development database on 13 November 2026:

```json
{
  "success": true,
  "data": [
    {
      "id": 1,
      "screening_time": "2026-11-14T16:00:00.000Z",
      "film_id": 1,
      "film_title": "RIO demo: Northern Lights",
      "screen_id": 1,
      "city_id": 1,
      "city_name": "Oulu"
    }
  ]
}
```

`id` identifies the screening; `film_id`, `screen_id` and `city_id` identify its
linked records. These are database identities, not list positions or display
labels. Use `film_id` to join with `/api/films` or `/api/films/:id`; titles are
for display and are not unique identifiers. All previous fields remain present.
Example IDs above belong to the current fixtures, not a universal ID contract.

| Condition                                                           | HTTP status and body                                                                                   |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Matching screenings                                                 | `200`, `{ "success": true, "data": [...] }`                                                            |
| No matches, unknown valid IDs, or contradictory city/screen filters | `200`, `{ "success": true, "data": [] }`                                                               |
| Malformed filter, e.g. `screenId=1.5`                               | `400`, `{ "success": false, "error": "screenId must be a positive integer between 1 and 2147483647" }` |
| Unexpected database failure                                         | Existing `500` error envelope; database details are omitted.                                           |

An empty result does not distinguish a nonexistent ID from an incompatible
combination. A valid city's screen and another city's `cityId` cannot match.

## Timestamp interpretation

The API returns exact ISO UTC instants using `public.screening_start(sc)`.
Migration 0022 adds `start_instant` for explicit staff-created occurrences while
retaining `screening_time` as Helsinki wall time. Legacy null instants fall back
to the previous PostgreSQL `AT TIME ZONE 'Europe/Helsinki'` interpretation.
No historical timestamp or ID is rewritten. Ordering uses the effective instant.

The customer interface formats showtimes in `Europe/Helsinki` and includes
EEST/EET, distinguishing both occurrences of an autumn 03:30. This reader no
longer relies on the Node process timezone for screening timestamp parsing.
See [staff scheduling](STAFF-SCHEDULING.md) for spring-gap rejection, explicit
autumn choice, legacy ambiguity limits and compatible migration/backend rollout.

## Implementation and verification

`backend/src/features/screenings/` follows route → controller → service →
repository. The service validates filters; the repository builds parameterized
SQL from a fixed column list; the controller retains the JSON envelopes.
`backend/api.js` composes this and the other feature routes, retaining only the
legacy price read. See [baseline browsing contracts](API-BROWSING.md).
The feature uses the existing application database pool.

From `backend/`, with the isolated local development database running:

```bash
npm run test:postgres
npm start
```

With the backend running, in another terminal in `backend/`:

```bash
npm run verify:browsing
```

At the original #53 milestone, the full backend suite passed 35 tests with no skips. New coverage includes all
eight optional-filter combinations, invalid/repeated/array IDs before SQL,
contradictory filters, unknown and unscheduled records, preserved fields,
`film_id` joins, stable ordering, winter/summer serialization and retained past
screenings. Tests write only to dedicated temporary local test databases.
The verifier checks all four screens and eight future M0 fixture screenings
through a real running Express process and read-only database queries.

[Recorded evidence](../database/verification/screening-filters.json) includes
matching, contradictory and invalid requests against the retained local data.
Frontend selection controls and browsing request coordination were subsequently
delivered by #54/#25; current #8 evidence is in [the browsing guide](API-BROWSING.md).
No seat availability, booking writes or deployment behavior changed.

## Separate staff read

The protected [staff screening list](STAFF-SCREENINGS.md) is
`GET /api/staff/screenings`. It adds staff city authorization, calendar-date
filters and aggregate availability without changing this public API contract.
