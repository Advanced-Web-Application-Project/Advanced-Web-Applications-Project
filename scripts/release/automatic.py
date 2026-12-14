#!/usr/bin/env python3
"""Fail-closed, image-only RIO release commands. No migrations or Secret writes."""
import argparse
import base64
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request

REPOSITORY = "Advanced-Web-Application-Project/Advanced-Web-Applications-Project"
RAHTI = "https://api.2.rahti.csc.fi:6443"
NAMESPACE = "awap-rio"
REGISTRY = "image-registry.apps.2.rahti.csc.fi"
INTERNAL = "image-registry.openshift-image-registry.svc:5000/awap-rio/"
APPS = {"backend": "backend", "frontend": "frontend", "admin-frontend": "adminfrontend"}
CHECKS = {"Frontend (frontend)", "Frontend (admin-frontend)", "Backend (PostgreSQL 18)", "Release contracts"}
ORIGINS = {"frontend": "https://frontend-route-awap-rio.2.rahtiapp.fi", "admin-frontend": "https://admin-frontend-route-awap-rio.2.rahtiapp.fi"}
# Explicit source requirement, not proof of the live ledger. New migrations need
# a separately reviewed change here; never infer approval from a file or baseline.
REQUIRED_SCHEMA_REVISION = "0030"
SHA = re.compile(r"^[0-9a-f]{40}$")
DIGEST = re.compile(r"^sha256:[0-9a-f]{64}$")
# Operator approval is required when the schema/runtime/release machinery changes.
GUARDED = ["database/migrations", "k8s", ".github", "scripts/ci", "scripts/release",
           "backend/src/config", "backend/src/shared", "backend/scripts", "backend/api.js", "backend/server.js",
           "backend/src/app.js", "backend/src/server.js", "backend/package.json", "backend/package-lock.json"]


class Stop(RuntimeError):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise Stop("Unexpected HTTP redirect")


class Api:
    def __init__(self, base, token):
        self.base, self.token = base, token
        self.opener = urllib.request.build_opener(NoRedirect())

    def call(self, path, method="GET", body=None):
        if (not path.startswith("/") or path.startswith("//")
                or "\\" in path or any(ord(char) < 32 for char in path)):
            raise Stop("Unexpected API path")
        parsed = urllib.parse.urlsplit(path)
        decoded_path = urllib.parse.unquote(parsed.path)
        # GitHub compare uses <base>...<head>. Only dot path segments are
        # traversal; a substring check incorrectly rejects valid commit ranges.
        if (parsed.fragment or decoded_path.startswith("//") or "\\" in decoded_path
                or any(segment in [".", ".."] for segment in decoded_path.split("/"))):
            raise Stop("Unexpected API path")
        headers = {"Authorization": "Bearer " + self.token, "Accept": "application/json"}
        if body is not None:
            headers["Content-Type"] = "application/json-patch+json" if method == "PATCH" else "application/json"
        request = urllib.request.Request(self.base + path, method=method, headers=headers,
                                         data=None if body is None else json.dumps(body).encode())
        try:
            with self.opener.open(request, timeout=30) as response:
                data = response.read(16 * 1024 * 1024 + 1)
            if len(data) > 16 * 1024 * 1024:
                raise Stop("API response exceeds release limit")
            return json.loads(data)
        except urllib.error.HTTPError as error:
            raise Stop(f"API request failed with HTTP {error.code}") from None
        except (urllib.error.URLError, TimeoutError, ValueError):
            raise Stop("API connection or response failed; credentials omitted") from None


