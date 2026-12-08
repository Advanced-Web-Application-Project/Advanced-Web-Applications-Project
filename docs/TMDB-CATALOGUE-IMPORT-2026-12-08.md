# Local TMDB catalogue import — 8 December 2026

The user approved both all Finland Now Playing results and the first 50 worldwide
Now Playing results, in provider order using en-US. Finland returned 34 films;
worldwide contributed 50, with 11 overlaps: 73 unique TMDB identities. This is
not a chronological release-date ranking or a real RIO screening programme.

## Verified local result

The guarded local rio_dev catalogue now has 76 films: 64 inserted and nine updated.
All 73 requested films were verified through real Express film routes reading the
retained local database. All 71 managed RIO posters returned HTTP 200; three image
responses matched the stored bytes. Seventy-two posters were downloaded, but the
existing artwork choice for The Hunger Games: Sunrise on the Reaping was preserved.
Mikkelin aikamatka has no TMDB artwork and uses the bundled placeholder.

No screenings were created. The existing importer does not populate provider
runtime: 72 selected films still need known positive durations before scheduling.
Existing film IDs, runtimes, staff text and manual posters were preserved.

## Preservation and recovery

A complete private backup restored successfully into disposable PostgreSQL 18.
The full import and repeat were rehearsed without duplicate films. Fingerprints
for bookings, tickets, screenings, seats, screens, cities, prices and users stayed
unchanged after the retained-local import.

The first real publication rolled back because an offloaded PostgreSQL free-space
map read as empty. The user explicitly approved VACUUM (FULL, ANALYZE) public.films.
It was rehearsed first, then run only on local rio_dev with a 3-second lock timeout
and 30-second execution timeout. Every film field remained unchanged. Publication
then succeeded. No migration or shared/CSC/Rahti database was changed.

Backups and private prepared records remain in ignored
.local/backups/tmdb-now-playing-50-2026-12-08-*; never commit them. Poster files
remain in the configured ignored MEDIA_STORAGE_DIR, outside source/builds.
TMDB credentials stayed private. No image-generation service was used.

## Required source follow-up

Rehearsal exposed a provider-poster change that could publish a RIO URL without
its managed key for an older importer-managed film. A corrected verification copy
and real PostgreSQL regression passed. The working files were cloud-offloaded,
so the exact fix was saved instead of overwriting unreadable originals:

`/Users/unadrewn/Documents/ChatGPT/DIN-AWAP/rio59-poster-publication-fix.patch`

On resuming, both files became readable and the patch passed git apply --check.
The correction and its real PostgreSQL regression were applied to the working
feature/59-persistent-posters branch. The patch above is now a review/backup
artifact, not a pending step. Focused film/import/poster checks were rerun against
disposable databases. No commit/push/merge was performed.

Cloud offloading of active PostgreSQL files still needs a permanent remedy;
the film-table rebuild did not relocate the cluster or change macOS settings.

See [import evidence](../database/verification/tmdb-now-playing-catalogue.json)
and [poster storage](POSTER-STORAGE.md) for retention/deployment limits.
No commits, pushes, merges or GitHub issue changes were performed.
