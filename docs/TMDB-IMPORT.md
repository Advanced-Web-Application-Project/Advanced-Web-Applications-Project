# TMDB film import

The backend command imports explicit TMDB movie IDs into local PostgreSQL. It does
not create screenings or change the customer UI. Both existing film GET routes
read retained local rows; browsing needs no TMDB credentials or live connection.

For worldwide theatrical candidates, use the separate
[read-only release preview](TMDB-RELEASE-DISCOVERY.md). It defaults to the past
30 dates including today plus the next 30, using Helsinki dates, and explicitly
reports incomplete scans. It does not import, download posters or schedule jobs.
A [resumable local runner](TMDB-IMPORT-RUNS.md) now consumes complete previews in
bounded durable batches. Staff import controls and nightly sync remain later milestones.

## Setup and commands

Run commands from `backend/` using Node.js 22 and an isolated local PostgreSQL
instance. Follow [database setup](../database/README.md) first. Install dependencies
with `npm ci`, and place local values in the ignored `backend/.env`:

```dotenv
RIO_DATABASE_MODE=isolated-development
DATABASE_URL=postgresql://<user>:<password>@127.0.0.1:5432/rio_dev
TMDB_API_READ_ACCESS_TOKEN=<your-tmdb-api-read-access-token>
# Optional; integer 1000–30000, default 8000 milliseconds per request.
TMDB_TIMEOUT_MS=8000
```

Use the API Read Access Token, sent only in the Authorization Bearer header.
Do not use a query-string API key. The CLI uses the official HTTPS API endpoint;
`TMDB_API_BASE_URL` overrides are unsupported. Tokens belong outside source,
browser configuration, database rows and verification output.

```bash
npm run db:migrate:dev
npm run db:import:tmdb -- --help
npm run db:import:tmdb -- --ids 550,603
# Rerun the same IDs to refresh retained metadata:
npm run db:import:tmdb -- --ids 550,603
```

`--ids=550,603` also works. IDs must be safe positive integers; repeated values are
deduplicated. Specify the flag once. The command reports inserted/updated counts
and local/provider IDs; failures exit nonzero. Paths containing spaces work.
English (`en-US`) is fixed for this milestone.

The importer reuses the migration/seed target guard: explicit isolated-development
mode, loopback host, `rio_dev` or `rio_test` with an optional lowercase suffix, and
no URL query parameters or fragments. It also checks the actual connected server
and database before writes. It cannot import into shared/production targets.

## Retained data contract

| Value             | Meaning / update rule                                                                                                                                     |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `films.id`        | Local primary key. Existing screening/booking references retain it. Never replace it with a TMDB ID.                                                      |
| `metadata_api_id` | Provider identity `tmdb:<positive-integer>`. Reimports match this identity; `rio-demo` and other markers are untouched.                                   |
| `title`           | Provider-managed English title. Required, trimmed, at most 255 Unicode characters. Reimports preserve staff-managed text.                                 |
| `description`     | Provider-managed overview. Missing/null/blank values preserve retained text; staff-managed text is preserved.                                             |
| `artwork_url`     | RIO-managed poster URL when storage is configured; legacy provider URL otherwise. Missing artwork preserves retained values; manual artwork is protected. |

Runtime is now imported as described below. Release dates, genres, screenings,
prices and other records are not imported.
All requested movies are fetched and validated before one database transaction.
The unique partial index in migration `0007` prevents duplicate TMDB identities;
ordered writes avoid opposite batch-order deadlocks. The append-only migration
reports duplicate/malformed existing TMDB markers and refuses ambiguous data.
It does not delete, merge or reassign existing films. Never modify an applied
migration to bypass its checksum.

Missing credentials, invalid required fields, 401/403, 404, exhausted 429/5xx,
network failures, timeouts and malformed responses fail the import. Retries are
bounded (one retry by default, at most two); retry delays are capped. Database
writes have a five-second lock timeout and 30-second statement timeout. Any failed
write rolls back the entire batch, including prior updates. Raw network/database
errors and upstream response bodies are omitted from CLI errors.

## Verification

```bash
node --test tests/tmdbImport.unit.test.js tests/tmdbImport.cli.test.js
npm run test:postgres
# Requires a real TMDB token and CREATEDB on the isolated local role:
npm run verify:tmdb
```

