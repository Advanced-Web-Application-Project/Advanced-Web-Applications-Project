# RIO — Repository Architecture

## Staff-controlled local discovery — 14 December 2026

[Release scan controls](STAFF-RELEASE-SCANS.md) live within backend films and
staff filmImports. Explicit default-off local configuration binds a loopback
listener. The command service owns quick atomic admission, request receipts and
one asynchronous invocation on the existing coordinated discovery connection.
The repository owned-session adapter reuses CLI creation/checkpoint logic, with
actor validation inside publication transactions. Additive0031 stores command
audit; no catalogue writer, general queue or scheduler is introduced. Server
shutdown aborts/awaits this feature before closing its database pool.

## Staff catalogue import review — 14 December 2026

[Import review](STAFF-FILM-IMPORT-REVIEW.md) adds administrator-only GET routes,
input/permission service and SELECT-only runtime repository in `features/films/`.
It reads existing0029/0030 metadata with bounded snapshot projections, independent
of the guarded local CLI writer repositories. Staff `features/filmImports/` composes
history/detail pages through Films, retaining session and scheduling return rules.
No provider access, job runner, scheduler or HTTP writer is added.

## Checkpointed TMDB discovery — 14 December 2026

[Discovery runs](TMDB-DISCOVERY-RUNS.md) add guarded local orchestration in the
films feature. Migration 0030 stores daily traversal and global candidate outcomes,
separate from catalogue/import records. Discovery and import share a small
connection/advisory coordinator with run-aware status. The service enumerates days
before checking global unique candidates; version 2 preview validation reuses the
existing importer’s outcome rules. The original provider-only preview is unchanged.


## Resumable local TMDB imports — 14 December 2026

[Local import runs](TMDB-IMPORT-RUNS.md) add manifest validation, a guarded CLI, a
coordination service and a run repository alongside the film importer. Migration
0029 retains immutable worklists and per-item outcomes. The run repository adapts
the existing film repository with locked review and same-transaction checkpoint
hooks; it does not duplicate film upsert rules. The session coordinator and batch
transactions share one connection. Provider discovery remains read-only. Staff
controls and nightly scheduling remain separate; checkpointed discovery is described
above.

## Read-only TMDB release discovery — 13 December 2026

[Release discovery](TMDB-RELEASE-DISCOVERY.md) lives alongside the existing importer
in backend `features/films/`. `tmdbReleaseDiscovery.js` owns date validation,
bounded pagination and verification of worldwide theatrical release records;
`discoverTmdbCli.js` exposes a JSON preview. Both reuse `tmdbClient.js`, whose new
discovery operations support cancellation and HTTP-attempt accounting. Common
provider-only configuration is in `config/tmdbConfig.js`; import configuration
still adds the isolated database guards. The preview has no database, poster
storage, application route or background worker dependency. Bounded local import
orchestration now consumes complete previews as described above; staff controls and nightly coordination remain separate milestones.

## Curated movie showcase — 13 December 2026

[The showcase feature](MOVIE-SHOWCASE.md) lives in backend `features/showcase/`:
routes validate administrator requests and project public data, the repository
owns atomic selection/audit and leased cache SQL, and the trailer worker owns
bounded asynchronous enrichment through the existing TMDB client. Additive 0028
stores five selected film references and optional trailer cache; no duplicate
film catalogue, booking engine or video store is introduced. Server configuration
and shutdown own the optional private token and worker lifetime.

Staff `features/showcase/` composes into `/showcase`; customer
`features/showcase/` composes into FilmsPage and owns public reads, curated
presentation and a disposable native YouTube player. Catalogue filters do not
hide curated films. Independent builds and
existing booking/navigation/session boundaries remain. The customer contacts
YouTube for playback; catalogue and film reads still use retained RIO metadata.

## Current customer navigation —13 December2026

[Customer continuity](CUSTOMER-NAVIGATION.md) keeps healthy session checks quiet,
reuses unchanged verified identities and refreshes the already-loaded owner booking
window without replacing it. The customer layout owns bounded in-memory history
positions and public film-link focus restoration. Hard authorization/expiry checks
and identity replacement keep their privacy boundaries. Existing checkout drafts,
shared allocation/payment services and independent staff build are unchanged.

## Programme lifecycle

