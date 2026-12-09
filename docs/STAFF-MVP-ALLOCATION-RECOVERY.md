# Staff MVP allocation and recovery — #98

## Decision and acceptance

Verified locally on 9 December 2026 from main `95df985` plus this milestone.
Keep #98 open. The existing allocator, authorization, pricing and UI recovery
behavior passed these checks; no production behavior or migration changed.
The only new code is repeatable verification and reuse of its HTTP transport.

| Agreed criterion                                                                  | Verified evidence                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Competing staff/customer requests cannot double-book or create a new internal gap | Real simultaneous cashier reservation and guest checkout hold on Oulu 100-seat and Tampere 200-seat screens; same seat 2 and separate seats 2/4. Both requests were observed waiting at the shared screen lock before release. Each race committed exactly one booking/ticket; the other returned 409.                                                 |
| Losing/stale attempts leave no partial booking and require review                 | Retained booking/ticket snapshots unchanged after a stale seat request; a new selection and server quote could then confirm. Staff price change returned QUOTE_CHANGED and created no booking/ticket; explicit new quote/confirmation succeeded. Existing model tests verify UI cannot silently reuse the rejected review.                             |
| Session loss and uncertain responses recover without duplicates                   | Real committed 201 JSON truncated by a local verification gateway, followed by fixture session expiry. Anonymous retry returned 401. Sign-in/session check did not replay a mutation; explicit same-request retry returned the original booking and immutable stored snapshot. Logout then rejected the old session. Browser form recovery passed too. |
| Staff/customer views agree afterward                                              | Real public availability/seat reads and protected staff detail agreed after each scenario. Browser customer map after recovery marked seat 3 and W1 unavailable, with 97/100 seated and 8/10 wheelchair places.                                                                                                                                        |

See [sanitized HTTP, browser and SQL evidence](../database/verification/staff-mvp-allocation-recovery.json).
The [operational fixture](STAFF-MVP-VERIFICATION.md) still supplies real accounts,
films, screenings and inventory without copying or resetting retained data.

## Repeatable HTTP checks

Use the isolated PostgreSQL setup and private connection configuration in the
operational guide. From `backend`:

```bash
TZ=Europe/Helsinki node --test tests/staffMvp.test.js
npm run test:postgres
```

The assembled test runs operational checks, then seven allocation/recovery
scenarios. Real database cases skip without explicit `TEST_DATABASE_URL` in the
focused command; skipped cases are not evidence. `test:postgres` enables all
PostgreSQL suites serially using the approved local `DATABASE_URL`.

The race verifier briefly holds a screen row lock only in its generated database,
launches both real HTTP mutations and checks PostgreSQL reports both waiting.
It then releases the lock and checks outcomes and stored rows. This proves actual
overlap, rather than merely assuming Promise.all requests reached the server at
the same time. It does not replace production locking or insert business data
through a second allocator. New screenings use the administrator API.

The customer competitor is the public guest checkout hold, not a fictional
anonymous pay-later reservation. Both channels share authorization/selection,
physical-gap checks, pricing and transactional allocation through existing services.
CEO seat 1 remains protected. Tests compare server-owned quotes, ticket IDs,
amounts, actor and exact deadlines; private retry credentials stay in memory.

## Repeatable browser recovery

Build both apps with `VITE_API_BASE_URL=/api` as in the operational guide, then
start from `backend`:

```bash
RIO_DATABASE_MODE=isolated-development RIO_STAFF_MVP_DROP_RESPONSE=1 npm run verify:staff-mvp
```

This flag is read only by the verification CLI. It has no effect on the real
application server, ordinary app configuration or deployment. Without it, the
gateway forwards responses normally. With it, only the first successful staff
reservation response is consumed after the real backend commits. The gateway
returns the beginning of that actual JSON body, deliberately incomplete, so the
UI cannot validate success. It invents no successful provider/API response.
Truncating the body also avoids a pre-header connection close being hidden by
browser transport retry. Other responses, including authentication failures,
are forwarded unchanged.

1. Use the generated Oulu cashier credentials privately. Filter the fixture date,
   choose the 100-seat screening, then seat 3 adult plus W1 child and an `.invalid`
   contact. Review EUR 18.00 and confirm once.
2. Confirm **Recover reservation** warns that places may already be reserved.
   Selection/edit controls must not offer a second independent booking. SQL in
   the exact generated database must show one reserved booking with two tickets.
3. For the session-loss variant, expire only that fixture user's session-store
   rows in the generated database. This is a deliberate test fault, not an app
   session policy change. Never expire retained/shared sessions. For example,
   after privately confirming the database and generated user ID:

   ```sql
   UPDATE staff_sessions SET expire=clock_timestamp()-interval '1 second'
   WHERE sess->'staff'->>'userId'='<fixture-user-id>';
   ```

4. Explicit retry must require sign-in. Sign in as the same cashier; keep the
   tab open and do not reload it. Recovery must remain pending. **Check session**
   must not submit the reservation. Explicit **Retry same reservation request**
   then returns the original booking, unchanged total and stored deadline.
5. Reopen booking details and select the same screening in the customer app.
   Check the same places are unavailable, then sign out.
6. Stop the verifier. Its ignored `requests.json` contains `{ requests, fault }`:
   paths/statuses and counters only. The successful retry is compared with the
   original request using an in-memory digest of exact body/private key; neither
   those values nor their digest are saved. Database, temporary media and private
   access file are removed by normal shutdown.

The successful recorded browser run had exactly three mutation responses:
truncated committed 201, expired-session 401, explicit recovered 201. There was
no reservation POST from sign-in or session checking. The gateway confirmed one
fault and one identical successful retry. SQL snapshots before/after matched.

## Validation boundaries and remaining work

Backend: all 285 tests passed with zero failures/skips, including real PostgreSQL
feature suites and the assembled checks. The focused test was also run separately.
All 17 selected staff reservation/session model tests passed. They use mocked transport and are
reported separately from real HTTP/browser evidence. Production app sources,
dependencies, styles and builds did not change; the current built apps from the
preceding verified milestone were used for the browser run.

All app mutations and injected faults targeted newly generated databases and
temporary gateways. Retained local, shared, CSC and production data were untouched.
Paid fixture records remain simulated; no payment provider was contacted.
No new migration, account policy or persistent browser recovery is introduced.

#98 still needs the remaining permission/input/scheduling-failure and booking-state
matrix, full keyboard/responsive/error/empty-state audit, fresh-context blocked-provider
manual poster/upload/reservation workflow and media replacement/recovery evidence.
Rahti/CI/cookies/ingress remain the teammate's #47/#67 work; #59 media acceptance
is not closed by this local milestone. Use `Refs #98`.
