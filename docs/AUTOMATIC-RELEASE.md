# Protected automatic application releases

Source implementation for #47. Activation is a separate approved operation.
Merging this workflow alone deploys nothing: `RIO_RELEASE_ENABLED` is unset by
default, and the initial release mode is `verify`. See [release gates](RELEASE-GATES.md)
and [deployment](DEPLOYMENT.md).

## Normal release flow

1. A canonical repository push to main completes **RIO CI** successfully. PR,
   fork, failed, skipped-job and non-main runs cannot release. The workflow reads
   the authoritative run/workflow/job metadata again and requires the four named
   jobs to have actually succeeded. A manual dispatch must reference an equally
   valid main-push CI run and still use current main.
2. The release workflow checks out that exact source SHA. Superseded queued
   sources are skipped. One `rio-rahti-production` concurrency group serializes
   verification/deployment; a newer run never cancels a deployment halfway through.
3. A dedicated expiring service-account credential reads the operator-approved
   `rio-release-baseline` and verifies the migration/runtime/release fingerprint,
   paused triggers and approved application specifications. No migration or Secret
   writer exists in this pipeline.
4. Wait for the existing Rahti GitHub webhook builds for that exact SHA. Require
   Complete, canonical source, correct context/output, immutable digest and matching
   image provenance labels. Reuse those images; never rebuild after testing or
   select a moving `latest` tag as the artifact. Missing/failed builds stop release.
5. Pull the exact digests and run the actual containers on the isolated Linux
   runner. A fresh native PostgreSQL 18 database uses the same CI helper and all
   migrations. It has no production data or credentials. Start the backend with
   generated fixture session keys, then exercise both nginx images sequentially:
   startup, no-store HTML, built assets, deep-link fallback, missing asset 404,
   same-origin API JSON and anonymous sessions returning 401. Only the customer image has
   the current explicit bare `/api` 404 contract. Hash the served HTML/assets into
   an artifact receipt. The migrated runner database has no city fixtures: readiness
   uses the film-list endpoint, which supports an empty list; both nginx proxies
   must preserve the expected city-list JSON 404. Hosted checks still require the
   configured live cities to return 200. SMTP and Stripe are disabled inside these
   containers.
6. In `deploy` mode, recheck current main, baseline, exact tested build provenance
   and the receipt before patching. Promote backend, customer, staff in order.
   Each JSON patch tests UID, resourceVersion and previous image and changes only
   the image plus the root release-source annotation. Check readiness and the
   actual running Pod imageID after each promotion. No tag trigger is unpaused.
7. Check public HTML/assets against the pretested hashes; check caching, missing
   assets, API envelopes, proper-origin anonymous sessions and the approved payment
   flag. These are read-only HTTP checks, not browser or paid-booking acceptance.
8. Failed readiness/smoke or a newer main during partial promotion restores changed
   applications in reverse order to the previous immutable images. A lost PATCH
   response is handled by checking whether it committed before recovery. Refuse
   rollback if another actor changed the image/specification/ownership. Print the
   source and prior/candidate images in the Actions summary for manual recovery.

Ordinary compatible changes deploy automatically after this flow passes, as the
user selected. Migrations, runtime configuration, container definitions, package
locks, backend route definitions and release machinery require separate review.
No per-release approval is required for unchanged contracts after activation.

## Contract and compatibility boundary

The approved fingerprint covers tracked migrations, Kubernetes/configuration,
workflow/release scripts, backend migration/verification scripts, environment
parsing/shared infrastructure, startup/API entry points, Docker/nginx definitions,
package manifests/locks and backend `*Routes.js`. Adding/changing/removing these
files invalidates the baseline and stops automation. Ignored `.env`/private files
are never hashed, read or uploaded by release code.

The baseline also pins each Deployment spec except its image. Changing replicas,
strategy, ports, runtime env refs or volume setup stops automation. Paused tag
promotion and immutable project images are required. The initial database revision
is 0024; the operator must verify the live ledger/checksums before approving that
baseline. The release identity has no database credentials or migration access;
it trusts this operator-maintained baseline, not a live schema introspection API.
An out-of-band database change requires maintenance coordination and revalidation.

These mechanical checks do **not** prove semantic backward compatibility. PR
review must keep ordinary backend changes compatible with old/new frontends and
retained records, including rollback. Endpoint removal, changed response meanings,
incompatible writes/data formats or new runtime requirements need a coordinated
manual release even if a changed file is not in the mechanical guard list. Do not
mislabel a breaking change as ordinary to bypass this boundary.

## Scoped identity and credential lifecycle

`activation.py` prepares, without applying:

- ServiceAccount `rio-github-release` in `awap-rio`, with automatic Pod token
  mounting disabled. No CI Pod is created in Rahti.
- A Role/RoleBinding allowing get/patch of **only the three app Deployments**,
  Pod/build/image-metadata reads in this namespace, registry pull of the three
  image streams, and get of the one release baseline ConfigMap.
- ConfigMap `rio-release-baseline` containing schema revision, approved source,
  contract hash, public origins/capabilities and Deployment spec fingerprints.

There is no Secret API, exec/log access, database Deployment mutation, build/Pod
creation, image push, RBAC management or token-renewal permission in this Role.
Deployment patch access is nevertheless sensitive: Kubernetes RBAC is not
field-level, and a malicious deployment could run code with the app's runtime
credentials. Treat the identity as production access, restrict it to reviewed
main code, and never add untrusted PR scripts/dependency lifecycle scripts or
caches to the release job. The source job uses read-only GitHub permissions,
immutable action pins and no restored dependency cache. `npm ci --ignore-scripts`
is used solely for the guarded local migration tool. Container checks have no
host mounts, Docker socket or provider credentials. Registry auth files are
private runner files and removed in the always-run cleanup step.

