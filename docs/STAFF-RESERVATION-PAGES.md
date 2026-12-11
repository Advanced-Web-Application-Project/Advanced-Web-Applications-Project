# Dedicated staff reservation pages

The approved staff flow now separates selection, contact/categories, server review
and unpaid confirmation. It reuses the established reservation model and shared
backend quote/allocation/idempotency/expiry services.

| Route                                           | Responsibility                                                                |
| ----------------------------------------------- | ----------------------------------------------------------------------------- |
| `/screenings/:screeningId/reserve`              | Select available seated/wheelchair places.                                    |
| `/screenings/:screeningId/reserve/details`      | Enter contact and ticket categories.                                          |
| `/screenings/:screeningId/reserve/review`       | Review the server quote, explicitly confirm, or recover an uncertain request. |
| `/screenings/:screeningId/reserve/confirmation` | Show the confirmed unpaid receipt and open screening bookings.                |

Seats now links into this workspace instead of embedding the full reservation
form. A single route workspace stays mounted across steps, preserving the
memory-only draft without putting contact, quote fingerprints, CSRF or private
request keys in URLs/history/browser storage. Only existing city/screen/date
filters travel in links and validated sign-in return destinations.

## State and recovery

Step URLs are navigation, never authority to quote or allocate. A review without
a valid draft/quote cannot confirm; a confirmation without a result does not
fabricate a receipt. Deep links/reload without a draft show guidance to check
screening bookings before starting another reservation. They never replay writes.

Back preserves places/categories/contact and invalidates the old quote. Back
while a quote is pending aborts that read and ignores its late response, leaving
editable input. Leaving while quoting cannot navigate the operator back later.
Explicit Review asks the backend for a current quote; only explicit Confirm
allocates. The existing1–5-place, lead-time, pricing, physical-gap, ownership and
exact stored deadline checks remain backend-owned.

An unresolved allocation freezes its original key/body/quote. Navigation,
same-actor session recovery and returning to the workspace never resend it.
Only Retry same reservation request repeats that exact attempt. Other-screen
reservation starts remain blocked until it is resolved. The recovery notice links
to the original review and stays quiet within that reservation's own steps.
Session loss hides private state; original-actor recovery and changed-actor
clearing retain the existing model contract. No cancellation of an uncertain
request or invented payment result is introduced.

Confirmed results take precedence over their retained request identity and always
resolve to confirmation. The receipt shows unpaid status, stored amount/places
and the original showtime-minus-two-hours deadline. View screening bookings clears
the finished draft and returns with the original filters. A full reload loses
memory state; the stored booking remains accessible from the protected list.

## Acceptance

[Sanitized evidence](../database/verification/staff-reservation-pages.json)
records56 unit/transport and112 component passes, lint, formatting and build.
Existing reservation-model and map checks remain; route cases additionally cover
Back during pending quotes, stale/definitive rejection, direct/reloaded steps,
unknown outcomes, explicit same-key recovery and late navigation protection.

Eighteen Playwright checks use the production staff build, real Express and
disposable PostgreSQL. Oulu100-seat and Tampere200-seat cashiers create actual
unpaid reservations with seated/wheelchair adult/child tickets. Checks include
keyboard step navigation, responsive layouts, real EUR18 review, explicit confirm,
SQL actor/deadline, reload/list recovery, a deliberately dropped committed
response, same-request retry, unchanged deadline and wrong-city privacy.
Fixture-paid records are synthetic allocation protection, not provider payments.
No external-provider or deployed verification is claimed.

No backend/schema/dependency or retained/shared data changes are part of this UI
slice. Company/cash settlement/refunds/CEO release and deployment remain separate.
