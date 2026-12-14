# Resumable local TMDB imports

This explicitly invoked local runner imports a **complete saved worldwide
theatrical preview** in small atomic batches. It reuses the existing
[film importer](TMDB-IMPORT.md), provider IDs and managed poster storage. It adds
no import execution endpoint, nightly task or hosted importer. Administrators can
inspect saved outcomes in the separate [read-only review workspace](STAFF-FILM-IMPORT-REVIEW.md).

## Prepare and start

Use Node.js 22, an explicitly intended isolated local database, the current migration chain through `0030`
and the existing [database setup](../database/README.md). Configuration uses
`RIO_DATABASE_MODE=isolated-development`, a loopback `DATABASE_URL` with a
`rio_dev`/`rio_test` name (optional lowercase suffix), the private backend
`TMDB_API_READ_ACCESS_TOKEN`, and an absolute `MEDIA_STORAGE_DIR` for managed
posters. Both configured and actual connected targets are checked. The CLI never
migrates a database, changes a hosted target or accepts a custom TMDB base URL.

Run from `backend/`. Example discovery uses an explicit small date window:

```bash
node src/features/films/discoverTmdbCli.js --from 2026-12-13 --through 2026-12-13 > /tmp/rio-preview.json
npm run films:sync -- --preview /tmp/rio-preview.json
```

Check discovery's exit status and JSON `complete` flag first. The runner refuses
partial/failed/cancelled previews, inconsistent traversal/counts, duplicate IDs,
invalid windows or non-theatrical qualifying records **before catalogue writes**.
It accepts regular JSON files up to 16 MB, excluding symlinks. Use the direct Node
discovery command when redirecting JSON; npm's normal script banner is not JSON.
Validation verifies the preview's structure and completeness claims, not a
cryptographic attestation by TMDB. Fresh provider details/releases are checked
again before each batch.

The initial worldwide target remains past 30 Helsinki dates including today plus
the next 30 dates. Large discovery windows can exceed provider/page/candidate/time
budgets. This runner does not combine partial scans or silently import their first
results. [Checkpointed discovery](TMDB-DISCOVERY-RUNS.md) now performs daily enumeration
and global verification. It exports a version 2 preview only when every day and
candidate is complete and fresh; version 1 small-window previews remain supported.

## Batches, status and resume

The command prints the new run UUID to stderr immediately after creating it. JSON
results go to stdout. Copy that UUID into the following commands:

```bash
npm run films:sync -- --status <run-uuid>
npm run films:sync -- --resume <run-uuid>
```

The default batch size is 10 films, with at most 10 batches per invocation. Start
with `--batch-size 1` through `10`; its value is fixed for that run. Use
`--max-batches 1` through `1000` on start/resume to bound an invocation. If work
remains, it stops as `interrupted` and requires explicit resume. Provider JSON
requests are serial with at most four starts/second, including bounded retries;
existing poster download/byte/decode timeouts and size limits apply. At most ten
film originals are prepared per batch (5 MB maximum each), not the entire list.

The saved ordered worklist, preview titles, date window, input digest and batch
size are retained in PostgreSQL. Resume uses that saved worklist, even if the input
file has changed or disappeared. Runs are bound to their actual database name and
OID; a copied/restored database with a different identity needs a new run. Status
does not require a provider token or a media directory and can be read while an
import is active. It reports whether a database-wide coordinator is active; a
disconnected `running` record is presented as `interrupted`.

Only one runner coordinates imports in an isolated database at a time. Its session
advisory lock and catalogue transactions use the **same connection**, so losing
the coordinator cannot leave a separate connection continuing catalogue writes.
Existing manual edits/imports still use their shared publication/schedule locks
and provider-identity constraints.

## Preservation and recovery

Each batch's film changes and item checkpoints commit in the same PostgreSQL
transaction. A late write/checkpoint failure rolls back the whole batch. Earlier
committed batches remain. Failed items stay retryable; explicit resume retries
pending/failed items only. Completed runs make no provider calls or film writes
when resumed. Starting a new run from the same preview is a new refresh, with
stable local IDs rather than duplicate TMDB identities.

Cancellation stops further batches and aborts provider work before a transaction.
If the catalogue transaction has begun, its bounded atomic unit completes or
rolls back before stopping; cancellation does not interrupt `COMMIT`. After a
crash or uncertain commit response, inspect status/resume: terminal checkpoints
are never reset or replayed. A dead connection may leave the stored run state as
`running`; durable item outcomes determine what remains.

- Provider-managed metadata can refresh; staff-managed text and manual posters
  remain protected by the existing importer. Known runtimes remain unchanged;
  unknown runtimes stay null until validated. Screening/booking/pricing history
  and film IDs are retained.
- Archived provider identities are skipped under the same locks used by archive
  operations, including an archive while provider data is being fetched. They are
  not restored or modified by this runner.
- New provider identities whose current or preview title matches an unlinked
  local title after removing punctuation/spacing and folding case are marked
  `needs-review`. This conservative exact normalization is not fuzzy matching;
  it may flag different films with the same title and does not detect every
  alternate-language/title duplicate. No title-based linking/merging is performed.
  Review resolution UI is deferred; terminal review items are not silently retried.
- Films that have become adult/video or lost their qualifying theatrical release
  are explicitly skipped. Provider/media failures are retryable failures, not
  silently treated as missing films. Error output stores safe codes, not raw
  upstream/database bodies or credentials.
- Filesystem publication is **not** a PostgreSQL transaction. A rollback can leave
  unreferenced content-addressed originals/provenance on disk. Resume reuses safe
  originals; it never deletes referenced media. Existing reviewed cache maintenance
  remains responsible for eligible unreferenced files.

`complete` means all saved items have a terminal outcome, including skips/review;
it does not mean every item became a film or every worldwide release was found.
JSON contains separate `inserted`, `updated`, `skipped`, `needs-review`, `pending`
and `failed` counts, per-item reasons/local IDs, remaining count and safe run errors.
Exit statuses are 0 for complete without review, 2 for unfinished work or review,
1 for failure and 130 for cancellation. Expected interrupted exit 2 is not success
for shell pipelines. Use explicit status, rather than blindly starting a new run.

## Verification

```bash
node --test tests/tmdbImportRun.test.js
npm run test:postgres
npm run verify:tmdb:sync -- --date 2026-12-13
```

The PostgreSQL suite uses generated disposable databases and controlled providers.
It covers additive upgrade/no-op migration, batch bounds, atomic checkpoint
rollback, competition, cancellation, connection loss, a real killed CLI process,
resume after a changed input file, simulated loss of a real commit response,
archive races, manual metadata/match protections and real image-validation failure.
These are not actual external-provider results.

`verify:tmdb:sync` uses actual TMDB discovery/details/releases/posters for a complete
one-day preview of 2–20 eligible films. It creates its own database/media, stops
after one film, resumes and verifies stable completed reruns/status. Local Express
film/poster reads then work while upstream requests are blocked. Temporary data is
removed. On 14 December 2026, the 13 December window checked 41 candidates and
imported/served 12 films and posters. This is local provider evidence, not deployed
or whole-60-date catalogue verification. A missing token/incomplete preview/provider
failure is failed acceptance, never substituted with simulated success.

Migration `0029` and the explicit source release gate are separate from adoption
on another database. No live migration, baseline update, Rahti import or nightly
schedule is implied by these commands or source merge.
