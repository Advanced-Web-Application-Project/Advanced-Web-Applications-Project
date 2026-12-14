# Customer and staff page flow

## Checkout and confirmation polish — 14 December 2026

The seat action **Continue to checkout** performs the existing server validation
and immediately opens the category/contact review. The development-only selection
summary is no longer an intermediate page. Invalid and stale results cannot advance
or allocate places. **Check out** creates the same explicit five-minute hold;
pricing, deadline, owner and idempotency rules are unchanged. Page headings now
have space before the checkout workspace.

Healthy seats, reservation quotes and receipt pages no longer show routine manual
refresh/check buttons. Failed reads retain explicit retry, while existing automatic
availability/payment updates continue. Paid receipts omit obsolete payment deadlines
and duplicate return actions. The signed-in identity has its own row inside the
header, below navigation and above the divider; long addresses cannot widen buttons.

See [checkout polish evidence](../database/verification/checkout-ui-polish.json)
for real local browser workflows and the distinction between simulated Stripe,
local SMTP/captured email and external provider delivery. Earlier dated checkpoints
below describe the previous flow.

## Homepage movie showcase — 13 December 2026

Administrators select five films through the dedicated [showcase](MOVIE-SHOWCASE.md)
page. The customer homepage presents those choices above the existing catalogue,
in a full-width cinema banner with a retained-poster backdrop, large trailer,
side arrows and a numbered film rail. Title and showtime actions sit below the
unobscured player. It uses automatic trailer lookup, muted playback, pause/unmute,
manual film selection
and retained poster/showtime fallback. Curated films remain visible even without
scheduled showtimes or matching catalogue filters. Public search context travels
to showtimes. Empty or unavailable configuration leaves
the existing introduction and catalogue usable. Seat/review/checkout/account and
receipt routes retain their existing behavior. No heading/main autofocus is added.

[Customer navigation and continuity](CUSTOMER-NAVIGATION.md) adds quiet healthy
session checks, preserved loaded bookings/receipts, useful signed-out booking
links and bounded Back/Forward scroll and film-link focus restoration.

[Programme lifecycle](PROGRAMME-LIFECYCLE.md) makes removed/cancelled screenings
unavailable to browsing, direct seat reads and all new allocations. Cancelled
unpaid bookings retain owned receipts and show Screening cancelled without Pay.
Open checkout quietly checks its owned state. Film archive hides public/new
screening choices while retaining booking receipts.

## Current staff programme —13 December2026

Staff [screening management](STAFF-PROGRAMME.md) now uses screen -> all scheduled
dates -> chronological poster/showtime rows, with separate Programme/Archive,
screen/day-aware creation, operational links and automatic time-based archiving.
This supersedes the earlier staff filter form and same-film grouped day cards.
The customer application and its checkout flow are unchanged by this redesign.

## Approved direction — 10 December 2026

The user approved a durable page architecture for both sites, with visual
references from Finnkino's poster catalogue and Everyman's film/showtime hierarchy.
RIO retains its own black/red/gold design, typography and identical seat metrics
across independent customer/staff apps. Presentation copies remain local, as
previously requested. This is the final intended direction, delivered in small
milestones rather than a presentation-only prototype.

Customer: catalogue (city/date/title search) → film details/showtimes → seats →
review/categories/contact → pay now or eligible account reservation → clear
confirmation/receipt. My bookings unifies account reservations and immediate
purchases made while signed in. Existing guest purchases stay behind private
receipts; matching email never grants ownership. Dedicated sign-in/registration/
verification/reset pages return customers to their purchase context.

Staff: Screenings is the landing/control hub. Administrators also access Films
and Prices. Dedicated create/edit forms replace forms embedded above operational
lists. Screening details provide Seats/Bookings views; assisted reservations use
selection → contact/categories → review → confirmation. No global booking search,
analytics, company or loyalty feature is implied by these pages.

## First milestone: catalogue and film pages

Delivered routes and responsibilities are recorded in the frontend README and
architecture guide. Catalogue discovery covers upcoming screenings across both
screen capacities without making customers choose capacity first. Dates use
Helsinki calendar boundaries and preserve both occurrences of an autumn clock
hour. Cards use retained RIO-managed posters, runtime and stable film IDs.
Descriptions remain bounded with an accessible full-description disclosure.
Loading, empty, retry and stale-response states remain explicit.

