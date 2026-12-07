# Checkout expiry — #63

## Scope and confirmed policy

Guest checkout lasts five actual minutes, using the backend clock. Selection and
quotes alone do not allocate places. Expiry releases availability without deleting
booking/ticket/payment history. A late verified payment leaves the booking expired
and automatically refunds collected funds; released places are never reclaimed.
Paid and company-invoiced bookings remain secured. Customer/staff reservation
creation and their two-hour expiry deadlines retain their existing separate rules.

This completes the guest-expiry gap found during the 7 December 2026 #63 review.
It reuses the shared allocator, occupancy predicate, ownership/idempotency and
payment recovery service. There is no second expiry worker or frontend allocator.

## Reproduced defect

The old guest flow stored only Helsinki local booking_time/expiry_time and later
converted expiry_time back to an instant. During the repeated autumn hour, a hold
created at 2026-10-25T00:28Z returned a deadline 3900 seconds later instead of300.
A hold at00:58Z crossing the rollback was already inactive at creation. A03:33
local deadline was expired at00:34Z but active again at01:05Z. Read-only synthetic
SQL reproduced all three against the old installed function; no retained data was
changed to obtain these results. Ordinary summer-time tests did not cover creation
and elapsed duration during the repeated hour.

## Data, migration and compatibility

Migration0021_absolute_checkout_expiry.sql adds nullable hold_created_at and
hold_expires_at timestamptz fields. New guest holds use one materialized database
clock value, with expiry exactly300 actual seconds later. The database checks
paired finite instants, the five-minute duration and guest-only provenance.
booking_time/expiry_time retain local copies for historical/API compatibility;
new code must not infer the authoritative guest deadline from those copies.

Existing rows are not backfilled, re-timed or reassigned. Their ambiguous historical
wall times cannot safely identify an instant. They retain the established legacy
fallback. New staff/customer reservations continue using staff_expires_at and
customer_expires_at. Applied migrations through0020 are unchanged.

The shared booking_blocks_place(record,instant) overload chooses the absolute
customer/staff/guest deadline when present, preserving legacy fallback otherwise.
Availability, adjacency validation, staff occupancy and SQL allocation guards all
use that predicate. The guard trigger also fires for privileged absolute-deadline
updates, so reactivating a conflicting expired allocation is rejected atomically.
Application APIs never accept or renew hold instants. Direct privileged fixture
writes are not customer functionality; existing tests that move a deadline keep
the stored absolute pair and legacy copy coherent and retain all guards.

Owned retries return the same booking, prices and deadline. Receipt projection
and staff reads prefer hold_expires_at. The final guest paid transition rechecks
the shared predicate using clock_timestamp() inside its locked transaction;
equality is expired. Booking and Stripe recovery retain the existing late-refund
and duplicate-event policy. No Stripe request is made inside an allocation lock.

Availability expiry is computed, not a destructive cleanup operation. An elapsed
unpaid row may still store status=hold until explicit cancellation or payment
recovery records expired; it stops blocking immediately at its deadline regardless.
Explicit cancellation/release is idempotent and keeps ticket history. Paid and
company-secured allocations cannot be released through guest cancellation.

## UI and shared contracts

The public expiresAt remains an ISO instant. No frontend presentation or API
request shape changes. Existing countdown logic estimates database time from the
quote asOf plus monotonic performance time; changing the browser wall clock cannot
extend it. It asks for reselection at expiry and never creates another hold by
itself. Customer/staff IDs, place labels, capacities, wheelchair rules, charged
amounts and protected CEO allocations remain consistent.

## Local setup and rollout boundary

The user authorized the retained local rio_dev upgrade to0021 on 7 December 2026. A private full backup was restored and migrated successfully first. The source upgrade preserved every existing row value, sequence value and earlier ledger entry, including272 bookings,287 tickets and payment/email history. Historical deadlines were unchanged and the new fields remained null for existing rows; rerunning was a no-op. Read-only installed-schema checks confirmed exact300-second holds, expiry equality and no revival across the clock rollback. Shared/CSC databases remain untouched and require their own authorized backup/upgrade. No database reset or applied-migration rewrite is needed.

