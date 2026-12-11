# Persistent manual posters — #59

## Current deployment entry point —11 December2026

Follow [the current Rahti release runbook](DEPLOYMENT.md) for customer/staff
image alignment, same-origin nginx API proxies, current schema/runtime gates and
reviewed digest promotion. Media PVC/restore and actual hosted acceptance remain
separate. Earlier dated verification below is historical evidence.

## Scope

Administrators can upload/replace posters for existing films without TMDB.
This milestone includes local storage, RIO media URLs, matching customer/staff
image rendering, validation, audit and app-replacement verification. Create the
film first, then upload its image. Poster upload saves only the poster; unsaved
text/runtime stays in the form. Configured imports now download posters before database publication, and a
repeatable backfill handles existing imported films. This does not prove deployed
Rahti persistence or complete all #59/#98 acceptance. Trailers remain optional and unchanged.

## Local configuration

Use an absolute directory outside source/build assets, for example:

```dotenv
MEDIA_STORAGE_DIR="/Users/unadrewn/Documents/School/Advanced Web Applications Project/RIO-customer/.local/media"
```

Set this in ignored `backend/.env`, preserving other settings, then restart
Express (`npm run dev` in `backend/`). Poster files live under `posters/` inside
that directory. `.local/` is already ignored by Git. No images are bundled into
frontend builds. An empty setting disables uploads with an actionable storage
error; existing film browsing stays available. A missing file falls back to the
bundled placeholder. Do not copy image files between worktrees implicitly.

`npm ci` in `backend/` installs the locked Sharp decoder. The supported runtime
remains Node.js 22; the package provides platform-specific optional binaries.
Install dependencies inside the target container rather than copying macOS
node_modules into Linux. The source Docker build has not been run on Rahti by
this milestone.

## Contract and validation

- `PUT /api/staff/films/:id/poster` uses the real staff session, origin/CSRF checks
  and `X-Film-Version` containing the film's current integer version. The body
  is the image bytes with Content-Type `image/jpeg`, `image/png` or `image/webp`.
  The existing session-aware transport sends the binary body without JSON encoding.
- The backend checks permission before reading/decoding the body, then locks and
  rechecks the current enabled administrator/session version in the publication
  transaction. Cashiers/anonymous callers cannot upload.
- Maximum input is 5 MiB and 8 megapixels. The decoder verifies actual format,
  rejects mismatched MIME types, invalid/truncated and animated images, and
  re-encodes to JPEG with metadata removed. SVG and arbitrary file uploads are
  unsupported. At most two decodes run concurrently; each decode is time-bounded.
- Output fits within 1200 × 1800 pixels without enlargement. A SHA-256 filename
  identifies the resulting bytes. File contents are written/synced to a private
  temporary file and atomically linked to the final name before publishing a
  database reference. Repeated identical images reuse the same file.
- The database transaction compares the film version and updates artwork_url,
  poster_media_key, actor/time and film_change_events together. It clears the
  provider source URL for a manual upload. Existing metadata, runtime, IDs and
  booking references remain unchanged. The existing trigger increments version.
- Failed decoding/storage/publication leaves the old film reference intact.
  A stale save returns 409 and requires reload. A timeout or invalid save response
  requires checking the current record before retry. Uploads do not delete old
  files; an interrupted/stale publication may leave an unreferenced file. Garbage
  collection is deliberately deferred and must never delete referenced media.
- `GET /api/media/posters/<sha256>.jpg` serves only currently referenced keys,
  with its validated image type, nosniff, restrictive CSP and immutable cache headers. Paths are
  generated; traversal is rejected and final-file symlinks are not followed.
  Disk paths and provider source fields are not exposed in the film response.
- Manual artwork URL changes clear a previous managed media key when the URL
  changes. Ordinary text edits preserving that URL retain its managed reference.

Both apps use deliberate copies of FilmPoster and the bundled SVG placeholder.
They resolve managed URLs against the configured backend origin when VITE_API_BASE_URL
is absolute. Staff legacy external-artwork previews remain supported until explicit backfill.
Customer movie details display only managed RIO poster URLs, preserving the existing
no-third-party-media request contract; legacy external artwork gets the local
placeholder until backfill. This milestone does not claim whole-catalogue
third-party independence.
Images are lazy-loaded, have stable 2:3 dimensions and scale within their panels.

## Production handoff — source configuration, not deployed evidence

The selected production storage is a filesystem volume. CSC documents
`standard-csi`/ReadWriteOnce PVC support:
https://docs.csc.fi/cloud/rahti/usage/storage/persistent/

`k8s/backend_media_pvc.yaml` requests an initial 1 GiB volume; the backend mounts it
at `/var/lib/rio-media`. Apply the claim before the backend. The backend remains
one replica and uses Recreate, following CSC guidance for updating workloads with
RWO volumes: https://docs.csc.fi/cloud/rahti/reference/faq/

The deployment owner must verify project quota, successful claim binding,
permissions for the actual container UID, read/write access, and image delivery
through the deployed API route. Do not use emptyDir or the image filesystem for
this path. Do not delete the PVC during deployment/rollback. The Recreate strategy
introduces a short API interruption during replacement; multiple backend replicas
would need a revised storage/deployment design.

Back up the media directory independently alongside PostgreSQL references.
Recovery must restore compatible media and database records. Missing images must
show a placeholder while recovery is performed. Verify both sites after replacing
the backend Pod, using fresh browser cache. No Rahti resource is created, modified,
or claimed verified by committing these manifests.

## Verification

