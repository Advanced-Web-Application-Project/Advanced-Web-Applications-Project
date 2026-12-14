# Deploying RIO on Rahti

Current source contract: 13 December 2026. This is the release runbook for the
customer site, staff site and shared Express API. PostgreSQL remains the selected
CSC database; do not replace it with the example Kubernetes PostgreSQL resources.
Local checks and public HTTP observations do not establish a successful release.

## Architecture and documents

Browser HTTPS -> customer or staff Route -> its nginx:8080 -> `/api/` ->
backend Service:3000 -> Express -> intended PostgreSQL and persistent media.
Both frontend images default to `/api`, preserve that prefix and proxy it to
`http://backend:3000`. Deep page links fall back to index.html; missing assets and
bare `/api` do not. Customer index.html is served with no-store. Images contain
static builds, not Vite development servers. Runtime env changes cannot rebuild
an embedded VITE_API_BASE_URL.

Read [staff/runtime/proxy configuration](STAFF-DEPLOYMENT-HANDOFF.md),
[staff session requirements](API-STAFF-AUTH.md),
[account provisioning boundaries](STAFF-PROVISIONING.md),
[customer auth and email](API-CUSTOMER-AUTH.md),
[payment requirements](GUEST-PAYMENTS.md), and
[media persistence/restore](FILM-RAHTI-HANDOFF.md).
#47 covers CI/release automation; #67 covers running images/routes/configuration;
#59/#98 retain their media/hosted acceptance. A merged PR or closed task is not
proof of live cookie, database, provider or rollback behavior.

## CI and release preparation

[CI checks and release gates](RELEASE-GATES.md) describes the PR/main checks,
disposable PostgreSQL 18 job, read-only selected-patch preparation and reviewed
build/promotion/rollback procedure. This source milestone does not configure
GitHub branch protection, credentials, webhooks or automatic live deployment.
[Protected automatic releases](AUTOMATIC-RELEASE.md) describes the additional
opt-in workflow and separately reviewed activation/credential lifecycle.

## Source image and build contract

| App      | BuildConfig / source directory        | ImageStreamTag       | Deployment/container            |
| -------- | ------------------------------------- | -------------------- | ------------------------------- |
| Customer | frontend-build / frontend             | frontend:latest      | frontend / frontend             |
| Staff    | admin-frontend-build / admin-frontend | adminfrontend:latest | admin-frontend / admin-frontend |
| API      | backend-build / backend               | backend:latest       | backend / backend               |

All three Deployments reference the internal Rahti registry in the example
namespace awap-rio, with paused image-change triggers. The old customer image
ens10/frontend:v1 is replaced. Confirm the actual project and registry references
before applying. Building a new tag does not automatically promote it. Promote a
reviewed immutable digest; keep triggers paused until a separately agreed CI gate
and automatic-promotion policy exist. `imagePullPolicy: Always` is not a rollout.

BuildConfigs use the canonical organization repository and main, and externally
managed per-build webhook Secrets. A GitHub merge triggers a build only if the
actual GitHub webhook and BuildConfig have been configured correctly. ConfigChange
triggers can also start builds when a BuildConfig is applied. Inspect the resolved
commit and successful output digest, not only the tag or build timestamp.

## Before any release

1. Confirm the intended project, public origins, current images, database identity,
   migration ledger, rollback images/configuration and approved release window.
   The known customer URL is https://frontend-route-awap-rio.2.rahtiapp.fi; this
   observation does not establish a staff URL or the correct database endpoint.