Public query context contains city/date/range/title search. Links preserve that
context; full page refresh resolves actual records again. Booking links carry all
four IDs and check their relationships using the existing selection service before
showing seats. Prices, eligibility, physical adjacency, expiry, authorization and
atomic/idempotent allocation remain backend-owned. No migration or retained-data
mutation is needed. The old HomePage composition is renamed BookingPage and no
longer renders a marketing hero or duplicates account reservations below browsing.

Root emailed activation/reset/private receipt and payment-return links remain
compatible. Proofs retain the existing in-memory/fragment-clearing behavior.
No proof is added to catalogue URLs or browser storage. The existing booking
composition is retained inside /booking for this milestone. Its checkout cancel/
return action reloads fresh seat availability. Reloading a booking URL does not
restore selected places or repeat a write.

The customer Docker image adds SPA page fallback; /api and missing asset paths do
not fall back to HTML. Ingress/direct API configuration stays deployment-owned.
The container and Rahti behavior require separate verification.

## Acceptance and verification

- Poster catalogue, city/search/date filters, film details and cross-screen times.
- Back/reload context, malformed/unavailable booking rejection, exact screen IDs.
- Existing seat → validation → checkout and receipt behavior retained.
- Loading/error/retry/empty and out-of-order response protection.
- Desktop/narrow layouts, keyboard operation and bounded map overflow.
- Customer copy contains useful film/booking information without staff audit data.
- Focused backend real PostgreSQL checks; complete customer tests, lint, formatting
  and build; representative built-app browser workflow through real Express/data.

Verification results are appended after execution. Unit/component transports use
controlled responses. Local integration uses generated isolated PostgreSQL data
and a clearly synthetic poster. No live provider purchase, email delivery or
hosted deployment is certified by this UI milestone.

## Delivered page-flow foundations

Dedicated checkout/account pages, same-tab draft/return behavior, signed-in
immediate-purchase ownership, unified My bookings and focused staff pages are
implemented. Dated checkpoints below describe their sequence, not outstanding
implementation. Current customer navigation acceptance is documented separately
in [customer continuity](CUSTOMER-NAVIGATION.md); hosted verification is separate.

Company/loyalty remain deferred by the user's latest priority. Staff audit fields
and detailed operational guidance are reviewed during the staff milestone; this
customer milestone does not silently remove staff functionality.

## Historical paused checkpoint — 10 December 2026

Work is uncommitted on `feature/8-customer-catalogue-ui`, based on merged main
`2c9c28e`. No branch/commit/push/merge or retained database changes were performed
by the agent. The catalogue, film pages, compact booking route, runtime/date reads,
compatibility links and documentation are implemented but not ready for delivery.

Checks completed: customer lint/format and all 31 Node + 120 component tests pass
on a byte-identical temporary source/test copy with fresh dependencies. Initial
repository worker startup stalled; the repository production build itself passes.
Nineteen focused backend checks pass with real disposable PostgreSQL (no skips),
including Helsinki calendar boundaries and both autumn clock-hour occurrences.

Built-app browser verification reached Oulu film details, both capacity links,
100-seat selection using keyboard Space, seat 3 + W1 validation and a EUR24 quote.
No browser checkout hold or payment was started. Search typing and city filters
worked after fixing a catalogue remount bug. The existing fixture contains clearly
simulated paid allocations; these are not provider payments.

Remaining: investigate why the generated managed-poster fixture displayed the
local placeholder, verify narrow-screen layouts and date controls, complete the
real hold/cancel/back/reload workflow, review changes and finish evidence. Dedicated
account/checkout pages, unified owned purchases and staff restructuring remain
subsequent milestones. Do not mark the catalogue milestone complete yet.

The temporary web server and PostgreSQL cluster are stopped. The stopped cluster
was removed after its fixture cleanup raced with shutdown; no retained database
was involved. Temporary test-source/check logs remain under /tmp for resumption.

## Local acceptance completed — 11 December 2026

The catalogue/film milestone is ready for source review. The earlier paused
checkpoint is historical. Dedicated account/checkout pages, unified owned
purchases and staff page restructuring remain subsequent milestones.

- Managed artwork was generated and published through `createPosterStorage.store`,
  which writes beneath `MEDIA_STORAGE_DIR/posters`; the actual media response was
  HTTP 200 and the browser decoded the 400×600 image. The earlier fixture wrote in
  the wrong directory. No application poster change was needed.
