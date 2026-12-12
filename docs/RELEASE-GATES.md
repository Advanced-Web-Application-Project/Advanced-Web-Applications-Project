# CI and reviewed Rahti releases

This milestone adds checks and read-only release preparation for #47. It does not
activate automatic deployment, change Rahti resources, install CI credentials or
configure GitHub branch protection. Database migrations and Secret changes remain
separate approved operations. See [the deployment runbook](DEPLOYMENT.md).

## Checks on pull requests and main

`.github/workflows/ci.yml` runs for every PR targeting main, every push to main,
and manual dispatch. No path filters omit shared changes. Each job has a timeout;
a newer run cancels older CI for the same ref. Actions are pinned to reviewed
commit hashes, checkout credentials are not persisted, and token permissions are
read-only. PR code receives no Rahti, SMTP, TMDB or Stripe credentials. This uses
`pull_request`, never privileged `pull_request_target` execution.

| Check | Work performed |
| --- | --- |
| Frontend (frontend) | Locked install, lint, formatting, unit/component tests, production build with `/api` |
| Frontend (admin-frontend) | The same independent checks for staff |
| Backend (PostgreSQL 18) | Locked install and `npm run test:postgres`, including ordinary tests and all database suites |
| Release contracts | Existing Kubernetes source contracts and guarded patch-preparation tests |

The PostgreSQL job installs version18 from the signed official PGDG Ubuntu
repository, verifies its signing-key fingerprint, and starts a fresh cluster as
the runner user on **127.0.0.1:55439**. It uses a disposable `rio_test_ci` database
and the existing isolated-development mode. Trust authentication is limited to
this ephemeral runner's loopback database, which has no retained data or production
credentials. Cleanup always stops this cluster.

A Docker service exposed on localhost still reports a container-network address
from `inet_server_addr()`. RIO's connected-target guards reject that address. The
native cluster preserves those safeguards; do not weaken them to make CI pass.
The test runner executes suites serially while individual allocation tests retain
their deliberate concurrent requests. Never point these tests at Rahti or CSC.

After the first successful GitHub run, a repository administrator must separately
review/enable the four checks above as required branch checks. YAML alone does not
protect main. A merged PR or successful image build alone is not release approval.
Actual hosted CI execution and Ubuntu package installation need evidence from
GitHub; local macOS checks cannot establish those results. These jobs check source
and production builds; they do not execute the final container images. A later
automatic release must verify the image it will actually promote, not treat a
second build of the same source as the already-tested artifact.

## Prepare the selected live corrections

The source manifests describe the intended canonical build contract. Read-only
inspection on 12 December 2026 found live drift: all three BuildConfigs used a fork,
customer/backend built `:v1`/`:v2` while triggers watched `:latest`, and the staff
image trigger was active. Customer/backend promotion was paused. Reinspect before
acting; this is a dated observation, not an instruction to apply every manifest.

From the repository root, an authenticated project operator can prepare patches:

```bash
python3 scripts/release/prepare.py --output .local/release-review
```

The output directory must be new. The tool performs only project-scoped reads.
It prepares six JSON patches, all guarded by resource UID and resourceVersion:

- Pause image promotion on the three application Deployments, preserving images,
  env refs, replicas, Routes, networking, volumes and existing credentials.
- Point the three BuildConfigs at the canonical organization repository/main,
  align their outputs to `frontend:latest`, `adminfrontend:latest`, `backend:latest`,
  and remove ConfigChange triggers so editing a BuildConfig does not start a build.

GitHub triggers and their existing credentials remain untouched. Existing webhook
settings/delivery must be reviewed separately; pointing a source at the canonical
repository does not create its GitHub webhook. An existing webhook can still
start a build during this maintenance, so pause all promotions **before** editing
any build source/output. No private webhook fields are printed or copied into
patches. The output inventory contains only public source and image metadata.

Stop if resource identity, source, context, image stream or container layout is
unexpected. Resource versions changing is a reason to regenerate/review; never
remove guards or retry an old patch blindly. The generator does not emit a full
Deployment or replace Secret/network resources.

Do not apply these patches until the user approves the concrete selected diffs
and maintenance window. For each file, inspect it and server-dry-run the selected
patch before approval. Example for the staff pause patch only:

```bash
oc patch deployment admin-frontend -n awap-rio --type=json --dry-run=server --patch-file .local/release-review/admin-frontend-pause.patch.json
```

Dry-run is not apply. This branch neither executes nor enables a rollout. Do not
use `oc apply -f k8s/` or publish private snapshots, webhook URLs/credentials,
Secret manifests, dumps or environment files.

## Reviewed build and promotion procedure

For a later approved release:

1. Verify main's full source SHA, required CI conclusions and release ownership.
   Compare the schema/ledger and runtime requirements with the running version.
   A migration, Secret, media-volume or incompatible API change blocks ordinary
   image promotion until its separate procedure is approved. Preserve stable
   customer/staff session keys and the deployed Stripe destination secret.
2. Save private current Deployment images, selected configuration and rollback
   references. Coordinate one release at a time; no overlapping operator/CI
   promotion may change these resources. CI cancellation controls tests only.
3. With all image-change triggers paused and reviewed canonical BuildConfigs,
   start only the required builds using `oc start-build <name> --commit=<full-sha>`.
   Require Complete, the exact commit, expected context/source and nonempty output
   sha256 digest. Verify actual image metadata/provenance; never promote an older
   job just because its output tag now says latest.
4. Review the selected image-only patch and server dry-run it. Apply only after
   release approval, using UID/current-image/resourceVersion guards. Deploy shared
   backend before frontends only when the old frontends remain API-compatible.
   Otherwise stop for a coordinated compatibility plan. Keep triggers paused.
5. Wait for rollout readiness and verify the actual running imageID. Test public
   HTML/new assets/no-store, deep-link refresh, missing asset 404, same-origin API
   JSON, proper-origin anonymous sessions 401 and payment configuration. Use the
   configured customer/staff origins, since an originless request may correctly
   return 403. Check cities/data against the retained programme, not old fixtures.
6. Record provider checks and browser workflows separately. Write workflows,
   account provisioning, emails and sandbox purchases require approved test scope;
   a signed ignored event does not prove a paid booking or receipt. Do not create
   programme data or send mail incidentally as part of a smoke check.
7. On failed rollout/smoke checks, stop further promotions. After checking rollback
   compatibility, restore only the previous immutable image on the same guarded
   Deployment and verify recovery. ConfigMaps/Secrets and database state do not
   roll back with an image. Restoring a database can destroy intervening writes;
   it requires a separate backup/reconciliation/approval procedure. No automatic
   database restore, credential rotation or network relaxation is permitted.

## Later automation milestone

After CI has real successful runs and the live corrections/webhook ownership are
reviewed, design a protected release job with narrowly scoped project access,
release concurrency, exact-SHA/digest verification, schema compatibility gating,
explicit approval where needed, smoke checks and compatible image rollback.
Avoid a cluster-admin token or a personal long-lived login in GitHub. Choose the
credential lifecycle and operator permissions before provisioning anything.
Neither this document nor the CI workflow authorizes creating that access or
activating automatic promotions. Existing staff promotion should be paused only
as part of the separately approved selected-resource correction.

References: [GitHub Node setup](https://github.com/actions/setup-node),
[PostgreSQL Ubuntu repository](https://www.postgresql.org/download/linux/ubuntu/),
[deployment](DEPLOYMENT.md), [workflow](DEVELOPMENT-WORKFLOW.md).
