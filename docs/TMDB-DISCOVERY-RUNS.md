# Resumable worldwide release discovery

This local CLI saves discovery progress across the selected release window. It
enumerates each day, deduplicates TMDB identities across days, then verifies each
unique candidate against the entire frozen window. It writes discovery metadata
only. [Staff review](STAFF-FILM-IMPORT-REVIEW.md) can inspect these saved records.
[Staff-controlled local scan invocations](STAFF-RELEASE-SCANS.md) can explicitly
start/resume this engine when enabled. Film import, poster storage and nightly
scheduling remain separate.

## Setup and commands

Use Node.js 22, backend dependencies, migration `0030` and an explicitly intended
isolated local PostgreSQL target. The configured URL and actual connected server
must pass the existing loopback `rio_dev`/`rio_test` name and
`RIO_DATABASE_MODE=isolated-development` checks. The command never migrates or
adopts a database automatically. See [database setup](../database/README.md).

Start/resume needs the private backend `TMDB_API_READ_ACCESS_TOKEN`. Status/export
needs no provider token. Discovery needs no media directory and downloads no
posters. Tokens never belong in arguments, output, database records or frontend
configuration. Only the official TMDB API is supported.

From `backend/`:

```bash
npm run films:discover:run -- --help
npm run films:discover:run
npm run films:discover:run -- --from 2026-11-15 --through 2027-01-13 --max-days 1
npm run films:discover:run -- --resume <run-uuid>
npm run films:discover:run -- --status <run-uuid>
node src/features/films/discoveryRunCli.js --export <run-uuid> > /tmp/rio-complete-preview.json
npm run films:sync -- --preview /tmp/rio-complete-preview.json
```

Check export's exit status before importing its file. Direct Node invocation
avoids npm's script banner when redirecting JSON. Export emits no preview when
incomplete/stale; a shell-created empty file is not a valid preview.

The default window is 60 Helsinki civil dates: past 30 including today plus next
30 excluding today. On 14 December 2026 it is 15 November 2026–13 January 2027.
Explicit paired dates can cover 1–60 inclusive dates. Resume keeps those dates,
worldwide scope, English metadata, query version and database identity unchanged
across midnight. The original [database-free preview](TMDB-RELEASE-DISCOVERY.md)
retains its existing contract, including explicit windows up to 366 dates.

## Work, limits and recovery

Start prints its UUID and progress to stderr; command/status results are JSON on
stdout. A run uses the same guarded connection for coordinator ownership and
checkpoint transactions. Discovery and [imports](TMDB-IMPORT-RUNS.md) share a
database-scoped advisory lock; only one coordinates at a time. Status reads remain
available and distinguish the active run. Another feature's saved records are not
changed just to recover a discovery run.

Each day is accepted only after all its advertised pages/identities validate.
Candidate IDs and the day's complete checkpoint commit atomically. Partial days
restart from page one; completed days survive restarts. Changed totals, duplicate
or malformed rows and short/missing provider results do not become complete days.
A failed day remains visible while other dates can progress. Each date is tried
at most once per invocation; explicit resume retries incomplete dates.

Verification starts after **all** days are complete. A global candidate has one
saved inclusion/exclusion outcome, even if it appeared on many dates. Its release
records are checked across the full root window using the existing theatrical
type 2/3 and calendar rules. Expected cross-day overlap is counted as overlap,
not corruption. Conflicting adult/video observations require fresh details;
adult/video films remain excluded. Successfully checkpointed verification is
reused. Failed/uncommitted requests can repeat safely after interruption.

| Option                                             | Default | Maximum |
| -------------------------------------------------- | ------- | ------- |
| `--max-pages` per day                              | 50      | 500     |
| `--max-candidates` per day                         | 500     | 10,000  |
| `--max-requests` per invocation, including retries | 600     | 11,000  |
| `--max-seconds` per invocation                     | 120     | 1,800   |
| `--max-days` attempted per invocation              | 60      | 60      |
| `--max-checks` per invocation                      | 10,000  | 10,000  |

