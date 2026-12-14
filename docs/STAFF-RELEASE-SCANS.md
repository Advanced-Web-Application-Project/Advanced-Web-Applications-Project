# Staff-controlled local release scans

Administrators can start and resume worldwide theatrical release scans from
**Films → Film imports → Release scans** in an explicitly enabled local setup.
Scans save preview metadata only. They never add/update films, download posters,
link identities or import partial results. Catalogue import confirmation and
nightly execution remain separate features.

## Staff workflow

1. Choose **Start new scan** and review the dates. The server proposes 60 Helsinki
   civil dates: the past 30 including today and the next 30 excluding today. The
   scope is worldwide theatrical releases with English metadata.
2. **Confirm scan** accepts one bounded server invocation. It may keep running if
   you leave the page or sign out. Each invocation uses the existing limits:
   120 seconds, 600 HTTP attempts, at most four request starts/second, 50 pages
   and 500 candidates per date, with the established global/storage ceilings.
3. **View scan** opens the existing [review page](STAFF-FILM-IMPORT-REVIEW.md).
   Progress updates quietly. If a budget ends or a recoverable failure occurs,
   **Resume scan** requires another explicit confirmation and retains the frozen
   window and successful checkpoints. There is no automatic continuation.
4. An uncertain reply offers **Check request**, which only reads the saved receipt.
   If it is not recorded, **Retry same request** uses the original identity/body.
   It cannot create a duplicate scan. Hard reload or sign-in never replays a POST;
   use saved history after a full reload.

Start/resume is disabled while a catalogue task owns the shared coordinator.
Only a fresh, compatible unfinished scan can resume. Completed scans stay
reviewable; scans expire 24 hours after creation and require a new scan. A date
with inconsistent provider counts stays incomplete, and global verification and
export remain blocked. Found IDs are not verified films. No missing IDs/counts
are invented or silently discarded.

Account disablement, role changes or session-version revocation stop new work and
prevent subsequent checkpoint publication. Browser navigation/sign-out does not
cancel a previously accepted bounded invocation. Application shutdown aborts
provider requests and retains committed work. A killed process or lost connection
releases ownership; restart never resumes it automatically. A new administrator
session may explicitly resume eligible saved progress.

## Explicit local configuration

The feature is off by default. In a separately authorized local environment:

```dotenv
RIO_ENABLE_STAFF_DISCOVERY=1
RIO_DATABASE_MODE=isolated-development
```

Use the existing loopback `DATABASE_URL` with a `rio_dev`/`rio_test` name and a
private backend `TMDB_API_READ_ACCESS_TOKEN`. The actual connected address/name is
checked, not just the URL. No custom TMDB base URL is accepted. `NODE_ENV=production`
is refused; the enabled backend binds only to a literal loopback listener. A
conflicting programmatic host setting is refused. No token, target, request budget
or provider URL is accepted from a browser. Missing provider configuration leaves
scan controls unavailable while retained catalogue reads remain usable.

Migration `0031_staff_discovery_commands.sql` must already be applied through the
ordered chain on the intended local target. It adds request/audit metadata only;
it neither populates films nor starts jobs. Missing schema produces an unavailable
capability, never an automatic migration. Enabling this feature or running tests
does not authorize adopting a retained/shared database. Do not enable it on Rahti;
no hosted worker or rollout is supplied.

## API and admission contract

All routes use current staff session/origin protection and administrator
`films:write`. POST routes also require the existing CSRF token. Cashiers,
anonymous/customer actors and caller-forged identities are rejected. Responses
are `no-store`; dates, UUIDs, fields and queries are strictly validated.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/staff/film-discovery[?runId=UUID]` | Safe availability, busy state, server-proposed date window, fixed invocation bounds and `canResume`. |
| `POST /api/staff/film-discovery` | Body `{requestId, from, through}` matching the confirmed server window; accepts a new scan. |
| `POST /api/staff/film-discovery/:runId/resume` | Body `{requestId}`; accepts one explicit invocation on the saved scan. |
| `GET /api/staff/film-discovery/requests/:requestId` | Reconcile the current administrator’s saved request without executing work. |

An accepted POST returns202 with `{requestId, runId, action, state, acceptedAt}`.
The receipt identifies accepted work, not completed provider traversal. The same
administrator/request UUID and canonical input return the original receipt/run,
even after completion or midnight. A different input with the same identity gives
409. A new start with an outdated confirmed window gives409 for explicit review;
previously accepted requests retain their dates. Other outcomes include400 invalid,
401/403 unauthorized,404 missing receipt,409 busy/not-resumable and503 unavailable
or unconfirmed admission. Check the original request after an uncertain response.
No GET starts work, and no export/import/cancellation endpoints are introduced.

Admission uses the existing same-connection TMDB advisory coordinator shared with
CLI discovery/import. It locks/revalidates the live actor and atomically creates
the new run/day rows plus command receipt, or validates an existing resumable run.
It acknowledges after commit and retains that coordinated connection through one
asynchronous invocation. There is no second lock acquisition, durable queue gap,
CLI subprocess or general scheduler. A concurrent duplicate cannot execute twice.

The discovery repository exposes an internal owned-session adapter so HTTP and
CLI share the existing scan service, creation/checkpoint SQL and guards. Actor
checks run before provider attempts and inside bounded publication transactions;
user locks are never held across network waits. Safe cleanup marks invocation
outcomes when possible; after hard loss, reads report interrupted ownership and a
later explicit resume reconciles that run’s orphaned web receipts under the lock.
Reads never repair checkpoints or displace a live owner.

Command rows retain actor ID/version, request/run IDs, action, input digest and
accept/start/end/outcome metadata. Cookies, session credentials, provider bodies,
tokens and database connection details are not stored in receipts or exposed in
responses. Safe UI states reuse [the review projections](STAFF-FILM-IMPORT-REVIEW.md).

## Verification and limits

See [the acceptance record](../database/verification/staff-release-scans.json).
Backend tests use real HTTP/auth/PostgreSQL and controlled providers for atomic
admission, idempotency, coordinator contention, audit/actor races, budget stops,
midnight reconciliation, missing schema and unchanged catalogue data. Real child
process SIGKILL and connection termination exercise interruption/resume. Provider
failure doubles are distinct from an actual TMDB request.

Local Playwright uses the production staff build, real Express sessions and a
new disposable database. Controlled provider responses, one-date invocation bounds
and browser clocks make progress, failure, lost acknowledgements and recovery
repeatable. It checks start/confirm/resume, navigation/reload, quiet focus/scroll,
role restrictions, keyboard and desktop/390px layout.

A separate actual-TMDB smoke accepted a new scan and stopped at its four-request
limit before completing a date; it wrote no catalogue/media. This checks bounded
integration, not complete discovery. The historical 60-date positive acceptance
gap remains outstanding, as documented in [discovery runs](TMDB-DISCOVERY-RUNS.md).
No actual hosted execution, retained database upgrade or nightly schedule is
claimed by this milestone.
