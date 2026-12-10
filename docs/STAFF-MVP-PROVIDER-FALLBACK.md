# Provider-independent staff verification — #98 / #59

## Scope

Use the actual customer/staff production builds, Express services and a generated
PostgreSQL 18 database. No shared or retained development data is migrated,
seeded or reset. No schema migration or new business service is introduced.

The local run is separate from the deployment teammate's Rahti PVC, container
replacement and recovery evidence. Keep #59 and #98 open until their remaining
criteria are verified. TMDB cache refresh/purge remains required release work.

## Repeatable setup

Build both apps with `VITE_API_BASE_URL=/api`. From `backend`, configure these
values privately in the shell (the verifier deliberately does not load `.env`):

```bash
export TEST_DATABASE_URL='<approved loopback rio_test or rio_dev source>'
export RIO_DATABASE_MODE=isolated-development
export RIO_TEST_POSTER_FILE='<absolute path to an existing tmdb-<hash> image>'
node scripts/verify-provider-fallback.js
```

The selected retained image needs its original adjacent `.json` sidecar. The
verifier checks its content hash, provider host and current storage age policy.
It copies the exact original bytes and sidecar, preserving `fetchedAt`; this is
not a new TMDB fetch or an extension of retention rights. Film text/runtime is
clearly synthetic fixture data, not a claim about the image's depicted film.
A separate 400×600 PNG is generated solely as a manual-upload test fixture.
Neither image enters Git or a frontend bundle.

The existing staff MVP fixture provisions generated administrator/cashier
accounts, inventory, demo prices and four future listings. The parent replaces
the entire backend child process using the same generated DB, storage and
session configuration. Private configuration travels over IPC, never argv or
stdout. The child does not inherit application credentials. Paid records remain
explicitly simulated; no payment ledger/provider event is produced.

The verifier prints staff/customer loopback URLs and an owner-only private
access file in ignored `.local/verification/<generated database>/`. Read its
credentials and upload fixture path locally. Never share or commit that file.
The HTTP check uses the first screening; choose another for browser reservation.

## Provider denial and limits

Each verification gateway applies self-only browser connections, images,
scripts and fonts, with external frames/media denied. `/__provider-probe` makes
real blocked attempts against TMDB API, its image host, YouTube and an unrelated
host. It displays actual browser CSP violations and records only approved host
and directive values. All app/gateway responses disable HTTP caching.

The backend worker rejects non-loopback `fetch` before transport and refuses
redirects. Explicit startup probes record denied hosts. These are denials, not
invented successful provider responses. This verifies these app pages and the
worker's fetch transport; it is not an OS-wide firewall or Rahti network policy.
Navigating elsewhere in Safari is outside the page's policy.

A fresh private window is still required: new origins and `no-store` alone do
not prove an empty browser cache. Never relabel HTTP integration or synthetic
component responses as browser evidence.

## Browser workflow

1. Open a fresh private window and visit `/__provider-probe` on **both** origins.
   Verify TMDB/API/image, YouTube and unrelated-host denials before visiting RIO.
2. Sign in as the disposable administrator. Check the retained poster and local
   placeholder. Create a film, edit its metadata, choose the generated PNG using
   the native file chooser, and explicitly upload it. The editor must survive
   chooser/focus revalidation. Observe saved version and own-media image.
3. As the correct-city cashier, select an unused fixture screening/date, choose
   an eligible adult seat plus child wheelchair place, enter an `.invalid`
   contact, review the EUR 18 quote and confirm. Read the stored booking details.
4. In the customer app select the same city/screen/film/showtime. Check retained
   title/description/poster and shared unavailable places. Select another free
   place and check a server quote. Do not start a payment for this milestone.
5. Send `SIGUSR2` to this verifier's parent PID (find the exact process locally).
   This replaces the full backend process again, comparing all film, screening,
   booking, ticket and audit rows plus every referenced image hash. Wait for its
   explicit pass/failure output. Reload the browser and verify images and the
   saved reservation remain usable. This is local process evidence only.

Film revalidation now keeps its hidden draft/native input only for the same
server-verified account, role, city and session. Protected requests are blocked
while checking. Failed/expired/changed sessions and sign-out discard it; writes
are never replayed. Other staff pages keep their existing clearing behavior.
See [staff session behavior](STAFF-APP.md).

Stop with Ctrl+C. Cleanup waits for any replacement check, saves sanitized
`provider-http-evidence.json`, removes the private access file/media and drops
only the generated database. Forced termination cannot guarantee cleanup.

## Focused automated checks

```bash
node --test tests/providerFallback.test.js tests/staffMvp.test.js
```

Set private `TEST_DATABASE_URL` for real integration; without it the integration
case skips and is not acceptance evidence. The test generates a synthetic
provider-format cache fixture unless `RIO_TEST_POSTER_FILE` supplies an actual
retained original. That synthetic image proves storage/HTTP behavior, not a live
TMDB download. The browser verifier always requires a retained original.
Transport/gateway unit tests use controlled responses. Integration uses real
HTTP, sessions/CSRF, Express, image decoding/storage, PostgreSQL and separate Node
processes. It verifies manual create/edit/upload, invalid/stale upload preservation,
matching EUR 18 customer/staff quotes, idempotency, contact/actor/deadline,
customer availability and byte/record persistence across replacement.

The staff component regression reproduces the original lost draft/file and
checks same-session recovery, blocked mutations while checking, and clearing on
failed/expired/changed sessions. These component responses are mocked.

## Current run

The original component regression failed before the fix and passed afterward.
Staff checks: 47 unit and 83 component tests, lint and production build passed.
Six focused backend checks passed with zero skips against disposable PostgreSQL.
Source/dependency copies in `/tmp` were used to avoid cloud-file stalls; unchanged
application source/migrations were compared with the checkout before the run.
The local browser milestone is now complete. In a newly opened Safari private
window, both previously unused app origins recorded the expected API/image/frame
denials. Staff created and edited film 5, selected the generated PNG using the
native chooser, retained the editor/file and explicitly uploaded version 3.
Missing artwork showed the bundled local placeholder before upload.

The Tampere cashier confirmed booking 10 on the 200-seat screen: seat 3 adult
plus W1 child, EUR 18, with the stored two-hour deadline. Real PostgreSQL
corroborated the separate contact/staff actor, null customer account, stored
amounts and three film audit revisions. The customer page rendered retained
provider artwork/text, reported 197/200 seated and 8/10 wheelchair available,
marked both booked places unavailable, validated W2 and displayed its EUR 12
adult quote without creating a checkout hold.

A further full backend process replacement preserved identical film, screening,
booking, ticket and audit rows and both distinct referenced image hashes. Safari
reopened booking 10, refreshed customer availability and decoded the manual image
at 400×600 using a unique uncached URL. The retained provider original was fetched
on 8 December; no new provider fetch or retention-rights claim is made here.
The [sanitized evidence](../database/verification/staff-mvp-provider-fallback.json)
records HTTP, browser and SQL corroboration separately. Generated databases,
private access files and media were removed after the run. No shared or retained
local data was changed.

This completes the local milestone, not #59 or #98. Rahti PVC/redeployment/restore
and hosted verification remain with the deployment teammate; TMDB refresh/purge
operations remain release work. The historical partial run in
[film acceptance](FILM-ACCEPTANCE.md) is not relabelled as complete.