The global union is capped at 10,000 candidates. Stored progress and exported JSON
are bounded at 16 MB; conservative storage accounting may reach its limit before
the exported representation would. Limits fail explicitly, never truncate data.
Provider JSON starts are serial and paced to at most four/second. Request counts
reserve an attempt immediately before the HTTP call; a crash between reservation
and transmission can leave a reserved attempt with no completed request.

Explicit resume can change invocation budgets within these ceilings, but cannot
change the saved root window/query/target or remove hard limits. Time/request/work
stops retain progress. Ctrl+C/SIGTERM cancels provider work and prevents a partial
day/check from being accepted. PostgreSQL transactions finish or roll back
atomically; dead sessions release ownership. No catalogue or media records are
written by discovery, including on failure.

## Completion, freshness and preview format

`complete` requires exact date coverage and a verified inclusion/exclusion for
every accepted unique candidate. Status separates failed days and their codes,
pending work, unique/checked candidates, cross-day overlap, request attempts and
timestamps. It does
not promise every real-world release or an atomic snapshot of TMDB.

Runs expire 24 hours after creation. Stale runs can be inspected but cannot resume
or export; start a new run instead. Future timestamps beyond five minutes of clock
skew refuse validation. A copied/restored database with a different name/OID or an
unknown query version needs a new run. These are local snapshot rules, not a
nightly refresh or lookback policy.

Export uses version 2 `partitioned-discovery` preview JSON with actual per-day
totals/ID membership, the global union, outcomes and checked timestamps. It does
not invent one provider page count for a union of queries. Import validates
coverage, memberships, identities, counts, release records, freshness and size,
then normalizes it into the existing import runner's frozen worklist. Legacy
version 1 input remains supported with its existing validation. A digest records
provenance; it is not signed attestation by TMDB.

Exit statuses are 0 complete, 2 unfinished/stale, 1 failure, 130 cancelled. Export
of an incomplete run fails nonzero with no preview. Fix/retry its recorded problem;
do not combine partial files or relabel them complete.

## Verification and provider limitations

```bash
node --test tests/tmdbDiscoveryRun.test.js
npm run test:postgres
npm run verify:tmdb:discovery
npm run verify:tmdb:discovery -- --sample-only
```

The verifier uses generated disposable local PostgreSQL/media. Default mode
attempts actual 60-day traversal and then small two-day import integration. The
separately labeled `--sample-only` mode verifies only two-day discovery/export,
import, stable completed resume and retained API/poster reads without upstream.
It is not full-window acceptance. `--keep-failed` explicitly retains only a
generated diagnostic fixture on failure and prints its generated name/path for
operator cleanup; normal success removes its fixtures.

Controlled-provider tests cover a real killed CLI process across 60 dates,
checkpoint rollback/resume, membership deduplication, request/storage limits,
stale/target/version refusal, contention, day failures and legacy importer
compatibility. These are distinct from actual provider results.

An actual scan on 14 December 2026 accepted 59 of the 60 dates and retained 5,389
unique candidates. TMDB advertised 7 candidates for 22 December but returned 6;
repeated reads and alternate sort orders showed the same mismatch. That date
remained `INCOMPLETE_PROVIDER_TRAVERSAL`, global verification/export stayed blocked,
and the run was not presented as complete. Provider totals are not corrected or
missing candidates invented by RIO. Positive full-window provider acceptance
therefore remains incomplete for that observed catalogue state.

The query uses [TMDB discovery](https://developer.themoviedb.org/reference/discover-movie)
and [per-movie release records](https://developer.themoviedb.org/reference/movie-release-dates).
No shared database, deployment, provider account setting or nightly job is changed
by source merge. Source release preparation explicitly requires schema `0031`;
adoption on another target and release-baseline approval remain separate work.

### Separate actual integration checkpoint — 14 December 2026

The 14–15 December two-day workflow completed 81 candidate checks, qualified/imported
31 films and served 29 retained posters. Explicit interruption/resume, completed
rerun with no new requests, stable import IDs and local API reads with upstream
blocked passed. Its generated database/media were removed. This is separate from
the incomplete 60-day provider traversal described above.
