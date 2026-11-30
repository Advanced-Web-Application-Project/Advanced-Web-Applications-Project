# Film administration — first #59 milestone

Confirmed scope, 30 November 2026: administrator film list/search/create/edit,
retained title/description/runtime, stale-edit protection and staff audit evidence.
This is partial #59 delivery. Persistent posters and scheduling integration remain
required before the issue can close. Customer and staff UI follow
[the customer-reference policy](UI-CONSISTENCY.md).

## Current behaviour and data

- Staff `/films`, `/films/new` and `/films/:id` use the existing independent app,
  protected session transport, local customer-derived controls and responsive panels.
  Cashiers do not receive the navigation item and direct navigation is denied.
- `films.id` and `metadata_api_id` retain their meanings. Manual film creation
  leaves provider identity and artwork null; it does not create screenings.
- Title is trimmed, required and limited to 255 Unicode characters. Description
  is optional (omitted/null/blank clears it) and bounded to 20,000 UTF-16 code
  units. Runtime is integer minutes from 1 through PostgreSQL integer maximum.
  No production duration or demo duration is invented.
- Migration `0014_film_administration.sql` adds nullable `runtime_minutes`, positive
  `version`, `staff_managed_text`, update actor/time and `film_change_events`.
  Legacy rows remain runtime-null, version 1, with no invented edit attribution.
- Existing unknown runtime may remain null during a text correction. A known
  runtime cannot be cleared through the service. Missing runtime is visibly flagged;
  #60 must require known runtime before new scheduling is implemented.
- Each successful staff create/update records a film/version/text/runtime snapshot,
  actor ID and instant in `film_change_events`, in the same transaction. Film and
  actor references are retained. No public audit endpoint, deletion or archive UI
  is introduced. Events survive subsequent provider refreshes.
- Once staff save a film, its title **and** description become staff-managed.
  Subsequent TMDB imports preserve both, including an intentionally cleared
  description, and always preserve runtime. Existing unedited imports still refresh
  title/usable description. Artwork continues its original external-URL behaviour.
- Every film update, including a repeated import, advances the revision and update
  time. Imports clear the last-update actor projection; historical staff events
  remain. An import therefore invalidates an open staff edit instead of allowing
  a silent overwrite. There is no switch back to importer-managed text in this UI.

## API and authorization

All staff routes return `{success,data}` or `{success:false,code,error}` and
`Cache-Control: no-store`. They require the current server-managed staff session;
create/update also require the existing origin and CSRF verification.
Only a trusted administrator with `films:write` can access these catalogue routes.
Existing cashier screening/film context reads are unchanged.

| Method/path                              | Input/result                                                                                                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET `/api/staff/films?q=title&after=123` | Literal case-insensitive title substring, at most 255 characters; ID cursor optional. Returns `{films,nextAfter}`, 50 rows ordered by retained ID. No wildcard interpretation. |
| GET `/api/staff/films/:id`               | Film fields, revision/audit projection and `has_future_screenings`. Missing film: 404; malformed ID: 400.                                                                      |
| POST `/api/staff/films`                  | `{title,description?,runtimeMinutes}`; returns created detail with 201.                                                                                                        |
| PUT `/api/staff/films/:id`               | Same fields plus required positive `expectedVersion`; returns saved detail. Null runtime is allowed only while preserving an existing unknown runtime.                         |

Public `/api/films` and `/api/films/:id` retain their five-field projection and
existing error/success contract. No staff audit/contact fields or new provider
requests enter customer responses. SQL remains in the films feature repository;
routes/controllers use the existing session/permission services.

Writes lock and revalidate the enabled administrator/session revision inside the
transaction, then lock the film and compare its edit revision. Concurrent edits
admit one winner; stale revision returns 409 `STALE_FILM_EDIT`. Actor revocation
cannot slip between authorization and the committed write.

Film JSON bodies are bounded to 128 KiB to support multi-byte descriptions; the
other staff endpoints keep their existing 4 KiB parser limit. Unknown mutation
fields are rejected. There are no poster URL writes or arbitrary server fetches.

## Temporary runtime boundary with #60