- Real built-app checks covered city/search, both capacity links, date shortcuts,
  keyboard date/native-calendar edits, empty dates, retained back/reload context,
  incompatible booking IDs, keyboard selection and the 210-place map.
- At 390×844, catalogue/film/seats/checkout had no document-wide overflow; the
  200-seat map scrolled inside its own panel. Desktop film/map checks also passed.
- Seat 3 + W1 reached the real EUR18 adult/child quote. Invalid email focused the
  email field. One five-minute unpaid hold was created and cancelled; fresh reads
  restored availability and reload cleared selection without another allocation.
  SQL confirmed the released row no longer blocked places and no payment existed.
- Guest ticket-category labels now retain customer seat/row/W identifiers without
  exposing database IDs. Activation/reset and guest/account payment returns have
  added routing regression checks; browser entry checks retained their dedicated
  screens and cleared synthetic proof fragments.
- SPA configuration now rejects bare `/api` and missing public static assets
  instead of returning HTML. Nginx/Docker were unavailable, so container and Rahti
  execution remain deployment verification, not a result of the browser gateway.

Customer lint/format/build and **32 unit + 124 component tests** passed on a
source-matched temporary verification copy. **19 focused backend checks** passed
with disposable PostgreSQL 18 and no skips. Component transports are mocked;
browser/hold checks used real Express/data. No provider payment, external mail or
hosted behavior is certified. Fixture servers stopped, the generated browser
database was removed and the separate disposable cluster stopped. No retained
or shared database was changed.

See [sanitized acceptance evidence](../database/verification/customer-catalogue.json).
For reproduction, use the isolated cluster recipe in the database guide and the
existing `createStaffMvpFixture`/`startMvpGateway` helpers described in
[the staff fixture guide](STAFF-MVP-ACCEPTANCE-AUDIT.md). Publish synthetic artwork
with `createPosterStorage.store` and attach the resulting managed key/URL only to
the generated fixture film; never place an image directly in the media root.

## Checkout/account routes — 11 December 2026

The second page milestone separates checkout and account screens while retaining
existing backend/session/quote/allocation/payment contracts. It is partial progress
for #119, not completion of that issue or the complete final customer flow.

| Route                      | Responsibility                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `/booking?...`             | Resolve the four public IDs; select/check seats.                                                                          |
| `/checkout?...`            | Review categories/contact, explicitly start a guest hold or an eligible owned reservation, and show its existing receipt. |
| `/account/sign-in`         | Customer sign-in and validated return to the originating visit.                                                           |
| `/account/register`        | Registration with activation instructions.                                                                                |
| `/account/forgot-password` | Neutral reset-email request.                                                                                              |
| `/account/verify-email`    | Activation proof confirmation or resend request.                                                                          |
| `/account/reset-password`  | Single-use proof/password form, or guidance to request a new email.                                                       |
| `/reservations`            | Existing owner-only reservations; deliberately not renamed My bookings.                                                   |

A bookings-feature provider owns only a same-tab, in-memory draft. The checkout
workspace stays mounted across account routes so categories, contact, private
request identity and original deadlines survive route navigation. Hidden checkout
reads pause. Returning to checkout changes its read context and requests a fresh
server quote; navigation or sign-in never confirms an allocation automatically.
Categories carry into the account reservation review; its contact remains the
backend-verified account email. Guest purchases do not become account-owned.

While a guest hold or unresolved allocation exists, browsing/seat navigation
returns to the existing checkout. Account detours remain possible for session
recovery. Switching mode cannot discard a pending guest attempt. Explicit cancel
uses the existing recover/release path before returning to fresh seats; a failed
release retains the attempt. Account session loss/switch hides owner-specific
contact and receipt data, and an uncertain reservation requires the original
account. A successful owned receipt can be reopened through My reservations.

Only allowlisted internal return paths and public city/screen/film/screening/date/
range/title context enter links. External/protocol-relative/backslash destinations,
fragments and unknown private parameters cannot become return targets. Passwords,
account/receipt proofs, CSRF, contact and retry credentials are not copied into
URLs, browser storage or history state. Legacy root email/receipt/payment links
retain their handlers. Dedicated proof routes reject a mismatched purpose, clear
the fragment and wait for explicit submission; proof handling also works when a
fragment arrives on an already-open activation/reset page.

