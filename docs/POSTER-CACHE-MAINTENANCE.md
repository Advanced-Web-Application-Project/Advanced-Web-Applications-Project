# Poster cache maintenance — #59

The existing provider cache stops serving at 180 days. Maintenance adds inventory,
explicit refresh and physical cleanup without changing that ceiling, film IDs,
manual image choices or historical booking data. It does not certify Rahti media
persistence, disaster recovery or completion of all #59 criteria.

## Commands and target

From `backend/`, select the existing private `DATABASE_URL`,
`RIO_DATABASE_MODE=isolated-development` and absolute `MEDIA_STORAGE_DIR`.
Commands require a loopback rio_dev/rio_test database and verify the connected
server/name. Source/build directories are rejected; an ignored `.local/` media
folder or an external directory is allowed. No TMDB API token is needed because
refresh fetches the exact recorded image URL, not movie metadata.

```bash
npm run db:posters:maintain
npm run db:posters:maintain -- --action refresh
npm run db:posters:maintain -- --action purge
npm run db:posters:maintain -- --action refresh --keys <tmdb-image-key> --apply
npm run db:posters:maintain -- --action purge --keys <tmdb-image-key> --apply
```

Inventory is always read-only. Refresh/purge also default to dry-run: no network
fetch, filesystem mutation or database write occurs. `--apply` is required for
changes. Optional comma-separated `--keys` selects at most 100 unique valid image
keys; unknown/duplicate flags and traversal keys fail closed. Prefer small reviewed
batches. JSON output contains keys, age/state, film IDs, eligibility and results;
connection details, credentials and private filesystem paths are omitted.

One database must own the configured media directory. Use matching updated
backend/import/backfill processes before applying maintenance; do not run it
alongside older writers or independent scripts that bypass publication locking.
The CLI intentionally rejects shared/production targets. Do not bypass these
checks to run a hosted job; production execution needs a separately reviewed
operator arrangement and the [Rahti verification handoff](FILM-RAHTI-HANDOFF.md).

## Inventory and refresh

Inventory joins filesystem media with both `poster_media_key` and recognizable
relative/absolute/encoded artwork references. It reports fresh, due (150 days),
expired (180 days), missing, manual, invalid and ambiguous states. Missing manual
uploads are reported but never fetched from TMDB. Symlinks, oversized/corrupt
metadata, invalid sources and content/key mismatches are held for review.

Refresh becomes eligible at 150 days, or for a missing managed image with valid
provenance. A bounded HTTPS download of the exact stored TMDB w500 URL must
succeed and decode before fetch age is renewed. No API lookup substitutes TMDB's
current poster for a manually chosen image. Original provider bytes remain
unchanged. Manual uploads are excluded.

Sidecars now retain distinct source URLs when identical bytes deduplicate to one
key. Ambiguous/incomplete provenance, a mismatch with a film's known provider
source, or an artwork-only legacy reference blocks automatic refresh. Inspect
and explicitly replace/reupload the desired poster rather than guessing its
origin. Legacy single-source sidecars remain readable. A source URL is provenance,
not permission to download arbitrary hosts or extend retention without fetching.

A successful refresh with identical bytes renews only cache metadata. Changed
bytes create a new content-addressed image and update still-matching managed film
references atomically. IDs, text, runtime, manual ownership (`poster_source_url`
remaining null), and booking history are preserved. Changed media references can
advance film versions, so open staff edits must explicitly reload/review. A
concurrent choice change makes the refresh stale rather than overwriting it.

Failures retain the previous reference/image; they do not renew age by touching a
file. A failed database publication can leave a newly downloaded unreferenced
file for later cleanup. Filesystem publication is not rolled back with PostgreSQL.

## Purge and concurrency

Purge removes only expired, unreferenced `tmdb-*` images and their regular
sidecars. It never deletes a referenced image, a manual upload, a fresh cache
entry, a symlink or an unrecognized file. Expired referenced images are kept for
refresh or explicit operator replacement; an upstream outage does not justify
silently deleting them. Invalid provenance remains visible for manual review.
Missing/orphan sidecars can remain and are reported, not blindly removed.

All application media publishers acquire the common PostgreSQL transaction lock
before filesystem creation and keep it through reference commit. This includes
manual upload, import and backfill; sidecar provenance updates are serialized too.
Maintenance uses the same lock plus a film-table write lock, then rereads references
and file identity before unlinking. A dry-run is not permission to reuse a stale
reference snapshot. Direct privileged database/filesystem writers must follow the
same contract or remain stopped during maintenance.

Lock waits are bounded. Failure/stale/blocked refresh results produce a nonzero
CLI exit. Purge can partially remove an unreferenced image before a sidecar unlink
fails; it reports failure and a subsequent inventory shows the remaining artifact.
No database reference is cleared to make an image eligible for deletion.

## Verification

See [sanitized evidence](../database/verification/poster-cache-maintenance.json).
Unit cases use real temporary files and controlled provider responses. PostgreSQL
cases use generated databases and actual locks, imports/backfill, rollback and
CLI processes. Races exercise both publisher-first and cleanup-first order and
observe real advisory lock waits.

A separate actual public TMDB image-host check uses synthetic fixture age, then
runs the real CLI dry-run/apply refresh and reads identical stored bytes through
RIO's HTTP media route. It does not call the TMDB metadata API, alter retained
media, or establish hosted/provider-wide acceptance.

The existing 180-day project policy is preserved. Automated access could not
re-read the official terms during this run; the earlier dated terms review is in
[poster storage](POSTER-STORAGE.md). No new retention-rights claim is made.
