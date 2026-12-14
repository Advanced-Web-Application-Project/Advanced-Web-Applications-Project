# Staff-assisted reservation UI — #66

## Poster and action spacing — 14 December 2026

The screening summary keeps its retained poster throughout place selection,
contact/categories, review and confirmation. It reuses the standard FilmPoster
and screening-detail layout; missing or failed artwork uses the RIO placeholder.
The Back to Seats toolbar and screening summary have normal section spacing.

Opening a review/confirmation URL without the same-tab draft still shows recovery
instead of fabricating a receipt or repeating a write. View screening bookings and
Choose places sit in a wrapping action row with a visible gap. After confirmation,
View screening bookings is separated from the receipt by the normal action margin.

[UI review follow-up evidence](../database/verification/ui-review-followup.json)
records all 64 unit and 187 component checks, lint/format/build and three real
Playwright workflows at desktop/390px widths. An Oulu cashier selected a valid
place, reviewed it, explicitly created one unpaid reservation, retained the same
managed poster and returned to screening bookings. Data and generated artwork
were confined to a disposable database/media fixture. No payment or external mail
was performed. The fixture's first seat choice violated the existing isolated-gap
rule; a valid adjacent choice was used without changing that rule.

## Current scope

Screening detail now offers **Reserve places** to authenticated staff. This UI
completes the selection/review/confirmation slice of #13 → #32 → #66, coordinated
by #15, using [the existing reservation API](STAFF-RESERVATIONS.md). Administrator
and cashier scopes remain backend-enforced. Customer login is not required for
this staff-assisted flow; online customer account requirements are unchanged.

The single screening map switches from read-only occupancy to selection mode;
it does not render two competing maps. Staff selects 1–5 total places, including
wheelchair spaces, chooses adult/child categories and enters customer email.
A sixth choice is rejected with the immediate-payment explanation. CEO and all
occupied states remain unavailable. The backend rechecks availability, adjacency,
city, three-hour cutoff, prices and stored deadline; there is no local allocation
or independent pricing algorithm.

**Review reservation** fetches the protected server quote and does not allocate.
Review displays film, city/screen, Helsinki showtime and actual deadline,
customer contact, each place/category/charged amount and total. Only **Confirm
unpaid reservation** sends a mutation. Confirmation shows the unique booking
reference, unpaid status and retained server details. Returning to occupancy
refreshes the map and booking list; there are no payment, CEO override, general
cancellation or company controls. **Cancel selection** discards an unsubmitted
selection, not a reservation.

No migration/backend change is introduced here. The already-delivered 0013 must
be applied before running the API. The retained local `rio_dev` was upgraded
with explicit user authorization during the preceding API milestone; this UI
verification uses a separate disposable cluster and changes no retained data.

## UI ownership and consistency

`features/bookings/` owns `StaffReservation`, its journal/validation services,
`ReservationSeatMap` and the recovery notice. Screening detail composes the
feature; the existing staff layout displays a pending-request return link on
other pages. Session feature hooks/transport retain session and CSRF ownership.

`ReservationSeatMap.jsx` locally copies customer `SeatMap.jsx` button/row/keyboard
markup. Customer review/ticket-category CSS is copied into staff `customerUi.css`;
there is no cross-application source import, shared UI package or copied booking
business logic. The existing customer app remains unchanged.

All seat/row/wheelchair/screen geometry and number sizing follow the customer
reference: 13px numbers/46px seat height at the default desktop root size, 10px/
44px on the narrow breakpoint, number weight 400. Staff retains bold state
letters and occupied colours; **S — Selected** replaces the selected icon and
uses the customer's selected-seat red. Wheelchair places have W labels and no
icon. The approved legend-only 2.25rem box size keeps CEO readable. Generic action
button hover excludes seat buttons; available-seat hover uses the customer rule.
Native buttons retain Tab/arrows/Home/End and Space/Enter semantics, explicit
state names, pressed/disabled accessibility states and visible focus.

Ticket rows retain the customer's `selection-field` class so dropdowns receive
its dark fill, gold arrow and focus treatment. Their 3rem height, zero block
padding and native line height match the staff filter alignment fix.
Reservation actions use a wrapping flex row with a 0.75rem gap and 1rem block
margins, including selection, review, recovery and incomplete-inventory actions.
Form/review sizes and spacing use rem/scalable typography, with customer narrow
breakpoints and internal map scrolling. Long contact emails wrap. Incomplete
inventory withholds selection and offers Try again/cancel; a known pending request
can still be explicitly recovered against its immutable server record.

## State, freshness and recovery

The per-tab journal is scoped to the current session model and staff ID/role/city.
It keeps draft selection/contact across private-route remounts and session
rechecks. Anonymous screens cannot render it; signing in with another identity
or changed role/city clears it. A generation guard rejects late quote/mutation
results even after switching identity away and back.

Quote requests are abortable, validated against screening identity, real place
labels/categories, amounts/total and the exact server deadline. Editing discards
the old quote. Refreshing availability reconciles available choices and requires
fresh review; it never confirms automatically. Screening auto-refresh pauses
while the reservation flow is open, avoiding disruptive parent remounts. Existing
session revalidation remains active. Quote/confirmation/completion headings and
email validation have explicit focus behavior.

On the first explicit confirmation, the journal freezes an exact body and a
cryptographically random private 32-byte base64url key. The shared staff transport
now accepts only the narrow `idempotencyKey` option on `POST /staff/reservations`;
it cannot override CSRF/session headers or send that key to another endpoint.
Repeated clicks while a mutation is running are ignored.

