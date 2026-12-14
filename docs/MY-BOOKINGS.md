# My bookings and signed-in immediate checkout

Customer checkout now creates an account-owned immediate purchase when a verified
customer is signed in before allocation. My bookings combines those purchases
with supported pay-later reservations. Anonymous checkout remains private; email
matching never claims a guest/staff booking. Backend purchase allocation/payment
was delivered separately in [owned purchases](OWNED-PURCHASES.md).

## Owner read API

```http
GET /api/customer/bookings
GET /api/customer/bookings?before=123
GET /api/customer/bookings/:id
```

Existing exact customer origin, verified enabled session, current actor/session
version and absolute expiry checks apply. Every query filters by authenticated
account ID and supported customer_quote_snapshot OR purchase_quote_snapshot.
No owner/email override or historical backfill is accepted. Guest, staff/company,
CEO and unsupported old records are excluded. Unknown, unsupported and foreign
booking details all return 404 BOOKING_NOT_FOUND; invalid sessions return401.

Only optional before is accepted: one positive PostgreSQL integer ID string,
without repeated/array/unknown fields. Invalid filters return400
INVALID_BOOKING_FILTER. A foreign cursor is only an ordering boundary, never an
ownership proof. Rows sort by ID descending, use strict id < before, return20
maximum and inspect one extra record to derive nextBefore. Quiet revalidation discovers
newer bookings by following fresh cursors through the already-requested page count;
previously loaded rows remain visible until the complete refreshed window is ready.

The success envelope contains bookings, nextBefore and server asOf. Each row
uses immutable visit/contact/ticket/charged-total information and includes:

| Field                      | Meaning                                                                                 |
| -------------------------- | --------------------------------------------------------------------------------------- |
| kind                       | purchase or reservation, determined from supported persisted provenance.                |
| bookingId                  | Public reference, never an access credential.                                           |
| status                     | hold/reserved, expired or paid; unpaid elapsed deadlines project expired.               |
| paymentStatus              | Booking paid versus unpaid; detailed refund state is separate.                          |
| createdAt, expiresAt, asOf | Stored instants and server observation time.                                            |
| payment                    | null, or latest account attempt's id and effective persisted state.                     |
| canPay                     | Current unpaid lifecycle, amount and latest-attempt rules permit explicit start/resume. |
| canRelease                 | Current owned purchase hold is unpaid and unexpired.                                    |

Payment history is bounded by the existing booking/history index and a latest-row
lateral read after the owner booking page is bounded. Existing reservation and
purchase owner indexes remain available. No migration, dependency or data rewrite
is introduced. Existing reservation/purchase endpoints preserve their scope and
response shapes. List/detail reads never allocate, cancel, settle, reprice or
extend a deadline. An attempt reference remains protected by owner authentication.

## Checkout identity and draft lifetime

Before allocation, session checking disables checkout; authenticated customers
use /api/customer/purchases/quote and /purchases with verified server contact.
Anonymous customers keep the existing guest APIs/contact field. Signing in refreshes
an unallocated draft's quote while keeping categories; it never submits a write.
Pay-later creation remains a separate explicit choice with its existing limits.

Starting an attempt freezes owner ID (or guest purpose), body, key and reviewed
quote in the existing same-tab memory workspace. Timeouts retry that identity.
Signing in after a guest attempt does not adopt it. An account switch/logout hides
an owned attempt and requires its original account; there is no guest fallback or
new allocation. Original-account reauthentication may use refreshed CSRF while
retaining body/key/deadline. Failed quote/create/release authorization rechecks
the session. Private state is not persisted in URL, browser storage or history.

Cancel reconciles an unknown outcome before releasing through the appropriate
guest bearer or account/CSRF endpoint. Failure retains recovery state. Paid holds
cannot be cancelled; a stale client cannot overrule backend payment/allocation
rules. Purchases support1–210 places and a five-minute hold, independently of
reservation eligibility. The frontend validators distinguish those contracts,
including purchase deadlines that may fall after a near-future showtime.

The workspace stays mounted across account and owner booking reads. Those read
routes are allowed while an attempt is locked; browsing/new seat allocation still
returns to the unresolved checkout. Reload/new tab loses the in-memory draft and
never reconstructs/replays a request. Owned bookings are recovered through current
owner list/detail reads; matching a similar booking does not prove a request failed.

## Abandoned checkout history — 14 December 2026

