# Staff MVP verification — #98

## Scope and current decision

The first local operational milestone was verified on 9 December 2026 against
main `2e3b10c` plus this verification tooling. Keep #98 open. This milestone
adds repeatable verification, not another business implementation or migration.
Both apps still use the authoritative films, scheduling, prices and booking
services in Express/PostgreSQL.

| Acceptance criterion for this milestone           | Evidence                                                                                                                                                                                                                                               |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Repeatable administrator and one cashier per city | Generated disposable PostgreSQL database, full migrations through 0023, synthetic listings/inventory and three CLI-provisioned accounts.                                                                                                               |
| Administrator film/edit/schedule/price workflow   | Real browser and HTTP create/edit a retained film, create a nonoverlapping screening with automatic CEO allocation, save EUR 12.01 adult / 6.01 child. Prior fixture ticket charges remain 1200/600 cents.                                             |
| Both cashiers and shared customer availability    | Browser and HTTP: Oulu 100-seat and Tampere 200-seat screens, own-city lists, seat 3 adult plus W1 child, explicit EUR 18.02 review/confirmation. Customer maps mark both places unavailable and report 97/100 or 197/200 seated plus 8/10 wheelchair. |
| Stored deadlines, actor and contact               | SQL corroborates reserved status, customer contact separate from staff actor, null customer account ID, and an exact showtime-minus-two-hours stored deadline.                                                                                         |

See [sanitized evidence](../database/verification/staff-mvp.json). The browser
check used actual production builds, real Express sessions/CSRF and PostgreSQL;
no injected API responses. Separate component tests mock transport and cannot
replace this workflow. HTTP integration additionally checks wrong-city reads,
cashier administrator writes, anonymous booking reads, idempotent reservations,
stale customer quote rejection without allocation, guest hold retry and owned
release. These focused checks do not constitute the entire #98 security audit.

The next [allocation/recovery milestone](STAFF-MVP-ALLOCATION-RECOVERY.md) now
adds real overlapping requests on both capacities and browser recovery after a
truncated committed response plus session expiry. Its evidence is separate from
the first operational run above. No allocator, migration or application UI changed.

## Repeatable isolated setup

Use PostgreSQL 18 on loopback with a local role allowed to create databases.
Follow the [disposable cluster recipe](../database/README.md). Configure
`TEST_DATABASE_URL` privately in the ignored backend environment; it must name
an approved local `rio_test` or `rio_dev` source (suffixes are supported).
The source connection is used only to create/drop a random
`rio_test_staff_mvp_<random>` database. Its application tables are never migrated,
seeded, reset or copied. Do not use a shared, CSC or production connection.

Build both apps from their directories:

```bash
cd frontend
VITE_API_BASE_URL=/api npm run build
cd ../admin-frontend
VITE_API_BASE_URL=/api npm run build
cd ../backend
RIO_DATABASE_MODE=isolated-development npm run verify:staff-mvp
```

Run the commands from the repository root initially. The verifier prints two
loopback app URLs and the path of a private access file inside ignored
`.local/verification/`. Read its generated fixture credentials locally; do not
commit, screenshot or share that file. It has owner-only permissions. The
accounts cannot access any other database. The file also lists screen IDs,
showtimes and places. No permanent account or known default password is added.

Every run uses fresh synthetic data, a new media directory and a new server
session secret. Screenings use Helsinki midday about two days ahead to avoid
clock-change ambiguity in this operational fixture; first/second occurrence
behavior remains covered by the scheduling suites. No customer account, SMTP,
TMDB, Stripe or retained media configuration is required or inherited.

The separate loopback gateways serve the built apps and forward `/api` to real
Express. They log only app, method, path without query and response status.
They add no authentication bypass or business rules. This is local verification
infrastructure, not a deployment server or evidence of Rahti cookie behavior.

Stop with Ctrl+C. SIGINT/SIGTERM close only these servers, drop only the generated
database, remove its temporary media and private access file, and save sanitized
`requests.json` in the ignored run directory. A forced process kill or machine
failure cannot guarantee cleanup; inspect the exact generated database name
before removing an abandoned fixture. Never reset the source database.

Fixture disposal closes the HTTP runtime and database pools before using a normal
`DROP DATABASE`. It allows closing connections to disconnect naturally; it does
not use `WITH (FORCE)`, which can send an unexpected PostgreSQL `57P01` to a
client still finishing shutdown. A genuinely leaked connection must fail cleanup
visibly rather than be forcibly terminated. The database regression suite covers
this ordering with a real connection that closes shortly after disposal starts.

## Browser procedure