[Programme lifecycle](PROGRAMME-LIFECYCLE.md) lives in backend `features/programme/`
with route/service/transaction repository boundaries. Additive0027 retains IDs and
history with lifecycle guards/audit. Film, scheduling, allocation, seats and owner
receipts consume the states; no alternate payment/allocation engine is added.
Staff `features/programme/` composes explicit confirmations into existing detail
pages. Customer checkout/receipts show owner-authorized cancellation state.

## Staff account management —13 December2026

[Cashier management](STAFF-ACCOUNTS.md) lives in backend `features/staff/` with
actor-authorized routes, service and transaction repository. It reuses identity
validation/password hashing without calling the guarded CLI. Audit schema 0026
adds no identity/history rewrites. The independent staff application composes
`features/staffAccounts/` through `/staff-accounts` routes and administrator-only
navigation. Existing administrator records are read-only; customers are excluded.

## Staff programme workspace —13 December2026

The [programme feature](STAFF-PROGRAMME.md) adds a city-scoped metadata read for
screen/date navigation and backend-derived scheduled/showing/turnaround/archive
classification. Existing bounded occupancy and mutation APIs retain their rules.
Automatic archive is read classification, with no cron task or deletion. The
staff app presents chronological poster rows and contextual create/edit returns.

## Current Rahti source contract —11 December2026

Follow [the current Rahti release runbook](DEPLOYMENT.md) for customer/staff
image alignment, same-origin nginx API proxies, current schema/runtime gates and
reviewed digest promotion. Media PVC/restore and actual hosted acceptance remain
separate. Earlier dated verification below is historical evidence.

RIO uses a **feature-based monorepo**: frontend and backend code share one repository, while related functionality is grouped by business feature within each application. Routes, controllers, services, and database access may form layers _inside_ a backend feature; they are not separate top-level collections for every feature.

This document explains where code belongs and the intended application boundaries. It describes the target architecture; not all directories or features exist yet.

## 1. Technology and deployment direction

| Area                | Agreed direction                         |
| ------------------- | ---------------------------------------- |
| Frontend            | React with JavaScript (`.jsx` and `.js`) |
| Backend             | Node.js with Express                     |
| Database            | PostgreSQL 18 target at CSC (csc.fi)     |
| Application hosting | Rahti (CSC), confirmed 18 November 2026  |

The customer frontend, separate staff frontend and Express backend will
be deployed on Rahti at CSC, confirmed by the user on 18 November 2026. This
supersedes the former Azure application-hosting direction. PostgreSQL remains at
CSC; PostgreSQL 18 is the current target, while the live CSC version/adoption must
be verified separately. Application hosting does not change or reset the existing database. Browsers
access data through Express rather than connecting directly to PostgreSQL.

Customer and staff remain separate deployable websites with distinct addresses;
a shared backend/database is compatible with that requirement. Rahti project/
namespace, actual site/API addresses, intended database endpoint and release
arrangements still require recording and live verification. The staff session
list and occupancy detail now exist locally; remaining operational features and
separate deployment remain dependencies.

See [deployment status and verification](DEPLOYMENT.md) for the audited Docker/
Rahti artifacts and the split between #47 CI/CD and #67 runtime/connectivity.
The hosting decision is confirmed; the existence of manifests or merged PR #81
is not evidence that the deployed workflow is complete.

Customer UI is the visual reference for both sites. The user explicitly prefers
local duplicated presentation code over a shared UI package: see
[UI consistency and copy ownership](UI-CONSISTENCY.md). This does not duplicate
backend business logic or merge the applications.

One repository does not require one deployment or an npm workspace. Keep frontend and backend dependencies in their own `package.json` files initially. Introduce root-level tooling only when it solves a concrete need.

## Implemented browsing boundaries

City/screen reads live in `backend/src/features/cinemas/`; film reads share the
existing `films/` feature with the separate metadata importer. Each follows
route → controller → service → repository. `backend/api.js` composes feature
routes including the prices feature. Customer `features/movies/`
provides retained title/description details through the shared API client; it
does not request third-party media. See [the current browsing contract](API-BROWSING.md).

## Customer page architecture — 10 December 2026