A full reload/new tab intentionally loses the draft. The checkout shows clear
reselection guidance and a bounded identity-only link back to fresh seats; it
never restores selected places or replays/renews an allocation. A previous hold
can remain until its original deadline. Email links opened in a different tab
therefore do not restore the original tab's draft.

### Acceptance evidence

Customer lint/format/build, **33 unit + 136 component tests**, and **27 focused
backend checks with disposable PostgreSQL/local SMTP and zero skips** passed.
Tests used a source-matched temporary copy with existing matching dependencies.
Controlled component tests cover unknown outcomes, exact retries, failed release,
account switching, stale quote replies/errors, safe returns and proof handling.
Real built-app checks separately covered sign-in/return, one guest hold/release,
one EUR18 owned reservation, receipt privacy/recovery, both capacities, reload,
keyboard operation and narrow/desktop layouts. The browser also exposed and
verified fixes for lost header return context and same-page incoming email proofs.

See [sanitized evidence](../database/verification/customer-checkout-account-pages.json).
Registration/reset completion has component and real HTTP/local SMTP coverage;
the browser rendered these forms and sent a local reset request, but did not
perform manual credential creation/reset. No external delivery, provider payment,
container/Nginx or Rahti behavior is certified. Fixture servers/SMTP stopped,
generated databases were removed and the separate disposable cluster stopped.
No retained/shared data, backend code, migration or dependency changed.

## Owned purchase backend boundary

The [account-owned purchase backend](OWNED-PURCHASES.md) now supports allocation,
owner receipts/release and shared payment settlement. Frontend checkout wiring
and unified My bookings are implemented as described below. An existing guest
hold remains guest-owned; signing in does not adopt it.

## Unified checkout and My bookings extension

Signed-in immediate checkout now uses verified-owner purchase APIs; new unified
owner reads power /bookings, with /reservations retained as a compatible alias.
Frozen request identities, same-tab category preservation, original deadlines and
account-switch protections remain in the mounted workspace. Paid/refund receipts
reuse the account payment service. See [the complete contract](MY-BOOKINGS.md).
Automated/local HTTP checks are recorded separately from completed local browser,
responsive and keyboard acceptance (11 December2026). A desktop account-status
overflow found during that review is fixed; this is not deployed verification.

## First staff restructuring slice

Dedicated screening creation/editing now use `/screenings/new` and
`/screenings/:screeningId/edit`, replacing the embedded scheduling forms while
retaining list/detail filters and same-session draft recovery. See
[scope and acceptance](STAFF-SCREENING-PAGES.md). Film editor pages, separate
Seats/Bookings views and assisted-reservation restructuring remain subsequent
slices; existing operational features remain available.

## Dedicated staff film slice

The retained catalogue now links to `/films/new` and `/films/:filmId/edit`, with
separate creation/editing instead of an embedded form. Selected posters, metadata
drafts and original revisions survive same-session navigation. Scheduling detours
return to their preserved draft with refreshed film choices and no automatic
selection/save. See [behavior and local evidence](STAFF-FILM-PAGES.md). This UI
slice leaves #59 backend/media/import/persistence contracts unchanged. Separate
Seats/Bookings views and assisted-reservation restructuring remain follow-on work.

## Staff operational views

Seats and Bookings are now separate screening-detail routes with preserved
filters, protected reads and keyboard navigation. See [local acceptance](STAFF-SCREENING-VIEWS.md).
Dedicated assisted-reservation pages remain the next slice.

## Staff page restructuring completed locally

Dedicated assisted-reservation selection -> contact/categories -> review ->
confirmation now follows the implemented screening and film editors and separate
Seats/Bookings views. [Reservation page acceptance](STAFF-RESERVATION-PAGES.md)
records actual local unpaid bookings, unknown-response recovery, reload, keyboard
and narrow layouts. This completes the approved local staff page-flow slices;
it does not certify external providers, whole product issues or hosted deployment.


## Staff operational dashboard extension —13 December 2026

The approved operational dashboard now opens at the staff root and `/dashboard`,
with the existing Screenings hub still available. It displays server-scoped daily
programme summaries and quick operational links, without financial analytics or
staff-account administration. Healthy session refreshes no longer blank the page,
reset long-list scroll or autofocus static headings. Hard privacy revalidation,
identity replacement and explicit mutation recovery remain enforced. See
[scope and acceptance](STAFF-DASHBOARD.md).
