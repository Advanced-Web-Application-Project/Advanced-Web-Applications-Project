# Staff deployment contract and operator handoff — #67 / #47

## Current release entry point —11 December2026

Follow [the current deployment runbook](DEPLOYMENT.md) for all three sites, the
customer image correction, current schema/runtime requirements and selected-file
release commands. This handoff retains the detailed staff proxy and rollback
contract. Its29 November test results below are historical, not live proof.
Both customer and staff nginx now proxy /api to the shared backend; verify trust
for both paths. Customer builds/promotion are no longer a separate uncorrected
image-reference issue, but hosted verification remains open.

## Scope and release boundary

This corrective milestone prepares source/manifests after PRs #108–#110. It does
not apply anything to Rahti, create credentials, rotate existing secrets, migrate
CSC PostgreSQL, configure GitHub webhooks or claim a working hosted site. #67 and
#47 remain open for their actual runtime/release acceptance. Use Refs #67, #47.

The staff application keeps its independent website/build and `/api` production
proxy to the shared Express backend. Backend owns staff roles, city scope, CSRF,
quotes and allocation; customer workflows and retained data keep those contracts.

BuildConfigs now use the canonical organization repository, reviewed `main`, and
correct top-level `source.contextDir` values. Each build has a distinct externally
managed webhook Secret reference. Existing committed webhook values are removed
from current source, not from Git history; replace any live value previously
copied from Git. Do not print old or replacement values in evidence/logs.

Staff build output and Deployment use `adminfrontend:latest`; backend uses
`backend:latest`. The supplied registry namespace is still `awap-rio`, inherited
from the existing manifests; the operator must verify it before use. Both
Deployments carry **paused** image-change triggers. A build or webhook alone
cannot update an existing running Deployment through those triggers. An initial
`oc apply` can still create pods using the image in the manifest; verify/pin the
image before applying a Deployment. No full CI/check gate is implemented here.
Promote the tested image explicitly; enable automatic promotion only as separate
release-policy work after #47 gates are implemented. The customer Deployment now uses frontend:latest from its matching ImageStream,
with the same paused/manual promotion policy; see the current runbook.

The base backend manifest only wires staff/session/database settings. It does
not yet wire customer secret, mail or payment variables. A full product release
requires a private reviewed manifest with the settings listed in DEPLOYMENT;
copying the old staff-only manifest is not a complete customer release.

## Required Rahti objects — provision privately before rollout

Existing operator: confirm the project with `oc project` and record the namespace,
actual customer/staff origins, API path, selected image digests and intended CSC
database. Commands below are a handoff, not commands executed by this milestone.
Do not apply the whole `k8s/` directory; database examples are not CSC adoption.

| Object                                | Required keys                                                   | Meaning                                                                                                                                                                                                             |
| ------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Secret `rio-backend-runtime`          | `DATABASE_URL`, `STAFF_SESSION_SECRET`                          | Existing intended PostgreSQL connection; stable private random 32-byte canonical base64url session signing value. Reuse the existing valid signing value during configuration migration; do not silently rotate it. |
| ConfigMap `rio-runtime`               | `FRONTEND_URL`, `STAFF_FRONTEND_URL`, `STAFF_TRUST_PROXY_CIDRS` | Exact distinct HTTPS customer/staff origins; verified proxy IPs/CIDRs. No placeholders or wildcard origins.                                                                                                         |
| Secret `frontend-build-webhook`       | `WebHookSecretKey`                                              | Customer build webhook credential.                                                                                                                                                                                  |
| Secret `backend-build-webhook`        | `WebHookSecretKey`                                              | Backend build webhook credential.                                                                                                                                                                                   |
| Secret `admin-frontend-build-webhook` | `WebHookSecretKey`                                              | Staff build webhook credential.                                                                                                                                                                                     |

The backend Deployment references all required keys with no optional fallback.
Missing objects/keys prevent container startup; invalid values fail application
startup. It sets `NODE_ENV=production`, `PORT=3000`, `TZ=Europe/Helsinki`.
`app-config`/`postgres-secret` references are no longer used by this Deployment;
**do not delete those objects**, since other consumers may still need them.
No default account, credentials, origin or trusted ingress range is introduced.

