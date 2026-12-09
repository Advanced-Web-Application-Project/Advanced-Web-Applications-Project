# Staff acceptance audit — #98

## Decision and scope

Verified locally on 9 December 2026 against main `16bd1af` plus the verification
changes in this milestone. No application bug was found and no application
logic, UI styles, dependency or migration changed. Keep #98 open for the
remaining external-provider/media acceptance. This audit does not prove hosted
Rahti, cookie/ingress, SMTP or payment-provider behavior.

| Agreed criterion                                                                           | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Permissions, invalid input, overlap and booked edits fail safely                           | Twenty-two real HTTP rejection cases cover anonymous reads, foreign-city/contact/filter access, cashier writes, missing CSRF, foreign origin, malformed references/dates, forged fields, invalid contact, duplicate/six-place/CEO choices, overlap, stale revision and active-allocation editing. Digests of films, screenings, bookings, tickets, prices and both audit tables remained identical. Browser cashier URL/pricing denial and administrator edit/overlap rejection passed. |
| Reserved, paid, active hold, expired and CEO states are distinct; expiry preserves history | Oulu 100-seat and Tampere 200-seat fixtures show CEO seat 1, simulated paid seat 2/W10, reserved seat 3, active guest hold seat 4/W1 and elapsed hold seat 5/W2. Browser history and maps distinguished the states. Elapsed records retained contact, stored status, tickets and amounts while their places were available. HTTP expiry checks and final SQL corroborate the shared predicate.                                                                                          |
| Keyboard, narrow-screen, empty, error and retry workflows pass                             | Real 390×844 staff and customer checks and 1280×720 desktop checks. No page-wide horizontal overflow; seat-map scrolling stays inside its panel. Enter/Space, arrow keys, Home/End and wheelchair-zone navigation passed. The deliberately failed list read recovered on explicit keyboard retry to an empty list. Invalid contact focused email; valid review focused its heading. Booked-edit errors retained the draft.                                                              |

See [sanitized HTTP, browser and SQL evidence](../database/verification/staff-mvp-acceptance-audit.json).
Combine it with the [operational run](STAFF-MVP-VERIFICATION.md) and
[allocation/recovery run](STAFF-MVP-ALLOCATION-RECOVERY.md), rather than treating
any single feature test or merged PR as complete staff acceptance.

## Repeatable setup and commands

Use the isolated PostgreSQL setup in the operational guide. From `backend`:

```bash
TZ=Europe/Helsinki node --test tests/staffMvp.test.js
npm run test:postgres
```

The new assembled audit is a separate generated database, so its state fixtures
do not interfere with the operational or race cases. It is skipped without an
explicit `TEST_DATABASE_URL` in the focused command; a skip is not verification.
The full runner enables all PostgreSQL suites serially using its approved local
`DATABASE_URL`. Set optional `RIO_STAFF_MVP_AUDIT_EVIDENCE` to a private output
path to save the secret-free HTTP report. Normal checks never overwrite the
committed evidence.

Build both frontends with `VITE_API_BASE_URL=/api`, then launch the browser fixture:

```bash
RIO_DATABASE_MODE=isolated-development RIO_STAFF_MVP_AUDIT=1 RIO_STAFF_MVP_FAIL_READ=1 npm run verify:staff-mvp
```

The ignored private access file contains generated accounts and `audit` scenario
IDs/dates/booking references. Do not copy its credentials into issues or screenshots.
Each audit screening is eight hours after its baseline fixture. Use its recorded
date/time rather than assuming permanent demonstration dates.

`RIO_STAFF_MVP_FAIL_READ=1` fails exactly the first gateway GET of the staff
screening list with a deliberate 503. It is a local transport fault, not a
database outage or external-provider failure. Retry must reach the real Express
service. This flag and `RIO_STAFF_MVP_AUDIT` are read only by the verification CLI;
the shipped server and frontend expose no fixture controls or authentication bypass.
The gateway saves only paths/statuses and fault counters, never request bodies,
cookies, CSRF, retry keys or generated passwords.

