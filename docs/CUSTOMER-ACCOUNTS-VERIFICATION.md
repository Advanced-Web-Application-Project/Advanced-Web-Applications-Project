# Customer account verification — #119

The latest retained-local upgrade evidence is recorded in the **4 December 2026**
section below. Earlier results describe the original isolated Day1 milestone.

## Historical Day1 evidence — 3 December 2026

Verified locally on 3 December 2026 on `feature/119-customer-accounts`, based on
main `a4da4f73870b3c14d585e18a2a627af103dde6f0`. No commit, push, merge, deployment
or retained/shared database modification was performed. The original #59 worktree
and its pending reconciliation remain untouched.

## Results and repeatable checks

| Check                                 | Result / evidence                                                                                                                                               |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Focused backend accounts and upgrade  | 13 passing, zero skipped: `customerAuth.test.js` and `customerAccountsMigration.test.js` against disposable PostgreSQL 18 plus an actual loopback SMTP server   |
| Full PostgreSQL backend suite         | 207 passing / 4 failing results / zero skipped, including parent-suite failures; see known baseline below                                                       |
| Customer frontend                     | 91 passing (27 Node + 64 component); lint, formatting and production build pass                                                                                 |
| Separate staff frontend               | 93 passing (34 Node + 59 component); source and dependency locks unchanged                                                                                      |
| Migration history                     | New ordered 0015 only; applied SQL 0001–0014 unchanged; isolated main-0014 upgrade preserves IDs and records                                                    |
| Production backend dependency audit   | Zero findings with `npm audit --omit=dev`                                                                                                                       |
| Customer development dependency audit | Existing `cross-spawn` critical Windows command-injection advisory, GHSA-ghv9-86vm-4v8m; not introduced by these changes; no forced dependency update performed |

Use a disposable PostgreSQL target following the [database guide](../database/README.md).
The suites create/drop uniquely named child databases after checking the actual
connected address/name. Never substitute a retained/shared database:

```bash
cd backend
npm ci
# Set DATABASE_URL privately to the disposable loopback rio_test_* database.
export RIO_DATABASE_MODE=isolated-development
npm run test:postgres
# Or run just the account integration/upgrade checks:
TEST_DATABASE_URL="$DATABASE_URL" node --test tests/customerAuth.test.js tests/customerAccountsMigration.test.js
```

In `frontend/`: `npm ci`, `npm test`, `npm run lint`, `npm run format:check`,
`npm run build`. In `admin-frontend/`: `npm ci`, `npm test`.
No email provider credentials are required by these isolated tests. The SMTP
fixture is local, accepts/rejects test messages in memory and performs no external
delivery. Assertions never print real passwords or link proofs.

## Real local integration evidence

The real Express/PostgreSQL/SMTP suite verified:

- Registration returns verification-required without a session cookie; new users
  remain unverified and cannot sign in. Duplicate canonical email and role
  injection are rejected. Requests beyond the body limit fail safely.
- Activation resend is neutral for unknown email and invalidates the old link.
  Expired, tampered, wrong-purpose and used proofs fail. Only the hash is stored.
- Explicit activation permits sign-in. HTTP-only development cookies, current
  session recovery, absolute expiry, CSRF/logout, disabled-account revocation and
  customer/staff session separation work. Staff cannot sign in as customers.
- Reset requests have neutral replies and database throttling/Retry-After.
  Replacement and expired reset proofs fail; two simultaneous valid completions
  result in one 200 and one 400. The old password and pre-reset session fail;
  the new password succeeds. Reset never automatically signs in.
- SMTP rejection retains an inactive account and revokes the unconfirmed proof;
  only a generic failure is logged. Graceful shutdown waits for pending mail.
- A database staged at main 0014 retains the exact users, films, screenings, prices,
  paid bookings, tickets, charged amounts (including a stored 1357-cent ticket)
  and staff authentication audit event after applying 0015. Existing accounts
  are not silently verified. Rerun applies nothing and preserves records.

The snapshot compares retained identity fields without the newly added nullable
verification column. This is an isolated upgrade proof, not adoption of the old
#59 alternate migration history or the source branch's colliding customer 0012.

## Mocked interface checks

