# Dedicated staff screening pages

## Current flow —13 December2026

The [programme workspace](STAFF-PROGRAMME.md) now owns screen/date selection,
chronological showtime management and automatic Archive. Creation derives city
from a named screen, accepts the chosen screen/day as defaults and returns to the
saved programme. The route and recovery contracts below remain, with validated
`view=archive` added to operational return context. The former filter-form list
presentation is superseded.

The first staff page restructuring milestone moves scheduling forms out of
operational lists and occupancy detail. Existing scheduling APIs, permissions,
Helsinki time handling, revision checks and allocation protections are unchanged.

| Route | Responsibility |
| --- | --- |
| `/screenings` | City/screen/date filters, availability and administrator New screening link. |
| `/screenings/new` | Dedicated administrator creation form. |
| `/screenings/:screeningId` | Existing occupancy, bookings and assisted reservation workspace, with administrator Edit screening link. |
| `/screenings/:screeningId/edit` | Dedicated administrator revision-checked editor. |

`ScreeningEditorPage` composes the existing scheduling feature. `ScreeningForm`
continues using the [shared scheduling contract](STAFF-SCHEDULING.md); pages do
not implement pricing, inventory, overlap checks or authorization. Cashier direct
URLs show access denied without loading scheduling choices. Invalid IDs are
rejected before edit reads. Backend role/city/session checks remain authoritative.

## Navigation and draft behavior

Only the existing cityId, screenId, dateFrom and dateTo filters travel in validated
screening URLs. The sign-in return allowlist includes the new routes, rejecting
external destinations, fragments, duplicate/unknown parameters and invalid IDs.
The New screening link retains URL filters even while the list read is pending.
Back links preserve the originating list/detail context. Review screenings for
this date opens the draft's city/screen/day without submitting anything.

Scheduling input stays in memory, separated by create/edit ID and current staff
identity. Back, film maintenance detours and same-session checks retain unsaved
input and its original edit revision. Explicit Discard draft/Cancel editing clears
it. Sign-out, changed account/scope/session clear recovery state. A full reload
loses the draft: creation starts empty and editing reads saved server data. No
navigation, reload or reauthentication submits a save automatically.

Pending and unconfirmed save outcomes also survive same-tab navigation. Another
submission stays disabled until staff explicitly review the schedule; creation
has no backend idempotency key and a lost response must not be blindly repeated.
This review is an operator decision, not an automatic duplicate detector. An edit
can explicitly reload current server values/revision before trying again. Late
responses cannot recreate an explicitly discarded draft or another identity's
state. A confirmed save provides the actual screening link; opening it clears the
completed draft so a later Edit opens the current record.

## Verification

See [sanitized acceptance evidence](../database/verification/staff-screening-pages.json).
**49 staff unit/transport and 90 component checks passed**, along with lint,
formatting and production build. Staff tests cover route validation, restricted access,
filter preservation during pending reads, draft/recheck/discard behavior, session
changes, unconfirmed results and late responses. Existing scheduling component
checks retain Helsinki gap/fold, stale revision, runtime and booked-history cases.

The representative browser checks use the production staff React build, actual
Express and a generated disposable PostgreSQL database. They distinguish actual
local create/edit/rejection results from controlled component responses. Desktop
and 390px geometry, keyboard actions and page errors are checked with Playwright.
All 20 targeted browser checks passed, including a real stale edit and a lost
committed create response. No external payment, email-provider, container or Rahti
verification is implied.
Synthetic paid fixture records only exercise allocation protection.

Film create/edit pages, separate Seats/Bookings views and assisted-reservation
page restructuring remain follow-on work. No schema, backend, dependency or
retained/shared database change is part of this milestone.