Plain `npm test` skips database suites without explicit test connection variables.
`test:postgres` loads `.env`, uses all migrations and exercises real PostgreSQL
idempotency, concurrent imports, actual late write rollback, migration preflight,
screening references and API response contracts. Import tests create their own
uniquely named database and fixtures; they do not update/delete fixed movie IDs
in your development database.

`verify:tmdb` creates a disposable local database, applies migrations, seeds demo
fixtures and runs the actual CLI twice for real movie IDs 550 and 603. It checks
row counts, local IDs, optional fields, a screening reference and unchanged demo
rows. It then removes the API process's token and blocks upstream fetches while
checking `GET /api/films` and both `GET /api/films/:id` responses. Credentials and
child output are omitted. Successful evidence is written to
`database/verification/tmdb-import-live.json`; the disposable database is removed.
A missing token/connectivity is incomplete live verification, not a passing mock.

To read normally retained development rows, start the backend (`npm start`) and
request `/api/films` and `/api/films/<local-id>`; existing `{success,data}` envelopes
and `artwork_url` column names are unchanged. A film only appears in screening
selection after scheduling, which is separate work.

## Provider references and attribution

See official TMDB [application authentication](https://developer.themoviedb.org/docs/authentication-application),
[movie details](https://developer.themoviedb.org/reference/movie-details),
[configuration/image URL construction](https://developer.themoviedb.org/docs/image-basics)
and [attribution guidance](https://developer.themoviedb.org/docs/faq).
Both websites now provide local approved TMDB logos and the required notice in
Movie data credits. The source and cache-retention policy were verified on
8 December; see [poster storage](POSTER-STORAGE.md). Actual commercial licensing
and deployed media/maintenance acceptance remain separate from this course's
local sandbox verification.

## Persistent posters — 8 December follow-up

The original database-only importer remains available when MEDIA_STORAGE_DIR is
unset. With an explicit persistent directory configured, imports now download
and validate posters before atomic database publication and expose RIO media URLs.
The server-only TMDB key stays private. A separate `npm run db:posters:tmdb`
command safely backfills existing imports, preserves manual artwork and reports
per-film outcomes. See [poster storage, current retention policy and verification](POSTER-STORAGE.md).
The earlier artwork_url table describes the historical external-URL-only path;
staff-managed text/artwork and managed media references take precedence on refresh.

## Runtime import and backfill — 9 December 2026

The existing movie-details request supplies `runtime` in minutes. New imports
retain whole minutes from 1 through 1000, matching staff film validation.
Missing/null/zero means unknown; malformed values fail validation before the
batch writes. No migration is required: `films.runtime_minutes` already exists.

Reimports fill a missing runtime only for provider-managed films without future
screenings. Known values and staff-managed records are preserved. The film row
lock and existing scheduling/runtime database triggers serialize concurrent edits
and screening insertion; future screenings block runtime changes. This guard is
conservative: it applies even when a screening only has its protected CEO place.
It does not implement #60's interval/overlap scheduling rules.

To backfill only missing runtimes, without refreshing titles, descriptions or
posters, run from `backend/`:

```bash
npm run db:runtimes:tmdb
npm run db:runtimes:tmdb -- --ids 550,603
```

The command uses the same explicit isolated-development/loopback database guard
and private server-side TMDB credentials as the importer. Each film is fetched
before a short transaction. Publication rechecks its version, missing runtime,
provider ownership and future screenings under a row lock. Output reports
`stored`, `unknown`, `skipped-screenings`, `stale` or `failed`; failed/stale results
set a nonzero exit status. Failures leave that film unchanged; other films can
succeed. Repeat runs do not write already known runtimes. Normal film version and
update timestamp changes invalidate stale staff forms; no staff actor is invented.
Bookings, charged amounts and historical records remain unchanged.

Local verification on 9 December retained all 76 film IDs, filled 68 missing
runtimes, and skipped five films with future screenings. A private full database
backup was created first. Eight unrelated business-table fingerprints stayed
identical. See [saved verification](../database/verification/tmdb-runtime-backfill.json).
Those five blocked runtimes require safe scheduling/runtime work; the importer
must not bypass the existing guard. No shared or deployed database was changed.

## Cache lifecycle

[Poster maintenance](POSTER-CACHE-MAINTENANCE.md) adds dry-run inventory, exact-source
refresh and reference-safe purge. Import downloads remain before the transaction;
file publication now occurs inside the coordinated reference transaction. Use
bounded import batches because downloaded bytes are retained until publication.
No retention renewal occurs without an actual validated download. Existing
local-target guards remain; these commands do not authorize shared backfills.