Customer component/model tests use controlled transports. They cover registration
confirmation and verification-required feedback, sign-in/out, credentialed/CSRF
requests, expired sessions, activation/reset forms, invalid/expired links,
confirmation mismatch, neutral recovery requests, history-fragment removal,
StrictMode, late response suppression and hiding identity after uncertain logout.
They do not establish SMTP delivery, PostgreSQL behaviour or browser cookie rules.
Existing guest browsing/selection/checkout tests and staff tests remain passing.

## Actual browser evidence and limits

The in-app browser used the real customer Vite app, Express and a separate
disposable PostgreSQL database with synthetic browsing/inventory/demo-price data.
A loopback test inbox exposed buttons for opening captured messages. Registration
was performed by the fixture through the real API; it generated private fixture
credentials in memory. No default account/password was committed or displayed.

Observed in the browser:

- The activation email opened the branded customer activation form with its
  fragment removed. Explicit activation displayed successful verification.
- A fixture helper performed real API sign-in and installed the real HTTP-only
  session cookie; the customer page showed the fixture identity after reload.
  The **application's** Sign out button cleared it.
- Signed-out browsing selected Oulu → 100-seat screen → Northern Lights → future
  showtime, retained title/description and 99/100 seated plus 10/10 wheelchair
  availability. The map rendered 110 places plus refresh/check controls. No
  account was needed and no real hold was created by this browser journey.
- The local reset email reached the real reset form with two labelled password
  fields and a removed fragment. Password submission was verified by the real
  HTTP/SMTP suite and mocked UI tests, not manually entered in this browser.
- At a 390×844 viewport (375px available document width), the account panel fit
  from x=40 to335, and reset panel from x=20 to355. Escape closed the account
  panel and restored focus to Customer sign in. Temporary viewport was reset.

This browser evidence does **not** claim manually typed registration/sign-in/reset
credentials. A final human browser walkthrough with an agreed local catcher or
configured provider remains before checking off the entire issue journey.
The fixture app/inbox/SMTP servers and disposable cluster were shut down after
verification; their data is not a retained demo setup.

## Acceptance audit and remaining scope

| #119 acceptance area                                           | Status                                                                                                                          |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Registration/activation/sign-in/reload/expiry/logout           | API, local SMTP and component checks pass; browser activation/recovery/logout pass; full human credential-entry journey remains |
| Input, role, origin, CSRF, revocation and ownership boundaries | Verified at the account API; no booking ownership/account-reservation API is added, and no guest-email claiming is introduced   |
| Emailed reset and competing/expired/reused proofs              | Real local SMTP/HTTP/PostgreSQL and component checks pass; external delivery unverified                                         |
| Schema history and retained-record upgrade                     | Verified for canonical main 0014→0015; alternate #59 history still requires coordinated forward reconciliation                  |
| Responsive UI, regressions and code checks                     | Affected frontend checks pass; full backend still has the pre-existing #59 failures below                                       |
| Local/provider/deployed evidence distinguished                 | Recorded here; no provider or deployed claim                                                                                    |

Known main baseline: `browsingContracts.test.js` and
`tmdbImport.postgres.test.js` still fail their public film response assertions,
plus their two parent suites. Main's film repository returns additional columns,
including internal update metadata, while the retained public contract expects
five fields. These failures existed before this account work and belong to the
active #59 integration. They were **not** hidden by loosening API expectations.
Migration schema/count expectations were updated to include main 0014 and new 0015.
The complete backend suite is not green; resolve #59 before claiming a clean
integrated release.

Deliberate deferrals: external SMTP provider/sender setup, actual inbox delivery,
Rahti HTTPS/ingress/cross-site-cookie behaviour, durable mail outbox/retries,
account-owned reservations/history, company/loyalty flows, and #59 film/media work.
No provider is configured; SMTP acceptance cannot establish deliverability. Keep
#119 open and use **Refs #119**, not Closes. Coordinate the unapplied 0015 numbering
with #59 before integration, without changing applied SQL or resetting data.

## Retained-local upgrade — 4 December 2026

The user explicitly chose to reconcile and upgrade the existing local database,
including its alternate #59 film migration. This supersedes the historical
3 December statement above that the retained database had not been upgraded.
The private backup was restored into an isolated database and fully upgraded
before applying anything to the original target.