`backend/tests/films.postgres.test.js` runs real HTTP/session/PostgreSQL upload,
wrong-role/CSRF, invalid/oversized image, stale edit, failed replacement,
deduplication and complete Express-instance replacement checks. It uses a temporary
media directory and disposable database. `posterStorage.test.js` checks pixel
limits and symlink/traversal rejection. Staff tests cover binary transport and
preserving unsaved text during upload. Customer tests cover retained artwork,
local fallback, lazy loading and stable dimensions. No live TMDB/media request is
needed for these tests; the images are generated fixtures.

Run backend `npm test` with the established guarded test database variables, and
`npm test`, `npm run lint`, `npm run format:check`, `npm run build` in each frontend.
Distinguish local real workflows from mocked component tests and hosted evidence.

## TMDB downloads and backfill

The existing server-only TMDB key in backend/.env is reused. No image-generation
service is called. With MEDIA_STORAGE_DIR configured, `npm run db:import:tmdb --
--ids 550,603` prepares all metadata and poster files before the atomic database
batch. Any metadata/poster failure prevents that batch from changing database
records. Missing upstream posters preserve prior artwork. Staff-managed text and
manual posters remain protected.

For existing imported films, run from backend/ against the explicitly guarded
isolated development database:

```bash
npm run db:posters:tmdb
# Or restrict by TMDB IDs:
npm run db:posters:tmdb -- --ids 550,603
```

Backfill reports per-film stored/stored-manual/stale/failed/no-poster/skipped-manual results.
It fetches the current poster path from TMDB, never trusts arbitrary stored URLs,
and changes only the poster reference when the expected film version still
matches. Metadata/runtime/history/IDs stay intact. A failed fetch keeps that
film's last good reference; other per-film results are reported separately.

Unmanaged legacy provider URLs may follow TMDB's current poster even when its
path has changed. A manually selected legacy `https://image.tmdb.org/t/p/w500/`
image instead downloads that exact selected image, without substituting current
provider artwork. Its stored `poster_source_url` stays null so future provider
refreshes continue to recognize manual ownership. Existing managed manual images
and other manual URLs remain protected. Customer fallback remains local; it does
not fetch external image URLs directly.

Downloads allow only HTTPS image.tmdb.org/t/p/w500 paths, reject redirects and
credentials/query strings, and bound total bytes and timeout. The API key is
sent only through the existing official API client, never to the image host.
Actual file content is decoded/validated, but provider bytes remain unmodified;
provider objects have tmdb-prefixed filenames. A private sidecar records source
and fetched time; manual images continue using safe JPEG re-encoding.

On 8 December the official terms were read directly at
https://www.themoviedb.org/api-terms-of-use (page dated 20 October 2023).
They cap caching at six months and require attribution. Provider files older
than 180 days stop serving until refreshed. Operators must refresh before that
limit and arrange compliant removal of expired/unreferenced cache files; operator-invoked inventory/refresh/purge is now implemented in
[cache maintenance](POSTER-CACHE-MAINTENANCE.md). Automatic scheduling and hosted
execution are not supplied by that local milestone.
Do not treat retained cache files as an unlimited archive. This is a remaining
release operation, not a claim that refusing HTTP delivery deletes cached bytes.

Both sites include local copies of the unmodified approved TMDB logo and the
required non-endorsement notice in Movie data credits. Logo source:
https://www.themoviedb.org/about/logos-attribution
The logo is a bundled attribution asset; downloaded movie posters remain outside
Git and frontend builds.

## Remaining #59 work

Local external-host-blocked fresh-browser workflows are recorded in the later
[provider-fallback evidence](STAFF-MVP-PROVIDER-FALLBACK.md). Local cache lifecycle
commands are now implemented and verified in [maintenance](POSTER-CACHE-MAINTENANCE.md).
Actual Rahti media persistence, hosted maintenance and recovery still require
#98/#67 evidence. Local tests,
actual provider checks and deployed verification must remain distinct. Trailers
remain optional. No shared or retained database backfill is performed implicitly.

## Verified result — 8 December 2026

- 257 backend tests passed with no skips, including real PostgreSQL/HTTP poster
  publication, permissions, failed uploads, stale versions, deduplication and app
  replacement. Atomic metadata-import failure and original provider bytes passed.
- Staff: 45 unit and 65 component tests passed. Customer: 27 unit and 112 component
  tests passed. The final concurrent runs hit timeouts in unrelated tests; both
  component suites passed with --maxWorkers=1, without raising their test timeout.
  Verification used temporary source copies with locked dependencies.
- Both frontend lint and production builds passed. Changed-file formatting passed.
  The existing whole-staff-format discrepancy in tests/session.test.js is unrelated
  and remains unchanged.
- Actual TMDB API/image-host requests using the existing private key imported one
  film/poster in a disposable database. Its original 500×750 provider WebP was
  served through RIO. No paid image-generation service was used.
- A real browser uploaded a fixture poster in staff; the customer city/screen/movie
  flow loaded the same RIO image URL. After replacing the backend process while
  retaining PostgreSQL/media, a unique uncached browser image URL still loaded.
  HTTP bytes matched the file on disk for both the manual and TMDB image.
- Desktop upload/display passed. The attempted viewport override left the actual
  browser at 1280px, so a real narrow-screen check remains unverified. Responsive
  layout/scalable CSS is implemented; #98 must finish the browser width check.
- No migration, retained development/shared database write or Rahti operation was
  performed. The ignored local environment received only MEDIA_STORAGE_DIR;
  other private settings were preserved.

See [secret-free workflow evidence](../database/verification/poster-storage.json).

## Acceptance follow-up — 9 December 2026

The [acceptance audit](FILM-ACCEPTANCE.md) records partial real provider-blocked
browser/HTTP evidence and full local process replacement. It explicitly retains
the fresh-context/browser-upload/reservation gaps; these are not silently marked
complete. The deployment teammate has a [Rahti verification handoff](FILM-RAHTI-HANDOFF.md).
Historical results above remain dated evidence rather than current deployment claims.