The default owner list hides expired five-minute purchase holds without a paid or
refund outcome. Filtering happens before the 20-row page boundary, so abandoned
attempts cannot fill an otherwise useful page. The client also hides a loaded hold
when its server-based deadline elapses. Pay-later reservations, paid purchases and
refund history and staff-cancelled screening receipts remain visible. This is presentation filtering: retained rows and
owner-authorized direct reference lookup remain unchanged.

Paid/cancelled bookings omit obsolete payment deadlines. Healthy payment/private
receipts have no manual Check again action; errors retain explicit retry. The
nested payment receipt owns one Back to bookings action, and cancelled receipts
retain their parent return action. No duplicate reopen link is shown inside the
opened My bookings receipt.

Root payment-return links are allowed through an unresolved same-tab draft's
navigation guard. They still require the existing guest cookie or current owner
session, and only the server-confirmed payment state labels a receipt paid. A
redirect itself never establishes payment. Guest and owner full-return workflows
were checked locally with a simulated Stripe provider; live Stripe is separate.

The migration/expiry integration test follows this list policy at all six tested
winter/summer/DST instants. It separately verifies direct owned receipts project
expired at the exact five-minute boundary and cannot renew, pay or release the
hold; late settlement enters the existing refund path. The earlier list lookup
assumed the hidden row remained visible and has been corrected to assert absence.
The full local backend suite passes 432 tests with zero failures/skips; see
[UI review follow-up evidence](../database/verification/ui-review-followup.json).

## UI, receipts and compatibility

/bookings is the new header destination. /reservations remains a compatible route
alias showing the same combined list. Both are allowlisted account return targets.
The list uses bounded loading/empty/error/retry/load-more behavior with purchase
versus reservation labels and server-based expiry using monotonic elapsed time.
[Customer continuity](CUSTOMER-NAVIGATION.md) keeps loaded pages and selected
receipts during quiet session/read updates, removes routine manual Refresh, and
retains hard privacy revalidation. Session checks and late replies cannot restore
foreign data.

Owner detail shows retained visit/places/total/contact/deadline. If a payment
attempt exists it opens the existing authenticated payment receipt, including
pending/refund states, without a write. No attempt exists until an explicit pay
action. Payment start/resume/confirmation stay with the existing account payment
service. A redirect never establishes payment. Paid receipt updates refresh the
list. Manual owner reference lookup uses the same unified detail API.

Root payment/reservationPayment/private guest receipt links stay compatible.
Account payment copy names bookings; reservation retry explanations still apply
only when the server says reservationActive. Confirmation/printing and guest
proof access retain their existing restrictions. No paid cancellation, company,
loyalty or staff UI work is included.

## Validation and local browser acceptance

[Sanitized verification evidence](../database/verification/unified-my-bookings.json)
records exact results and boundaries. Backend tests use real isolated PostgreSQL
and loopback HTTP; component tests use mocked responses. An additional real HTTP
workflow passes through the production SPA gateway, Express and disposable
PostgreSQL. It verifies creation/retry, logout/reauthentication, owner list/detail,
unchanged deadline and release without starting a provider payment.

Local browser acceptance was completed on11 December2026 using Playwright
Chromium against the production React build, actual Express and generated
PostgreSQL18 fixtures. The enabled DOM browser was unavailable and Safari control
was unreliable; Playwright was explicitly authorized. No new provider payment
was started, and no routine screenshot/video recording was used in the final run.

Verified: keyboard Space seat selection and Enter form/receipt activation;
verified-owner EUR18 adult/child purchase; exact300-second hold; My bookings
navigation without another allocation; reload recovery of the same booking,
stored amount and deadline; logout privacy and original-account recovery; receipt
close restoring opener focus; /reservations compatibility; and an eligible
reservation alongside an immediate purchase after reload.

Desktop1280px checkout/list/receipt and390px list/receipt/200-seat map checks
found no document horizontal overflow. Existing map overflow stays within its
own panel. Visual inspection exposed a desktop signed-in email escaping below
the header border: the status now participates in normal layout, with bounded
wrapping. A browser assertion verified it remains inside the header after fixing.

The reservation test initially attempted confirmation before the quote enabled
its button; waiting for actionability fixed the test harness. Repeated fixture
logins reached the ordinary throttle; the final run used a new disposable fixture,
without disabling guards or changing production authentication rules.

Customer **33 unit/transport +146 component checks**, lint, formatting and build
passed for the CSS follow-up. Previous311 backend checks remain evidence for the
unchanged backend. No external Stripe transaction/refund, external inbox, Rahti
or other deployed verification is established by these local checks.