Create/update objects through approved secret management or the authenticated
console. If using private files with `oc create ... --from-file`, filenames must
match the required keys; protect files and do not put values in command arguments,
terminal output, Git, URLs, screenshots or chat. Webhook endpoint setup must use
the new external secret for each BuildConfig; old endpoint credentials do not
change merely because the manifest changed. Backend images exclude `.env*`, local
state, dependencies and test artifacts through `.dockerignore`.

The full current runtime needs the complete ordered schema through 0028. Optional
0025 is loopback-only rehearsal data, not a hosted seed. Review the actual ledger and
[price-history safety](PRICE-ADMINISTRATION.md) before any separately authorized
shared migration; the local migration CLI intentionally refuses CSC targets.
Provision or verify staff through the approved operator process. Do not reset data
or assume a teammate/deployed database has the same accounts as local fixtures.

Schema 0028 adds the [five-film showcase](MOVIE-SHOWCASE.md). Automatic trailer
lookup optionally uses a backend-only `TMDB_API_READ_ACCESS_TOKEN` Secret and
backend TMDB egress; the customer browser embeds the supported YouTube player.
Missing provider access leaves poster/showtime fallback. Review shared migration,
matching images, release baseline and hosted playback separately. Local evidence
does not authorize any of these changes.

## Verify the network path before supplying proxy trust

Expected staff path: browser HTTPS → OpenShift edge router → staff nginx HTTP
8080 → backend HTTP 3000. The Route redirects HTTP to HTTPS. nginx preserves `/api`
and cookies, overwrites forwarded scheme with `https` and forwarded host with its
own host, and appends its immediate peer to `X-Forwarded-For`.

`STAFF_TRUST_PROXY_CIDRS` is a comma-separated list of **only actual trusted nginx
and router addresses/ranges visible to Express**. Do not copy test ranges. Verify
routing, router header sanitization and source access controls first. Pod IPs can
change; use appropriately controlled stable ranges or specific addresses with a
maintained update process. A subnet shared with arbitrary untrusted workloads is
not a safe trust boundary; enforce approved network restrictions before trusting
it. Include any alternate direct API route when reviewing the path.

Express starts at the socket peer and walks forwarding addresses right-to-left,
stopping at the first untrusted address. With the verified nginx/router peers
trusted, different real clients retain different IP-based attempt buckets; a
client-prepended fake address remains beyond that boundary and is ignored. An
untrusted direct peer cannot make itself HTTPS by sending forwarded headers.
Origin checks, session validation and CSRF remain required independently.

CIDR mode rejects empty lists, aliases, `/0`, malformed entries and lists longer
than 32 entries. Leave legacy `STAFF_TRUST_PROXY_HOPS` unset or zero in this mode;
setting both modes fails startup. Existing local default zero and explicitly
configured legacy single-hop mode remain compatible, but one-hop mode does not
represent the new two-proxy staff path. CIDRs alone do not prove the real network
is restricted or the router sanitized its inputs. Verify those on Rahti.

## Apply/build/promote — operator sequence

1. Run local checks and review this PR. Record the reviewed source SHA. Build from
   that source and confirm the OpenShift Build's resolved Git commit matches it;
   a moving `main` or a webhook success does not prove which code was built.
2. Record existing Deployment image digests, configuration and rollback artifacts
   privately. Verify the required objects and actual network path above.
3. Apply only selected ImageStreams/BuildConfigs and Service/Route files. These
   commands can start builds; use the approved namespace. Confirm successful
   builds and select the tested digests. The backend and staff ImageStreams are supplied in
   `k8s/backend_imagestream.yaml` and `k8s/admin_frontend_imagestream.yaml`;
   review existing streams before applying them.
4. Render or edit each Deployment into a private release file using its reviewed
   **digest** rather than the moving tag. For a full product release, add the
   customer/mail/payment env references from DEPLOYMENT to the private backend
   release file before validation. Keep its image trigger paused, validate
   with server dry-run and review the diff before applying. For example, after
   setting `reviewed_backend_image` and `reviewed_staff_image` to the verified
   registry digest references (they are not credentials):

   ```bash
   oc set image --local -f k8s/backend_deployment.yaml backend="$reviewed_backend_image" -o yaml > /private/tmp/rio-backend-release.yaml
   oc set image --local -f k8s/admin_frontend_deployment.yaml admin-frontend="$reviewed_staff_image" -o yaml > /private/tmp/rio-staff-release.yaml
   oc apply --dry-run=server -f /private/tmp/rio-backend-release.yaml
   oc apply --dry-run=server -f /private/tmp/rio-staff-release.yaml
   oc diff -f /private/tmp/rio-backend-release.yaml
   oc diff -f /private/tmp/rio-staff-release.yaml
   # After operator review/approval:
   oc apply -f /private/tmp/rio-backend-release.yaml
   oc apply -f /private/tmp/rio-staff-release.yaml
   oc rollout status deployment/backend
   oc rollout status deployment/admin-frontend
   ```

   Do not accidentally unpause a trigger with another console/pipeline action.
   `imagePullPolicy: Always` alone does not deploy new code to existing pods.