`frontend/src/routes/CustomerRoutes.jsx` composes BrowserRouter routes inside
`layouts/CustomerLayout.jsx`. `pages/FilmsPage.jsx` owns catalogue composition,
`FilmPage.jsx` composes film/showtime features, and `BookingPage.jsx` retains the
previous HomePage booking/receipt composition without the marketing shell.
The obsolete HomePage file is removed. Pages do not allocate places or calculate
prices. Existing feature services, selection validation, checkout and receipt
models remain authoritative interfaces to Express. The shared `useRead` hook is
extracted from the existing abort/race-safe selection loader; it is presentation
request state, not another business service. Customer and staff builds remain
independent, with deliberate local UI copies rather than cross-app imports.

Public screening reads add optional bounded Helsinki calendar dates without
changing ID-only reads. Public film reads expose runtime while retaining staff
version/actor/media-source redaction. No schema or migration changes are required.
Existing root proof/payment links enter their existing components before catalogue
rendering. Checkout/account page separation, signed-in immediate purchases and
unified My bookings are implemented; see [the UI flow](CUSTOMER-UI-FLOW.md) and
[owner contracts](MY-BOOKINGS.md).

## Checkout/account page boundaries — 11 December 2026

Customer routes now add `/checkout` and `/account/:action` alongside the existing
catalogue/film/booking/reservations routes. Account pages compose the established
session and proof features; the header supplies navigation/sign-out. Bookings owns
`BookingDraftProvider` and a persistent `CheckoutWorkspace` under the common
layout. Its in-memory state survives account route changes; quote reads refresh
on return while immutable pending attempts stay mounted. Navigation guards prevent
abandoning an unresolved allocation through another selection screen. Full reload
uses fresh screening reads and never restores/replays an allocation.