Current numbering is canonical 0014 → reconciliation 0015 → customer 0016. The
previous customer 0015 was unapplied and was renamed; no applied SQL or ledger
entry was edited. The archived alternate 0014 and its original ledger row remain
unchanged. The other #59 worktree's feature/UI/source changes remain untouched.

Verified retained counts and original-field SHA-256 fingerprints match before
and after: one user, two cities, four screens, 640 places, 12 films, 144 screenings,
two prices, 149 bookings, 159 tickets, seven staff-auth events and five film-change
events. Empty company requests/invoices also match. New columns are intentionally
excluded from original-field comparison. Original ledger names/checksums/times
match; normal rerun applies nothing and reports 17 previously applied rows.

A private custom-format database backup and before/after evidence are retained
under ignored `.local/backups/` with owner-only file permissions. It was verified
by an actual restore, not just by successful dump creation. Do not commit or share
these files: they contain retained credentials/contact/booking data. No shared,
CSC or deployed upgrade was performed.

- **24 focused checks pass**, zero skipped: account/SMTP workflow, canonical
  upgrade preservation, exact legacy history, missing-guard/unknown-checksum
  refusal, late failure rollback, schema catalog and concurrent migration runners.
- Full backend: **212 pass / 4 fail**, zero skipped. The same two public-film
  contract failures and their parent suites remain in separately owned #59 work.
- Customer: **91 tests pass**. The trigger and recovery guidance now say **Sign in**.
- The actual local backend was started with the updated private configuration;
  `/api/customer/session` returns 401 `CUSTOMER_AUTH_REQUIRED`, rather than 503.
  The running development backend returns the same result. Actual browser
  verification at 127.0.0.1:5173 showed Sign in and its email/password form.
- SMTP remains unconfigured. No default/customer account was created, and real
  registration/activation/reset delivery remains pending. The actual browser
  check entered no credentials or proofs.

The full human account journey, SMTP provider/inbox verification and Rahti
acceptance remain incomplete. Keep Refs #119; this upgrade alone does not close it.

## Minimal customer password policy — 4 December 2026

The user approved an 8-character minimum and one uppercase letter, one number and
one symbol. The upper bound remains 128 Unicode code points. No lowercase or
additional complexity requirement is added; whitespace alone is not a symbol.
Registration and password reset enforce the same backend policy, with matching
frontend validation/guidance. Existing sign-in credentials and stored hashes are
unchanged. Staff still require 15–128 characters. Hashing/verifying is shared
without coupling the two role-specific validation policies. No migration or
retained credential change is required.

Policy verification: 92 frontend tests pass, with lint, formatting and production
build passing. The complete isolated PostgreSQL run reports 214 passes and the
same four existing #59 public-film-contract failures (including parent suites).
Real local SMTP/API tests register and reset with valid eight-character passwords,
verify login and session revocation, and reject passwords missing a required
character class before hashing or proof consumption. Staff provisioning tests
still reject an eight-character password. The actual browser displays the new
registration label and requirement hint. No real emails or retained credentials
were changed by these checks. The previously configured Gmail TLS/authentication
check succeeded separately without sending mail; inbox delivery remains unverified.

## Current-password reuse correction — 4 December 2026

The user confirmed that sign-in, email verification and password changing work
with the configured email setup. This is user-reported real workflow evidence;
the agent has not independently inspected the recipient inbox. The user also
reported that reset accepted the current password, prompting this correction.

Reset now compares the candidate against the stored password using the existing
verifier and returns 400 `PASSWORD_UNCHANGED` when they match. The credential
snapshot and proof/session version are rechecked under the user lock before
committing a different password. A rejection does not consume/revoke the link,
change the stored hash/revision or sign out the current session. The UI explains
the problem and returns focus to the new-password field after it is enabled.
Only the current password is checked; no password-history feature is introduced.
No migration, retained credential change or external email is needed for this fix.

Correction checks: all 15 focused backend checks pass against disposable
PostgreSQL/HTTP/local SMTP, including rejection of the current password, unchanged
credential/proof/session state, a successful different-password retry and
concurrent single-use completion. All 93 customer tests pass (27 Node + 66 component),
with lint, formatting and production build passing. The UI retry/focus check
uses a controlled transport; no agent-driven password entry was performed in the
real browser and no real email was sent. Existing full-suite #59 failures remain
as previously recorded; that unrelated scope was not changed or rerun here.