A known rollback/rejection, such as stale quote or changed availability, clears
the failed attempt and requires new review. A timeout, lost response, unverified
success body, authentication failure or abort preserves the same key/body and
locks editing/new confirmation. Places may already be reserved: the UI never
claims a failed network response released them. **Retry same reservation request**
is explicit, including after sign-in; **Check session** revalidates identity
without replaying the mutation. A pending request on another screening blocks a
new reservation and offers a return link. Success validates staff actor, booking
reference, stored quote/categories/amounts/deadline and unpaid status before
showing confirmation.

The private draft/key is kept only in tab memory, not local/session storage,
URLs, source, logs or screenshots. Same-tab session recovery works; hard reload
or closing the tab discards local recovery state. An active unresolved view warns
before unload. If the tab is discarded, inspect the screening's existing bookings
before attempting another reservation. Persistent browser draft recovery is a
separate enhancement; no new plaintext credential/contact storage is introduced.

## Commands and verification

From the repository:

```bash
cd admin-frontend
npm test
npm run lint
npm run format:check
npm run build
```

The staff URL is normally `http://127.0.0.1:5174/`. The real verification below
instead used Vite 5189, a loopback fault-injection proxy 3190, Express 3191 and a
separately initialized PostgreSQL 18 cluster on 55489. Those are disposable test
addresses, not deployment instructions or an alternative service implementation.

Verified on 29 November 2026 from clean main `5d21bd4`, on the user-created
`feature/66-staff-reservation-ui` branch:

- **93 staff tests pass: 34 Node and 59 React**, plus lint, formatting and build.
  Node tests cover narrow headers, response validation, immutable retries,
  double submission, session expiry/no replay and stale identity generations.
  React tests use mocked fetch/jsdom for both capacities and W1–W10, keyboard
  selection, limit/categories/email/review/confirmation, quote invalidation,
  unknown-response remount recovery and incomplete-inventory withholding.
- Real browser → Express → PostgreSQL: administrator direct-link sign-in →
  100-seat map → two adult seats plus child W1 → explicit €30 review → unpaid
  reservation 17 → refreshed #65 booking/map. A real customer API read confirmed
  all allocated places unavailable.
- The 200-seat map rendered 210 buttons. At 390px viewport, document scroll/client
  widths both measured 375px; seats measured 44px high, 10px numbers, weight 400.
  Desktop measured 46px high/13px numbers/weight 400, matching the customer rules.
- Changing only the disposable adult price after review produced `QUOTE_CHANGED`
  with no confirmation/allocation. Explicit new review showed €12.01 adult,
  €6.01 child and €30.03 total. The earlier reservation retained €30.00.
- A test proxy then deliberately dropped the **real committed** 201 response for
  reservation 18. The UI stayed uncertain with its original key/body. Expiring
  only the disposable sessions forced sign-in on explicit retry. The same actor
  returned to recovery, with no automatic POST; explicit retry returned original
  reservation 18. Proxy observations verified identical key/body across retries,
  and the database contained only one allocation for that request.
- A real Tampere cashier could not access Oulu detail (zero reserve controls),
  then created a Tampere reservation 19 for adult seat 2 plus child W1 at €18.02.
  Customer HTTP availability matched all three resulting reservations. Those
  operational fixture rows are real local reservation writes, not provider or
  deployed results.
- Expiry was checked against the shared predicate immediately before/at stored
  deadlines using controlled timestamps. No hour-long real-time wait is claimed.
  The unchanged API milestone separately verified 193 backend tests including
  races, boundaries, history and expired-fixture reuse; this frontend slice does
  not relabel that previous run as a new backend run.

| Agreed UI criterion                                        | Evidence                                                                                                                |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Reserve action and customer-style map                      | Both capacities/W labels/letters and matching desktop/mobile metrics; local source copies.                              |
| Categories/contact/server review and explicit confirmation | Real €30/€30.03/€18.02 flows and mocked field/review checks.                                                            |
| Stored confirmation and refreshed shared availability      | Real booking references and #65 reads; customer API agrees; original amounts retained after price change.               |
| Conflicts/uncertainty/session recovery without replay      | Real changed quote, committed lost response, expired session and same-key/body recovery; Node stale/double-click tests. |
| Accessibility, responsiveness, stale/incomplete reads      | Native keyboard selection/focus, 390px measurements and focused component tests.                                        |
| Documentation, fixtures and scope                          | Contracts/current backlog reconciled; no new migration/customer/backend source changes; sanitized evidence.             |

All required work for the approved UI milestone is complete locally. Together
with the merged API evidence this supports **Closes #66; Refs #15** for a reviewed
PR, not completion of the whole staff MVP. Hosted #47/#67 checks, settlement,
general cancellation, company/CEO workflows and persistent browser draft recovery
remain separate. Temporary servers, fixture credentials and the disposable
cluster are removed after verification; retained data/GitHub fields are unchanged.
See [sanitized evidence](../admin-frontend/verification/staff-reservation-ui.json).

## Current assembled recovery regression — 9 December 2026

The [#98 allocation/recovery milestone](STAFF-MVP-ALLOCATION-RECOVERY.md) rechecked
the current built UI against real Express/PostgreSQL: the real committed JSON
response was truncated, the UI retained its pending request, an expired fixture
session required sign-in, and explicit retry recovered the original booking.
The gateway verified the same body/private key without logging either; SQL
verified unchanged ticket IDs, charges, actor and deadline. This is local fault
injection, not a provider failure, deployed result or persistent draft recovery.

## Current dedicated page composition

The reservation feature now renders through [four focused pages](STAFF-RESERVATION-PAGES.md),
with Seats linking into selection rather than embedding the full form. The API,
quote, idempotency, exact deadline and actor/city contracts above remain unchanged.
Route URLs do not restore private drafts or authorize automatic writes.