class Cluster:
    def __init__(self, api):
        self.api = api

    def deployment(self, name):
        return self.api.call(f"/apis/apps/v1/namespaces/{NAMESPACE}/deployments/{name}")

    def patch(self, name, operations):
        return self.api.call(f"/apis/apps/v1/namespaces/{NAMESPACE}/deployments/{name}", "PATCH", operations)

    def baseline(self):
        resource = self.api.call(f"/api/v1/namespaces/{NAMESPACE}/configmaps/rio-release-baseline")
        return json.loads(resource["data"]["policy.json"])

    def image(self, stream, digest):
        resource = self.api.call(f"/apis/image.openshift.io/v1/namespaces/{NAMESPACE}/imagestreamimages/{stream}@{digest}")
        image = resource["image"]
        if image["metadata"]["name"] != digest:
            raise Stop("Image metadata digest mismatch")
        return image["dockerImageMetadata"]["Config"]["Labels"]

    def builds(self):
        result = self.api.call(f"/apis/build.openshift.io/v1/namespaces/{NAMESPACE}/builds")
        if result.get("metadata", {}).get("continue"):
            raise Stop("Build inventory is paginated; operator review needed")
        return result["items"]

    def ready(self, name, digest):
        deployment = self.deployment(name)
        status = deployment.get("status", {})
        if not (status.get("observedGeneration", 0) >= deployment["metadata"]["generation"]
                and all(status.get(key) == 1 for key in ["replicas", "updatedReplicas", "readyReplicas", "availableReplicas"])):
            return False
        pods = self.api.call(f"/api/v1/namespaces/{NAMESPACE}/pods?labelSelector=app%3D{name}")["items"]
        running = [p for p in pods if not p["metadata"].get("deletionTimestamp") and p.get("status", {}).get("phase") == "Running"]
        if len(running) != 1:
            return False
        containers = running[0]["status"].get("containerStatuses", [])
        return len(containers) == 1 and containers[0].get("ready") is True and containers[0].get("imageID", "").endswith("@" + digest)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


def spec_hash(deployment):
    spec = copy.deepcopy(deployment["spec"])
    if spec.get("replicas") != 1 or len(spec["template"]["spec"]["containers"]) != 1:
        raise Stop("Only the approved single-replica application layout is supported")
    spec["template"]["spec"]["containers"][0]["image"] = "<release-image>"
    return hashlib.sha256(canonical(spec)).hexdigest()


def guarded_hash(root):
    # Use tracked files only: ignored local credentials/backups never enter hashes.
    files = subprocess.check_output(["git", "ls-files", "-z"], cwd=root).decode().split("\0")
    selected = []
    for name in sorted(filter(None, files)):
        parts = name.split("/")
        app_contract = parts[0] in ["frontend", "admin-frontend", "backend"] and (
            parts[-1] in ["Dockerfile", ".dockerignore", ".env.example", "nginx.conf", "package.json", "package-lock.json"]
            or parts[-1].endswith("Routes.js"))
        if app_contract or any(name == p or name.startswith(p + "/") for p in GUARDED):
            path = root / name
            if path.is_symlink():
                raise Stop("Symlink in guarded release contract")
            selected.append([name, hashlib.sha256(path.read_bytes()).hexdigest()])
    return hashlib.sha256(canonical(selected)).hexdigest()


def checked_image(deployment, name):
    if deployment["metadata"].get("namespace") != NAMESPACE or deployment["metadata"]["name"] != name:
        raise Stop("Deployment identity mismatch")
    container = deployment["spec"]["template"]["spec"]["containers"][0]
    if container["name"] != name:
        raise Stop("Unexpected application container")
    image = container["image"]
    prefix = INTERNAL + APPS[name] + "@"
    if not image.startswith(prefix) or not DIGEST.fullmatch(image[len(prefix):]):
        raise Stop("Running image must be an approved immutable project digest")
    triggers = json.loads(deployment["metadata"]["annotations"]["image.openshift.io/triggers"])
    if len(triggers) != 1 or triggers[0].get("paused") is not True:
        raise Stop("Tag promotion is not paused")
    if triggers[0].get("from") != {"kind": "ImageStreamTag", "name": APPS[name] + ":latest"}:
        raise Stop("Unexpected image-change source")
    expected_path = f'spec.template.spec.containers[?(@.name=="{name}")].image'
    if triggers[0].get("fieldPath") != expected_path:
        raise Stop("Unexpected image-change target")
    return image


def validate_run(github, run_id, checkout_sha):
    if not str(run_id).isdigit() or not SHA.fullmatch(checkout_sha):
        raise Stop("Invalid CI run or source SHA")
    prefix = "/repos/" + REPOSITORY
    run = github.call(prefix + f"/actions/runs/{run_id}")
    workflow = github.call(prefix + "/actions/workflows/ci.yml")
    if not (run["event"] == "push" and run["head_branch"] == "main"
            and run["head_repository"]["full_name"] == REPOSITORY
            and run["conclusion"] == "success" and run["head_sha"] == checkout_sha
            and run["workflow_id"] == workflow["id"] and run["status"] == "completed"):
        raise Stop("Only successful canonical main-push CI may release")
    jobs = github.call(prefix + f"/actions/runs/{run_id}/jobs?per_page=100")
    if jobs["total_count"] != 4 or {job["name"] for job in jobs["jobs"]} != CHECKS:
        raise Stop("CI job set differs from approved release gate")
    if any(job["conclusion"] != "success" or job["status"] != "completed" for job in jobs["jobs"]):
        raise Stop("Every required CI job must actually succeed")
    return github.call(prefix + "/branches/main")["commit"]["sha"] == checkout_sha


