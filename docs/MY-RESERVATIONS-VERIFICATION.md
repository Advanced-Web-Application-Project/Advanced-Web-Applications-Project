# My reservations verification — 4 December 2026

Scope: #127 under #126 → #125. No commit, push, merge, deployed change or retained
local database write was performed during this implementation. Database fixtures
used a separate disposable PostgreSQL 18.7 cluster; the other #59 worktree was
left untouched. No migration or dependency was added.

## Automated evidence

From `backend/`, with a disposable local PostgreSQL connection:

```bash
DATABASE_URL=postgresql://rio_test@127.0.0.1:55467/rio_test \
RIO_DATABASE_MODE=isolated-development npm run test:postgres
```

Complete backend: **230 passed, 4 failed, 0 skipped (234 reported tests)**.
The four results are the same two pre-existing public-film projection failures
and their parent suites (`browsingContracts.test.js`,
`tmdbImport.postgres.test.js`). Their unchanged baseline was independently
reproduced during #123 on an untouched main snapshot. No film source/assertions
were changed or weakened by #127. The complete backend suite is not fully green.

Focused `customerReservationList.test.js` plus `customerReservations.test.js`:
**15/15 passed**, including real HTTP/PostgreSQL create/list/detail and existing
reservation/allocation cases. Unit service doubles cover bad actors, strict
filter validation, fixed page bounds, snapshot projections and the second actor
check inside a transaction. The real database cases create 25 additional online
reservations, verify newest-first first/next/final/empty pages, repeat cursors,
refresh after a new creation, old charged totals after repricing, synthetic
paid/expired fixtures, cross-account cursors and receipt access, no guest/email
claiming, unsupported legacy rows, revocation/verification and unchanged bookings
during reads. Existing guest/staff/account/pricing/migration/availability tests
remain green apart from the film baseline above.

Customer frontend:

```bash
cd frontend
npm test
npm run lint
npm run format:check
npm run build
```

Final result: **115 passed (27 Node unit + 88 component)**; lint, formatting and
production build passed. New mocked-HTTP component checks cover loading/empty,
paging/refresh, incremental and initial retry, credentialed GET-only transport,
receipt reuse/focus, late initial-list and receipt responses after logout/account
switch, background checks, protected 401, malformed pages/receipts, stored
paid/expired state, monotonic expiry across receipt remounts and acknowledgement-
only refresh after creation. These are mocked transport checks, not evidence of
PostgreSQL or an external payment provider. Backend formatting and `git diff
--check` also pass.

## Real browser workflow

Temporary API on 3193 and customer Vite on 5193 used only
`rio_test_127_browser` in the disposable cluster. A verified fixture account had
25 seeded reservations; a separate fixture account had none. These accounts
were deliberately marked verified in test data: no real email was sent and no
external inbox/activation/provider behaviour was retested.

Observed through normal UI controls:

1. Sign in → My reservations: exactly 20 owned receipt controls and Load more.
2. Activate Load more with Enter: 25 unique controls; the count notice receives
   keyboard focus. Open #66, then Back to reservations restores the opener's focus.
3. Choose Tampere's 200-seat screening, seat 2 and W1 → validate → checkout →
   Reserve now, pay later → W1 child → review €18 → confirm unpaid reservation #67.
4. My reservations refreshes automatically to its first page with #67 first.
5. Full browser reload → My reservations → open #67 without entering a reference:
   same places, €18 stored charge and showtime-minus-two-hours deadline.
6. A 390 × 844 viewport displays list/receipt without horizontal page overflow
   (page width 375). Existing customer colours, controls and typography are reused;
   the viewport override was reset afterward.
7. Sign out removes the private list/receipt. Sign into the empty fixture account:
   empty state, no previous receipt/control/contact information.

These reference numbers/dates/charges belong to disposable fixtures. API tests
and this browser pass verify real local application/database behaviour. No
payment, external provider or deployed Rahti behaviour was verified.

## Acceptance check

| Criterion | Evidence |
| --- | --- |
| Create → reload → list → same receipt | Real browser #67, plus real API fixture checks |
| Account-ID ownership; no email claims | Owner/cross-owner/legacy/contact tests and browser account switch |
| Revocation, invalid filters and late results | Real API checks, service lock test and mocked asynchronous UI tests |
| Bounded deterministic paging and refresh | Real 25-record fixture, cursor cases, mocked retries and browser 20→25 flow |
| Stored state/amount/deadline and read-only behaviour | Shared projection tests, price-change fixture, booking fingerprints and shared expiry tests |
| Responsive keyboard-accessible customer UI | Narrow browser layout, Enter pagination, receipt/open-back focus and component checks |
| Focused checks and separate verification levels | Commands/results above; known film failures retained explicitly |
| Current documentation and migration evidence | Feature/API/backlog/architecture/setup updates; historical 0017-pending notes superseded |

## Deliberate limits

Only #123-format account-owned reservations are listed. Unsupported legacy
history, guest purchases/holds and staff-assisted bookings are not adopted by
email or backfilled. Paid fixture states test rendering; this milestone creates
no payment result. Settlement, cancellation, company/loyalty and broad UI polish
remain separate, so full RIO-15 #125 remains open. The list helps identify an
existing booking after an uncertain creation but does not recover a lost retry
key or prove a particular request failed. Existing backend film failures remain
with their separate work. No retained/shared data was seeded or migrated here.