2. Compare the intended source SHA with the deployed API/schema. The complete
   current product runtime needs the ordered migration chain through 0031. Do not
   stop at 0012/0017/0023 references in historical feature evidence. Migration 0025,
   when present, is optional loopback-only rehearsal data, not a hosted programme.
   Preserve immutable checksums and the documented alternate film-history
   reconciliation. Do not run individual old SQL files or re-baseline history.
   Schema0027 adds retained programme lifecycle/audit and shared booking guards;
   see [lifecycle release requirements](PROGRAMME-LIFECYCLE.md). Use matching
   backend/staff/customer builds only after separately reviewed schema adoption.
   Schema 0026 adds staff-account audit; see [cashier management](STAFF-ACCOUNTS.md).
   Schema 0028 adds the five-film showcase, atomic selection audit and optional
   trailer-reference cache; see [showcase release requirements](MOVIE-SHOWCASE.md).
   Schema 0029 adds durable local TMDB import runs/checkpoints. The runner remains
   loopback-only and explicitly invoked; this does not add a hosted importer/job.
   Schema 0030 adds local daily/global discovery checkpoints; see
   [discovery runs](TMDB-DISCOVERY-RUNS.md). It adds no hosted import job.
   Schema0031 adds local staff scan request/audit receipts. Scan execution stays
   default-off and loopback-only; do not enable RIO_ENABLE_STAFF_DISCOVERY on Rahti.
   See [local scan boundaries](STAFF-RELEASE-SCANS.md).
   Source merge applies none of these migrations. The protected automatic-release
   schema/runtime baseline requires a separate reviewed update; do not bypass its current gate.
   Release preparation and verification explicitly require revision 0031; follow
   [the existing-baseline upgrade procedure](AUTOMATIC-RELEASE.md#upgrade-an-existing-release-baseline-for-the-showcase)
   after independently verifying the actual schema/runtime. Generating a policy
   with `schemaRevision=0031` does not apply a migration or prove those checks.
   Number 0025 stays absent from the canonical product chain. A ledger containing
   optional local 0025 needs reviewed reconciliation, never an edited baseline.
3. Shared migration/account bootstrap are explicit release gates: the supplied
   db:migrate:dev, staff:manage, seed/test and cache-maintenance writers deliberately
   refuse shared targets. No production migration/bootstrap tool is supplied.
   Back up and validate a reviewed operator procedure before upgrading shared data;
   never weaken the loopback guard or copy local users/credentials into production.
   The backend image build context does not include database/migrations.
   Once bootstrap, schema and runtime are verified, administrators can manage
   cashiers through the actor-authorized staff UI/API. This source change neither
   upgrades the shared schema nor creates deployed accounts.
4. Review the backend runtime settings below, backend reachability and proxy trust
   for BOTH nginx sites. Customer and staff origins must differ; client requests
   must reach their matching same-origin /api proxy. Preserve the existing valid
   signing secrets; accidental rotation signs sessions out.
5. Run relevant source checks and image tests. No Docker/nginx/oc executable was
   available during this correction, so container and cluster behavior still need
   operator verification. Do not claim YAML contract tests validate live admission.

## Backend runtime configuration

The supplied backend manifest references Secret rio-backend-runtime for
DATABASE_URL and STAFF_SESSION_SECRET, ConfigMap rio-runtime for FRONTEND_URL,
STAFF_FRONTEND_URL and STAFF_TRUST_PROXY_CIDRS. It sets NODE_ENV=production,
PORT=3000, TZ=Europe/Helsinki and MEDIA_STORAGE_DIR=/var/lib/rio-media. Its rio-media
PVC must be Bound and writable. Recreate with one replica means an API outage
while replacing the Pod; preserve the PVC and coordinate the release window.

That base manifest is NOT complete configuration for every current product flow.
In a private reviewed backend release manifest, explicitly wire these additional
variables from approved ConfigMaps/Secrets as appropriate:

| Feature                         | Required configuration / boundary                                                                                                                                                                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Customer sessions               | CUSTOMER_SESSION_SECRET, distinct from staff; exact FRONTEND_URL. Without it account APIs are disabled.                                                                                                                                                 |
| Proxy trust                     | Verified STAFF_TRUST_PROXY_CIDRS covers actual trusted frontend nginx/router peers; customer trust inherits it unless explicitly configured. Both session types must agree on the same boundary. Never guess broad ranges or use /0.                    |
| Registration/reset/receipt mail | CUSTOMER_SMTP_HOST, CUSTOMER_SMTP_PORT, CUSTOMER_SMTP_SECURE, CUSTOMER_MAIL_FROM; CUSTOMER_SMTP_USER and CUSTOMER_SMTP_PASSWORD together when authentication is required. Backend requires TLS for production mail. Confirm sender/delivery separately. |
| Sandbox payments                | STRIPE_PAYMENTS_ENABLED, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET and the documented provider webhook. Existing integration is sandbox-only; do not substitute live-mode keys.                                                                          |
| Posters                         | Bound persistent rio-media volume and valid retained references/files. Restart survival and backup/restore need actual hosted evidence.                                                                                                                 |
| Showcase trailers               | Optional backend Secret `TMDB_API_READ_ACCESS_TOKEN`, schema 0028, backend HTTPS egress to TMDB and browser access to the supported YouTube SDK/embed/media hosts. Never put the token in Vite/build arguments. Without a token or playable reference, retained posters/showtimes remain available. |

Keep credentials in Secrets, never VITE variables, Git, screenshots, command-line
arguments or shared logs. Apply only the selected app objects. Do not use
`oc apply -f k8s/`: the directory mixes app resources and unverified database examples.

Showcase rollout additionally needs actual playback at the customer HTTPS origin,
including muted autoplay, pause/unmute, narrow-screen controls, browser autoplay
restrictions, allowed referrer and any CSP. Local native YouTube verification is
not hosted acceptance. This source milestone changes no runtime Secret, shared
schema, release baseline or deployment.

## Deploy the corrected customer frontend

First review and merge the source fix on main. Run the commands from the repository root. These commands are for an authenticated
operator, NOT actions executed by this source correction. Confirm the project
before proceeding; awap-rio comes from the existing manifests and public hostname.
Stop if the shared backend/schema or runtime prerequisites above are unmet.

```bash
git fetch origin
git switch main
git merge --ff-only origin/main
test -z "$(git status --porcelain)"
RIO_RELEASE_SHA=$(git rev-parse origin/main)
oc project awap-rio
oc get deployment frontend -o wide
oc get pods -l app=frontend -o wide
oc get builds -l buildconfig=frontend-build
oc get routes frontend-route
RIO_RELEASE_DIR=$(mktemp -d "${TMPDIR:-/tmp}/rio-release.XXXXXX")
chmod 700 "$RIO_RELEASE_DIR"
oc get deployment frontend -o yaml > "$RIO_RELEASE_DIR/frontend-before.yaml"
python3 -c 'import yaml; from pathlib import Path; objects=yaml.safe_load_all(Path("k8s/buildconfig-docker-build-example.yaml").read_text()); print(yaml.safe_dump(next(x for x in objects if x["metadata"]["name"]=="frontend-build")))' > "$RIO_RELEASE_DIR/frontend-build.yaml"
oc apply --dry-run=server -f k8s/frontend_imagestream.yaml -f "$RIO_RELEASE_DIR/frontend-build.yaml" -f k8s/frontend_service.yaml -f k8s/frontend_route.yaml
oc diff -f k8s/frontend_imagestream.yaml -f "$RIO_RELEASE_DIR/frontend-build.yaml" -f k8s/frontend_service.yaml -f k8s/frontend_route.yaml
```

Review the diff, current running image digest and privately saved rollback data.
`oc diff` exits 1 when there are differences; this is not an apply failure. Install
PyYAML with the repository's k8s/requirements-test.txt if needed. These commands
select ONLY the customer BuildConfig; backend/staff builds are not reconfigured.
Use manifests from the reviewed checkout; confirm its HEAD contains this correction
and is the intended release source, rather than building a different main revision.
After operator review:

```bash
oc apply -f k8s/frontend_imagestream.yaml -f "$RIO_RELEASE_DIR/frontend-build.yaml" -f k8s/frontend_service.yaml -f k8s/frontend_route.yaml
RIO_FRONTEND_BUILD=$(oc start-build frontend-build --commit="$RIO_RELEASE_SHA" -o name)
oc logs -f "$RIO_FRONTEND_BUILD"
oc get "$RIO_FRONTEND_BUILD" -o jsonpath='{.status.phase}{"\n"}{.spec.revision.git.commit}{"\n"}{.status.output.to.imageDigest}{"\n"}'
```

Require Complete, the exact RIO_RELEASE_SHA, and a nonempty sha256 digest. If any
mismatch occurs, stop. Record the previous RUNNING immutable image digest for
rollback; an old moving tag is insufficient. Then select the built digest:

```bash
RIO_FRONTEND_DIGEST=$(oc get "$RIO_FRONTEND_BUILD" -o jsonpath='{.status.output.to.imageDigest}')
RIO_FRONTEND_IMAGE="image-registry.openshift-image-registry.svc:5000/awap-rio/frontend@$RIO_FRONTEND_DIGEST"
oc set image --local -f k8s/frontend_deployment.yaml frontend="$RIO_FRONTEND_IMAGE" -o yaml > "$RIO_RELEASE_DIR/frontend-release.yaml"
oc apply --dry-run=server -f "$RIO_RELEASE_DIR/frontend-release.yaml"
oc diff -f "$RIO_RELEASE_DIR/frontend-release.yaml"
```

Review the rendered digest/namespace, paused trigger, and live Deployment diff.
Reconcile existing labels/configuration rather than overwrite unrelated settings.
After review:

```bash
oc apply -f "$RIO_RELEASE_DIR/frontend-release.yaml"
oc rollout status deployment/frontend --timeout=180s
oc get pods -l app=frontend -o jsonpath='{range .items[*]}{.metadata.name}{" "}{.status.containerStatuses[*].imageID}{"\n"}{end}'
curl --fail --silent --show-error -H 'Cache-Control: no-cache' https://frontend-route-awap-rio.2.rahtiapp.fi/
curl --fail --silent --show-error https://frontend-route-awap-rio.2.rahtiapp.fi/api/cities
```

Confirm the Pod digest matches the reviewed image and served HTML references the
new built assets. In a fresh browser verify catalogue, film deep-link refresh,
seat/checkout navigation, account/session and same-origin API/media requests.
Unknown `/assets/` files must return 404; /api/cities must JSON, never index.html. Use
approved synthetic data for writes; no actual payment or provider email is proved
by HTML/API smoke checks.

For an existing older backend, release the compatible reviewed backend/schema
and customer runtime settings FIRST, using the staff/runtime handoff's digest
promotion and rollback process; then release customer and staff sites. Do not
upgrade a shared database as an incidental frontend deployment step.

## Rollback and current observed gaps

Save the actual previous image digest before deployment. Roll back by rendering
that reviewed digest into the Deployment and inspecting/applying the diff. If
runtime configuration changed, restore its corresponding reviewed revision too;
`oc rollout undo` does not restore independently changed ConfigMaps/Secrets.
Database changes have their own compatibility/restore plan; never reset data or
claim an application image rollback downgrades schema. Preserve media PVCs.

Public HTTP observation on 11 December 2026: the customer site served
index-BNSCgDrL.js; its HTML reported Last-Modified 26 November. This header is not
an image-build/commit identity. Its /api/cities returned Oulu and Turku, differing
from the intended Oulu/Tampere programme. No database rename/update is authorized
by that discrepancy; confirm which backend/database is actually routed first.
No authenticated Rahti deployment/build/configuration inspection or change was
performed. A public response cannot prove the live Deployment matches Git.

Official references: [CSC image builds](https://docs.csc.fi/cloud/rahti/usage/images/creating/),
[registry](https://docs.csc.fi/cloud/rahti/usage/images/integrated-registry/),
[Routes](https://docs.csc.fi/cloud/rahti/reference/faq/).

## Source validation and documentation audit —11 December2026

Five local YAML/source contract tests and the customer production build with
VITE_API_BASE_URL=/api passed. Local links in the changed deployment entry points
were checked. Docker image execution, nginx syntax/runtime, OpenShift admission,
rollout, actual proxy trust, hosted sessions and rollback were not executed here.

Audited and reconciled: root/customer/staff/database READMEs, architecture,
staff deployment handoff, staff auth/provisioning, film Rahti handoff and poster
storage. Customer auth, payments, TMDB import and cache-maintenance guides were
checked against their current source configuration/guards; their feature-specific
contracts remain authoritative. Older dated test evidence remains historical.
