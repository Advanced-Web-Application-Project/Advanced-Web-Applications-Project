# Customer and staff page flow

## Approved direction — 10 December 2026

The user approved a durable page architecture for both sites, with visual
references from Finnkino's poster catalogue and Everyman's film/showtime hierarchy.
RIO retains its own black/red/gold design, typography and identical seat metrics
across independent customer/staff apps. Presentation copies remain local, as
previously requested. This is the final intended direction, delivered in small
milestones rather than a presentation-only prototype.

Customer: catalogue (city/date/title search) → film details/showtimes → seats →
review/categories/contact → pay now or eligible account reservation → clear
confirmation/receipt. My bookings will unify account reservations and immediate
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

## Deliberate next milestones

1. Dedicated checkout and account pages, with consistent return/draft behavior.
2. Signed-in immediate-purchase ownership and unified My bookings, requiring
   backend ownership work before renaming the existing reservations list.
3. Focused staff list/detail/create/edit pages using the same visual rules.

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