`bookingNavigation.js` owns the explicit internal return allowlist/public-query
projection. No private credential, contact or proof is put in router history or
browser storage. Backend authorization/pricing/deadline/idempotency remains
unchanged. See [the route/lifetime contract and verification](CUSTOMER-UI-FLOW.md#checkoutaccount-routes--11-december-2026).
Account-owned immediate purchases and unified My bookings are implemented through
the shared [owner contracts](MY-BOOKINGS.md).

## Implemented staff identity foundation

`backend/src/features/staff/` owns local provisioning rules, repository SQL and
the reusable password verifier. `backend/scripts/staff-manage.js` is the local
CLI entry point, using the existing explicit database target guards. Migration
0009 extends the existing users table; there is no duplicate account store.
The [staff session feature](API-STAFF-AUTH.md) now follows routes/controllers →
service → repository with a maintained PostgreSQL session store, origin/CSRF
checks and trusted actor context. Booking reads enforce current role/city in the
service and SQL. Migration 0010 adds session/counter/auth-event tables. See also
[the staff identity contract](STAFF-PROVISIONING.md).

`admin-frontend/src/features/session/` owns staff sign-in/session state and its
services/components/hooks. Shared credentialed transport lives in
`admin-frontend/src/shared/services/apiClient.js`; routes/layouts/pages compose
the protected shell. Identity is revalidated with the shared backend; neither
frontend owns authorization or directly accesses PostgreSQL. See the
[staff app boundary and verification](STAFF-APP.md).

Staff screening reads remain inside the screenings backend feature, using the
existing session/actor interface and shared database occupancy predicate. The
staff `features/screenings/` UI uses its session-aware transport; it never reads
PostgreSQL or owns availability. See [the #65 list contract](STAFF-SCREENINGS.md) and [detail/map contract](STAFF-SCREENING-DETAIL.md).
Screening-scoped booking list/detail reads live in the bookings feature, with
city authorization inside the query and explicit operational-only projections.
Staff `features/bookings/` uses the session feature’s `useStaffRead` hook, also
used by screenings; see [booking read contracts](STAFF-BOOKINGS.md).
The detail uses an internal staff-only extension of the common seat snapshot and
the existing availability summarizer; public customer response fields are preserved.

## 2. Proposed structure

**The following is a target directory tree.** Optional directories should remain absent until needed.

```text
RIO/
├── frontend/                       # Customer React application
│   ├── public/                     # Assets served without source imports
│   ├── src/
│   │   ├── assets/                 # Imported images, fonts, icons
│   │   ├── features/
│   │   │   ├── movies/
│   │   │   │   ├── components/
│   │   │   │   ├── hooks/
│   │   │   │   ├── services/
│   │   │   │   └── utils/         # Only when feature helpers are needed
│   │   │   ├── cinemas/
│   │   │   ├── screenings/
│   │   │   ├── seats/
│   │   │   ├── bookings/
│   │   │   └── payments/
│   │   ├── shared/
│   │   │   ├── components/
│   │   │   ├── hooks/
│   │   │   ├── services/
│   │   │   ├── contexts/          # Cross-feature providers, if needed
│   │   │   ├── constants/
│   │   │   └── utils/
│   │   ├── pages/                # Route-level composition
│   │   ├── layouts/
│   │   ├── routes/
│   │   └── styles/
│   └── tests/
├── admin-frontend/                 # Separate staff React app; session shell exists
├── backend/
│   ├── src/
│   │   ├── features/
│   │   │   ├── movies/
│   │   │   ├── cinemas/
│   │   │   ├── screenings/
│   │   │   ├── bookings/
│   │   │   └── payments/
│   │   ├── config/
│   │   ├── middleware/
│   │   └── utils/
│   └── tests/
├── database/
│   ├── migrations/                # Ordered, version-controlled schema changes
│   └── seeds/                     # Development/test reference data
└── docs/
```

The product backlog requires separate customer and staff websites, deployed separately. `frontend/` and `admin-frontend/` express that boundary and use feature-based organization. The staff session, screening list, occupancy/booking reads, film and price administration, manual reservations and screening creation exist; revision-checked screening editing is also implemented. Both applications may use the same backend, with authorization enforced by the backend. A hidden staff route or separate website is not an authorization mechanism.

## 3. Responsibilities and dependency boundaries

### Frontend

| Location                         | Responsibility                                                      |
| -------------------------------- | ------------------------------------------------------------------- |
| `features/<feature>/components/` | UI specific to one business feature                                 |
| `features/<feature>/hooks/`      | Feature state, effects, and reusable React behavior                 |
| `features/<feature>/services/`   | Feature API operations; use the shared API client                   |
| `features/<feature>/utils/`      | Pure feature-specific transformations and calculations              |
| `shared/components/`             | UI reused across features, such as buttons and loaders              |
| `shared/hooks/`                  | Hooks that do not depend on a specific feature                      |
| `shared/services/apiClient.js`   | API base URL, request transport, and common response/error handling |
| `shared/contexts/`               | Providers for genuinely shared React state, when required           |
| `pages/`, `layouts/`, `routes/`  | Compose feature UI into screens, layouts, and navigation            |
| `styles/`, `assets/`, `public/`  | Global styling and static resources                                 |

Pages compose features; shared code must not import feature internals. Keep local UI state local. Add context or other state tooling only when several consumers need it. Move code into `shared/` after there is an actual shared use case, rather than in anticipation of one.

### Backend

| Location                        | Responsibility                                                                                      |
| ------------------------------- | --------------------------------------------------------------------------------------------------- |
| `features/<feature>/*Routes.js` | Map HTTP methods and paths to middleware and controllers                                            |
| `*Controller.js`                | Read validated request input, invoke services, and send HTTP responses                              |
| `*Service.js`                   | Apply business rules and coordinate operations and transactions                                     |
| `*Repository.js`                | Execute parameterized SQL and map database results                                                  |
| `config/`                       | Read and validate environment configuration; initialize the database pool                           |
| `middleware/`                   | Shared request processing: authentication, authorization, validation, logging, and errors as needed |
| `utils/`                        | Small backend helpers with no HTTP or feature-specific responsibility                               |
| `app.js`                        | Configure Express, body parsing, routes, and final error handling; export the app without listening |
| `server.js`                     | Load startup configuration, start the server, and close server/database resources on shutdown       |

The usual dependency direction is **route → controller → service → repository → PostgreSQL**. Keep business rules out of controllers and SQL out of React and controllers. A feature-specific validator or middleware can remain within its feature. Put only cross-cutting middleware in the shared backend directory.

Services may call another feature's service through a deliberate interface. Avoid importing another feature's controller or repository directly. Use focused functions by default; feature-based organization does not require classes, inheritance, dependency-injection frameworks, or a microservice per feature.

### Database and external integrations

`database/` contains schema migrations and seed data, not a running database or database credentials. The runtime PostgreSQL connection belongs in `backend/src/config/`; queries belong in feature repositories. Choose a migration tool when database work starts and document its commands in the README.

Use database constraints and transactions alongside service validation to preserve consistency. For bookings, concurrent requests must not be able to allocate the same place twice; checking availability in React is insufficient. Five-minute guest checkout holds and stored-deadline availability are now
implemented; see [guest checkout](GUEST-CHECKOUT.md). Staff-assisted and authenticated customer unpaid reservations now reuse this
allocation foundation; see [customer reservations](CUSTOMER-RESERVATIONS.md).

Payment-provider calls and event handling belong in the backend payments feature. Provider secrets stay on the server. The backlog permits a temporary payment simulation while integration is pending; simulation must remain distinguishable from confirmed provider payment. Do not treat a browser redirect as proof of payment.

## 4. Application data flow

The following flow is proposed, using movie browsing as an example. `/api/movies` is an illustrative endpoint, not a verified existing route.

```text
Customer or staff browser
  → React page / feature component
  → useMovies hook (loading, data, error state)
  → movieService → shared API client
  → HTTP request to Express /api/movies
  → applicable request middleware
  → movieRoutes → movieController → movieService
  → movieRepository → PostgreSQL
  ← query result → service result → JSON HTTP response
  ← API client → hook state update → React renders
```

Frontend validation gives immediate feedback. Backend validation and authorization remain authoritative, including for requests that bypass the UI. Controllers should return suitable HTTP statuses and consistent JSON errors. Unexpected failures should reach the centralized error handler without exposing database details or secrets.

For a booking, the service must recheck availability, pricing, and seat-selection rules against current server data and commit related database changes atomically. When provider integration is implemented, verified payment events should update booking/payment state idempotently so retries do not duplicate effects. Document the concrete API contracts and payment state transitions as these features are implemented.

## 5. React hooks versus Express middleware

| Aspect           | React hooks                            | Express middleware                              |
| ---------------- | -------------------------------------- | ----------------------------------------------- |
| Runs in          | The React application                  | The backend request/response pipeline           |
| Purpose          | Share stateful UI behavior and effects | Process requests before/around route handlers   |
| Examples         | `useMovies`, shared `useDebounce`      | Request validation, role checks, error handling |
| Typical location | Feature `hooks/` or `shared/hooks/`    | Feature-local files or backend `middleware/`    |

Call hooks at the top level of React function components or custom hooks, not inside conditions, loops, or ordinary service functions. A custom hook name starts with `use`.

Middleware receives `req`, `res`, and `next`; it either completes the response or passes control onward. Express error middleware has four parameters: `(err, req, res, next)` and is registered after routes. Preserve raw request data for payment-signature verification if the chosen provider requires it; account for this when ordering body parsers.

Hooks and middleware solve different problems and do not replace each other. Ordinary API helpers, SQL repositories, and business functions are neither React hooks nor Express middleware.

## Staff-assisted reservation extension

The bookings feature now owns protected staff quote/create methods through the
same transaction, pricing/selection helpers and ticket writer as guest checkout.
Migration 0013 adds staff provenance, immutable quote/retry identity and exact
expiry. A row-aware shared occupancy predicate is used by all supported reads
and allocation guards, preserving legacy semantics. See [the API boundary and
rollout requirements](STAFF-RESERVATIONS.md). Staff `features/bookings/` now
composes the [reservation UI](STAFF-RESERVATION-UI.md), with a session/identity-
scoped memory journal and local customer presentation copies. No customer source
or backend booking logic is duplicated into the staff UI.

## Price feature

`features/prices/` owns administrator pricing writes and public/protected projections.
Checkout reuses the authoritative current adult setting; React owns only a draft
and preview. See [pricing contracts and history-safe migration](PRICE-ADMINISTRATION.md).

## Implemented customer identity — Day 1, #119

`backend/src/features/customer/` owns registration, verified customer sessions,
activation/recovery proof transactions and configured SMTP delivery. It reuses
PostgreSQL `users` and the established scrypt format, now owned by
`backend/src/shared/security/passwordHash.js`. Staff and customer feature policies
validate separately before using that shared hash/verifier. Sessions, attempt
buckets and hashed proofs use separate customer tables in migration 0016. Migration 0015 reconciles the two known
film histories without changing their original applied records.
`frontend/src/features/account/` owns the header account form, recovery/activation
screens and in-memory session model. Browsing and guest checkout remain usable
without accounts; no guest-email ownership inference is introduced.

Email verification before activation and SMTP with local testing are confirmed
3 December 2026 decisions. They override the older `feature/user-login` immediate
activation implementation. See [the customer auth contract](API-CUSTOMER-AUTH.md).
Staff operations continue using their existing independent session/authorization
services; prices and allocation logic remain shared backend authorities.

## Customer-owned reservations — #123

Customer auth exports its reusable current-session and CSRF enforcement. A
branded customer actor passes to the bookings service, which rechecks current
identity and absolute session expiry under a user lock. Customer and staff
review/create methods share the reservation transaction path and ticket writer;
only authorization, owner/contact provenance and private retry namespace differ.
Migration 0017 adds immutable customer snapshots and exact deadline semantics to
the existing row-aware occupancy predicate. Public guest contracts are retained.
Customer `features/bookings/` owns checkout choices, customer review/receipt and
credentialed transport. It composes the existing account session model and UI
styles. Pages compose these features; shared frontend code does not import them.
See [the API/data/recovery contract](CUSTOMER-RESERVATIONS.md).

## Customer reservation list — #127

The booking feature adds a current-customer list method using the same trusted
actor lock and immutable receipt projector as single-reference recovery. SQL
always applies owner ID and the supported snapshot predicate; bounded strict-ID
pagination uses the existing 0017 index. Reads derive expiry from stored instants
and never allocate, reprice, settle or rewrite history. No schema change is needed.
Customer `features/bookings/` owns My reservations, abortable session-scoped list
and detail hooks, response checks and shared receipt presentation. Home composes
this UI and invalidates its list after acknowledged creation. Backend ownership
is independent of contact email. See [the list contract](MY-RESERVATIONS.md).

## Guest payment extension (#41)

`backend/src/features/payments/` owns Stripe Session creation, signed raw-body
notifications, payment/event persistence and restart recovery. It uses the
bookings service's deliberate transaction interface for ownership, lock order
and paid/expired transitions. Provider HTTP stays outside database transactions.
`frontend/src/features/payments/` owns hosted-checkout handoff and private return
receipts, composed by guest checkout and HomePage. See [payment contracts and
verification](GUEST-PAYMENTS.md), including the approved late-payment refund policy.

## Account reservation payments (#132)

Payments now shares its provider/event/refund engine between guest and customer
booking adapters. Account routes use current customer sessions/CSRF and the
bookings transaction's ownership/deadline checks. Migration0019 generalizes the
ledger in place and retains closed attempts. The existing reservation receipt
composes Pay now; a session-aware wrapper reuses the shared payment receipt.
See [contracts, upgrade and verification](CUSTOMER-PAYMENTS.md).

## Ticket confirmation (#64)

The tickets feature owns private receipt retrieval and durable SMTP confirmation
delivery. It reuses shared payment settlement and stored snapshots, with one job
per paid payment and no second allocation path. Customer account mail and receipt
mail share a bounded server-only transport. See [ticket confirmation](TICKET-CONFIRMATION.md).

## Absolute guest checkout deadlines (#63)

Migration0021 adds hold_created_at/hold_expires_at for new guest checkout holds.
The shared occupancy predicate and locked payment confirmation use the same
absolute deadline; legacy fields/records retain their fallback. No new allocator,
clock override or browser-owned expiry is introduced. See [checkout expiry](CHECKOUT-EXPIRY.md).

## Manual poster storage

The films feature owns protected binary upload/public media routes and a local
filesystem store. PostgreSQL retains the existing managed key and public URL;
images are outside Git/builds under an explicitly configured persistent directory.
Both frontend apps retain separate presentation copies and resolve the same media
URL. See [poster storage and deployment handoff](POSTER-STORAGE.md). No generic
storage package, duplicated film database or browser TMDB dependency was added.

## Staff screening creation and exact starts

The screenings feature now owns administrator creation through its scheduling
service/repository. The shared scheduling lock serializes creation/edit/runtime checks; ordered
film and ordered screen locks and CEO triggers participate in the transaction. Migration 0022 retains
wall times and adds an explicit start instant plus nullable creation audit.
Shared reads and booking rules use `public.screening_start(sc)` so an EEST/EET
choice survives every layer. Legacy values retain their earlier interpretation.
See [contracts, limits and deployment compatibility](STAFF-SCHEDULING.md).
Migration 0023 adds revision-checked editing, retained audit events and coordinated runtime checks. See the same scheduling contract.

## Account-owned purchase backend

Bookings now provides verified-owner purchase quote/create/read/release APIs.
Migration0024 adds immutable purchase provenance and absolute five-minute expiry.
The shared payments service separates authenticated access kind from booking
purpose, preserving reservation retries and guest credentials. Frontend wiring
and unified owner listing remain future work. See [the boundary](OWNED-PURCHASES.md).

## Unified owner reads and checkout

Bookings adds owner-scoped /api/customer/bookings list/detail projections over
existing purchase/reservation snapshots and latest payment-attempt history. No
new allocator, payment engine, migration or dependency is introduced. Customer
checkout selects the existing guest or authenticated purchase transport before
allocation and freezes identity on each attempt. /bookings and the compatible
/reservations route compose the shared list and purpose-aware receipt/payment UI.
See [contracts and local browser evidence](MY-BOOKINGS.md). Purchase/reload/owner
receipt, responsive and keyboard acceptance passed locally on11 December2026.
Earlier future-work statements describe prior milestones; deployment remains separate.

## Dedicated staff scheduling pages

`ScreeningEditorPage` composes the existing scheduling feature at `/screenings/new`
and `/screenings/:screeningId/edit`. List/detail pages retain operational reads
and link to the focused administrator forms. Validated return paths carry public
list filters; same-session memory keeps input, edit revisions and save-recovery
state. No backend allocator, scheduling service or schema is duplicated. See
[staff scheduling page boundaries](STAFF-SCREENING-PAGES.md).

## Poster cache lifecycle

The films feature provides a read-only inventory and explicit refresh/purge CLI.
All poster publishers take the common PostgreSQL transaction lock before file
creation through database reference commit; maintenance takes that lock plus a
film-table write lock and rereads references before unlinking. Provider cache
sidecars retain source provenance to avoid guessing manual choices. Only expired,
unreferenced provider images are eligible for purge; manual images and all
referenced files remain protected. See [operations and verification](POSTER-CACHE-MAINTENANCE.md).


## Dedicated staff film pages

`FilmsPage` composes FilmList; FilmEditorPage composes FilmEditor at `/films/new`
and `/films/:filmId/edit`. The former combined AdminFilmsView is removed. A
model-scoped, memory-only film draft store retains metadata, original revisions,
selected File objects and pending/unconfirmed outcomes through same-session
navigation. The session gate retains editor DOM during revalidation; changed
identity/session clears it. Bounded catalogue search and a single validated
scheduling return destination travel in public route context. Existing film and
poster services remain authoritative interfaces; backend/media/storage contracts
are unchanged. See [film page boundaries and evidence](STAFF-FILM-PAGES.md).

## Staff screening views

The same protected screening detail composition supplies route-separated Seats
and Bookings views. Only Bookings mounts the existing booking-history reader;
Seats retains the map/reservation entry. Backend contracts and business rules are
unchanged. See [page boundaries and local evidence](STAFF-SCREENING-VIEWS.md).

## Staff reservation page workspace

StaffReservationPage uses one route workspace for `/screenings/:id/reserve/*`
steps. The bookings feature composes selection, details, server review and
confirmation with its existing memory-only reservation model. Empty updates now
allow explicit Back to cancel a pending quote without changing its input; frozen
allocation attempts cannot be edited or automatically retried. No booking rules
are duplicated into pages. See [state and local evidence](STAFF-RESERVATION-PAGES.md).


## Staff operational dashboard and refresh boundary

DashboardPage composes the dashboard feature at `/dashboard` and the staff root.
It reuses the existing city-scoped screenings read; programme summaries and links
never implement booking/payment rules or new backend queries. SessionModel's
routine check keeps a verified workspace visible; hard suspension still hides
Activity DOM/effects and blocks requests, with retained geometry for scroll.
Changed identities/failures discard old content. See [data meanings and evidence](STAFF-DASHBOARD.md).
