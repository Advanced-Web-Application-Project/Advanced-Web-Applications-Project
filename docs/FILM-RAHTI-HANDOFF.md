# Film media deployment verification handoff — #59 / #67 / #98

## Media and application release order —11 December2026

Follow [the current Rahti release runbook](DEPLOYMENT.md) for customer/staff
image alignment, same-origin nginx API proxies, current schema/runtime gates and
reviewed digest promotion. Media PVC/restore and actual hosted acceptance remain
separate. Earlier dated verification below is historical evidence.

Prepared 9 December 2026 for the deployment teammate. This is a checklist and
command guide, not evidence that Rahti was changed or tested. The user assigned
Rahti verification to the teammate; no deployment commands were run by Codex.

## Scope and dependencies

Deploy the reviewed film/media implementation plus current customer/staff builds.
Record the exact deployed commit or immutable image digest for each component.
Do not assume the images follow remote main automatically. At preparation time
GitHub main was `cc84c9d`; the local feature branch was `5ed4d29`.

The backend needs its existing PostgreSQL/session configuration plus
`MEDIA_STORAGE_DIR=/var/lib/rio-media`. Keep all credentials in existing secrets;
do not paste secret values, cookies, CSRF tokens, database URLs, receipt tokens,
customer contact details or unredacted HAR files into an issue.

Expected source configuration:

- `k8s/backend_media_pvc.yaml`: `rio-media`, 1 GiB, `standard-csi`, ReadWriteOnce.
- `k8s/backend_deployment.yaml`: one backend replica, Recreate strategy, that
  claim mounted at `/var/lib/rio-media`.
- Storage must be writable by the actual arbitrary OpenShift container UID.
  A claim in YAML does not prove binding, quota, permissions or persistence.
- Customer and staff browser media URLs must point to the reachable RIO API;
  verify actual build-time API origins and ingress paths.

Do not reset PostgreSQL, delete/recreate the PVC or use ephemeral container
storage. Preserve existing film IDs, revisions, charged amounts and bookings.
A backend replacement under Recreate causes a short API interruption: coordinate
its timing with the team. This guide does not authorize an unplanned production
outage or resource deletion.

## Inspect the selected project

Run in the intended project after confirming its name with the team:

```bash
oc project
oc get pvc rio-media
oc get deployment backend -o jsonpath='{.spec.strategy.type}{"\n"}{.spec.replicas}{"\n"}{.spec.template.spec.volumes}{"\n"}'
oc get pods -l app=backend -o wide
oc get pods -l app=backend -o jsonpath='{range .items[*]}{.metadata.uid}{" "}{.status.containerStatuses[*].imageID}{"\n"}{end}'
oc exec deployment/backend -- node --input-type=module -e 'import {access,constants} from "node:fs/promises"; const p=process.env.MEDIA_STORAGE_DIR; if(!p) process.exit(1); await access(p,constants.R_OK|constants.W_OK); console.log("Configured media directory is readable and writable")'
```

Save only non-secret status evidence. Confirm PVC is Bound and the backend really
mounts that claim at the configured path. The permission check supplements an
actual successful upload; it does not replace it.

## Verify before replacement

Use approved test records/accounts in the chosen environment. Retain their IDs
and history; do not overwrite unrelated records for the test.

1. Sign in as administrator, create/edit a film with a known positive runtime,
   upload a valid PNG/JPEG/WebP, and reload the film. Record ID, revision, own-media
   URL and a non-sensitive image hash. Verify actor/time in authorized staff data.
2. Use an existing suitable future screening for the customer workflow. If a new
   screening is required, use the approved #60 flow when available; do not bypass
   scheduling protections with ad hoc SQL in a shared database.
3. Open both sites with a fresh private browser context and empty cache. Disable
   cache and block all third-party request hosts, including TMDB API/images and
   trailer hosts, while allowing only RIO app/API/storage origins. Verify the
   blocker with explicit requests; record failed external requests and successful
   internal film/media/seat/quote requests without sensitive headers or bodies.
4. Verify retained movie metadata/posters, manual create/edit/upload while TMDB is
   unavailable, customer seating and authoritative quote, then an eligible staff
   unpaid reservation. Check actor/contact separation, 1–5-place rule, minimum
   three-hour lead time and stored showtime-minus-two-hours deadline. Capture only
   non-sensitive IDs/results. Check both seated capacities and wheelchair places.
5. A cashier/anonymous user must not modify film metadata or upload an image.
   Verify stale edits and invalid upload preserve the last good record/image.
6. A genuinely missing image must use the local placeholder. Failure of an
   external enhancement must not prevent internal browsing or booking operations.

For a public poster URL, compare real bytes before/after without putting any
credential in a URL. Replace the two public placeholders below:

```bash
RIO_API_BASE='https://<public-rio-api-origin>'
RIO_POSTER_PATH='/api/media/posters/<published-key>.jpg'
curl --fail --silent --show-error --output /tmp/rio-poster-before.bin "${RIO_API_BASE}${RIO_POSTER_PATH}?verify=before-$(date +%s)"
shasum -a 256 /tmp/rio-poster-before.bin
```

## Replace the backend and verify persistence

Record the old Pod UID and image digest first. At the coordinated time, the
deployment owner may run the normal rollout or an explicit restart:

```bash
oc rollout restart deployment/backend
oc rollout status deployment/backend --timeout=180s
oc get pods -l app=backend -o jsonpath='{range .items[*]}{.metadata.uid}{" "}{.status.containerStatuses[*].imageID}{"\n"}{end}'
oc get pvc rio-media
curl --fail --silent --show-error --output /tmp/rio-poster-after.bin "${RIO_API_BASE}${RIO_POSTER_PATH}?verify=after-$(date +%s)"
shasum -a 256 /tmp/rio-poster-after.bin
cmp /tmp/rio-poster-before.bin /tmp/rio-poster-after.bin
```

Require a different Pod UID, the same claim, matching image bytes and retained
film/booking identifiers. Reopen both apps in another empty-cache context and
repeat the blocked-provider read/quote checks. Existing approved sessions should
recover according to the real #35 cookie/ingress contract; do not weaken cookies
or origin checks to make the test pass.

A Pod restart proves replacement persistence, not disaster recovery. Document
how database backups and the media directory are captured/restored together and
rehearse a compatible restore in an isolated recovery target. No destructive
restore may run against the shared database as part of this verification.

## Evidence to return

- Exact tested commits/image digests, public app/API origins, project and date.
- Claim Bound status, actual mount/UID permission result, old/new Pod UIDs.
- Film ID/revision/media path/hash and reservation ID/deadline result, with private
  customer/account data removed.
- Fresh-context/cache controls and blocked-host method; external failures plus
  successful internal media, seats and quote requests.
- Browser create/edit/upload and staff reservation results, role/stale/invalid
  upload checks, placeholder behavior and any failures.
- Backup/restore procedure and isolated rehearsal result, or an explicit gap.

Keep results pending until observed. Link evidence to #59/#98/#67 using Refs for
partial progress. Local cache lifecycle commands now exist in [maintenance](POSTER-CACHE-MAINTENANCE.md);
reviewed hosted execution remains separate work;
existing backfill CLIs deliberately reject shared/production targets and must not
be forced past their guard. See [the acceptance audit](FILM-ACCEPTANCE.md).
