# RIO customer application

The [homepage showcase](../docs/MOVIE-SHOWCASE.md) presents up to five staff-selected
films in a full-width cinema banner with a poster backdrop, side arrows and a
numbered film rail. A large native YouTube player uses automatically discovered
trailers and starts muted, with pause/unmute controls, reduced-motion/visibility handling and
retained poster/showtime fallback. Curated films remain visible independently of
catalogue filters and scheduled showtimes;
no provider credentials or manual video URLs enter the frontend build.

RIO owns the external playback controls; YouTube's native toolbar is disabled
with `controls=0`. Provider title/branding overlays may still appear. Finished
trailers return to a poster with explicit Replay, and stalled buffering uses
bounded recovery. See the feature guide for the complete playback-state table.

React with JavaScript and Vite. Requires Node.js 22.13 or later in the Node 22
release line (verified with 22.14.0). Dependencies are separate from `backend/`.

## Current customer pages — 11 December 2026

The approved final flow is City → Film → Showtime → Seats → Review → Payment or
eligible account reservation → Confirmation. The current routes provide:

- `/`: poster catalogue of films with upcoming screenings, initially over the next
  seven Helsinki calendar days. City, title search and date controls filter it.
- `/films/:filmId`: retained poster, title, runtime and synopsis, plus dated
  showtimes across screens. Screen capacity is shown with each time.
- `/booking?cityId=...&screenId=...&filmId=...&screeningId=...`: revalidates the
  complete identity before opening seat selection and its validated summary.
- `/checkout?...`: dedicated review/hold/reservation/receipt workspace.
- `/account/sign-in`, `/account/register`, `/account/forgot-password`,
  `/account/verify-email`, `/account/reset-password`: dedicated account pages.
- `/reservations`: existing account reservation list, moved off the catalogue.
- Root emailed receipt/activation/reset fragments and payment-return query links
  remain supported. Receipt proofs retain their existing private handling.

Search/city/date context travels in public page URLs, without private proofs.
Back to films and Change screening preserve that context. A booking reload checks
current server records and availability; it does not restore selected seats or
create another hold. Checkout's own return action retains the screening and starts
fresh seat choices. A same-tab in-memory checkout draft survives account navigation;
returning from sign-in refreshes server quotes without confirming a booking.
Full reload/new-tab entry cannot restore that draft or its private credentials:
checkout offers a fresh seat-selection link and never automatically writes.
Only allowlisted internal return paths and public screening/filter IDs are linked.
Account-owned immediate purchases/unified My bookings remain subsequent work.

Only films with future showtimes matching the selected dates/city appear in the
catalogue. Imported films without screenings remain available to staff. No genre,
certificate, cast, trailer or release-date metadata is invented. Technical audit
fields are absent from customer film cards. Development fixtures remain labelled
as fixtures in their data; this milestone does not rewrite retained records.

See [the approved flow, scope and verification](../docs/CUSTOMER-UI-FLOW.md).
The chronological sections below describe earlier milestones; their four-select
browsing layout and page-state navigation are historical. The selection feature
remains as the booking identity adapter and its fallback/component regression
coverage, while public discovery now uses the catalogue and film pages.

## Movie details and browsing verification

