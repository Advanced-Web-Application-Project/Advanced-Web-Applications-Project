# Customer and staff UI consistency

## Customer cinema spotlight — 13 December 2026

The homepage showcase uses the existing RIO typography, dark/red/gold palette
and managed film artwork in a full-width cinema banner. Its gold pill showtime
action follows the header account button's colour language; rounded playback
controls and side arrows are scoped to this feature. The 14 December refinement
uses a full-area keyboard-accessible play/pause surface, a gold paused triangle
and an upper-right gold mute control revealed on hover/focus (always visible on
touch). Playback text remains accessible but visually hidden. Pointer hover is
blocked on the iframe; the supported toolbar setting is `controls=0`. Provider
title/branding and paused overlays can still appear. A numbered poster rail
supports keyboard navigation and contains its own narrow-screen overflow. The
poster wall's width-based geometry is independent of caption height. No staff hero
or shared presentation package is introduced.

## Confirmed direction — 24 November 2026

The user explicitly requested a unified UI and directed future work to keep staff
UI similar to the existing customer frontend. The customer application is the
visual reference. Reuse its UI where applicable by **duplicating the relevant
presentation code into the staff application**, keeping separate application
builds. This supersedes choosing an independent staff visual style and qualifies
the general avoid-duplication guideline for deliberate UI copies.

Before adding/changing a staff screen, inspect the matching customer components
and styles. Match the RIO wordmark, font family/weight/spacing, colour palette,
buttons, inputs/selects, focus states, panels and seat presentation. Extend the
existing visual language for new staff features. Discuss consequential visual
departures before introducing another design direction.

Separate navigation/content and staff-only semantics may differ: a read-only
occupancy map needs six state labels and permissions rather than customer seat
selection. Such differences do not justify replacing the base seat silhouette,
wheelchair frame, physical arrangement or branding. Preserve keyboard/mobile
accessibility and explicit labels alongside colour. The user additionally
confirmed responsive UI as an ongoing requirement: use rem/clamp where suitable,
verify desktop and narrow screens, and contain necessary map overflow.

## Current copies and ownership