5. Verify actual HTTPS staff login, refresh/session recovery, administrator pricing,
   cashier city restrictions, expiry/logout/CSRF rejection and customer browsing/
   quote/hold behavior against approved synthetic data. Use at least two distinct
   client addresses to confirm attempt throttling is not router-wide. Check direct
   HTTP redirect and forwarded-header rejection on every exposed backend path.
   Record safe results and image IDs, not contacts, cookies or session/CSRF tokens.
6. Rebuild once without promoting and confirm the running digests stay unchanged.
   Promote a newly reviewed/tested digest explicitly and verify the workload
   changes. This proves the intended manual release boundary.
7. Roll back **both application images and any changed runtime configuration** to
   the saved reviewed release as needed. `oc rollout undo` alone does not restore
   independently modified ConfigMaps/Secrets. Preserve current database rows and
   confirm schema compatibility; no database downgrade/reset is provided. Record
   the observed rollback result and follow the approved signing-secret policy.

OpenShift may add annotations/defaults; reconcile this handoff against live
objects with server validation. Local YAML parsing is not admission validation.

## Local checks and evidence boundaries

From repository root:

```bash
python3 -m pip install -r k8s/requirements-test.txt
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s k8s/tests -v
cd backend
node --test tests/proxyTrust.test.js
npm run test:postgres
cd ../admin-frontend
npm run build
```

YAML checks parse and cross-check source contexts, image tags, paused triggers,
external values, selectors, target ports, proxy paths and build-context exclusions.
HTTP proxy tests use real local sockets with a database double and controlled
forwarded headers. PostgreSQL suites use disposable fixtures and the real staff
session/cookie workflow with CIDR trust. These are not actual OpenShift ingress,
nginx execution, container image builds, CSC connectivity or deployed behavior.
Those checks require the operator environment and remain incomplete until saved
live evidence exists. Native `oc`, nginx and Docker are unavailable in the agent's
local environment; no install or Rahti login is performed by this milestone.

Sources: [Express proxy trust](https://expressjs.com/en/guide/behind-proxies/),
[OpenShift image triggers](https://docs.redhat.com/en/documentation/openshift_container_platform/4.18/html/images/triggering-updates-on-imagestream-changes),
[OpenShift webhook Secret references](https://docs.redhat.com/en/documentation/red_hat_openshift_service_on_aws/4/html/builds_using_buildconfig/triggering-builds-build-hooks).

## Verification recorded — 29 November 2026

- Four Python/YAML cross-file contract checks passed.
- Full backend suite: 180 tests passed, zero failures/skips, on a separate
  disposable PostgreSQL 18 cluster. After extending the session scenario, a final
  16-test auth/proxy run passed, including real PostgreSQL HTTPS login for two
  client addresses, independent durable IP attempt counters, session recovery,
  CSRF-protected logout and rejection of the old session.
- Focused local HTTP checks passed for trusted multi-hop chains, forged prepended
  addresses, untrusted socket peers, wrong origins and rejected forwarded HTTPS.
  Database access is doubled in those transport-only checks; the separate session
  workflow above uses real disposable PostgreSQL.
- Staff production build and changed JavaScript/YAML formatting checks passed;
  `git diff --check` passed. No application UI was changed.
- The first broad run against the existing local server timed out during disposable
  database creation. It was stopped; its leftover availability fixture was removed
  without force-disconnecting other users. The rerun used a separate temporary
  cluster with synchronous I/O; no retained server settings were changed. The
  temporary cluster was stopped and removed after verification. Retained application
  data was not migrated or reset; a read-only inspection saw schema through 0012.
- No nginx execution, container build, OpenShift server validation, Rahti change,
  live webhook, CSC migration or deployed smoke/rollback evidence is claimed.
  Those operator acceptance items remain open under #67/#47.
