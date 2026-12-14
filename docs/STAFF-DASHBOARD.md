# Staff dashboard and stable session refresh

## Scope —13 December 2026

The operational dashboard is at `/dashboard`; the root staff URL and wordmark
open it. Existing `/screenings` links and explicit sign-in return paths remain
compatible. This supersedes Screenings as the only landing page for the approved
staff UI extension. Revenue analytics, financial reporting, company/loyalty and
staff account management remain separate work. The later Ticket revenue card
below is a limited stored-ticket total, not a financial reporting subsystem.

The page composes the existing authenticated `GET /api/staff/screenings` read,
with no new API, migration or dependency. Its default day comes from the backend's
Helsinki date filters, and its snapshot clock is the returned `as_of`. The backend
continues to restrict cashier results to the assigned city; administrators can
see both cities. The dashboard fetches no booking contacts or payment records.

## Data meanings and navigation

- Screenings today: number of listings in the returned programme.
- Still to start: returned screenings at or after the server snapshot instant.
- Ticket revenue: sum of stored `tickets.amount_charged` cents for non-CEO
  bookings currently marked `paid`, attached to screenings on the displayed
  Helsinki day. This replaces the screen-count card. Administrators see both
  cities; cashiers see only their own city.
- Up next: first six upcoming listings, in time/ID order, with the backend's
  retained poster (or the existing missing/failed-image placeholder) and separate
  seated/wheelchair availability. Protected CEO allocations remain part
  of that authoritative availability; the UI invents no occupancy predicate.

Revenue is attributed to the screening day, regardless of purchase date. It
excludes holds, unpaid/expired reservations, company invoices and CEO places;
it is not today's cash receipts, profit, bank settlement or net-of-tax revenue.
No prices are recalculated, and these reads do not call a payment provider.
An empty verified total is EUR0.00; missing paid-booking ticket records, negative
legacy values or unsafe numeric totals produce Unavailable, never a false zero.

A truncated response labels screening counts as covering only the returned list;
revenue includes every matching screening before the 500-row display cap.
Incomplete inventory withholds availability
numbers. Failed or malformed reads show a recoverable error with no invented
zero counts; an actual empty programme shows zero and a choose-another-date link.

Seats and Bookings links preserve the programme day, city and screen context.
Cashiers see Browse screenings; administrator quick actions additionally link to
New screening, Films and Prices. Navigation itself performs no allocation or save.
The dashboard updates automatically every 30 seconds while visible. Focused
navigation links do not interrupt these quiet reads. There is no routine Refresh
button; failed reads retain explicit keyboard retry. Workspace navigation uses
the existing button-link presentation. Narrow layouts stack cards without document
overflow, and freshness text does not take keyboard focus.

## Session checks, privacy and scroll

Visible authenticated sessions still revalidate every 60 seconds. A routine
background check keeps the already authenticated workspace visible and does not
cancel its in-flight protected operations or remount page readers. Backend
session/role/city/CSRF checks remain authoritative for every protected request.
A changed identity/session, failed check or expired session cancels old requests
and removes or replaces the old protected workspace; late replies cannot restore
it and mutations are never replayed automatically.

Blur, page hiding/cache transitions and cross-tab session changes still hide
protected content immediately and cancel old requests. During this hard check,
Activity hides DOM/accessibility content and stops its effects. The wrapper
retains its previous height so hiding a long film list cannot clamp document
scroll to the top. Only the same verified user/role/city/CSRF identity restores
that tree; changed identity/session, failure or sign-out discards it. The original
viewport is captured on the first hard suspension and explicitly restored after
verification and on the next animation frame. A full visibility/focus cycle cannot
overwrite that saved position while checking. Restoration is limited to the same
route/query and verified session identity; another page or account never inherits
it. Existing control focus is restored with preventScroll only if that control still belongs
to the same retained tree. No DOM/data/credentials are put in browser storage.

Repeated read snapshots of the same URL keep the last successful content while
refreshing. A different filter URL withholds the old snapshot, and failed reads
have explicit errors. Static page/sign-in/status headings no longer autofocus.
The skip link remains keyboard-operable. Explicit invalid form fields and a new
reservation review/confirmation phase retain useful focus guidance; restoring
the same review phase does not refocus its heading.

## Acceptance evidence

The 14 December poster addition reuses the existing `film_artwork_url` projection
and staff FilmPoster component. No new request, API or schema is introduced.
[Dashboard/showcase UI polish evidence](../database/verification/showcase-ui-polish.json)
records the real local decoded-poster check and automated missing/failed-artwork
coverage, alongside the full current staff suite and responsive showcase workflow.
The earlier revenue/session evidence below remains historical for those features.

Current revenue-card evidence is in
[dashboard revenue verification](../database/verification/staff-dashboard-revenue.json).
It includes paid/unpaid exclusions, all-screenings totals beyond the display cap,
city scope, zero/incomplete states, actual local browser polling and mobile layout.

Current navigation/automatic-update acceptance is recorded in
[staff cleanup evidence](../database/verification/staff-ui-cleanup.json).
The counts and browser results below describe the earlier dashboard snapshot.

All 60 unit/transport and 125 component tests, lint, formatting and production build
passed. Seventeen real local browser checks passed. Results are recorded in [the sanitized verification report](../database/verification/staff-refresh-dashboard.json).
Automated session tests cover routine checks, changed identities, failed/expired
checks, suspended late replies, stable DOM/focus/height, safe returns, truthful
programme counts, partial/incomplete/error/empty states and explicit keyboard
retry. Existing file chooser, draft, quote and allocation-recovery regressions
remain part of the full staff suite.

Real Playwright checks use the production staff build, actual unchanged Express
and a generated disposable PostgreSQL 18 database. They measure long-list scroll
across actual session requests, hard suspension/recovery, control focus, dashboard
role scope, keyboard links, desktop/390px widths and real stored-session expiry.
The minute timer is advanced with the browser clock; session/API/database reads
are real. A deliberately failed gateway GET verifies error/retry separately.
Synthetic fixture-paid rows are not provider payments. No screenshots/video,
retained/shared data, production rollout or provider/mail verification is claimed.

The full visibility regression additionally injects a background viewport reset
in the isolated browser: real session revalidation restores the prior 1600px
position while an offscreen navigation link holds focus. Automated Chromium did
not expose native visibility changes, so that lifecycle case remains controlled.
Two additional native Chromium tab switches, with Playwright focus emulation
disabled, independently preserved 1600px and 3200px, original controls and list DOM.
Those native cycles emitted actual blur/focus; visibility stayed visible in that
automation environment. The user's own browser confirmation remains unreported.