| Customer source                                                                   | Staff local copy/adaptation                                                                                                                       |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/src/styles/global.css` typography, wordmark, fields, seat map and icons | `admin-frontend/src/styles/customerUi.css` copies relevant declarations; `global.css` owns staff layout and documented staff-only state variants. |
| `frontend/src/shared/components/Icon.jsx`                                         | Same local component in `admin-frontend/src/shared/components/Icon.jsx`.                                                                          |
| Customer masked-icon presentation                                                 | Existing staff calendar/logout/lock paths use the same local mask component/styles under `admin-frontend/src/assets/icons/`.                      |
| Customer seat-row/seat-place/wheelchair/screen markup                             | Local adaptation in `OccupancyMap.jsx`, retaining read-only grid semantics, physical keyboard movement and staff state letters.                   |

The copied customer rules include Avenir Next/Avenir/Segoe UI, the bold 900-weight
RIO wordmark, red primary actions, gold focus/borders, rounded seat backs with a
thicker bottom border, the separate wheelchair frame and filled gold screen bar.
Staff available places use the customer's available-place presentation. Following
an explicit user refinement, every staff place shows its state code (CEO/A/H/R/P/C)
in the top slot and seat/W label below. Crosses, ticks and wheelchair pictograms
are omitted; no duplicate state badge appears below the label. This applies to
wheelchair places too, retaining their frame and W1–W10 labels. Staff occupied
places retain the additional state colours. Do not reintroduce place icons when
copying later customer UI changes without revisiting this approved distinction.

Use independent files/dependencies. Do not import the customer application's
source tree into staff builds, create a shared UI package/workspace, or copy
checkout/booking/authentication logic as part of visual reuse. Shared backend
services and data remain authoritative. Do not change the customer app solely to
make a staff-only feature fit.

When changing a copied visual rule, compare both copies and intentionally keep
the matching presentation aligned. Record necessary staff-only adaptations here
or in the feature guide. Verify desktop/narrow layouts, wordmark/control/seat
metrics and keyboard behavior. Existing behavior tests still apply; cosmetic
changes do not require artificial style-mirroring unit tests.

## Verified alignment — 24 November 2026

The customer and staff applications were opened against the same disposable
Express/PostgreSQL fixture. Customer source was read only. Actual browser styles
matched for the RIO wordmark: Avenir Next/Avenir/Segoe UI stack, 38 px, weight 900,
−3 px spacing and RGB 232/188/100. Available seats matched at 46 px actual height,
13 px label size, 8/8/3/3 px corner radii, 4 px bottom border, RGB 33/28/29 fill
and RGB 242/232/211 text. Their measured width was the same (60.60 px). Both
screen bars used the same gold fill and dark text.

The staff narrow-screen map uses the copied customer breakpoint: 44 px actual
seat height, 10 px labels and 5/5/2/2 px corner radii were verified at a 390 × 844
viewport. Document width was 375 px; the map scrolled internally (335 px viewport,
358 px content). The customer tab's live comparison was desktop; the mobile
reference is its copied CSS rule. Arrow-key inspection and keyboard return to
filters still worked. Selects and date fields all measured 48 px, preserving
native menu/picker semantics. Staff sign-in also retained the same 38 px,
900-weight RIO wordmark.

All 51 existing staff tests pass (16 Node, 35 React), with lint, formatting and
production build checked. No new style-mirroring unit tests or dependencies were
added. Backend behavior/tests from the detail milestone remain unchanged by this
presentation follow-up. Customer data hashes matched before/after; both Vite
servers, the disposable backend/database and generated private credentials were
removed. No retained data, customer source or deployment was changed.

## Historical occupancy label readability refinement

The sizing in this historical section was superseded by the 29 November
customer-size parity decision below. Bold uppercase codes and title-case
descriptions remain approved.

The user requested labels about 2px larger. Staff seat numbers then scaled smoothly
from 12px on narrow screens to 15px on desktop; state codes use 0.75rem (12px at
the default root size). Row labels scale from 12–14px, legend badge letters grow
by about 2px, and legend descriptions use the responsive small-text scale plus
0.125rem. These are deliberate user-approved adaptations of the copied customer
presentation. Seat shapes and read-only/keyboard behavior remain the same.

The larger labels were checked in the real browser at desktop, 390px and 320px.
At 320px, document width was 305px; neither legend badge letters nor place text
overflowed. The map retained internal horizontal scrolling. Lint, formatting and
production build pass; retained data and customer source are unchanged.

The legend's state boxes were subsequently enlarged to a responsive 36–40px
square with no shrinking, keeping CEO readable inside its box. Legend labels
use title case: Active Hold, Unpaid Reservation, Company Secured and CEO Reserved.

On 26 November 2026 the user additionally confirmed uppercase text inside the
legend and seat boxes. State codes are explicitly styled uppercase (A/H/R/P/C/CEO);
the descriptive legend labels remain in title case. Responsive legend box sizes
remain 36–40px.

## Integration with pricing and deployment main — 29 November 2026

The UI branch was combined with remote main `d735bd7` without creating a commit.
Conflict resolution retains both `/prices` and `/screenings/:screeningId`, the
pricing panel rules and all approved occupancy/customer-copy styles. Pricing uses
the same inherited Avenir typography, wordmark, action and focus rules as the
rest of the staff app; both applications still build independently.

`safeReturnPath` accepts exact `/prices`, supported screening details and the
allowlisted list/detail filter parameters. Pricing query/hash variants, unknown
parameters, duplicate parameters and external redirect destinations are rejected.
Role enforcement still belongs to the backend and protected pricing page; a safe
return URL does not grant permission. New mocked component checks cover sign-in
recovery to both delivered routes, and existing detail/keyboard/race and pricing
focus/version/recovery checks pass together.

Verification: 180 backend tests passed against disposable PostgreSQL 18, zero
failures/skips; 28 Node and 46 React staff tests passed, together with staff lint,
format check and production build. The real browser used a separate synthetic
PostgreSQL/Express fixture: `/prices` sign-in recovery → save adult €12.01 and child
€6.01 → filtered occupancy detail → sign-out/sign-in to the same detail → same-filter
list return → 200-seat detail → pricing navigation and sign-out. Both maps showed
100/200 seated plus ten wheelchair places; arrow navigation and uppercase state
labels remained intact. A 390px viewport had no document overflow on detail or
pricing screens; map overflow remains scoped to its scroll region.

A real customer quote after the browser edit returned 1802 cents; a pre-existing
synthetic hold retained its original stored 1800 cents. These local workflows do
not establish nginx, container, external-provider or Rahti behavior. Fixture
credentials, databases and the temporary PostgreSQL cluster were removed after
verification. No retained application data or external issue/project fields were
changed. At this integration point #65 still needed booking/contact reads;
the subsequent [booking-read milestone](STAFF-BOOKINGS.md) delivers that slice.
Manual reservation creation is
#66. Use Refs #65 and #15 rather than closing the full staff work from this merge.

### Filter text alignment refinement

Fixed-height staff filter dropdown/date controls use zero block padding and native
line height. This prevents the copied customer select padding from squeezing text
below the control center. Date fields additionally center their native internal
value/edit wrappers with flex alignment; removing outer padding alone left the
staff browser's date values at the top. The user confirmed the corrected staff
screenings rendering. Values remain left-aligned and controls retain their height.
A native-control preview with the actual app styles verified equal 48px heights,
selection, and no page overflow at 390px; lint, format check and staff build passed.
This cosmetic check used isolated markup, not another database/account workflow.

Legend box codes (A/H/R/P/C/CEO) use weight 700 to match the seat state letters,
following the user’s confirmed bold-label refinement. Legend descriptions keep
their existing weight and title casing. The later size-parity decision below
replaces the previously enlarged boxes.

Active Hold uses a filled amber background with dark lettering in both legend
and map, distinguishing it from the dark available places. A/H codes remain as
non-colour identifiers; this is a presentation refinement only.

All other occupied staff states follow the same filled-colour treatment: coral
for unpaid reservations, blue for paid, purple for company secured, and rose for
CEO reserved, with dark text. Available remains dark, and A/H/R/P/C/CEO codes
continue to distinguish states independently of colour. The shared state rules
apply to both legend boxes and map places, including wheelchair places.

## Customer-size parity — 29 November 2026

The latest user decision requires identical customer/staff seat-map sizes, with
staff text state codes replacing the customer icons. This supersedes the earlier
staff-only number, row-label, legend-text and 36–40px badge enlargements.
The customer application remains unchanged; the staff copy inherits its existing
responsive rules. Bold uppercase state codes and filled occupancy colours remain.

A temporary comparison rendered both actual React map components with identical
synthetic places and equal frame widths. Desktop measurements matched: 13px seat
numbers, 12px row labels, 46px seat height, 7px grid gaps and 8/8/3/3px radii.
At 390px frame widths, both used 10px seat numbers/row labels, 44px seat height
and 5/5/2/2px radii. Text-range measurements confirmed identical number positions
within each seat on desktop and mobile. Wheelchair places/frame and screen bar
also matched at desktop. Staff legend badges initially returned to the customer
25px square; the subsequent user review requested extra room for CEO. All staff
legend badges now use a 2.25rem (36px at the default root size) square, do not
shrink, and include 0.25rem padding. This approved legend-only exception leaves
seat sizing unchanged. The 12px bold text codes replace the glyphs. Legend descriptions inherit the copied
customer small-text scale. Read-only grid semantics and customer selection remain
application-specific.

All 74 staff tests (28 Node, 46 React), lint, formatting and production build
passed. This is real browser rendering of actual components with synthetic input,
not another database, external-provider or deployed workflow verification.

## Staff reservation selection/review — 29 November 2026

[The #66 UI](STAFF-RESERVATION-UI.md) locally copies customer `SeatMap.jsx` into
`features/bookings/components/ReservationSeatMap.jsx`, replacing icons with staff
state codes plus S — Selected. It keeps the same number weight/sizes, geometry,
keyboard behavior and available-seat hover; selected uses the customer red.
Customer review/category styles are copied into `customerUi.css`. Both sites
still build independently, without cross-app imports or copied allocation rules.
The existing read-only map remains the default outside reservation mode.

## Film cards — 9 December 2026

The user approved copying the staff film-card presentation into customer movie
details. Both use a two-column poster/content grid, a maximum 16rem poster width
bounded by 40% of the card, and a single column below 37.5rem. This is a deliberate
local presentation copy; customer cards omit staff audit data and editing controls.
Staff list descriptions are capped at four lines; full text is available in the
edit form. Customer descriptions also preview four lines, with an accessible
Read full description / Show less button so the synopsis remains available.
The Films workspace uses its available width and preserves the existing stacked
list/form breakpoint. The customer movie card uses the existing RIO retry-button
appearance for its disclosure action.

## Final page-flow direction — 10 December 2026

The user approved a poster-led customer catalogue, dedicated film/showtime page,
focused seat/review/confirmation pages and a unified future My bookings area.
Staff keeps Screenings/Films/Prices, with focused create/edit pages and operational
screening details. See [the approved plan and delivery boundaries](CUSTOMER-UI-FLOW.md).
The first catalogue milestone adds responsive grids, compact page headings,
consistent 2:3 artwork, labelled date controls and preserved browsing context.
Existing RIO fonts/colours and customer/staff seat metrics remain unchanged.
Staff page restructuring is a later milestone; do not copy business logic across
applications. The latest approved overall page flow supersedes old single-page
browsing descriptions, not the existing seat/legend parity decisions.

Customer-facing copy must avoid internal IDs, versions, migration/provider or
implementation notes. Staff keeps useful operational rules and clearly expressed
validation guidance. Technical provenance belongs in documentation/logging, while
fixture labels remain truthful and retained fixture data is not silently rewritten.
