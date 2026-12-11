# Staff screening booking reads — #65 final slice

## Scope and ownership

Staff can inspect a screening's retained bookings and expand one booking to read
its operational details. This completes the booking/contact slice under
#13 → #32 → #65, coordinated by #15, alongside the existing screening list and
occupancy map. Creation remains #66; there are no allocation/release writes,
exports, account management, metrics or CEO override controls.

Backend routes/controller/service/repository remain within `features/bookings/`.
The staff `features/bookings/` component is composed by screening detail and uses
the existing session-aware transport. The generic cancellation/refresh hook moved
from `features/screenings/hooks/useScreeningRead.js` to
`features/session/hooks/useStaffRead.js`; screening list/detail reuse it. The old
hook file is removed. No duplicated session, availability or pricing service is
introduced. Customer source and public booking contracts are unchanged.

## Protected contracts

```http
GET /api/staff/screenings/:screeningId/bookings[?after=bookingReference]
GET /api/staff/screenings/:screeningId/bookings/:bookingId
```

Both routes require the existing current staff session, approved staff origin and
`bookings:read`. Cashier city scope and screening/booking membership are applied
inside one parameterized PostgreSQL snapshot query. Administrators read either
city. Foreign/nonexistent screenings or booking IDs return the same 404
`BOOKING_NOT_FOUND`, without contact data. Anonymous requests return 401. Bad IDs,
unknown/repeated/bracket-form query parameters and detail query parameters return
400 `INVALID_BOOKING_FILTER`. All responses have `Cache-Control: no-store`.

The list is ordered by retained booking ID ascending, including CEO and historical
expired/released rows. It returns at most 100 records with `next_after` (the last
returned reference when another row exists), otherwise null. `after` is a strictly
validated positive database ID. It is pagination context, never authority.
The detail returns exactly one booking in the same envelope, with no next cursor.

`data` contains `screening_id`, ISO `as_of`, `currency: "EUR"`, `bookings` and
`next_after`. Each booking contains:

- `reference`: existing booking ID; no new confirmation/reference scheme.
- `booking_type`, stored `status`, and `expires_at` (nullable ISO instant).
- `blocks_places`: the shared `public.booking_blocks_place` result at `as_of`.
- `deadline_elapsed`: whether a non-CEO hold/reservation's stored deadline elapsed.
- `place_count` and `total_cents`: count and sum of retained tickets. A booking
  without tickets has null total, displayed as “Not recorded”, rather than an
  invented zero price.

Only detail adds `contact_email` and `tickets`. Contact is the stored guest email,
falling back to the linked customer's current email for legacy account bookings;
it is never the authenticated staff actor. CEO contact is null/not applicable.
There is no snapshot of a historical account email in the schema. Missing legacy
contact is shown as not recorded. List reads omit contact/ticket details.

Each ticket contains retained `seat_id`, `display_label`, `is_wheelchair`,
`category` (nullable legacy adult/child/company), and stored `amount_charged` in
EUR cents. Null categories are displayed as not recorded; they are never inferred
from current prices. Totals never join/recalculate from current pricing. IDs,
stored charged values, status and deadlines are not modified by reads.
Passwords, user/account IDs, sessions, CSRF tokens, private hold/retry keys and
fingerprints are excluded from this projection. No new migration is required;
existing migrations through 0012 are inspected and unchanged by this read slice.
The subsequent [reservation API migration 0013](STAFF-RESERVATIONS.md) adds exact
staff expiry; these read projections now use that shared row-aware predicate.

The legacy `GET /api/bookings[?screeningId=…]` remains protected by #35 for existing
callers. Its minimal response and 403 foreign-filter behavior are unchanged; the
staff UI uses the new screening-scoped endpoints instead.

## Presentation and freshness

The new panel reuses the staff's customer-derived typography, buttons, borders,
spacing and focus presentation. Dimensions/spacing use rem and a narrow-screen
breakpoint; long contacts wrap. Seat-map geometry, code legends and the approved
36px legend-only exception are unchanged. A disclosure button expands one booking
inline, with `aria-expanded` and an accessible reference-specific name. Enter and
Space retain native button behavior. The screening URL/filter return context and
existing sign-in recovery remain; a selected disclosure/page is local state and
resets on screening navigation or reload.

