# Staff screening Seats and Bookings views

Screening details now provide route-separated operational views:

| Route                               | Responsibility                                                 |
| ----------------------------------- | -------------------------------------------------------------- |
| `/screenings/:screeningId`          | Seats, availability and existing reservation entry.            |
| `/screenings/:screeningId/bookings` | Paginated booking history and explicit contact/ticket details. |

Both retain the protected screening summary, supported city/screen/date filters
and Back to screenings context. Navigation uses ordinary links with aria-current;
keyboard activation and browser history work without invented tab semantics.
The sign-in return allowlist includes the Bookings route with the same strict
ID/filter rules. Backend permissions and response contracts remain unchanged.

Seats no longer mounts the booking list, and Bookings does not render a seat map
or reservation form. Late unmounted read results cannot restore hidden private
content. Existing session/city enforcement remains authoritative; a wrong-city
screening failure never mounts the booking list. No view/reload performs a write.
The existing pending-reservation notice remains available when leaving its origin.

Read-only map shapes/status letters, physical keyboard movement, internal map
scrolling, booking pagination/detail and focus-aware refresh are retained. The
separate assisted-reservation page flow remains the next UI slice; this change
keeps the existing reservation entry usable in Seats.

[Sanitized evidence](../database/verification/staff-screening-views.json) records
54 staff unit/transport and103 component passes, lint, formatting and build.
Thirteen Playwright checks use the production staff build, real Express and
fully disposable PostgreSQL fixtures: deep-link sign-in, stored booking details,
filtered view/back navigation, keyboard focus/map movement,390px and desktop
layouts,100/200-seat maps, wrong-city privacy, reload and SQL no-write checks.
Fixture-paid records are synthetic; no provider or deployment proof is claimed.

## Reservation entry follow-up

Seats now links to the [dedicated reservation workspace](STAFF-RESERVATION-PAGES.md).
It no longer embeds selection/contact/review/confirmation. Pending request recovery
remains visible across operational views and does not repeat allocation.