Apply schema before starting the matching backend. Coordinate backend promotion;
old workers can still create legacy wall-time holds, so a mixed-version release
does not establish the fixed guest-deadline contract. Historical timestamps and
active legacy records must not be silently guessed or rewritten during rollout.
Rahti and CSC verification belong to the separate operator work.

## Verification

From backend, with an explicit isolated PostgreSQL target:

```bash
node --test tests/absoluteCheckoutExpiry.test.js tests/bookings.test.js tests/holdRetries.test.js tests/payments.test.js tests/customerPayments.test.js tests/availability.test.js tests/migrations.test.js
npm run test:postgres
```

From frontend:

```bash
npm test
npm run lint
npm run format:check
npm run build
```

The new HTTP/PostgreSQL test uses a test-only query adapter for fixed database
instants; no production clock option is exposed and no database guard is disabled.
It covers winter/summer, spring jump, both autumn hours and crossing rollback:
creation returns exactly300 seconds; before/exact/after deadline availability,
owned retry and payment confirmation agree; no revival; duplicate release keeps
history. Separate real database checks reject malformed durations and conflicting
reactivation and preserve paid/company protection. Populated0020 upgrade keeps
every original booking field, paid payment, event and earlier ledger entry, with
null new fields and a no-op rerun. Existing race tests use actual concurrent SQL
connections and simulated Stripe responses, including expiry/refund/reallocation.

UI tests cover the same transition instants and a deliberate browser wall-clock
rollback while monotonic elapsed time advances. These are mocked transport tests.
A separate browser→Express→PostgreSQL workflow uses an ordinary five-minute hold
and unmodified real clocks/deadlines; its observed outcome is recorded in
[verification evidence](../database/verification/checkout-expiry.json).
Existing real Stripe refund evidence remains dated historical evidence in
[GUEST-PAYMENTS.md](GUEST-PAYMENTS.md); this milestone does not claim another live
provider payment/refund, external inbox check or deployed result.

## Acceptance review

| Criterion                                        | Evidence                                                                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Expired holds stop blocking reads and allocation | Exact-instant HTTP/PG cases, normal expiry/reallocation regression and natural browser workflow.                                |
| Idempotent release; paid/company protection      | Repeated owned cancellation retains tickets; SQL predicate and existing paid/company cancellation rejection.                    |
| Payment/expiry produces one outcome              | Final SQL clock check plus real concurrent transaction and idempotent refund/reallocation tests with simulated provider events. |
| Server-owned countdown and clock boundaries      | Six deterministic database cases, three UI clock-change cases and natural five-minute browser expiry.                           |

Final test totals and verification boundaries are recorded in the evidence JSON.

## Results — 7 December 2026

All250 backend tests pass, zero failures/skips. All138 customer tests pass
(27 unit/transport +111 React), with lint, formatting and production build passing.
Frontend verification uses an exact local source copy with the same locked
installed dependencies, avoiding the previously observed cloud-storage issue.

The real browser selected Oulu/100, seat2 adult plusW1 child, reviewed the isolated
€18 quote and created a five-minute hold. Its countdown began at5:00 and ended
naturally with the reselection message. Neither clock nor stored deadline was
changed. Before cancellation, the real API confirmed both places available and
created a different booking for them; the original two tickets, timestamps and
charged amounts remained intact. The fixture database is disposable, not rio_dev.

All four scoped #63 criteria are verified locally. The PR can use Closes #63 after
review; no issue state is changed by this implementation. The subsequent user-authorized retained local upgrade to0021 is recorded above. Hosted operation remains separate operator work. The old legacy
fallback is intentionally retained rather than guessing historical instants.
