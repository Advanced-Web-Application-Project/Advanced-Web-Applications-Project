# RIO staff application

Administrators can use **Films → Homepage showcase** (`/showcase`) to choose five
films in display order. Trailers are discovered automatically; no video links are
required. Failed/uncertain saves require explicit review before another write.
See [showcase contracts, schema and verification](../docs/MOVIE-SHOWCASE.md).

[Programme lifecycle](../docs/PROGRAMME-LIFECYCLE.md) adds administrator screening
removal/unpaid cancellation and film archiving, retained history and explicit
financial blockers. The complete matching schema through0027 and backend are
required; paid cancellation/refunds and deployed verification stay separate.

Administrators can [manage cashier accounts](../docs/STAFF-ACCOUNTS.md) through
**Staff accounts**: email search, city-scoped creation, password replacement and
confirmed disable. Existing administrators are read-only. This feature requires
the matching backend and audit schema 0026; operator bootstrap remains separate.

The [current screening workspace](../docs/STAFF-PROGRAMME.md) follows screen ->
date -> chronological poster/showtime rows, with Programme/Archive navigation,
contextual creation and schedule-derived automatic archiving. It requires the
matching backend's `/api/staff/screening-programme` read; no migration is needed.

Independent React/JavaScript/Vite website for #58/#97. Customer `frontend/` stays
separate; both websites use the same Express services and PostgreSQL records.
The app delivers real staff sign-in/session recovery and a [city-scoped screening
list](../docs/STAFF-SCREENINGS.md) and [read-only occupancy detail](../docs/STAFF-SCREENING-DETAIL.md), including
[screening-scoped booking/contact details](../docs/STAFF-BOOKINGS.md).
Booking/contact details, global pricing and manual unpaid reservations are
implemented. [Film administration](../docs/FILM-ADMINISTRATION.md) supplies retained
film editing, [manual poster uploads and TMDB backfill](../docs/POSTER-STORAGE.md).
Remaining media acceptance stays under #59. Administrators can now [create screenings with explicit Helsinki time choices](../docs/STAFF-SCHEDULING.md); revision-checked editing is also implemented under #60. Full integrated staff acceptance remains #98.

## Visual consistency

The customer frontend is the visual reference. Customer presentation rules,
icons and seat markup are copied locally; staff layouts and occupancy semantics
extend them. See [copy ownership and future UI guidance](../docs/UI-CONSISTENCY.md).
No customer-source imports or shared UI package are needed.

## Local setup

Use Node.js 22.13 or newer (verified with 22.14.0) and npm. From the repository root:

```bash
cd admin-frontend
npm ci
cp -n .env.example .env
npm run dev
```

Open `http://127.0.0.1:5174/screenings`. The strict port prevents silently opening
an origin that the backend has not approved. Keep the customer app on 5173.
Vite forwards `/api` to `http://127.0.0.1:3000`, preserving the browser origin.
Use the same loopback hostname throughout; do not mix localhost and 127.0.0.1.

