# Film administration acceptance — #59

## Current status — 10 December 2026

Keep #59 open for actual hosted media persistence/recovery and operator rollout
evidence. Local TMDB cache inventory/refresh/purge is now implemented and verified
in [poster maintenance](POSTER-CACHE-MAINTENANCE.md). The implementation is now on main through `2e3b10c`, including #60 scheduling
creation and safe editing. Runtime changes use coordinated locks and interval
checks; the old conservative blanket restriction below is historical.
The first [#98 operational run](STAFF-MVP-VERIFICATION.md) also completed both
cashiers' reservation forms in the browser, but did not block providers, upload
artwork or establish a fresh browser context. It does not complete the combined
blocked-provider criterion.

The current [provider-fallback milestone](STAFF-MVP-PROVIDER-FALLBACK.md) records
repeatable isolated HTTP/process checks and the native file-chooser/session fix.
Its fresh-private-browser upload/reservation and local process-replacement checks
are complete; hosted limits remain explicit. The historical partial run below is preserved as historical evidence.

## Historical provider-blocked run — 9 December 2026

Keep #59 open. This record audits the actual issue, rather than treating its
checkboxes or a merged PR as evidence. At the time of that run, local implementation was commit
`5ed4d29` on `feature/59-persistent-posters`. The GitHub connector then reported remote
main at `cc84c9deb325b879fde3e85ac0300384340b06a5`; that film work was not
on that main revision. No issue, project field or deployment was changed here.

## Acceptance map from that run

| Requirement                                                                | Evidence and remaining work                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Retained film fields/runtime and references                                | Existing 0014/0015 migrations, reconciliation support and real PostgreSQL tests. Runtime importer/backfill fills safe missing values, preserves known/manual values and future screenings. No new migration is needed.                       |
| Administrator list/search/create/edit and stale/error states               | Real HTTP/PostgreSQL and component evidence in FILM-ADMINISTRATION.md. Provider-blocked browser sign-in/list/manual creation also passed on 9 December.                                                                                      |
| Authorization and actor/time                                               | Existing real HTTP permission/CSRF/revocation tests; provider-blocked create/edit/upload retained three audit revisions.                                                                                                                     |
| Runtime changes cannot break future screenings                             | The then-current conservative rejection was tested. #60 subsequently delivered scheduling intervals, concurrent overlap prevention and DST input rules. Scheduling fixtures in that run were installed by SQL, not through an implemented staff scheduling UI.   |
| RIO-controlled media, upload validation and atomic publication             | POSTER-STORAGE.md and real PostgreSQL/HTTP tests. Provider-blocked authenticated HTTP upload/read passed in this run.                                                                                                                        |
| Repeatable download/backfill and failure preservation                      | TMDB import/poster tests and real local API/image downloads; exact selected manual provider image can be materialized without changing the image choice.                                                                                     |
| Both UIs use own-media URLs, local fallback, stable/lazy responsive images | Customer component tests and 390px browser check; provider-blocked browser loaded a retained TMDB image through RIO.                                                                                                                         |
| Persistence across replacement                                             | Full local Node process replacement retained identical film/screening/booking/ticket/audit data and media hash. A unique browser URL loaded the manual image at 400×600 afterward. Actual Rahti PVC/redeployment/restore remains unverified. |
| Complete external-provider-blocked fresh-context browser workflow          | Partial evidence below. Fresh private context, browser file upload and browser staff-reservation submission remain to be verified together.                                                                                                  |
| TMDB attribution/cache terms                                               | Local logo/notice and age refusal exist. Refresh/purge operations, including manually chosen provider-cache images, remain release work; refusing delivery does not delete expired bytes.                                                    |

## Provider-blocked local run

Used the actual production builds of both sites and current Express services,
a disposable PostgreSQL 18 database, generated manual-upload PNG, and a retained
real TMDB poster copied into a temporary media directory. No retained local
bookings/accounts, shared database or Rahti resources were changed.

A verification-only loopback gateway attached CSP that denied non-self
connections, images and frames. Explicit browser probes recorded violations for
TMDB API, its image host, YouTube and an unrelated third-party host. The backend
verification process rejected all non-loopback fetches and logged denied probes.
These were network denials, not invented successful provider responses. This
policy and the probe endpoints were temporary test infrastructure, not changes
to the shipped apps. They are not a host-wide firewall or Rahti network policy.

New local origins and `Cache-Control: no-store` were used. Internal media GET 200
responses were recorded, including an uncached URL after process replacement.
A fresh private browser context was not established: Safari automation timed out.
Do not relabel cache bypass as completion of the explicit fresh-context criterion.

Browser checks that completed:

1. Staff sign-in, retained film list and manual film creation while providers
   were denied.
2. Customer city → 100-seat screen → Street Fighter → showtime, loading retained
   title/description and own-media poster.
3. Availability reflected the real staff reservation: 98/100 seated and 9/10
   wheelchair places available.
4. Wheelchair W2 selection passed real validation. Guest checkout displayed an
   authoritative EUR 12.00 quote without creating a checkout hold.
5. A new browser image URL loaded the manual 400×600 image after full process
   replacement, with identical stored bytes.

Real authenticated HTTP checks (not browser form completion in this run):

- Manual metadata edit and PNG upload; RIO media GET 200; three successful audit
  revisions covering create/edit/upload.
- Public adult + child wheelchair quote: EUR 18.00.
- Eligible staff reservation and idempotent retry returned the same record.
- PostgreSQL confirmed separate contact/staff actor and showtime-minus-two-hours
  expiry. The shared `booking_type` is `customer`; staff provenance comes from
  the explicit staff actor/creation/expiry fields, not a fictional staff type.

The browser file chooser stalled before upload submission. The application
continued returning successful session/list responses. That does not establish
an application upload bug, and HTTP upload success does not replace the missing
browser step. The staff reservation form was not submitted in this browser run.

See the secret-free [run evidence](../database/verification/film-provider-fallback.json).
Existing automated evidence is linked from [film administration](FILM-ADMINISTRATION.md),
[poster storage](POSTER-STORAGE.md) and [runtime import](TMDB-IMPORT.md).
No new application code was introduced by that provider-blocked verification milestone.

## Closing sequence

1. The fresh-private-browser blocked-provider upload/reservation and local full
   backend replacement checks are complete in the current record linked above.
   Preserve that evidence separately from deployed acceptance.
2. Local safe cache inventory/refresh/purge implementation and acceptance are
   complete in [maintenance evidence](POSTER-CACHE-MAINTENANCE.md). Arrange the
   reviewed operator execution separately; never bypass its target guards.
3. Deployment teammate completes [the Rahti handoff](FILM-RAHTI-HANDOFF.md),
   including actual container replacement and recovery evidence.
4. Merge any remaining reviewed changes through the user's normal Git process,
   verify remote main and reconcile every #59 criterion against saved evidence.

Use `Refs #59` (and `Refs #98`/#67 where applicable) until all required evidence
exists. Do not silently transfer unfinished #59 acceptance to another issue.