List/detail reads have loading/error/retry and separate snapshot freshness. Empty
pages and bounded next/previous controls are explicit. Stored status is retained
in detail; an elapsed hold/reservation is labelled expired in the summary even
when its stored status has not changed. CEO is identified as a system reservation.
No message claims viewing secures places. Reads refresh every 30 seconds while
visible and pause while focus is within the booking panel. Existing session focus
revalidation clears private screens if identity/session changes. Manual list
refresh closes details and fetches fresh data. Screening/page/disclosure changes
abort obsolete reads and reject late replies; frontend validation checks response
identity, amounts, categories, totals, counts and cursor consistency.

## Verification

Commands from the repository:

```bash
cd backend
npm run test:postgres
cd ../admin-frontend
npm test
npm run lint
npm run format:check
npm run build
```

`test:postgres` requires the explicitly isolated PostgreSQL 18 development target
as described in [the database guide](../database/README.md). Never point the
fixture runner at CSC/shared data. The integration suite creates/drops dedicated
test databases. The browser workflow uses a separate temporary PostgreSQL cluster,
Express and Vite, not retained developer accounts or data.

Verified on 29 November 2026 from clean main `d91f8dc`, on the user-created
`feature/65-staff-booking-details` branch:

- **181 backend tests passed, zero failures/skips**, using a separate disposable
  PostgreSQL 18 cluster. New checks cover branded actors, strict IDs/query shape,
  both cashier cities and capacities, anonymous/foreign/mismatched references,
  retained stored totals, active/elapsed deadlines, null legacy categories,
  account-email fallback, CEO no-contact, empty-ticket history, private-field
  exclusion and bounded cursor pages. Hashes confirm the protected reads do not
  change booking/ticket records. Existing customer quotes, atomic holds, owned
  cancellation and availability regressions remain covered.
- **81 staff tests passed: 28 Node and 53 React**. React uses mocked fetch/jsdom,
  covering details, errors/retry, late-contact cancellation, screening changes,
  pagination/empty pages, invalid responses and parent-screening refresh pausing
  while booking controls have focus. Lint, format check and production build pass.
- A real browser → Vite 5187 → Express 3187 → disposable PostgreSQL workflow
  verified administrator sign-in recovery to filtered detail, 100/200 capacities,
  guest contact and two adult seats plus child W1 at stored **€30.00**, keyboard
  disclosure, same-filter list return, cashier own-city detail and foreign-city
  denial with zero booking panels. At 390px viewport, document scroll/client
  widths were both 375px, with the detail fitting inside its panel.
- The real five-minute hold deadline elapsed during verification. A fresh browser
  read labelled the retained hold expired and showed “Places Currently Blocked:
  No”, with its stored hold status, tickets and €30 total intact. Shared screening
  availability returned 99/100 seated (CEO still occupies seat 1) and 10/10
  wheelchair places. Before/after booking/ticket/price snapshot hashes matched.
- Temporary servers, credentials and the entire disposable PostgreSQL cluster
  were removed. No retained developer/CSC database, user accounts, customer source,
  migration, deployment or GitHub issue/project field was changed.

| #65 acceptance area                              | Evidence                                                                                                                       |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Today/filter list and detail context             | Existing list/filter integration and UI regressions pass; real same-filter browser return.                                     |
| Both inventories and six occupancy states/expiry | Existing physical-map/API checks pass for both capacities; real hold deadline returned availability without history writes.    |
| Operational booking/contact projection           | New real list/detail reads, stored totals, legacy/CEO/contact checks and real adult/child wheelchair workflow.                 |
| Freshness, errors and stale results              | Shared abort/validation hook, separate snapshot times, mocked retry/page/late-contact/focus regression checks.                 |
| Server-owned city scope                          | Real anonymous, both-cashier foreign/own city and mismatched booking-reference tests; browser denial exposes no contact panel. |
| Representative local workflow and accessible UI  | Real layered workflow, native keyboard disclosure and narrow-screen measurements; existing map keyboard tests remain green.    |

The approved read milestone is complete locally, so a reviewed PR may use
**Closes #65; Refs #15**. #66 creation and #47/#67 hosted verification remain
separate. These results do not establish deployed Rahti or external-provider
behavior; paid/company states in the regression suite are isolated read fixtures.
See [sanitized evidence](../admin-frontend/verification/staff-booking-details.json).

## Dedicated Bookings view

The existing reader now appears at `/screenings/:screeningId/bookings`, separate
from the Seats view. [Navigation and acceptance](STAFF-SCREENING-VIEWS.md) retain
protected contact reads, pagination and no-write semantics.