Guest holds last the authoritative five minutes. Perform active-state checks
promptly or restart the disposable verifier. The recorded browser run paused
for a tool-usage interruption; its original holds expired. After resuming, fresh
five-minute holds were created through the public guest API in the same fixture.
Their new IDs and exact deadlines are recorded separately. No retained data or
customer deadlines were extended, and earlier expired history remained present.

## Browser checklist and observed results

1. Administrator sign-in at 390px. Enter submits sign-in. The injected list error
   shows Try again; Enter on retry returns the real empty current-day list.
2. Filter the fixture day/screen and open the 100-seat audit screening. Verify
   distinct CEO/paid/reserved/active/expired booking labels and map states.
   Expired booking detail retains its `.invalid` contact and both tickets, with
   stored `hold` status, elapsed deadline and **Places Currently Blocked: No**.
3. Use map arrows, Home/End, Tab between zones and wheelchair arrows. Physical
   neighbors follow the returned layout. The 200-seat map contains 210 places.
4. Attempt to change the booked start from 20:00 to 22:00. The backend rejects
   it; the form says active allocations prevent changes and keeps the 22:00
   draft. Cancel leaves the stored start at 20:00. Original screen selection is
   disabled because retained customer history fixes it.
5. Check prices and fully loaded film form at narrow and desktop sizes. The
   390px viewport had a 375px document client width, accounting for its scrollbar;
   document scroll width stayed 375px. Desktop client/scroll widths were 1265px
   in a 1280px viewport. Viewport measurements were read from the actual pages.
6. Open Tampere's 200-seat audit screening and repeat state/keyboard checks.
   Sign out, then sign in as Oulu cashier while returning to that foreign URL:
   no screening/contact data is shown. Own-city navigation recovers normally;
   administrator navigation is absent, and the direct pricing route denies access.
7. In Oulu, use Space to choose available seat 5 and W2. An empty contact prevents
   review and focuses the email field. Choose child for W2, provide a test email
   and explicitly review: EUR 12 adult + 6 child = 18, stored showtime-minus-two-hours
   deadline, heading focus and readable narrow layout. Cancel makes no booking.
8. Administrator desktop creation at an occupied start shows the overlap and
   turnaround explanation. The draft stays editable; no screening is created.
9. Customer browsing/selection shows expired seat 5/W2 available, while currently
   blocking allocations remain unavailable. Narrow customer document widths
   match, and the fixture contact/status data is absent from public seat responses.

Paid records are simulated after allocations through the existing services; no
provider event exists. Zero `booking_payments` rows were present. The elapsed
history setup intentionally backdates only generated hold timestamps while
preserving the exact five-minute interval. Stored `hold` plus an elapsed deadline
is correctly displayed as expired without rewriting history or deleting tickets.

## Validation and source provenance

- Backend: 286 tests passed, zero failures/skips with all real PostgreSQL suites.
- Staff: 47 unit and 79 component tests passed. Customer: 29 unit and 113 component
  tests passed. Both apps passed lint, formatting and production builds.
- Component suites use jsdom/mocked transport. Browser and HTTP evidence above
  used actual Express/PostgreSQL and independent built apps; the one deliberate
  list fault is identified separately.
- Repository/cloud-backed reads stalled. Validation used GitHub's exact `16bd1af`
  source archive plus byte-matched pending verifier files. All three dependency
  locks matched existing temporary installations. No checkout branch was switched
  and no user development process was stopped.
- Normal shutdown removed every generated staff-MVP database, private access
  file and owned temporary media directory. Retained local/shared/CSC data was untouched.

## Remaining #98 acceptance

The local operational, allocation/recovery and selected acceptance-audit milestones
are now recorded. Required provider-blocked fresh-context movie/poster/manual-upload/
reservation checks and media restart/replacement/recovery remain. Coordinate #59
and the deployment teammate's #47/#67 evidence. This audit neither closes #98 nor
transfers unfinished #59 acceptance elsewhere. It is not a WCAG certification,
all-device test or new company/loyalty/payment feature.