Runtime **changes** are rejected when any future screening references the film,
including screenings containing only the default CEO allocation. This is the
explicit conservative boundary approved for this milestone, not #60's eventual
booking-aware screening edit policy. Text corrections remain available.

The database trigger checks future Helsinki wall times and returns
`FILM_RUNTIME_SCHEDULED` through the API. It also guards direct runtime SQL updates.
Screening insertions and film/time changes acquire a shared film-row lock, while
runtime edits hold the conflicting film lock. Competing operations therefore
serialize in either order. This is not overlap validation: #60 still needs known
runtime + 30 minutes, atomic interval conflicts, booked-edit rules and explicit DST
handling. No existing screening, allocation or charged amount is rewritten here.

## Failure and recovery

Forms preserve their draft after validation, conflict and network failures in the
current mounted editor. After conflict or an uncertain save, another mutation is
blocked until staff explicitly reload the latest film and compare it with the
retained draft. If the film has become scheduled, reload restores the saved runtime
and locks that field while preserving draft text. Reloading never automatically
saves or replays a request.
An uncertain creation requires inspecting the film list before another creation;
film POST has no private idempotency contract. Hard reload, navigation and session
recovery discard the form draft; no draft is stored in browser storage.

## Setup and verification

Use Node.js 22 and PostgreSQL 18. Follow the [isolated database recipe](../database/README.md),
configure an explicit guarded local database, then from `backend/`:

```bash
npm run db:migrate:dev
npm run staff:manage -- --help
npm run test:postgres
```

Use the documented interactive provisioning command with your own local account;
no default account/password is added. Start the backend and both frontends with
their documented origin settings. Apply 0014 before using film administration or
the updated importer. Never edit migrations 0001–0013 or apply this to CSC/shared
storage by assumption. This milestone applied migrations only in disposable tests;
the retained `rio_dev` and shared/deployed databases were untouched.

Focused backend checks (with a guarded disposable `TEST_DATABASE_URL`):

```bash
node --test tests/filmAdministration.test.js tests/filmAdministration.postgres.test.js
```

From `admin-frontend/`, run `npm test`, `npm run lint`, `npm run format:check` and
`npm run build`. The existing importer, browsing, allocation, price and session
suites remain regression checks. Schema/adoption tests now expect 0014 and the
new retained audit table; historical migration files are unchanged.

Recorded real local browser workflow used disposable PostgreSQL 18 and running
Express/Vite apps: staff create film 3 with runtime 102, edit title/description,
verify revision 2 and both actor/version events, add a synthetic screening through
fixture SQL, then customer Oulu → 100-seat screen → same film 3 → retained edited
description/showtime → 99/100 seated + 10/10 wheelchair availability and seat map.
The synthetic screening is not evidence of a staff scheduling UI. A fixture-only
helper called the real login endpoint and installed its cookie without emitting
credentials; browser session checks and film mutations used the actual API.

Desktop 1280×900 and narrow 390×844 checks showed no horizontal page overflow;
labels/actions remained readable, controls wrapped, and keyboard Tab moved from
title to description with a visible focus outline. Component tests use mocked
transport; PostgreSQL tests and the browser workflow use real local services.

Final local checks: **205 backend tests passed with zero skips**, including real
PostgreSQL migration/upgrade and concurrent-write tests; **101 staff tests passed**
(34 Node + 67 React); **80 customer tests passed** (27 Node + 53 React). Staff lint,
formatting and production build passed. `git diff --check` passed. No external
provider download/retention check, deployed Rahti workflow or persistent-media
restart verification is included in these results.

## Remaining #59 requirements

Persistent RIO-controlled posters, upload/replacement, validated download/backfill,
local artwork placeholder, source attribution/terms verification and provider-blocked
fresh-browser/restart evidence remain unimplemented. Verify deployment storage
capabilities before choosing the media adapter. No provider retention rights or
Rahti persistence are claimed. Browser TMDB search, trailers and destructive
film/screening deletion remain deferred. Next film milestone is persistent media;
coordinate the runtime conflict interface with #60 before relaxing the guard.