def current_main(github, sha):
    if github.call("/repos/" + REPOSITORY + "/branches/main")["commit"]["sha"] != sha:
        raise Stop("A newer main exists; refusing stale promotion")


def provenance(labels, sha, context, require_canonical=True):
    if labels.get("io.openshift.build.commit.id") != sha or labels.get("io.openshift.build.source-context-dir") != context:
        raise Stop("Image source SHA/context mismatch")
    if require_canonical and labels.get("io.openshift.build.source-location", "").removesuffix(".git") != "https://github.com/" + REPOSITORY:
        raise Stop("Image source is not the canonical repository")


def select_builds(builds, sha):
    result = {}
    for name, stream in APPS.items():
        candidates = [b for b in builds if re.fullmatch(re.escape(name) + r"-build-\d+", b["metadata"]["name"])
                      and b.get("spec", {}).get("revision", {}).get("git", {}).get("commit") == sha
                      and b.get("status", {}).get("phase") == "Complete"]
        candidates = [b for b in candidates if b["spec"]["source"].get("contextDir") == name
                      and b["spec"]["source"].get("git", {}).get("uri", "").removesuffix(".git") == "https://github.com/" + REPOSITORY
                      and b["spec"].get("output", {}).get("to") == {"kind": "ImageStreamTag", "name": stream + ":latest"}]
        if not candidates:
            return None
        build = max(candidates, key=lambda b: b["metadata"]["creationTimestamp"])
        digest = build["status"].get("output", {}).get("to", {}).get("imageDigest", "")
        if not DIGEST.fullmatch(digest):
            raise Stop("Build has no immutable digest")
        result[name] = {"build": build["metadata"]["name"], "digest": digest,
                        "image": INTERNAL + stream + "@" + digest,
                        "pullImage": REGISTRY + "/" + NAMESPACE + "/" + stream + "@" + digest}
    return result


def check_baseline(cluster, root):
    policy = cluster.baseline()
    if policy.get("version") != 1 or policy.get("guardedTreeSha256") != guarded_hash(root) or policy.get("origins") != ORIGINS:
        raise Stop("Migration/runtime/release contract changed; operator approval required")
    if not isinstance(policy.get("paymentsEnabled"), bool):
        raise Stop("Missing approved runtime capabilities")
    if policy.get("schemaRevision") != REQUIRED_SCHEMA_REVISION:
        raise Stop(f"Database baseline needs an approved operator upgrade to {REQUIRED_SCHEMA_REVISION}")
    if set(policy.get("deploymentSpecs", {})) != set(APPS):
        raise Stop("Missing approved deployment baseline")
    for name in APPS:
        deployment = cluster.deployment(name)
        checked_image(deployment, name)
        if spec_hash(deployment) != policy["deploymentSpecs"][name]:
            raise Stop("Runtime deployment configuration drift; operator review required")
    return policy


def prepare(cluster, github, root, sha, sleep=time.sleep, attempts=60):
    baseline = check_baseline(cluster, root)
    builds = None
    for _ in range(attempts):
        current_main(github, sha)
        builds = select_builds(cluster.builds(), sha)
        if builds:
            break
        sleep(10)
    if builds is None:
        raise Stop("Exact-source builds not available; no deployment attempted")
    for name, candidate in builds.items():
        provenance(cluster.image(APPS[name], candidate["digest"]), sha, name)
        deployment = cluster.deployment(name)
        candidate["previousImage"] = checked_image(deployment, name)
        previous_digest = candidate["previousImage"].split("@", 1)[1]
        labels = cluster.image(APPS[name], previous_digest)
        previous_sha = labels.get("io.openshift.build.commit.id", "")
        if not SHA.fullmatch(previous_sha):
            raise Stop("Previous image has no verifiable source commit")
        comparison = github.call("/repos/" + REPOSITORY + f"/compare/{previous_sha}...{sha}")
        if comparison["status"] not in ["ahead", "identical"]:
            raise Stop("Candidate is not a descendant of the running image source")
        candidate["previousSource"] = deployment["metadata"].get("annotations", {}).get("rio.cinema/release-source")
    return {"sha": sha, "baseline": baseline, "apps": builds}