Use a new token from this dedicated account, requested for 30 days at activation;
record its **actual** expiry because Rahti may cap the request. Store it privately
in the `rahti-production` environment Secret `RAHTI_RELEASE_TOKEN`, never as a
repository-wide Secret, personal login, command-line argument, source or artifact.
Do not print it. The client rejects personal/wrong-subject/expired/very-long-lived
credentials and requires more than 30 minutes remaining for safe recovery. The API
validates the token signature/audience; local JWT parsing is a misuse check, not
cryptographic verification. Renewal is an operator procedure before expiry; the
pipeline cannot extend its own access. Revocation/rotation must preserve the
unrelated staff, customer, database, SMTP and Stripe Secrets.

## Activation procedure — separately approved after merge

1. Commit/review/merge this source and verify all four CI checks on main. Keep
   `RIO_RELEASE_ENABLED` unset/false. All Rahti image triggers stay paused.
2. From a clean checkout whose tree equals reviewed remote main, run:

   ```bash
   python3 scripts/release/activation.py --output .local/automatic-release-approval
   ```

   It refuses dirty or unmerged source. Review the generated exact RBAC and
   baseline, current images, live 0024 ledger/checksums, runtime/provider flags,
   maintenance coordination and recovery. No token is generated by this tool.
3. Obtain concrete approval for the new service account/Role/RoleBinding/baseline,
   dedicated token transfer to GitHub, main-only environment settings and initial
   verification-only execution. Source implementation approval is not that grant.
   Server dry-run selected resources first. A RoleBinding referencing the new Role
   cannot fully pass admission dry-run until the Role exists; create the approved
   Role first, then dry-run/create its binding and verify actual permissions.
4. Create only the selected four project objects. Verify the new identity can read
   the baseline/builds/images/pods and patch the named apps, and **cannot** read
   Secrets, exec, create Pods/builds, change the DB Deployment, grant RBAC or renew
   tokens. Pull permission must be tested against the actual integrated registry.
   The current operator account must never be copied into GitHub.
5. Create GitHub environment `rahti-production` with an explicit **main branch**
   deployment policy (not all protected branches/tags). No required reviewer for
   ordinary releases, per the user's decision. Restrict CI access to this
   environment, transfer the dedicated token privately and record expiry.
6. Set repository variables `RIO_RELEASE_MODE=verify` and
   `RIO_RELEASE_ENABLED=true`. Manually dispatch **RIO release** from main with
   `ci_run_id` of the latest successful main-push **RIO CI**. This performs source,
   baseline, build and actual-container checks but skips production PATCH calls.
   Record the real GitHub/Docker/registry evidence and clean shutdown. Local mocks
   and HTTP fixtures cannot substitute for this first container run.
7. Once it passes, present the exact tested source/images and rollback baseline
   for approval of the first real promotion. Switch `RIO_RELEASE_MODE=deploy`
   only after that approval. A manual dispatch using the same successful CI run
   re-verifies/re-tests its exact candidate images before promotion. Thereafter
   compatible green main pushes release automatically with no extra review click.

Do not create a dummy baseline or edit its hash to make a run pass. Updating a
baseline is an approval of the actual live schema/runtime and reviewed source,
not a way to silence a failed gate. If main changes during activation, regenerate
and review; do not strip source or resource-version guards.

## Failure and recovery

- **No new deployment needed:** set `RIO_RELEASE_ENABLED=false` to stop new
  release jobs. Already running jobs are not a safe cancellation mechanism; allow
  controlled rollback/finish and inspect their source/image summary.
- **Credentials expire:** job stops before deployment; renew the dedicated token
  privately after checking the role/binding and expiry. Never substitute a personal
  token or broaden the Role to get past a 403.
- **Baseline mismatch:** stop; review the migration/runtime/contract change through
  a separate release. Never run local-only writers against the shared database.
- **Unavailable or wrong build:** stop; inspect canonical webhook build status,
  source SHA/context and image provenance. No trigger/credential reset is automatic.
- **Readiness/smoke failure:** inspect the rollback result and actual images. Data
  and independent configuration are not rolled back. A failed rollback requires
  an operator using the previous immutable image references and fresh guards.
- **Runner dies:** automatic rollback is best effort; GitHub cancellation/VM loss
  can prevent it. Use the pre-PATCH summary, current paused-trigger state and image
  inspection to recover. Never restore a database/PVC or release CEO reservations.

Activation rollback disables the workflow switch first; remove only unused new
access objects/token/baseline after reviewing in-flight jobs. Removing the RoleBinding
revokes that identity's rollout access. No automatic reactivation of tag triggers,
provider Secret rotation or database restoration is included.

## Verification limits and follow-up

Source checks cover stale/untrusted runs, skipped jobs, contract drift, wrong
build/digest/receipt, ordered promotion, failed readiness/smoke, lost PATCH responses,
external changes, rollback and RBAC boundaries. Local HTTP fixture tests cover
static/proxy failure cases. The native shared PostgreSQL helper has a real local
cluster/full-backend rehearsal. Docker execution, registry access under the new
identity, GitHub environment restrictions, first verification-only run and actual
hosted rollback require activation-stage evidence; do not claim those from local
unit tests. No browser, inbox or payment-fulfillment acceptance is added here.

References: [GitHub environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments),
[workflow security](https://docs.github.com/en/actions/reference/security/secure-use),
[CSC service accounts](https://docs.csc.fi/cloud/rahti/get-started/cli/).
