# RIO

RIO is a cinema booking web application being developed for Oulu University of Applied Sciences (OAMK)'s Advanced Web Applications Project (ID00CS47-3007).

The project aims to help customers browse screenings, choose seats, and purchase tickets, while providing staff with tools to manage cinema operations.

## Tech Stack

Planned technologies:

| Area                | Technology                                                 |
| ------------------- | ---------------------------------------------------------- |
| Frontend            | React, JavaScript                                          |
| Backend             | Node.js, Express                                           |
| Database            | PostgreSQL 18 target, hosted at [CSC](https://www.csc.fi/) |
| Application hosting | Rahti (CSC), confirmed 18 November 2026                    |

## Deployment

Rahti is the confirmed target for the customer frontend, separate staff
frontend and Express backend. PostgreSQL remains at CSC. See the
[deployment guide](docs/DEPLOYMENT.md) for the current source/configuration audit,
remaining runtime/CI work and required live verification. The merged deployment
prototype is partial progress; live completion has not yet been demonstrated.

## Contributing

Start with the [Contributing Guidelines](CONTRIBUTING.md) for contributor expectations and a checklist for submitting changes.

## Architecture

The [Architecture guide](docs/ARCHITECTURE.md) explains the planned application structure, component responsibilities, and data flow.

## Product Backlog

Explore the [Product Backlog](docs/PRODUCT-BACKLOG.md) for planned features, priorities, acceptance criteria, and open decisions.

## Communication

Join the [RIO Discord server](https://discord.gg/jJTps5kC9F) for team discussions and coordination.

## Status

The [homepage showcase](docs/MOVIE-SHOWCASE.md) lets administrators choose five
films with automatic TMDB trailer discovery and muted YouTube playback. It needs
the current schema through 0028; a missing token/trailer leaves retained posters
and showtimes available. Shared migration and deployment remain separate gates.

In development. Customers can choose a city, screen, movie and showtime using
live data. Customers can read retained movie titles/descriptions, inspect/select seats and check the complete selection.
Customers can review a validated selection with back navigation and separate
seated/wheelchair availability counts, then enter guest checkout with ticket
categories, a server quote and an owned five-minute unpaid hold. See [the selection workflow](docs/SELECTION-SUMMARY.md)
for selection verification. See [guest checkout](docs/GUEST-CHECKOUT.md) for its
current scope, local price setup and tests. Sandbox Stripe guest payment is now implemented; see [payment setup and evidence](docs/GUEST-PAYMENTS.md). Account-owned reservations can now be paid from their receipts using the shared sandbox service; see [reservation payments](docs/CUSTOMER-PAYMENTS.md). The later frontend redesign remains separate.

## Booking allocation safeguards

The corrected booking API creates owned five-minute unpaid holds and retains
history on release. Apply the complete migration set through 0019 before enabling payments; staff provisioning and
sessions also require 0009–0010. Read [pricing migration safety](docs/PRICE-ADMINISTRATION.md) before upgrading past 0010. Apply current migrations only to the
explicit development target described in the database guide.
See [the contract, verification and remaining work](docs/BOOKING-SAFEGUARDS.md).
Optional private request keys now support [retry-safe hold creation](docs/CHECKOUT-HOLD-RETRIES.md).

## Staff identity foundation

[Staff provisioning](docs/STAFF-PROVISIONING.md) adds role/city/email constraints
and hidden-terminal local account management through migration 0009. Commands
are repeatable without resetting credentials. The [staff session API](docs/API-STAFF-AUTH.md)
adds sign-in/current-session/logout, eight-hour absolute expiry and city-scoped
booking reads through migration 0010. Staff authentication requires explicit
staff origin/secret configuration. The separate [staff app](admin-frontend/README.md)
now provides sign-in, recovery/logout, a [city-scoped screening list](docs/STAFF-SCREENINGS.md)
and [screening details with read-only occupancy maps](docs/STAFF-SCREENING-DETAIL.md). Booking/contact details remain #65. See [behavior and evidence](docs/STAFF-APP.md). Local
verification does not establish Rahti session/cookie behavior.

## Presentation movie data

Ten real movies selected from TMDB's Finland now-playing list on 20 November 2026
are available through a repeatable local setup. Each has three showtimes on each
of the four screens, from 21–30 November. The schedule is synthetic demo data,
not actual cinema listings. See [presentation setup and verification](docs/PRESENTATION-DATA.md).

## Backend development

On the configured development machine, PostgreSQL data is retained in ignored
`.local/postgres` (PostgreSQL 18). Use `/Library/PostgreSQL/18/bin/pg_ctl`; start it using the [database guide](database/README.md), then
run `npm start` from `backend/`. In another terminal, run
`npm run verify:browsing` from `backend/` to verify both cities and all four
screens against the running API. These commands use your ignored `.env`.

Requires Node.js 22 and access to a PostgreSQL 18 development database. From the
repository root:

```bash
cd backend
npm ci
cp -n .env.example .env
# Edit .env with your development database connection and frontend origin.
npm test
npm run dev
```

`npm start` runs without the development watcher. `PORT` defaults to 3000.
`DATABASE_URL` must name a PostgreSQL database; `FRONTEND_URL` must be an
HTTP(S) origin such as `http://localhost:5173`. The old `CLIENT_URL` variable
is no longer used. Keep `.env` local and never commit real credentials.
Configuration is validated and database connectivity is checked before listening.
Stop with Ctrl+C; SIGINT/SIGTERM close HTTP connections and the database pool.

These commands do not create tables or seed records. An empty PostgreSQL database
can pass the connectivity check, but data endpoints require the schema and data.
For repeatable isolated schema setup, read the [database guide](database/README.md).
Install the synthetic browsing data with `npm run db:seed:browsing` after applying
the schema. Run `npm run test:postgres` for all tests against an explicitly
isolated local development connection. Do not apply `backend/db.sql` blindly
to a shared database.

`npm test` uses Node's built-in test runner and isolated HTTP servers with injected
database doubles. It checks configuration, existing route response contracts,
CORS, startup failures and shutdown; it does not prove a live schema is correct.
The two PostgreSQL integration checks run when `TEST_DATABASE_URL` is explicitly
set to a development connection URL before `npm test`; otherwise they are skipped.
They check real connectivity and a CLI request/shutdown without creating tables
or records. Schema migration tests additionally require
`TEST_MIGRATION_DATABASE_URL`; they create and remove dedicated test databases,
and require a local development role with `CREATEDB`. The database guide provides
a disposable PostgreSQL recipe and explains the migration target safeguards.

Application setup lives in `backend/src/app.js` and has no listening side effect.
Runtime orchestration lives in `backend/src/server.js`; `backend/server.js` loads
the environment and handles process signals. Shared configuration is in
`backend/src/config/`. `backend/api.js` composes feature routes, including public prices and protected price administration.
City/screen reads, film reads, screenings, seats and bookings follow their feature
layers in `backend/src/features/`. See the [browsing contracts and closure evidence](docs/API-BROWSING.md). See the [screening API contract](docs/API-SCREENINGS.md). New business logic should follow the feature
boundaries in the architecture guide as those features are implemented.

The Dockerfiles and Kubernetes files remain deployment scaffolding; runtime
integration is tracked under #67. Local development uses the native commands
above, and Rahti deployment uses the `k8s/` manifests.

## Customer frontend

Start the backend, then run the following in another terminal from the repository
root:

```bash
cd frontend
npm ci
cp -n .env.example .env
npm run dev
```

Open `http://127.0.0.1:5173/`. See the [frontend guide](frontend/README.md) for
API configuration, build/lint/test commands and verified scope.

## Staff frontend

Follow [the independent staff setup](admin-frontend/README.md). Run `npm ci` and
`npm run dev` from `admin-frontend/` after configuring real backend staff sessions.
The default staff URL is `http://127.0.0.1:5174/`; no default account is supplied.
Screening detail includes [read-only booking/contact inspection](docs/STAFF-BOOKINGS.md)
with backend-enforced city scope and retained charged totals.
The [staff-assisted reservation API](docs/STAFF-RESERVATIONS.md) is available after
migration 0013; the [staff UI](docs/STAFF-RESERVATION-UI.md) now provides selection,
server review, explicit unpaid confirmation and safe same-tab retries.

## CEO seat reservations

Each screening now receives a non-expiring system CEO booking. Seat 1 is included
in the 100/200 seated capacity; ten wheelchair places are additional. Repeatable
physical inventory is available through `npm run db:seed:inventory` from `backend/`; see
the [inventory setup and API fields](docs/SCREEN-INVENTORY.md). See the [CEO reservation policy](docs/CEO-RESERVATIONS.md)
for database/API behavior, verified scope and the deferred CEO-only release feature.

## Screening availability

`GET /api/seats?screenId=...&screeningId=...` now respects stored booking expiry
deadlines. `GET /api/seats/availability` with both IDs returns separate seated
and wheelchair available/total counts and a server snapshot time. See the
[availability contract](docs/API-SEAT-AVAILABILITY.md) for states, errors,
confirmed five-minute checkout policy and verification. Reads create no holds.

## Seat-selection preview

`POST /api/seats/validate` checks the complete selection against current screening
availability and physical gap rules, without creating a booking or hold. See
[the request contract and examples](docs/API-SEAT-SELECTION.md). Checkout hold
creation already repeats these shared rules transactionally; preview does not
secure places. Frontend integration remains separate.

## Accessible seat map

After selecting a showtime, the customer app renders the actual 100/200-seat
layout with a separate wheelchair zone and read-only backend validation. See
[seat-map behavior, verification and scope](docs/SEAT-MAP.md). Availability updates
on refresh/focus/every 30 seconds. A successful check does not reserve places.

## TMDB metadata import

Administrators can review saved scans and import results through
[Films → Film imports](docs/STAFF-FILM-IMPORT-REVIEW.md). History reads are read-only;
[Explicit local scan controls](docs/STAFF-RELEASE-SCANS.md) add administrator
start/resume when enabled; film import execution and nightly scheduling remain separate.

[Checkpointed local discovery](docs/TMDB-DISCOVERY-RUNS.md) saves daily scans and
unique-candidate verification across the 60-date window. It requires isolated local
PostgreSQL/schema 0030 and exports only complete, fresh version 2 previews for the
existing importer. Provider inconsistency is explicit and blocks export.


The [resumable local runner](docs/TMDB-IMPORT-RUNS.md) imports complete release
previews in small atomic batches, with status and explicit resume. It requires
isolated local PostgreSQL, the current schema chain through 0030 and managed poster storage; no nightly or
hosted import job is enabled.


See [TMDB import setup, retained field meanings and verification](docs/TMDB-IMPORT.md)
for the backend-only explicit movie-ID command.
The [worldwide theatrical release preview](docs/TMDB-RELEASE-DISCOVERY.md) adds
`npm run films:discover` from `backend/`, using the past 30 dates plus the next 30
in Helsinki time. It is read-only and reports partial results explicitly; it
does not import films, download artwork or enable nightly scheduling.

## Rahti deployment

Start with the [current release runbook](docs/DEPLOYMENT.md) for customer, staff
and backend image/build alignment, same-origin API proxies, schema/runtime gates,
explicit digest promotion and rollback. The [staff operator handoff](docs/STAFF-DEPLOYMENT-HANDOFF.md)
details trusted proxies and staff sessions. Local checks do not establish
a deployed release. Do not apply all of `k8s/` or modify shared databases by assumption.

## Customer accounts (#119)

Customer header registration now requires email activation; sign-in/out and
single-use emailed password reset use separate server-managed customer sessions.
Guest checkout remains available. Configure the separate customer secret, SMTP
and the exact frontend origin using [the account guide](docs/API-CUSTOMER-AUTH.md).
Migration 0015 reconciles the known alternate film history; migration 0016 adds
customer accounts and seeds no account. On 4 December 2026 the user approved the
backed-up retained local upgrade, verified first on a restored isolated copy.
Original business/audit fields and ledger entries were preserved. Shared/CSC
rollout remains separate.
[Verification](docs/CUSTOMER-ACCOUNTS-VERIFICATION.md) distinguishes local fixture
email/HTTP/browser evidence from external delivery and deployment still pending.

## Customer unpaid reservations (#123)

Verified customers can choose **Reserve now, pay later** at checkout, review the
server quote, and confirm an eligible 1–5-place reservation. Contact uses their
verified email and ownership uses their account ID. **Find your reservation**
retrieves an owned unpaid receipt by reference after reload. Three hours is the
creation cutoff; expiry is two hours before showtime. Guest checkout remains
available. Read [the contract and migration requirement](docs/CUSTOMER-RESERVATIONS.md)
and [verification/limitations](docs/CUSTOMER-RESERVATIONS-VERIFICATION.md).
The user subsequently approved the backed-up retained local 0017 upgrade on
4 December 2026; original records and history were preserved. Shared/CSC/deployed
verification remains separate.

## My reservations (#127)

Signed-in customers can use **My reservations** to browse their own online
reservations, load older pages and open the existing receipts without knowing a
reference. New acknowledged reservations refresh the list; guest/staff bookings
are not claimed by matching email. No new migration is needed beyond 0017.
See [the list/API contract](docs/MY-RESERVATIONS.md) and
[verification and remaining limits](docs/MY-RESERVATIONS-VERIFICATION.md).

## Persistent posters

Staff can upload/replace posters and both sites serve managed images through RIO.
Configured TMDB imports download originals before publication; a repeatable backfill
handles existing imported films. Set the private backend MEDIA_STORAGE_DIR to an
ignored persistent directory. See [setup, commands and verification](docs/POSTER-STORAGE.md).
Actual Rahti volume/persistence and cache maintenance remain deployment acceptance.

Administrator [screening creation](docs/STAFF-SCHEDULING.md) now supports atomic overlap checks and explicit EEST/EET choices. Creation and revision-checked editing require the complete migration chain through 0023 and the matching backend.

## Integrated staff verification

The [#98 local verification guide](docs/STAFF-MVP-VERIFICATION.md) provides a
repeatable disposable administrator/two-city-cashier setup and records the first
real browser/Express/PostgreSQL workflow. Remaining race, UI, provider-blocked
and deployed acceptance is explicit; #98 is not complete.