def image_patch(deployment, expected_image, new_image, source):
    name = deployment["metadata"]["name"]
    if checked_image(deployment, name) != expected_image:
        raise Stop("Image changed outside this release; refusing overwrite")
    operations = [{"op": "test", "path": "/metadata/uid", "value": deployment["metadata"]["uid"]},
                  {"op": "test", "path": "/metadata/resourceVersion", "value": deployment["metadata"]["resourceVersion"]},
                  {"op": "test", "path": "/spec/template/spec/containers/0/image", "value": expected_image},
                  {"op": "replace", "path": "/spec/template/spec/containers/0/image", "value": new_image}]
    path = "/metadata/annotations/rio.cinema~1release-source"
    if source is not None:
        operations.append({"op": "add", "path": path, "value": source})
    elif "rio.cinema/release-source" in deployment["metadata"].get("annotations", {}):
        operations.append({"op": "remove", "path": path})
    return operations


def wait_ready(cluster, name, digest, sleep=time.sleep, attempts=60):
    for _ in range(attempts):
        if cluster.ready(name, digest):
            return
        sleep(3)
    raise Stop("Rollout readiness/image verification failed for " + name)


def deploy(cluster, github, root, plan, receipt, smoke, sleep=time.sleep):
    sha = plan["sha"]
    if receipt.get("sha") != sha or receipt.get("verifiedImages") != {n: v["digest"] for n, v in plan["apps"].items()}:
        raise Stop("Exact-image pre-promotion checks are missing")
    for key in ["assets", "html"]:
        if set(receipt.get(key, {})) != set(ORIGINS):
            raise Stop("Static container receipt is incomplete")
    for name in ORIGINS:
        if not receipt["assets"][name] or not DIGEST.fullmatch("sha256:" + receipt["html"][name]):
            raise Stop("Static container receipt is incomplete")
    if check_baseline(cluster, root) != plan["baseline"]:
        raise Stop("Approved runtime baseline changed during preparation")
    # Treat runner JSON as data, not authority. Reverify the exact tested builds;
    # a later build of the same commit must never replace a tested digest.
    names = {candidate["build"] for candidate in plan["apps"].values()}
    verified = select_builds([b for b in cluster.builds() if b["metadata"]["name"] in names], sha)
    if verified is None:
        raise Stop("Tested build provenance is no longer available")
    for name, candidate in plan["apps"].items():
        if any(candidate[key] != verified[name][key] for key in ["build", "digest", "image", "pullImage"]):
            raise Stop("Release plan differs from verified build provenance")
        provenance(cluster.image(APPS[name], candidate["digest"]), sha, name)
    current_main(github, sha)
    changed = []
    try:
        for name in APPS:  # Backend first, then customer and staff.
            current_main(github, sha)
            candidate = plan["apps"][name]
            current = cluster.deployment(name)
            if spec_hash(current) != plan["baseline"]["deploymentSpecs"][name]:
                raise Stop("Deployment configuration drift during release")
            if candidate["image"] == candidate["previousImage"]:
                wait_ready(cluster, name, candidate["digest"], sleep)
                continue
            # Record before PATCH: recover even if the API commits but its response is lost.
            changed.append(name)
            cluster.patch(name, image_patch(current, candidate["previousImage"], candidate["image"], sha))
            wait_ready(cluster, name, candidate["digest"], sleep)
        smoke(plan, receipt)
        print("Release verified for source " + sha)
    except BaseException:
        failures = []
        for name in reversed(changed):
            candidate = plan["apps"][name]
            try:
                current = cluster.deployment(name)
                if spec_hash(current) != plan["baseline"]["deploymentSpecs"][name]:
                    raise Stop("External configuration changed; manual recovery required")
                actual = checked_image(current, name)
                if actual == candidate["previousImage"]:
                    continue  # Failed PATCH did not commit.
                if current["metadata"].get("annotations", {}).get("rio.cinema/release-source") != sha:
                    raise Stop("Image is now owned by another release; manual recovery required")
                cluster.patch(name, image_patch(current, candidate["image"], candidate["previousImage"], candidate["previousSource"]))
                wait_ready(cluster, name, candidate["previousImage"].split("@", 1)[1], sleep)
            except BaseException:
                failures.append(name)
        if failures:
            raise Stop("Release failed; manual image recovery required: " + ", ".join(failures)) from None
        raise Stop("Release failed; previous application images restored (no database/config rollback)") from None


