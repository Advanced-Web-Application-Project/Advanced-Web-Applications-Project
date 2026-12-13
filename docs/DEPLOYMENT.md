# Rahti deployment direction and current status

## Live deployment — 13 December 2026

The application was deployed successfully to Rahti. Automated tests and rollback
exercises completed successfully. The customer frontend, staff frontend and
Express backend are live. Preserve approved addresses, project/namespace,
deployed image digests and rollback evidence in the operator record without
committing secret values.

Follow [the staff deployment contract and operator handoff](STAFF-DEPLOYMENT-HANDOFF.md)
for the source and runtime configuration retained in this repository.

## Confirmed decision

On 18 November 2026 the user confirmed Rahti as the application hosting target,
superseding the earlier Azure direction. This applies to the customer frontend,
separate staff frontend and Express backend. PostgreSQL remains at CSC, with version 18 as the current target. Verify the actual
shared server version before a separately reviewed major-version upgrade.
Customer and staff websites require separate deployments and addresses; they may
share the backend and authoritative database.

The approved project/namespace, live customer/staff/API addresses and release
arrangements should be recorded through normal operator handoff procedures.
Successful application deployment does not by itself prove CSC database migration
adoption or external provider delivery.

## Ownership and task boundaries

| Level               | Issue        | Responsibility and completion boundary                                                                                               |
| ------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Product requirement | #14 — RIO-22 | Separate working customer/staff sites, required authorization and consistent booking data.                                           |
| Subtask             | #45          | Coordinates Rahti runtimes and CI/CD; deployment and rollback evidence is now complete.                                          |
| Actionable          | #47          | Build/lint/test automation and reviewed releases are complete; ongoing automation maintenance can continue.                      |
| Actionable          | #67          | Images, manifests, routes, runtime variables, connectivity, smoke tests and rollback evidence are complete.                      |

PR #81 is merged partial progress for #47/#67: Node.js 22/backend `server.js`,
image reference changes and OpenShift build examples. Its title, “Deployment
complete”, does not establish that either task's full acceptance criteria passed.
The source branch was renamed to `chore/47-deployment-workflows` without changing
its commit; follow-up implementation must start from current `main`.