1. Sign in as the generated administrator. Create a synthetic film, then select
   **Edit film** and save its changed title/runtime. Create a screening at least
   two hours after the baseline listing on the same screen; confirm 99/100
   seated and 10/10 wheelchair places with protected CEO seat 1.
2. Change adult price from 12.00 to 12.01. Confirm derived child price 6.01.
   Existing simulated paid bookings must still show 18.00.
3. Sign out and sign in as the Oulu cashier. Set From/Through to the fixture
   date and select the 100-seat screen. Only Oulu choices should be available.
   Administrator routes must deny access.
4. Open the baseline screening, reserve seat 3 as adult and W1 as child, supply
   an `.invalid` test contact, review the 18.02 quote and confirm. The stored
   deadline must be two hours before showtime. Reopen saved booking details.
   An availability refresh can invalidate a review while preserving choices;
   review again before confirming. Reading or reviewing never allocates places.
5. In the customer app, select the same city/screen/film/showtime. Confirm seat 3
   and W1 are unavailable and counts are 97/100 seated and 8/10 wheelchair.
6. Repeat as the Tampere cashier on its 200-seat screen; confirm customer counts
   of 197/200 and 8/10. An Oulu detail URL must disclose no booking data.

Paid bookings in this fixture are deliberately simulated after shared hold
creation. They exercise historical amounts and occupancy display only. There
are zero payment-provider ledger rows, no provider event and no real payment.
Staff reservations remain `booking_type=customer`; staff provenance is in the
separate staff actor/creation/expiry fields. Prices are cents, not EUR strings;
wheelchair places use the same adult/child categories and count toward the
five-place limit. Capacities include protected seat 1 and exclude the ten
additional wheelchair spaces.

## Automated commands

From `backend`, with private `TEST_DATABASE_URL` configured:

```bash
TZ=Europe/Helsinki node --test tests/staffMvp.test.js
npm run test:postgres
```

The focused real integration case skips without `TEST_DATABASE_URL`; a skipped
case is not integration evidence. `test:postgres` uses the existing explicit
isolated local `DATABASE_URL` and enables all database suites serially. Every
fixture creates/drops its own database. Optionally set `RIO_STAFF_MVP_EVIDENCE`
to a private output path to save the focused secret-free HTTP report; normal
runs do not overwrite committed evidence.

Run each app's lint, format check, unit tests, component tests and build from its
own directory. Component suites can use `npm run test:components -- --maxWorkers=1`
to avoid local resource contention.

## Checks for this milestone

- Backend: 285 tests passed, zero skipped with all PostgreSQL suites enabled.
  After moving operational fixture times to midday, the two focused tests passed again.
- Staff: 47 unit and 79 component tests passed; customer: 29 unit and 113
  component tests passed. Both apps passed lint and formatting.
- Both production builds passed from the actual checkout. Frontend lint/tests
  used byte-verified temporary source copies with matching dependency locks after
  the original staff lint stalled. The copy initially omitted a shared database
  fixture; after restoring that unchanged file, customer tests passed.
- The only existing test edit adds its missing final newline. No application
  behavior, migration or retained local data changed.
- All generated staff-MVP databases and private access files were removed.

The [provider-fallback verification](STAFF-MVP-PROVIDER-FALLBACK.md) adds a repeatable
blocked-provider fixture and fixes the film editor losing its native upload input
on session revalidation. Its completed fresh-private-browser upload/reservation
and local process replacement evidence is recorded separately from deployment limits.

## Still required before closing #98

The [staff acceptance audit](STAFF-MVP-ACCEPTANCE-AUDIT.md) now records the
remaining local permission/input/scheduling rejections, occupancy/history and
selected keyboard/responsive/error/retry/empty workflows, with 286 backend tests
and both full frontend suites passing. The local operational, allocation, audit
and provider-fallback milestones are complete; this does not establish deployed behavior or complete the release
conditions below.

- TMDB cache inventory/refresh/purge operations remain release work under #59.
  The provider-fallback run verifies retained originals, manual upload, customer
  selection/quote and a staff reservation in a fresh private window; it does not
  establish unlimited image retention rights.
- Actual hosted media container replacement and recovery, including deployment
  evidence supplied by the teammate under #59/#67. See the [film acceptance record](FILM-ACCEPTANCE.md)
  and [Rahti handoff](FILM-RAHTI-HANDOFF.md). Hosted CI/cookies/ingress remain #47/#67.

Company workflows, CEO release, revenue metrics and customer loyalty remain
outside this staff milestone. Do not close feature issues using fixture states
or transfer incomplete media acceptance out of #59.