def http_get(origin, path, expected=200):
    if origin not in ORIGINS.values():
        raise Stop("Unexpected public smoke target")
    request = urllib.request.Request(origin + path, headers={"Origin": origin, "Cache-Control": "no-cache"})
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(request, timeout=15) as response:
            status, body, headers = response.status, response.read(8 * 1024 * 1024), response.headers
    except urllib.error.HTTPError as error:
        status, body, headers = error.code, error.read(65536), error.headers
    if status != expected:
        raise Stop("Hosted smoke failed: " + path)
    return body, headers


def public_smoke(plan, receipt):
    for name, origin in ORIGINS.items():
        body, headers = http_get(origin, "/")
        if hashlib.sha256(body).hexdigest() != receipt["html"][name]:
            raise Stop("Hosted HTML differs from the pretested image")
        cache = headers.get_all("Cache-Control", [])
        if not any("no-store" in value for value in cache):
            raise Stop("HTML caching contract failed")
        for path, digest in receipt["assets"][name].items():
            if not path.startswith("/assets/") or not DIGEST.fullmatch("sha256:" + digest):
                raise Stop("Unexpected artifact receipt path/hash")
            asset, _ = http_get(origin, path)
            if hashlib.sha256(asset).hexdigest() != digest:
                raise Stop("Hosted asset differs from the pretested image")
        http_get(origin, "/assets/rio-release-absent.js", 404)
        http_get(origin, "/api/" + ("customer" if name == "frontend" else "staff") + "/session", 401)
        for path in ["/api/cities", "/api/films"]:
            data, _ = http_get(origin, path)
            if json.loads(data).get("success") is not True:
                raise Stop("Public API envelope failed")
    config, _ = http_get(ORIGINS["frontend"], "/api/payments/config")
    if json.loads(config)["data"]["enabled"] != plan["baseline"]["paymentsEnabled"]:
        raise Stop("Payment configuration drift")


def github_client():
    return Api("https://api.github.com", os.environ["GH_TOKEN"])


def cluster_client():
    token = os.environ["RAHTI_RELEASE_TOKEN"]
    try:
        payload = token.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        remaining = claims["exp"] - time.time()
        if claims["sub"] != "system:serviceaccount:awap-rio:rio-github-release" or not 1800 < remaining < 40 * 86400:
            raise ValueError()
    except (ValueError, KeyError, IndexError):
        raise Stop("Use the dedicated expiring release identity; renew if necessary") from None
    # The API validates the JWT signature/audience; local claims only guard misuse
    # of a personal or accidentally long-lived credential.
    return Cluster(Api(RAHTI, token))


def save(path, value):
    path.write_text(json.dumps(value, indent=2) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["source", "prepare", "deploy", "fingerprint"])
    parser.add_argument("--directory", type=Path, required=True)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    os.umask(0o077)
    args.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if args.command == "fingerprint":
        print(guarded_hash(root))
        return
    sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
    github = github_client()
    if args.command == "source":
        event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
        run_id = event.get("workflow_run", {}).get("id") or event.get("inputs", {}).get("ci_run_id")
        eligible = validate_run(github, run_id, sha)
        save(args.directory / "source.json", {"sha": sha, "runId": run_id, "eligible": eligible})
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            output.write("eligible=" + str(eligible).lower() + "\n")
        if not eligible:
            print("Superseded CI source; skipping release")
        return
    source = json.loads((args.directory / "source.json").read_text())
    if source != {"sha": sha, "runId": source["runId"], "eligible": True}:
        raise Stop("Missing verified source gate")
    if not validate_run(github, source["runId"], sha):
        raise Stop("Release source was superseded")
    cluster = cluster_client()
    if args.command == "prepare":
        plan = prepare(cluster, github, root, sha)
        save(args.directory / "plan.json", plan)
        for name, app in plan["apps"].items():
            print(name + ": " + app["previousImage"] + " -> " + app["image"])
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
            summary.write("Release source: `" + sha + "`\n\n")
            for name, app in plan["apps"].items():
                summary.write(f"- {name}: `{app['previousImage']}` → `{app['image']}`\n")
    else:
        plan = json.loads((args.directory / "plan.json").read_text())
        if plan["sha"] != sha or set(plan["apps"]) != set(APPS):
            raise Stop("Unexpected release plan")
        receipt = json.loads((args.directory / "artifact-receipt.json").read_text())
        deploy(cluster, github, root, plan, receipt, public_smoke)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(Stop("Release interrupted")))
    try:
        main()
    except Stop as error:
        # Stop messages are authored here, never raw API/provider responses.
        raise SystemExit(str(error)) from None
    except (KeyError, ValueError, OSError):
        raise SystemExit("Release stopped. Check the image/recovery summary; credentials are omitted.") from None