Backend safeguards (#82/PR #83) and read-only selection validation (#27/PR #84)
are integrated. Their local PostgreSQL/HTTP evidence is not deployed Rahti
verification. The [staff session shell](STAFF-APP.md) now exists under #58/#97;
operational features and hosted staff delivery remain work under #15 and #67.

## Runtime and data contract

| Application / setting        | Meaning and current implementation                                                                                                                                                                                                       |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend `DATABASE_URL`       | Required PostgreSQL connection URL including database name. Obtain credentials from approved secret storage; never place them in frontend configuration or commit them.                                                                  |
| Backend `FRONTEND_URL` | Required exact customer origin. `STAFF_FRONTEND_URL` adds a distinct exact staff origin; no wildcard or comma-separated list. See [staff authentication](API-STAFF-AUTH.md). |
| Backend `PORT`               | Defaults to 3000; must match the deployed listener/service mapping.                                                                                                                                                                      |
| Backend timezone             | The current timestamp-without-time-zone schema relies on Helsinki local time; preserve `TZ=Europe/Helsinki` until a separately reviewed timestamp migration.                                                                             |
| Frontend `VITE_API_BASE_URL` | Public build-time configuration consumed by the API client; never a secret. Use the actual HTTPS backend origin with `/api`, or `/api` only when a verified production proxy handles it.                                                 |
| Frontend development proxy   | `frontend/vite.config.js` proxies `/api` to local port 3000 during development. It is absent from the production nginx image. Changing environment variables after building static assets does not rebuild their embedded configuration. |
| Current backend/startup      | `backend/Dockerfile` uses Node.js 22 and runs `node server.js`, listening on 3000 by default. Startup validates the configuration and connectivity.                                                                                      |
| Current frontend/runtime     | `frontend/Dockerfile` builds the Vite app, then serves `dist` through unprivileged nginx on 8080. The staff nginx image supplies `/api` proxying; customer production proxy configuration remains separate.                                                         |
| Database setup commands      | `db:migrate:dev`, browsing/inventory seeds and PostgreSQL tests require an isolated loopback development target. They are not shared/production deployment commands.                                                                     |

Existing `DB_HOST`, `DB_USER`, `DB_NAME`, `DB_PASSWORD` and historical `CLIENT_URL`
do not replace the current backend's `DATABASE_URL`/`FRONTEND_URL` contract.
A runtime configuration change must follow the application, not the obsolete
variable names in a manifest. API origins and CORS must agree end to end.

## Existing artifact classification

Files are retained. The table distinguishes current source updates from runtime
work still tracked in #47/#67; no entry claims that a configuration was deployed.

| Artifact                                                                     | Disposition / known gap                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/Dockerfile`                                                         | Retain and verify on Rahti. Entry point and Node version were corrected by #81. Check the image's build context, permissions and secret exclusion.                                                                                                                                                                                                   |
| `frontend/Dockerfile`                                                        | Retain and revise production API build configuration/routing; verify serving on 8080.                                                                                                                                                                                                                                                                |
| `k8s/backend_deployment.yaml`                                                | Revised for required `rio-runtime` ConfigMap and `rio-backend-runtime` Secret keys, explicit TZ/PORT, backend:latest and a paused image trigger. Operator setup and reviewed digest promotion remain required.                                                                                                                                                                                    |
| `k8s/frontend_deployment.yaml`                                               | Retain/revise: prove the image contains the intended API origin and works with its actual service/route.                                                                                                                                                                                                                                             |
| `k8s/backend_service.yaml`, `frontend_service.yaml`                          | Retain and verify selectors, listener/target ports and routes against the running images. Source presence alone proves no connectivity.                                                                                                                                                                                                              |
| `k8s/backend_route.yaml`, `frontend_route.yaml`                              | Retain and verify the actual HTTPS hostnames/TLS and service-port mappings; record resulting addresses.                                                                                                                                                                                                                                              |
| `k8s/buildconfig-docker-build-example.yaml`                                  | Revised to canonical organization main and top-level contextDir, per-build webhook Secret references and matching staff/backend output tags. Build success is not promotion; follow the explicit digest release procedure.                                                                                                                                         |
| `k8s/configmap.yaml`                                                         | `DB_*` keys supply the PostgreSQL 18 image mappings, but do not configure the current Express runtime. Reconcile consumers with the intended database; do not blindly reuse these keys for Express.                                                                                                                                                  |
| `k8s/postgres_deployment.yaml`, `postgres_service.yaml`, `postgres_pvc.yaml` | Updated PostgreSQL 18 examples (`postgres:18-alpine`, official `POSTGRES_*` names, versioned PGDATA and distinct `postgres18-data` PVC), still unverified on Rahti. Confirm endpoint, image/UID policy, persistence, backups and tested upgrade/restore before application. Preserve existing PostgreSQL data/PVCs; this is not an in-place upgrade. |
| `k8s/secret.yaml`, local `.env` and real build configuration                 | Local/ignored secret-bearing configuration is not committed evidence. Review references without printing values. Verify Docker build contexts exclude local secrets; `.gitignore` alone does not define a Docker build context.                                                                                                                      |
| CI and staff app                                                             | No tracked `.github` workflow directory is present. The independent `admin-frontend/` now has local checks/build, Dockerfile and nginx SPA fallback on 8080. Docker execution is unverified; #47 owns automation and #67 owns actual image/route/cookie/runtime verification.                                                                                                                                                       |

Do not use a blanket `oc apply -f k8s/`: these files mix unverified database and
application examples, old variable names and build placeholders.

## Staff session configuration and remaining live checks

The local #35 backend adds real PostgreSQL sessions and protected booking reads.
Rahti must supply a distinct HTTPS `STAFF_FRONTEND_URL` and a private
`STAFF_SESSION_SECRET` through secret configuration, review/apply current schema through 0012 via an
explicit reviewed target (including [0011 history safety](PRICE-ADMINISTRATION.md)), and verify the actual ingress topology before setting
`STAFF_TRUST_PROXY_CIDRS`. Legacy `STAFF_TRUST_PROXY_HOPS=1` covers only a verified single hop. The current backend manifest requires external keys for these values and verified
proxy CIDRs. Missing keys prevent startup; follow the new handoff instead of applying placeholders. Do not invent a staff address.
Verify Secure/HttpOnly/host-only cookies, actual browser cookie acceptance across
staff/API addresses, CSRF/CORS and session recovery/logout on the real deployment.
SameSite=None does not override browser third-party-cookie policies; the actual
address/proxy arrangement needs #67 verification. Preserve shared database data.
[Local HTTP/proxy tests](API-STAFF-AUTH.md) are not evidence of live Rahti behavior.

## Verification to attach before deployment tasks are Done

1. **Local source/build checks.** From `frontend/`, run `npm ci`, `npm run lint`,
   `npm test` and `npm run build`. From `backend/`, run `npm ci` and
   `npm run test:postgres` against the explicitly isolated development database.
   Backend has no configured lint script; do not claim it ran. CI must provide
   equivalent isolated data and preserve shared databases. Do not run build/test
   commands containing credentials in public logs.
2. **Rahti runtime inspection.** Record the approved project/namespace, immutable
   image references, rollout result and actual site/API addresses. Use the
   existing authorized console/CLI session; access is not expanded by these docs.
   Useful read-only commands, after replacing the project placeholder:

   ```bash
   oc -n <approved-project> get deployments,pods,services,routes
   oc -n <approved-project> rollout status deployment/backend
   oc -n <approved-project> rollout history deployment/backend
   ```

   Inspect relevant logs privately and record only redacted evidence. See CSC's
   [Rahti CLI guide](https://docs.csc.fi/cloud/rahti/get-started/cli/) and
   [Rahti usage guide](https://docs.csc.fi/cloud/rahti/usage/) for platform tools,
   images, networking and storage. No CLI command was executed against Rahti
   during this source audit.

3. **Real browser/API/database example.** On the actual customer HTTPS address,
   choose city → screen → movie/showtime. Verify matching screening/place IDs,
   configured API origin/CORS and database data. Exercise availability and
   `POST /api/seats/validate` with accepted and rejected selections. Use approved
   synthetic test data to verify hold → competing conflict → owned release and
   retained history when the affected checkout UI/API exists. Local examples in
   `database/verification/` are references, not live evidence. No payment/secure
   ticket claim is allowed from an unpaid hold.
4. **Separate staff site.** Deploy the independent staff artifact, record its distinct address, staff
   sign-in, role/city restrictions, CORS and shared occupancy behavior. Until then
   explicitly report this required criterion incomplete.
5. **Release and rollback.** Document who approves/releases which verified image,
   the trigger, exact promotion/rollback procedure and the observed result.
   Demonstrate application-image rollback without resetting database data. Review
   database schema compatibility separately; the development migration runner
   supplies no production downgrade/reset path.

Store dates, commit/image IDs, nonsecret addresses, selected IDs, expected/actual
results and remaining gaps. Never attach tokens, database URLs with credentials,
raw customer records or secret values.

## Deployment verification — 13 December 2026

Verified: successful Rahti deployment of the customer frontend, staff frontend
and Express backend; passing tests; and successful rollback exercises.

Still separately reviewable: exact project/namespace and live addresses, deployed
image digests, CSC database migration/adoption, PostgreSQL major version and
external provider delivery. These items require operator evidence but do not
invalidate the completed application rollout.

## PostgreSQL 18 source alignment — 19 November 2026

Current native commands and Kubernetes database examples target
PostgreSQL 18. The retained local PG18 cluster was restarted and its Express cities
request verified. See [database setup and upgrade boundaries](../database/README.md).
Container/Rahti execution and the actual shared PostgreSQL version are not proven
by this source update; #67 still owns that verification. Historical evidence keeps
its recorded server version.