Choosing a movie displays its retained title and description from `/api/films/:id`.
Loading, retryable failure and missing-description messages are distinct; failed
details do not block selecting a screening. Managed posters are loaded from RIO,
with a bundled local placeholder; no external poster/trailer is fetched. See
[poster storage and TMDB backfill](../docs/POSTER-STORAGE.md).
See [the browsing contract and #8 evidence](../docs/API-BROWSING.md) for field
meanings, verification and remaining media/deployment scope.

## Run locally

Start the isolated PostgreSQL instance and Express backend using the
[database guide](../database/README.md). The backend should listen on port 3000.
In another terminal, from the repository root:

```bash
cd frontend
npm ci
cp -n .env.example .env
npm run dev
```

Open `http://127.0.0.1:5173/`. The development server uses a fixed port and refuses
to silently switch to another port. The page uses real city, screen and screening APIs. Choose a film, then a showtime to open its seating page.

`VITE_API_BASE_URL` defaults to `/api`. The Vite development proxy forwards that
path to `http://127.0.0.1:3000`; the browser makes same-origin requests. If you
change the backend port, update the proxy in `vite.config.js`, or set the public
API base URL explicitly, including `/api`. With a direct API URL, configure the
backend's `FRONTEND_URL` to the actual browser origin so CORS permits it.

Vite exposes `VITE_` configuration to the browser and embeds it during a build.
Only public API configuration belongs here; database credentials remain in the
backend. See [Vite environment documentation](https://vite.dev/guide/env-and-mode).

## Build and checks

```bash
npm run lint
npm run format:check
npm test
npm run build
npm run preview
```

`npm run format` applies formatting. `npm test` runs both suites:

- `npm run test:unit`: 20 Node tests for transport and pure selection rules.
- `npm run test:components`: 19 Vitest/Testing Library tests in a simulated DOM,
  with controlled HTTP responses for loading, empty data, retry, focus and races.

No database credentials are needed for frontend tests. The test dependencies are
only development tools and are not included in the customer production bundle.
The production bundle is generated in ignored `dist/`.

`npm run preview` serves the built bundle locally on port4173. It is not the
production nginx/proxy environment. The Docker image defaults to `/api` and its
nginx preserves/proxies `/api/` to `backend:3000` behind the HTTPS Rahti Route.
The Dockerfile accepts a public VITE_API_BASE_URL build argument; change it only
for a separately verified routing/CORS design and rebuild the image. No runtime
container environment variable rewrites an existing static bundle.

Use [the current Rahti release runbook](../docs/DEPLOYMENT.md) for the matching
frontend ImageStream/Deployment, explicit digest promotion, backend/schema gates
and rollback. Local YAML/build checks do not certify container or Rahti execution.

ESLint 10 currently brings a vulnerable minimatch 10 dependency. A temporary
`minimatch` override selects the patched 11.x version; linting was verified with
that resolution and `npm audit` reported zero findings. Review/remove the
override when ESLint adopts a patched dependency directly. The dependency issue
is described in [the upstream advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249).

## Screening selection (#54)

Choose City → Screen → Movie → Showtime. The controls use database IDs returned
by the APIs; labels and positions are not identities. Both cities and both
100-/200-seat capacities work with the current M0 fixtures.

- City choices come from `/api/cities`.
- Screen choices come from `/api/screens?cityId=...` and must match the city.
- Movies and showtimes come from
  `/api/screenings?cityId=...&screenId=...`. Eligible movies are derived from
  future screenings, grouped by `film_id`; unrelated and past screenings are
  excluded. No movie catalogue is hardcoded or fetched independently.
- Changing city clears screen, movie and showtime. Changing screen clears movie
  and showtime. Changing movie clears showtime. Choosing the same parent retains
  a valid selection.
- The summary is shown only when all four choices match current data and the
  screening is future. It identifies city, screen capacity, movie and showtime.
  Selection is local page state; reloading clears it. It creates no hold/booking.
- Native labelled selects support keyboard navigation. Dependent controls stay
  disabled until their prerequisites and data are available. The summary is a
  polite live region and showtimes are explicitly labelled as Helsinki time.
- `Intl.DateTimeFormat` uses `Europe/Helsinki` for all displayed dates/times,
  including winter/summer offsets. The backend must keep the existing Helsinki
  convention described in the [API contract](../docs/API-SCREENINGS.md).
- Expired showtimes are excluded; the view checks time every 30 seconds and again
  when a showtime is selected. No server availability or allocation is implied.

If old fixtures no longer contain future screenings, run
`npm run db:seed:browsing` from `backend/` against the isolated development
database, then reload. This appends needed future screenings and keeps history.

### Boundaries

`src/pages/HomePage.jsx` composes the page. `features/cinemas/services/` owns
city/screen API operations. `features/screenings/` owns the selection component,
request hook, screening service, and pure selection/reset rules. All services use
`shared/services/apiClient.js`. The black, red and gold theme remains in
`src/styles/global.css`.

The old standalone `CinemaLocations.jsx` list and its unused styles were removed
because the selectors replace it. That earlier screening-only milestone added no account/staff pages or empty
feature scaffolding; current customer accounts are documented below. Request state is local; abandoned requests are
aborted and their results ignored. Data from a previous request identity is
hidden immediately when a parent choice changes. Loading, empty and error
feedback plus retry are present as needed for these controls. #25 adds controlled
failure, retry, focus and out-of-order response coverage as described below.

### Verification

Verified on 13 November 2026 against the actual M0 PostgreSQL development data:

- Browser journeys selected valid screenings in Oulu and Tampere on each capacity.
- City/screen/movie changes cleared their dependent controls and completed summary.
- Tab followed City → Screen → Movie → Showtime; arrow keys and Enter selected
  a showtime. The selected values and summary matched the real API records.
- Twenty frontend unit tests passed: eight transport tests and twelve selection tests
  covering the complete city/capacity matrix, resets, eligible movies, ID-based
  deduplication, chronological sorting, expired/incompatible selections and
  Helsinki winter/summer/next-day formatting.
- ESLint, Prettier and the production build passed. These checks do not certify
  every browser, mobile breakpoint or assistive technology.

[Recorded browser evidence](verification/screening-selection.json) contains the
actual selected IDs, summaries, resets and keyboard checks. Run `npm test`,
`npm run lint`, `npm run format:check` and `npm run build` to repeat code checks.

Seat selection, prices, holds, payment, cross-page context and back navigation
remain their separate items. A successful summary does not mean seats are reserved.

## Browsing request states (#25)

Each request belongs to its current loader and retry attempt. Changing city or
screen immediately hides data from the previous context; cleanup aborts the old
request and ignores its eventual success or failure even if the transport ignores
cancellation. Movie changes filter already-loaded screenings locally and do not
launch another request.

- Pending controls expose `aria-busy`, announce loading and keep invalid downstream
  controls disabled. A new parent context starts fresh rather than inheriting an
  old retry label.
- Empty city/screen data and empty or past-only screenings have dedicated messages.
  The existing backend uses `404` with `No cities found` for an empty city table;
  only that documented error is normalized to an empty list. Other 404s and
  network/server failures remain errors.
- Failed reads offer a clearly named retry action. While retrying, the same button
  remains focused and `aria-disabled` blocks duplicate activation. After success
  it remains as “Refresh” for the current context so focus is not lost when the
  status changes. Shift+Tab returns to its associated selector.
- Retry does not select a different city, screen, film or showtime. Existing IDs
  remain usable only if they still match eligible current data; otherwise controls
  and the summary show no completed selection.
- City/screen/movie changes retain focus on the control the user changed and clear
  its downstream choices. No automatic focus jumps are introduced.

The component suite exercises slow old responses arriving after current ones,
late failures, unmount and React StrictMode cleanup, empty results, successful and
repeated failed retries, duplicate retry blocking, and focus through changes.
The deferred test transport deliberately ignores AbortSignal so these tests prove
that late completions cannot overwrite the current state. Dates for future test
screenings are generated relative to the test run.

[Request-state verification](verification/browsing-request-states.json) records a
real backend outage, failed retry, backend restart, recovery without automatic
selection, preserved keyboard focus and a completed Tampere screening summary.
Those checks used the actual local Express/PostgreSQL development data. The
controlled slow/empty cases run in component tests without changing the database.

Verified commands: `npm ci`, `npm test`, `npm run lint`,
`npm run format:check`, and `npm run build`. Complete browser/device accessibility
coverage, seat availability and booking are separate work. The DOM test tools
are configured through [Vitest](https://vitest.dev/guide/) and
[Testing Library](https://testing-library.com/docs/react-testing-library/setup/).

## Customer accounts — #119

The header now supports email/password registration and sign-in/out. Registration
requires activation through email. Forgotten-password and activation-resend forms
request a single-use email link. The link proof stays in memory after its fragment
is removed; reload by reopening the email. No password or proof is saved in
browser storage. Signing out or an uncertain account state hides the identity
until it is checked again. Guest selection, authoritative quotes and owned holds
remain independent of the account session.

Backend accounts require `CUSTOMER_SESSION_SECRET` and migration 0016. Registration
and recovery also require SMTP; absent configuration offers guest browsing and
clear account-unavailable feedback. Use exactly the same loopback hostname in
`FRONTEND_URL` and Vite. Setup, API contracts and verification limits are in
[customer authentication](../docs/API-CUSTOMER-AUTH.md).

The old statement above that no account feature was added describes the earlier
screening-only milestone; it is historical, not current scope. The older audit
result is also historical: the Day1 audit reports a pre-existing development
`cross-spawn` advisory; see current verification evidence. It is not included in
the served production bundle.

On 4 December 2026 the account trigger was shortened to **Sign in**, including
activation/recovery guidance. Tests distinguish the header trigger from the
submit button by scoping to the account panel. The retained local database is
now reconciled through 0016 and its private customer secret is configured; the
actual local page shows the account form. SMTP was subsequently configured
privately, and the user reported successful activation and password reset. This
is user-reported inbox evidence, separate from automated local SMTP fixtures.

## Customer reservations (#123)

Checkout now offers verified customers **Reserve now, pay later**, using their
verified email automatically. Review categories, server prices and deadline,
confirm the unpaid booking, then retain its reference. On reload, **Find your
reservation** retrieves an owner-authorized receipt. The existing guest checkout
and five-minute holds remain available. The backend requires migration 0017;
the retained local database was subsequently backed up, rehearsed on a restored
copy and explicitly upgraded to 0017 on 4 December 2026. Shared/deployed adoption
remains separate.
See [reservation recovery and API limits](../docs/CUSTOMER-RESERVATIONS.md) and
[verification](../docs/CUSTOMER-RESERVATIONS-VERIFICATION.md). Keep an uncertain
confirmation page open to retry the same private request; no browser storage
journal or general booking history is introduced in this milestone.

## My reservations (#127)

The signed-in header links to **My reservations** below browsing/checkout.
The list shows 20 newest supported account-owned online reservations; load older
pages, refresh, or open an existing receipt. Sign-out/account changes hide private
results and invalidate late replies. Creation refreshes the list only after an
acknowledged success; unknown results do not trigger allocation replay. Manual
reference lookup remains available within the section. Responsive presentation
and receipt rendering reuse the existing customer UI.
See [API/recovery details](../docs/MY-RESERVATIONS.md) and
[focused tests and real browser evidence](../docs/MY-RESERVATIONS-VERIFICATION.md).

## Guest Stripe payments (#41)

Migration0018 adds payment/event history without changing existing charged amounts
or deadlines. Sandbox payment is explicitly enabled on the backend; the frontend
needs no Stripe API key. See [setup, private receipt cookies, recovery and verification](../docs/GUEST-PAYMENTS.md).
On 6 December 2026 the user authorized the retained local 0018 upgrade. A private backup restored and migrated successfully first; the source upgrade preserved every existing row fingerprint, sequence value and old ledger entry, and its rerun was a no-op. Shared/CSC databases remain untouched.

## Existing reservation payments (#132)

[Customer reservation payments](../docs/CUSTOMER-PAYMENTS.md) reuse the shared
Stripe sandbox service, original ticket amounts and stored deadline. Migration0019
renames the payment ledger in place; applied0018 is unchanged. On 6 December 2026,
the user authorized the retained local upgrade to0019. A private backup was restored
and migrated first; all existing records, sequence values and earlier ledger entries
were preserved, and a rerun was a no-op. Shared/CSC databases remain untouched.

## Ticket confirmation (#64)

Paid guest/account receipts offer Print / Save PDF and confirmation email delivery
status/retry. Guest email links restore private receipt access across browsers;
account links require the owner to sign in. The shared paid receipt presentation
preserves stored facts and responsive controls. Requires backend migration0020
and the existing server-side SMTP settings. See [the full contract](../docs/TICKET-CONFIRMATION.md).

## Checkout deadline correction (#63)

The existing guest countdown consumes the same ISO expiresAt contract, now derived
from an absolute database deadline after migration0021. Its monotonic clock and
reselection behavior are unchanged. Tests cover spring/autumn transitions and
browser clock rollback. See [checkout expiry](../docs/CHECKOUT-EXPIRY.md).

## Signed-in checkout and My bookings

Authenticated immediate checkout uses owned purchase quote/create/release APIs;
anonymous guest attempts remain private and never change owner after sign-in.
/bookings lists supported purchases plus reservations; /reservations is a
compatible route alias. Account receipt/payment recovery uses owner-authorised
reads with stored totals/deadlines, without repeating allocation. See
[API, draft and recovery contracts](../docs/MY-BOOKINGS.md), including completed local
browser/visual/keyboard acceptance and external-provider/deployment limits. No
dependency or migration change is needed.
