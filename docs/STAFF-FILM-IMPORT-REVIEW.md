# Staff film import review

Administrators can open **Films → Film imports** to inspect saved release scans
and catalogue imports. Its history/detail endpoints are read-only.
[Explicit local scan controls](STAFF-RELEASE-SCANS.md) compose start/resume into
Release scans when enabled. Film import execution, resolving possible duplicate
identities and nightly work remain separate. Existing local CLI commands and their
target/completeness guards
are unchanged; opening history never calls TMDB, imports films or downloads
posters. Only explicit scan confirmation can start provider reads.

## Staff workflow

`/films/imports` lists release scans or catalogue imports, newest first. **Older
runs** and **Newest runs** navigate bounded history pages. **Review scan/import**
opens `/films/imports/:kind/:runId`. Film search/archive and validated return-to-
scheduling context survive history/detail navigation and reauthentication.

Scan details separate dates scanned, films found, films checked and eligible
films. Enumeration must finish for every date before global verification begins.
Incomplete dates and provider traversal failures stay visible; found candidates
are not presented as verified films. Expired scans remain inspectable and require
a new scan before importing. Finished means the saved coverage/candidates were
checked; it does not guarantee every real-world release is present in TMDB.

Import details show saved added, updated, skipped, needs-review, failed and pending
outcomes. A possible manual-film match remains unresolved: no automatic linking,
merging or retry of terminal review outcomes is offered. Existing film links open
the current catalogue record, whose title/archive state can differ from the saved
preview. Records from another database snapshot/unsupported discovery format
have no current-film links. Only retained RIO poster URLs are used; other artwork
uses the local placeholder.

Active visible detail pages update quietly every 30 seconds. Finished, stopped,
failed, expired and history pages do not poll. Window/session revalidation may
reread the current page. Existing rows, focus, scroll and filters remain during
quiet reads and transient failures; **Try again** recovers a failed read. A
forbidden/unauthorized response clears previous results. Navigation remains proper
button-style links, with no routine Refresh or automatic heading focus.

## Read API

Both endpoints require the existing current staff session, allowed origin/referrer
and server-validated administrator actor (`films:write`). Cashiers cannot read
catalogue run history. Successful and failed responses use `Cache-Control:
no-store`; no customer endpoint exposes these records.

| GET endpoint | Query | Response data |
| --- | --- | --- |
| `/api/staff/film-imports` | `kind=discovery` (default) or `import`; optional `after` history cursor, `limit`1–50 (default20) | `kind`, `runs`, `nextCursor`, `asOf` |
| `/api/staff/film-imports/:kind/:runId` | optional status filter, numeric TMDB `after`, `limit`1–50 (default20) | `kind`, `run`, `days`, `items`, `filter`, `nextCursor`, `asOf` |

Unknown/duplicate/bracket parameters, invalid kind/UUID/filter/cursor and out-of-
bounds limits give400. A valid missing run gives404. Discovery filters are pending,
included or excluded; import filters are pending, failed, inserted, updated,
skipped or needs-review. Changing a filter resets the item cursor.

Run summaries contain window, effective state/phase, active flag, safe error code,
counts and timestamps. Import pending/failed counts determine remaining work;
discovery freshness reuses the existing 24-hour rule. A running record is active
only when the coordinator belongs to that exact run and kind. Reads never repair
or mutate stored checkpoints. Times display in Europe/Helsinki.

The runtime repository uses bounded SELECT projections in a repeatable-read,
read-only transaction, with counts and items from one snapshot. History cursors
preserve timestamp microseconds and use UUID tie-breaking. Items are keyed by
TMDB ID. The service validates permissions/input before repository access. Pure
freshness and coordinator reads reuse the existing films feature; local CLI
writer target checks remain in their own repositories.

Migration tables0029/0030 must already exist in the selected database. Missing
schema returns503 `IMPORT_REVIEW_UNAVAILABLE` and a useful unavailable view;
there is no automatic migration or adoption. Database names/OIDs, input digests,
lock/application-name details, raw provider/database errors and credentials are
excluded from DTOs. Unknown stored reasons map to a generic safe review code.
These history endpoints have no execution/export mutations; the separate
[scan command API](STAFF-RELEASE-SCANS.md) owns explicit local start/resume.

## Acceptance

The focused backend tests exercise real Express/auth/PostgreSQL for role/origin/
revocation gates, no-store, exact history/item pagination, malformed input, missing
records/schema, accurate incomplete/stale/finished outcomes, coordinator ownership,
snapshot consistency during concurrent SQL checkpoints and safe DTO projections.
The fixture writes synthetic metadata only into a generated disposable database.

Staff component checks cover review navigation, catalogue/scheduling returns,
loading/empty/error/retry states, incomplete scans, import outcomes, pagination,
quiet focus-preserving reads and immediate clearing on denied access. Real local
Playwright workflows use the production staff build, real Express and disposable
PostgreSQL. They cover sign-in, reload/reauthentication, Back/Forward, progress,
error recovery, cashier denial, keyboard and desktop/390px layouts. Controlled
browser clocks advance polling; progress/failures are generated local metadata,
not actual provider execution.

See the [sanitized acceptance record](../database/verification/staff-film-import-review.json)
for final executed results. This milestone does not rerun or resolve the historical
[full-window TMDB acceptance gap](TMDB-DISCOVERY-RUNS.md#verification-and-provider-limitations).
No actual TMDB/YouTube/Stripe, retained database or hosted deployment verification
is implied by these UI checks.
