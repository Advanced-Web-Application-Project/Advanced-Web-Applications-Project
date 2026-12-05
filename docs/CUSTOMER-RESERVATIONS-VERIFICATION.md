# Customer reservation verification — 4 December 2026

Scope: #123 under #122 → #121. The following records its initial implementation
verification, before commit/merge and before the separately approved retained
local upgrade. No shared database change or deployment was performed. All new database writes used disposable PostgreSQL
18.7 databases in a separate loopback cluster. The retained local database and
original #59 worktree were not changed.

## Automated checks

The complete backend command was run against a temporary `rio_test` cluster:

```bash
cd backend
DATABASE_URL=postgresql://rio_test@127.0.0.1:55467/rio_test RIO_DATABASE_MODE=isolated-development npm run test:postgres
```

Result: **225 passed, 4 failed, 0 skipped (229 reported tests)**. The four failures
are two existing public-film response assertion failures and their two parent
suites, in `browsingContracts.test.js` and `tmdbImport.postgres.test.js`. They
compare the public film projection with an implementation that includes extra
film administration fields. They were independently reproduced on an untouched
`git archive HEAD` snapshot of main-equivalent commit `dc0ede1`, using isolated
databases: the two suites reported 8 passes and the same 4 failures. No film
source/assertion was changed or weakened. #59 remains its separate owner's work;
the overall backend suite is therefore not fully green.

Real customer reservation integration tests cover verified session/CSRF, forged
owner/contact/status rejection, customer versus staff login separation, owner-only
receipt recovery, concurrent same-key retry, immutable ownership/tickets/history,
quote changes and preserved charges, 1/5/6 places, all four city/capacity
combinations, seated adult/child plus wheelchair places, CEO and internal-gap
protection, late creation, three-hour equality and two-hour/DST arithmetic,
expiry equality in the shared predicate, customer/customer, customer/guest and
customer/staff races, and revocation/disable checks. Exact timing equality is a
real PostgreSQL policy-function assertion; HTTP boundary tests use safely late
fixture showtimes rather than a frozen wall clock.

The existing guest/staff, accounts, prices, availability, migration histories and
schema suites pass apart from the independently confirmed film failures above.
Schema assertions now include 0017 and its two history guards. Legacy adoption
checks require the new columns to be null and preserve old fields, tickets,
charged amounts, IDs and original applied ledger entries. A final focused customer run after strengthening
transactional revocation and late-ticket-failure rollback checks passed **11/11**
with no skips; this was additional focused verification after the full run.
Reapplying migrations
adds nothing; failed/ambiguous upgrades retain their prior rollback checks.

Customer frontend checks:

```bash
cd frontend
npm test
npm run lint
npm run format:check
npm run build
```

Result: **101 tests passed (27 Node unit + 74 component)**; lint, formatting and
production build passed. Eight new component tests use mocked HTTP responses:
category/verified-email review, credentialed confirmation, same-key unknown-outcome
retry, explicit quote-change review, hiding late results after account switch,
reference recovery, malformed receipts, session-loss recovery and background
session-check continuity. They do not establish actual PostgreSQL or deployed
behaviour. Existing guest/account/browsing component coverage remains green.

The separate staff application passed **93 tests (34 Node + 59 component)**,
its lint/format checks and production build. Staff component tests use mocked
transport; real staff API/database regressions run in the backend suite.

## Real local browser workflow

A separate fixture backend on port 3193 and Vite on 5193 used
`rio_test_123_browser`, migrated/seeded in the disposable cluster. The fixture
account was explicitly marked verified; this does not prove SMTP delivery or
retest account activation. No external email was sent.

Through real UI controls: sign in → Oulu/100-seat screening → seats 2 and 3 plus
W1 → complete-selection validation → Continue to checkout → Reserve now, pay
later → W1 child category → review €30 (€12 + €12 + €6) → confirm. The real API
and PostgreSQL produced receipt #17, explicitly unpaid, with account email and a
deadline exactly two hours before the screening. After a full browser reload,
the authenticated owner entered reference 17 and retrieved the same three
places, amount and deadline. These IDs and dates belong only to this fixture.

A 390 × 844 viewport fit the receipt without horizontal page overflow. The
check exposed an unstyled reference input; it now uses the existing guest
checkout field/control styles. A final browser pass on the finished UI also reserved a seated adult plus W1
child on Tampere's 200-seat screen (€18), produced receipt #18, and recovered it
after reload. A direct database read confirmed both browser bookings have the
customer owner, no staff actor, correct stored ticket totals/counts and a 7,200-
second expiry offset. The reference input now has the same dark background/font
and full panel width as checkout controls; the final 390-wide check showed no
horizontal page overflow. Both viewport overrides were reset afterward.
All UI sizing remains in existing responsive rem/em/clamp rules; no new fixed
layout dimensions or duplicate design system were introduced.

## Acceptance and remaining limits

The implementation, focused real integration, browser creation/reload recovery,
authorization/race cases, compatible guest/staff contracts and documentation
criteria are covered above. The implementation-time pending local upgrade was subsequently approved and
completed on 4 December 2026: backup restored/rehearsed, only 0017 applied, all
original table fingerprints/sequence states/ledger entries preserved, and no-op
rerun confirmed. See [the current list milestone](MY-RESERVATIONS.md). The two inherited
film failures prevent claiming the entire repository is green. No Rahti,
external provider, production data or deployment behaviour was verified.

Payment/settlement, cancellation, legacy-history adoption, company/loyalty workflows
and general UI polish remain deliberately deferred. Memory-only retry keys remain unavailable after closing the page. #127 now
provides an owner-scoped list to find existing supported reservations without a
reference; it does not reconstruct the key or prove a specific unknown request failed.