The backend needs a deliberately selected isolated PostgreSQL database migrated
through the current complete migration chain (see [pricing migration safety](../docs/PRICE-ADMINISTRATION.md)), real CLI-provisioned staff accounts, distinct customer/staff origins
and a private session secret. Follow the [database guide](../database/README.md),
[provisioning guide](../docs/STAFF-PROVISIONING.md) and
[session configuration](../docs/API-STAFF-AUTH.md#configuration-and-local-setup).
Set backend `STAFF_FRONTEND_URL=http://127.0.0.1:5174`, keep the existing customer
`FRONTEND_URL`, then run `npm start` from `backend/`. Do not migrate or provision a
shared database with development commands. The app supplies no default account
or password. Initial browser verification used disposable data; see the
[approved retained-local setup follow-up](../docs/STAFF-APP.md#approved-retained-local-setup-follow-up--24-november-2026)
for the subsequent local migration/configuration adoption.

## Configuration and commands

`VITE_API_BASE_URL` is public build-time configuration: `/api` for the development
proxy or an absolute HTTPS API URL ending in `/api`. HTTP absolute URLs are
accepted only for loopback development. Credentials/query strings/fragments are
rejected. Put no database URLs, passwords, signing secrets or TMDB keys in Vite
configuration. Rebuild after changing the production API address.

Run independently from `admin-frontend/`:

```bash
npm run lint
npm run format:check
npm test
npm run build
npm run preview
```

`npm run format` formats this app. `npm test` runs Node transport/model tests and
React component tests. Preview serves the built SPA at `http://127.0.0.1:4174`;
Vite8 inherits this project's development /api proxy for preview unless overridden.
Configure the backend staff origin for4174 when testing authenticated preview;
it does not exercise production nginx or TLS/proxy trust.
Do not point an unauthorised preview origin at shared data.

## Production artifact

`npm run build` creates this app's own ignored dist/. The Dockerfile uses this
app directory as its build context and serves it with nginx on8080. It defaults
to VITE_API_BASE_URL=/api and supplies the production /api proxy to backend:3000,
with SPA fallback for page links. The HTTPS edge Route and verified backend proxy
trust are required; do not expose this proxy through an unreviewed HTTP path.
Environment files, tests and verification artifacts are excluded from the build.

Follow [the current release runbook](../docs/DEPLOYMENT.md) and
[staff proxy/runtime handoff](../docs/STAFF-DEPLOYMENT-HANDOFF.md). An absolute API
build URL is only for a separately verified CORS/cookie arrangement. Image builds,
actual Routes/cookies and hosted smoke/rollback require operator verification.

See [behavior, contracts and acceptance evidence](../docs/STAFF-APP.md).

## Price settings

Administrators can edit the global adult EUR price at `/prices`; child prices are derived. Revision conflicts and unconfirmed saves require a fresh read and explicit review before another save. See [the API, setup and verification](../docs/PRICE-ADMINISTRATION.md). Keep this UI consistent with customer form styles using local copies and responsive layouts.

## Staff-assisted reservations

Screening detail now provides [staff reservation selection and review](../docs/STAFF-RESERVATION-UI.md).
It requires backend migration 0013 and the real protected reservation API.
Select 1–5 places/categories, supply customer email, review server amounts/deadline
and explicitly confirm an unpaid reservation. Unknown outcomes retain the same
private request in tab memory; sign-in never silently retries a mutation.

## Integrated operational verification

See the [#98 verification guide](../docs/STAFF-MVP-VERIFICATION.md) for a
disposable real-backend setup, both city cashiers and shared customer availability.
Generated credentials stay private; no default account or retained-data reset is added.

## Dedicated screening pages

Scheduling creation and editing now use `/screenings/new` and
`/screenings/:screeningId/edit`; the list and occupancy detail link to these
focused forms. See [navigation, draft recovery and verification](../docs/STAFF-SCREENING-PAGES.md).

## Dedicated film pages

`/films` is the searchable catalogue; `/films/new` and `/films/:filmId/edit`
compose dedicated metadata/poster forms. See [draft, chooser and scheduling-return
behavior](../docs/STAFF-FILM-PAGES.md). Existing film/media APIs remain unchanged.

## Screening views

Screening detail now separates Seats and Bookings at `/screenings/:screeningId`
and `/screenings/:screeningId/bookings`. See [navigation, privacy and evidence](../docs/STAFF-SCREENING-VIEWS.md).

## Assisted reservation pages

Seats links into dedicated selection, contact/categories, review and confirmation
pages. See [draft/session and unknown-outcome recovery](../docs/STAFF-RESERVATION-PAGES.md).
Opening, navigating or reloading a step never allocates places.

## Dashboard and quiet session refresh

The root staff URL opens `/dashboard`, using the existing protected today's
screenings snapshot, cashier city scope and administrator quick links. Screenings
remains at `/screenings`. See [dashboard data meanings, focus and scroll recovery](../docs/STAFF-DASHBOARD.md).
Routine session and same-URL list refreshes retain visible content; hard privacy
rechecks still hide protected content and refuse requests until verification.
Same-session rechecks preserve long-list height and existing control focus.
Static headings no longer take focus on page load. No analytics, backend/schema,
production account or deployment changes are part of this UI milestone.
