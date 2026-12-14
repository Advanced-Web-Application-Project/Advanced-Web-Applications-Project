# Staff account management

Administrators can create city-scoped cashiers, replace their passwords and
disable their access in the staff application. Customers never appear in the
staff directory. Existing administrators are visible but read-only. This is a
local verified feature; hosted rollout and bootstrap accounts are separate.

## Staff workflow

Open **Staff accounts**, search by email, or choose **New cashier**. Creation
requires email, an existing city and a matching initial password of 15–128
characters. Share the password securely. There is no email invitation or forced
first-login replacement. Email, role and city cannot be reassigned here.

The search field and its Search accounts/Clear search actions use the standard
form-action gap. Desktop and narrow-screen layout checks are recorded in
[UI review follow-up evidence](../database/verification/ui-review-followup.json).

An account detail shows its access state and recorded timestamps in Helsinki
time; legacy unknown timestamps say “Not recorded”. Password replacement ends
previous sessions. Disable requires confirmation, blocks sign-in and preserves
bookings and ticket history. Repeated disable changes nothing. Replacing a
disabled cashier's password never re-enables access. Re-enable, delete,
administrator credential management and public staff registration are excluded.

Directory reads quietly update every 30 seconds; open action forms pause detail
refresh and retain the revision originally reviewed. Conflicts require an
explicit current-record review. Passwords are masked and cleared on submission,
navigation and workspace/session suspension. They never enter URLs or browser
storage. Non-secret create fields survive same-session suspension. A lost or
unconfirmed response blocks resubmission until record review; no write is
automatically retried.

## API contract

All endpoints use the existing staff session, exact origin and `no-store`
middleware. Writes additionally require synchronized CSRF. `staff:manage` belongs
only to trusted current administrators. A cashier cannot call these endpoints.

| Method and path                        | Request                                                                    | Result                                              |
| -------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------- |
| GET `/api/staff/accounts`              | Optional literal email substring `q` (200 characters), positive ID `after` | `{ accounts, nextAfter }`, 50 records ordered by ID |
| GET `/api/staff/accounts/:id`          | Positive staff user ID                                                     | `{ account }`; customer/missing IDs return 404      |
| POST `/api/staff/accounts`             | `{ email, cityId, password }`                                              | `{ account, result: "created" or "unchanged" }`     |
| PUT `/api/staff/accounts/:id/password` | `{ expectedVersion, password }`                                            | `{ account, result: "password-reset" }`             |
| POST `/api/staff/accounts/:id/disable` | `{ expectedVersion }`                                                      | `{ account, result: "disabled" or "unchanged" }`    |

Responses use the normal `{ success: true, data }` envelope. Account fields are
`id`, `email`, `role`, `cityId`, `cityName`, `enabled`, `version`, `provisionedAt`,
`credentialsChangedAt`, `disabledAt`. No password hash, token or session cookie is
returned. Request bodies reject unknown fields; the server fixes new roles to
cashier. Email and password policy reuse the provisioning foundation; database
normalization remains authoritative. Existing normalized-email/same-city cashier
creation is an unchanged result, including disabled records; it never replaces
credentials. Customer, administrator or different-city collisions return 409
without adoption or modification.

Writes serialize with the guarded local CLI using its identity advisory lock,
then revalidate the administrator's enabled state, role and session revision under
row lock. Target writes lock the account and check `expectedVersion`; stale
updates return 409. Already-disabled disable is a safe no-op even with its former
revision. Identity triggers increment session versions and invalidate existing
sessions. Account change and audit insertion commit together; an audit failure
rolls back the identity change. Generic errors omit request/driver details.

## Schema and release

`0026_staff_account_audit.sql` adds `staff_account_events` with actor and target
user IDs, action, resulting target version and database time. It records actual
browser changes only, not no-ops or historical CLI actions. It contains no secrets.
Existing identity, credentials, IDs, booking history and charged amounts are not
rewritten. `db:inspect` includes the new table.

The product chain now has 26 migration files, through 0027 (including
[programme lifecycle](PROGRAMME-LIFECYCLE.md)); account audit remains migration0026. Number 0025 remains
reserved for optional local rehearsal data and is deliberately absent from the
product chain. Never insert a dummy migration or silently edit an existing ledger.
A retained database containing that optional migration needs a separately reviewed
history reconciliation before using the canonical runner; this feature does not
perform it. Apply the complete product chain only to an explicitly selected
isolated development database with the existing guarded runner. No retained or
shared database was upgraded for this milestone.

Hosted release requires separately reviewed audit-schema adoption and matching
backend/staff images before enabling writes. The guarded CLI still cannot target
shared databases. An initial administrator and valid staff runtime configuration
remain operator bootstrap requirements. After that bootstrap, the actor-authorized
web API can manage cashiers on the configured deployment. This does not authorize
or verify a deployment, shared migration or real-account creation.

Verify that the backend database role can insert audit events and use their
identity sequence as part of the reviewed schema release. Missing audit access
fails the entire account change; it never falls back to unaudited writes.

## Acceptance evidence

See [the sanitized verification record](../database/verification/staff-accounts.json).
Automated tests cover origin/session/CSRF/administrator gates, strict fields,
invalid city/password, normalized duplicates and customer collisions, read-only
administrators, concurrent stale reset rejection, immediate session revocation,
idempotent disable, disabled reset, audit and unchanged booking history. Existing
migration preservation and application regressions are rerun with the new table.

Actual local Playwright runs the built staff app through Express and disposable
PostgreSQL: administrator creation, new cashier sign-in/city scope, reset and
disable/reload, concurrent conflict recovery, a deliberately dropped committed
reset response, 390/1280 layouts, keyboard creation, transient password clearing,
empty browser storage and unchanged bookings. Component/transport mocks and the
lost-response injection are distinguished from actual local writes. No email,
payment-provider or deployed verification is claimed.
