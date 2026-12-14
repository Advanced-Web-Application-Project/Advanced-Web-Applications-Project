# Worldwide theatrical release preview

This is the first local milestone toward automatic catalogue imports. It discovers
and verifies candidate films without importing them, downloading artwork, opening
a database connection or enabling a job. The existing [explicit-ID importer](TMDB-IMPORT.md)
remains separate. Staff import controls and nightly scheduling are follow-on work.

## Run locally

Use Node.js 22 and the backend's installed dependencies. Keep the existing private
`TMDB_API_READ_ACCESS_TOKEN` in ignored `backend/.env`; optional `TMDB_TIMEOUT_MS`
is 1000–30000 milliseconds per provider attempt, default 8000. Only the official
HTTPS API is supported. A preview needs no `DATABASE_URL`, database mode or media
directory. The importer still enforces its original isolated-target safeguards.

From `backend/`:

```bash
npm run films:discover -- --help
npm run films:discover
npm run films:discover -- --from 2026-11-14 --through 2027-01-12
npm run films:discover -- --from 2026-12-13 --through 2026-12-13 --max-pages 5 --max-candidates 100 --max-requests 110 --max-seconds 45
```

Without explicit dates the window contains 60 civil dates: the past 30 including
today, then the next 30 excluding today. Boundaries are inclusive and use
Europe/Helsinki regardless of the machine's timezone. On 13 December 2026 the
window is 14 November 2026–12 January 2027. Both explicit dates are required
together; invalid/reversed dates and windows longer than 366 dates are rejected
before provider access.

The command writes JSON to stdout and incomplete/error notices to stderr. For a
JSON file, invoke the underlying Node command or use `npm --silent` so npm's own
script banner does not become part of the JSON. Shell redirection writes the
chosen output file; the preview itself creates no data or media files.
`DOTENV_CONFIG_PATH` can explicitly select a local environment file. Do not put
credentials in command arguments, output paths, URLs or browser configuration.

## What qualifies

Discovery uses `/discover/movie` with `release_date.gte/lte`, release types `2|3`,
adult/video exclusion and English metadata, with no region or original-country
restriction. It does not substitute a Finland list, streaming availability,
primary release-date filters or a first-50 now-playing list. Candidate pagination
uses provider primary-release-date ordering; final verified films are sorted by
their qualifying theatrical date and TMDB ID.

Each candidate's `/movie/{id}/release_dates` is checked across returned countries.
Only limited theatrical (2) or theatrical (3) records whose calendar dates lie
inside the window qualify. Premiere, digital, physical and TV dates do not.
Territory release dates are calendar labels, not Helsinki screening instants.
Old films with a newly dated theatrical re-release can therefore qualify. A film
appears once, with its matching countries, dates and types deduplicated.

The provider ID and `tmdb:<id>` identity are preview metadata, not new local film
IDs. Metadata completeness, actual RIO screenings and exhibition rights are not
established by a TMDB release record. Missing or changing provider data remains a
limitation; this feature cannot promise every real-world release is present.

## Budgets, partial results and cancellation

| Limit | Default | Accepted maximum |
| --- | --- | --- |
| `--max-pages` | 50 | 500 (provider page ceiling) |
| `--max-candidates` | 500 unique candidates | 10000 |
| `--max-requests` | 600 HTTP attempts, including retries | 11000 |
| `--max-seconds` | 120 seconds for the entire scan | 1800 |

There is one active request and at most four HTTP starts per second, including
retries. Existing transport timeouts and bounded 429/5xx retries remain; capped
`Retry-After` waits, request starts and response reads honor cancellation. Ctrl+C
or SIGTERM cancels the command. No retries occur after cancellation.

JSON includes the effective window/limits, provider page/result totals, pages and
HTTP attempts used, unique candidates, checked/unverified counts, verified films,
excluded candidates and structured issue codes. It contains no token or raw
provider error body.

| Exit | Status | Meaning |
| --- | --- | --- |
| 0 | `complete` | All advertised candidate pages/identities were traversed and checked or explicitly excluded without detected incompleteness. |
| 2 | `partial` | A budget, malformed data, duplicate/repeated page, changed provider totals or late failure left an incomplete scan. |
| 1 | `failed` | Invalid arguments/configuration or a failure before a usable discovery page. Invalid input may have stderr only. |
| 130 | `cancelled` | User cancellation; JSON retains already verified results where available. |

`complete` describes this provider traversal, not a transactional snapshot of
TMDB or a guarantee of worldwide coverage. Large windows can exceed defaults;
inspect the issue codes and use narrower date windows or explicit larger budgets.
A partial preview must never be treated as a complete import manifest. This
milestone does not expose an apply flag or automatically feed preview IDs to the
importer. Network failure never deletes or changes retained catalogue records.

## Verification

```bash
node --test tests/tmdbDiscovery.test.js tests/tmdbDiscovery.cli.test.js tests/tmdbImport.unit.test.js tests/tmdbImport.cli.test.js
npm run test:postgres
```

Unit tests use simulated provider responses for Helsinki date boundaries, worldwide
re-releases and release-type exclusion, pagination/duplicates/drift, budgets,
malformed responses, token redaction, timeouts and cancellation. The real CLI is
also executed from a path containing spaces with controlled transport and no
database configuration, checking complete/partial/cancelled exits and no media
files. PostgreSQL checks use uniquely named disposable databases to exercise the
unchanged import, catalogue, booking and showcase workflows; never target shared
or retained test data accidentally. Provider previews and simulated responses
must be reported separately. No browser/UI or deployed result follows from these
checks, and no nightly run or import is enabled here.

### Local checkpoint — 13 December 2026

The full isolated backend regression run passed 371 tests with no skips. Final
affected discovery/CLI/importer/showcase checks, including additional strict
timestamp and response-body cancellation cases, passed 45 tests with no skips.
Release-contract checks passed 30 tests. These local runs are separate from
hosted CI and from the following actual provider reads.

A real TMDB preview for 13 December 2026 completed all three advertised pages:
41 candidates checked, 12 with qualifying theatrical records, 29 excluded, 44
HTTP requests and no issues. A deliberately one-page preview of the 60-date
window verified 20 candidates and returned partial/exit 2 against 5600 advertised
results. These counts are dated provider observations, not fixed fixtures or a
complete scan of the default window. Neither preview imported films or downloaded
posters. No deployed verification or nightly scheduling is claimed.

References: [TMDB discovery](https://developer.themoviedb.org/reference/discover-movie),
[release dates/types](https://developer.themoviedb.org/reference/movie-release-dates),
[regions](https://developer.themoviedb.org/docs/region-support) and
[rate limits](https://developer.themoviedb.org/docs/rate-limiting).


## Importing a complete preview

The [local resumable import runner](TMDB-IMPORT-RUNS.md) accepts complete preview
JSON and keeps durable batch checkpoints. Partial scans remain invalid input;
the [checkpointed discovery runner](TMDB-DISCOVERY-RUNS.md) now saves daily
traversal and global verification before exporting a complete version 2 preview.
Staff controls and nightly scheduling remain separate.
