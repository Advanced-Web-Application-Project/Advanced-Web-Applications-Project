# Customer accounts — #119

## Confirmed scope and inherited work

On 3 December 2026 the user approved integrating `feature/user-login` at
`b80f0e477e61c02ed2dd8a72193c1a4e9afbd56d`, emailed single-use password reset,
and **email verification before account activation**. SMTP configuration and
local tests were approved because no provider is configured. These decisions
supersede that branch's immediate-activation behaviour. Its customer feature,
session model, header account form and focused tests are adapted here, preserving
main's proxy/CIDR, booking and pricing contracts. No account framework or second
users store is introduced.

The hierarchy is #117 (RIO-13) → #118 → #119. This milestone supplies account
identity. Online unpaid reservations and owner receipt recovery are added by
[#123](CUSTOMER-RESERVATIONS.md); [#127](MY-RESERVATIONS.md) adds listing of supported owned reservations; loyalty,
legacy history adoption and company workflows remain separate. Guest email never claims an account's bookings automatically. Staff
provisioning, cookie, roles and city authorization remain independent.

## Configuration and local commands

Apply the complete ordered migration set **only to a verified isolated target**
using the existing database guide. Runtime accounts need migration
`0016_customer_accounts.sql`; there is no seeded account or default password.
Existing customers remain unverified and may request activation. Legacy unsupported
password hashes still cannot sign in: after activation, use emailed password reset.

From `backend/`, configure ignored `.env` privately. The example uses the actual
Vite origin, `FRONTEND_URL=http://127.0.0.1:5173`; use the same hostname for the
browser and API, and keep the staff origin distinct. Enable accounts by generating
a **separate** random session secret directly into ignored `.env`, never chat:

```bash
node --input-type=module -e 'import {appendFileSync} from "node:fs"; import {randomBytes} from "node:crypto"; appendFileSync(".env", "\nCUSTOMER_SESSION_SECRET=" + randomBytes(32).toString("base64url") + "\n");'
```

Do this only once, and remove an older duplicate variable privately if necessary.
Do not reuse the staff secret. Without `CUSTOMER_SESSION_SECRET`, account endpoints
return 503 and guest browsing/checkout remain available.

Configure `CUSTOMER_SMTP_HOST`, `CUSTOMER_MAIL_FROM`, and optionally
`CUSTOMER_SMTP_PORT`, `CUSTOMER_SMTP_SECURE`, `CUSTOMER_SMTP_USER` and
`CUSTOMER_SMTP_PASSWORD`. Supply both SMTP credentials or neither. Keep provider
secrets out of Git, frontend variables and logs. Host must be a hostname/IP, not
a credential-bearing URL. Sender is one mailbox address. Nodemailer handles SMTP;
see its [transport options](https://nodemailer.com/smtp) and
[message options](https://nodemailer.com/message).

`SECURE=true` uses implicit TLS; otherwise STARTTLS is required outside loopback
development and in production. Plain transport is allowed only to a local test
catcher in development. Certificate verification is not disabled. Connection,
greeting and socket inactivity timeouts are ten seconds, with a twenty-second
absolute send deadline. File/URL attachment
access and SMTP debug logging are disabled. No provider-specific API is required.
Without SMTP, existing verified users can sign in, but register/resend/reset
requests return 503 before creating an account.

Run `npm ci` and `npm run dev` in `backend/` and `frontend/`. Register in the
customer `/account/register` page; open the email, explicitly activate, then sign in
at `/account/sign-in`. Forgotten
password and activation resend take only email. Reset requires a new password
and confirmation; sign in explicitly afterwards. Refreshing a link page after
its fragment was removed requires reopening the email; proofs are never persisted
in browser storage.

The dedicated activation/reset routes and legacy root emailed links both retain
in-memory proof handling, clear fragments and require explicit confirmation.
Same-tab sign-in can return to an existing checkout draft using a validated
internal destination; a full reload or another tab cannot restore that draft.
See [the checkout/account route contract](CUSTOMER-UI-FLOW.md#checkoutaccount-routes--11-december-2026).
No auth API, mail origin, password policy or migration changes accompany these pages.

## API contract

All responses use `{success,data}` / `{success:false,code,error}` and `no-store`.
Customer JSON bodies are bounded to 4 KiB. Writes require the exact configured
`Origin`, JSON and `X-RIO-Customer: 1`, except logout which uses session CSRF.
Reads require that origin or a same-origin Referer. Passwords are 8–128 Unicode
code points on creation/reset, with at least one uppercase letter, one digit 0–9
and one punctuation/symbol character. Whitespace alone does not count as a symbol.
No lowercase or other composition rule is required. These minimal requirements
were explicitly approved on 4 December 2026. Existing sign-in credentials are not
forced through the new creation policy. Staff retain their 15–128-character policy.
Both roles reuse the existing scrypt format through the shared hash/verifier.

| Method and path                              | Request                | Success                                              |
| -------------------------------------------- | ---------------------- | ---------------------------------------------------- |
| POST `/api/customer/register`                | email, password only   | 201 `{verificationRequired:true}`, no sign-in cookie |
| POST `/api/customer/verification/request`    | email                  | 202 `{requested:true}`                               |
| POST `/api/customer/verification/complete`   | token                  | 200 `{verified:true}`                                |
| POST `/api/customer/login`                   | email, password        | 200 session identity                                 |
| GET `/api/customer/session`                  | cookie                 | 200 session identity                                 |
| POST `/api/customer/logout`                  | cookie, `X-CSRF-Token` | 200 `{signedOut:true}`                               |
| POST `/api/customer/password-reset/request`  | email                  | 202 `{requested:true}`                               |
| POST `/api/customer/password-reset/complete` | token, password        | 200 `{passwordReset:true}`                           |

Session identity contains only `user:{id,email}`, `expiresAt` (ISO instant) and
an in-memory CSRF token. Unknown, disabled, staff or unverified sign-ins return
one generic 401. Signup rejects unknown fields/role injection; duplicate canonical
email returns 409. PostgreSQL normalizes email, with the existing unique index.
No public signup can create staff or choose city scope.

## Proofs, delivery and concurrency

Activation lifetime is 24 hours; reset lifetime is 15 minutes. These are documented
implementation defaults. Random 32-byte proofs are stored only as SHA-256 hashes,
with purpose, user ID, session version and stored expiry. Links use only the
configured frontend origin. The bearer proof is a fragment; the UI immediately
removes it with `replaceState`, keeps it in memory and submits it in a POST body.
Do not record email bodies, fragments or request bodies in deployment telemetry.
Opening a link alone changes no account: explicit confirmation defeats link
scanners. Unknown, malformed, wrong-purpose, expired, revoked or reused proofs
cannot complete an action.

Issuance and completion lock the user, then the proof in a transaction. Resending
revokes older unused proofs of the same purpose. Completion consumes one proof
and revokes other pending proofs for the user. The existing database credential
trigger increments `session_version` on password change, invalidating **all**
pre-reset sessions. Completing a reset does not automatically sign in.

A reset to the **current** password returns 400 `PASSWORD_UNCHANGED`, with a clear
request to choose another password. The comparison uses the existing password
verifier, not equality between salted hashes. Rejection does not consume/revoke
the link or change credentials/sessions. Successful completion rechecks the
credential snapshot and session version under the user lock to reject concurrent
credential changes. This prevents reuse of the current password; no historical
password list is stored or checked.

Reset/resend return the same neutral response for eligible and unknown addresses.
They acknowledge the request, **not inbox delivery**. Up to four in-process SMTP
sends run at once; overload and uncertain/rejected sends revoke that proof and
log only a generic failure. SMTP work is bounded and drained during graceful
shutdown. A process killed during send can lose delivery: there is no durable
outbox or background retry in this milestone. Request another email if needed.
Successful SMTP acceptance is not proof of external provider/inbox delivery.

Database-backed 15-minute limits: login 25/IP and 5/email; registration 10/IP and
3/email; mail requests 10/IP and 3/email (shared across resend/reset); activation
20/IP; reset completion 10/IP. Buckets are domain-separated HMACs, not raw contact
or IP values. Customer password work allows two concurrent operations per
process. Limits apply across sessions through PostgreSQL; in-process work bounds
are per replica. 429 includes Retry-After. No request replays a write automatically.

## Session and deployment boundaries

Express stores customer sessions in PostgreSQL, separately from staff. Cookies
are HTTP-only, host-only, path `/`, with an absolute eight-hour expiry and no
rolling extension. Local loopback uses `rio.customer`, SameSite=Lax; HTTPS uses
`__Host-rio.customer`, Secure and SameSite=None for the separate frontend/API
addresses. TLS is mandatory outside loopback development. Every session read
checks current customer role, enabled state, verification, version and deadline.
Logout checks origin/CSRF and destroys the server session. A failed/unknown logout
hides client identity until a fresh explicit server check.

The existing staff proxy configuration is preserved. Customer proxy settings
inherit staff settings if unset; if both are enabled their boundaries must agree.
Use explicit verified ingress IPs/CIDRs for multi-proxy hosting. Do not set hop
trust or broad network ranges merely to obtain a cookie. Rahti ingress, cross-site
cookie restrictions, provider delivery and deployed routing remain unverified.

## Migration histories

Main's canonical `0014_film_run_time_and_media.sql` and the alternate
`0014_film_administration.sql` are both immutable published histories. The
alternate source is archived byte-for-byte in `database/migration-history/`.
The source account branch's `0012_customer_sessions.sql` collides with main's
price-history migration and is not copied or applied.

On 4 December 2026 the user explicitly approved reconciling and upgrading the
retained local database. The previously prepared #59 history runner and forward
`0015_reconcile_film_administration.sql` are reused here; the **unapplied**
customer migration was moved to `0016_customer_accounts.sql`. No previously
applied SQL or ledger row was changed. The exact known alternate 0014 requires
`npm run db:reconcile:film:dev`; canonical databases use `npm run db:migrate:dev`.
Unknown checksums, unrelated drift, untracked schemas and missing legacy guards
are rejected. See [the reconciliation procedure](FILM-RECONCILIATION.md).

The retained local upgrade was backed up and rehearsed on a restored isolated
copy. Original business/audit fields and ledger entries match before/after.
That 0015–0016 upgrade produced 17 ledger rows: 16 canonical migrations and the
retained alternate 0014 entry. The subsequent explicitly approved 0017 upgrade
now brings it to 18 entries; original records/ledger/sequence states matched and
normal rerun applies nothing. No shared/CSC/deployed
upgrade was performed. The other #59 worktree's source remains unchanged;
older migration runners that do not include 0016 must not be used against the
upgraded database until the branches are integrated.

See [verification evidence](CUSTOMER-ACCOUNTS-VERIFICATION.md) for actual results
and the remaining acceptance criteria. #119 stays open pending its full evidence.

## Reservation integration (#123)

Routes expose current-session and CSRF enforcement to bookings. Middleware
constructs a trusted customer actor from the server-loaded identity/session;
the booking transaction separately rechecks enabled verified customer role,
version, verified contact and expiry under a shared user lock. Frontend background
checks retain the previous session identity while status is `checking`, solely
to preserve pending state; booking data/actions remain hidden/disabled until the
server confirms authentication. This never replaces backend authorization.
