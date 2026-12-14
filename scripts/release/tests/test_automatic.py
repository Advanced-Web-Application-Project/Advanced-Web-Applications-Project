"""Release gates and recovery use synthetic APIs; no shared targets/credentials."""
import base64
import copy
import hashlib
import io
from contextlib import redirect_stdout
from email.message import Message
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

DIRECTORY = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DIRECTORY))
import automatic as release
import activation

SOURCE = "a" * 40
PREVIOUS = "b" * 40
OLD = "sha256:" + "1" * 64
NEW = "sha256:" + "2" * 64


def deployment(name, digest=OLD):
    return {"metadata": {"name": name, "namespace": release.NAMESPACE, "uid": name + "-uid", "resourceVersion": "1",
                         "generation": 1, "annotations": {"image.openshift.io/triggers": json.dumps([{
                             "from": {"kind": "ImageStreamTag", "name": release.APPS[name] + ":latest"},
                             "fieldPath": f'spec.template.spec.containers[?(@.name=="{name}")].image', "paused": True}])}},
            "spec": {"replicas": 1, "template": {"spec": {"containers": [{"name": name,
                "image": release.INTERNAL + release.APPS[name] + "@" + digest,
                "env": [{"name": "SECRET", "valueFrom": {"secretKeyRef": {"name": "existing", "key": "stable"}}}]}]}}}}


class Github:
    def __init__(self):
        self.sha = SOURCE
        self.run = {"event": "push", "head_branch": "main", "head_repository": {"full_name": release.REPOSITORY},
                    "conclusion": "success", "status": "completed", "head_sha": SOURCE, "workflow_id": 9}
        self.jobs = [{"name": name, "status": "completed", "conclusion": "success"} for name in release.CHECKS]

    def call(self, path):
        if path.endswith("/actions/runs/10"):
            return self.run
        if path.endswith("/actions/workflows/ci.yml"):
            return {"id": 9}
        if "/jobs?" in path:
            return {"total_count": len(self.jobs), "jobs": self.jobs}
        if "/compare/" in path:
            return {"status": "ahead"}
        return {"commit": {"sha": self.sha}}


class Cluster:
    def __init__(self):
        self.deployments = {name: deployment(name) for name in release.APPS}
        self.policy = {"version": 1, "guardedTreeSha256": "baseline", "schemaRevision": "0031", "origins": release.ORIGINS,
                       "paymentsEnabled": True, "deploymentSpecs": {n: release.spec_hash(d) for n, d in self.deployments.items()}}
        self.calls = []
        self.lose_response = None
        self.fail_ready_once = None

    def deployment(self, name):
        return copy.deepcopy(self.deployments[name])

    def baseline(self):
        return copy.deepcopy(self.policy)

    def patch(self, name, operations):
        current = self.deployments[name]
        tests = {op["path"]: op["value"] for op in operations if op["op"] == "test"}
        assert tests["/metadata/uid"] == current["metadata"]["uid"]
        assert tests["/metadata/resourceVersion"] == current["metadata"]["resourceVersion"]
        assert tests["/spec/template/spec/containers/0/image"] == current["spec"]["template"]["spec"]["containers"][0]["image"]
        for op in operations:
            if op["op"] == "replace":
                assert op["path"] == "/spec/template/spec/containers/0/image"
                current["spec"]["template"]["spec"]["containers"][0]["image"] = op["value"]
            elif op["op"] == "add":
                current["metadata"]["annotations"]["rio.cinema/release-source"] = op["value"]
            elif op["op"] == "remove":
                current["metadata"]["annotations"].pop("rio.cinema/release-source")
        current["metadata"]["resourceVersion"] = str(int(current["metadata"]["resourceVersion"]) + 1)
        self.calls.append(name)
        if self.lose_response == name:
            self.lose_response = None
            raise release.Stop("Response lost after committed patch")

    def ready(self, name, digest):
        if self.fail_ready_once == name:
            self.fail_ready_once = None
            raise release.Stop("Readiness failed")
        return self.deployments[name]["spec"]["template"]["spec"]["containers"][0]["image"].endswith("@" + digest)

    def image(self, stream, digest):
        return {"io.openshift.build.commit.id": SOURCE if digest == NEW else PREVIOUS,
                "io.openshift.build.source-context-dir": next(n for n, s in release.APPS.items() if s == stream),
                "io.openshift.build.source-location": "https://github.com/" + release.REPOSITORY}

    def builds(self):
        return [build(name) for name in release.APPS]


def build(name):
    return {"metadata": {"name": name + "-build-1", "creationTimestamp": "2026-12-12T12:00:00Z"},
            "spec": {"revision": {"git": {"commit": SOURCE}},
                     "source": {"contextDir": name, "git": {"uri": "https://github.com/" + release.REPOSITORY + ".git"}},
                     "output": {"to": {"kind": "ImageStreamTag", "name": release.APPS[name] + ":latest"}}},
            "status": {"phase": "Complete", "output": {"to": {"imageDigest": NEW}}}}


class ReleaseChecks(unittest.TestCase):
    def setUp(self):
        self.cluster, self.github = Cluster(), Github()
        self.hash_patch = patch.object(release, "guarded_hash", return_value="baseline")
        self.hash_patch.start()
        self.addCleanup(self.hash_patch.stop)

    def plan(self):
        plan = release.prepare(self.cluster, self.github, Path("."), SOURCE, sleep=lambda _: None, attempts=1)
        receipt = {"sha": SOURCE, "verifiedImages": {n: NEW for n in release.APPS},
                   "assets": {n: {"/assets/app.js": "0" * 64} for n in release.ORIGINS},
                   "html": {n: "0" * 64 for n in release.ORIGINS}}
        return plan, receipt

    def test_only_successful_canonical_main_push_with_exact_jobs_and_sha(self):
        self.assertTrue(release.validate_run(self.github, 10, SOURCE))
        for key, value in [("event", "pull_request"), ("head_repository", {"full_name": "fork/repository"}), ("head_branch", "feature"), ("conclusion", "failure"), ("workflow_id", 42), ("head_sha", PREVIOUS)]:
            with self.subTest(key=key):
                old = self.github.run[key]
                self.github.run[key] = value
                with self.assertRaises(release.Stop):
                    release.validate_run(self.github, 10, SOURCE)
                self.github.run[key] = old
        self.github.jobs[0]["conclusion"] = "skipped"
        with self.assertRaises(release.Stop):
            release.validate_run(self.github, 10, SOURCE)

    def test_newer_main_is_skipped_before_credentials_or_mutations(self):
        self.github.sha = PREVIOUS
        self.assertFalse(release.validate_run(self.github, 10, SOURCE))
        with self.assertRaises(release.Stop):
            self.plan()
        self.assertEqual(self.cluster.calls, [])

    def test_missing_build_wrong_source_and_wrong_tag_never_promote(self):
        for key in ["phase", "source", "tag", "digest"]:
            builds = self.cluster.builds()
            if key == "phase":
                builds[0]["status"]["phase"] = "Running"
            elif key == "source":
                builds[0]["spec"]["source"]["git"]["uri"] = "https://github.com/fork/repo"
            elif key == "tag":
                builds[0]["spec"]["output"]["to"]["name"] = "backend:v2"
            else:
                builds[0]["status"]["output"]["to"]["imageDigest"] = "latest"
            with self.subTest(key=key):
                try:
                    self.assertIsNone(release.select_builds(builds, SOURCE))
                except release.Stop:
                    self.assertEqual(key, "digest")

    def test_schema_runtime_and_promotion_drift_fail_before_patching(self):
        for change in ["schema", "hash", "env", "paused", "trigger-target"]:
            with self.subTest(change=change):
                self.cluster = Cluster()
                if change == "schema":
                    self.cluster.policy["schemaRevision"] = "0023"
                elif change == "hash":
                    self.cluster.policy["guardedTreeSha256"] = "unapproved"
                elif change == "env":
                    self.cluster.deployments["backend"]["spec"]["template"]["spec"]["containers"][0]["env"] = []
                elif change == "trigger-target":
                    annotations = self.cluster.deployments["backend"]["metadata"]["annotations"]
                    triggers = json.loads(annotations["image.openshift.io/triggers"])
                    triggers[0]["fieldPath"] = "spec.template.spec.containers[0].command"
                    annotations["image.openshift.io/triggers"] = json.dumps(triggers)
                else:
                    self.cluster.deployments["backend"]["metadata"]["annotations"]["image.openshift.io/triggers"] = '[{"paused":false}]'
                with self.assertRaises(release.Stop):
                    self.plan()
                self.assertEqual(self.cluster.calls, [])

    def test_current_import_schema_can_prepare_an_approved_release(self):
        # A newly added migration must not outgrow the explicitly reviewed gate.
        migrations = DIRECTORY.parents[1] / "database/migrations"
        self.cluster.policy["schemaRevision"] = max(migrations.glob("*.sql")).name.split("_")[0]
        plan, _ = self.plan()
        self.assertEqual(plan["baseline"]["schemaRevision"], "0031")
        self.assertEqual(self.cluster.calls, [])

    def test_missing_old_and_unknown_schema_revisions_stop_before_builds_or_patches(self):
        for revision in [None, "", "0024", "0027", "0028", "0029", "0030", "0032", 31]:
            with self.subTest(revision=revision):
                self.cluster = Cluster()
                self.cluster.policy["schemaRevision"] = revision
                with patch.object(self.cluster, "builds") as builds:
                    with self.assertRaisesRegex(release.Stop, "Database baseline"):
                        self.plan()
                    builds.assert_not_called()
                self.assertEqual(self.cluster.calls, [])

    def test_activation_prepares_current_schema_without_writing_to_services(self):
        def read(*args):
            if args[0] == "git" and args[3:] == ("status", "--porcelain"):
                return ""
            if args[0] == "git" and args[3:] == ("rev-parse", "HEAD^{tree}"):
                return "tree\n"
            if args[0] == "gh":
                return json.dumps({"sha": SOURCE, "commit": {"tree": {"sha": "tree"}}})
            if args[:4] == ("oc", "config", "view", "--minify"):
                return release.RAHTI
            if args[:3] == ("oc", "project", "-q"):
                return release.NAMESPACE
            if args[:3] == ("oc", "get", "deployment"):
                return json.dumps(self.cluster.deployments[args[3]])
            self.fail("Unexpected command: " + args[0])

        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "review"
            messages = io.StringIO()
            with (
                patch.object(activation, "read", side_effect=read),
                patch.object(activation, "guarded_hash", return_value="baseline"),
                patch.object(sys, "argv", ["activation.py", "--output", str(output)]),
                redirect_stdout(messages),
            ):
                activation.main()
            policy = json.loads((output / "baseline.json").read_text())
            resources = json.loads((output / "PROPOSED-resources.json").read_text())
            config = next(item for item in resources["items"] if item["kind"] == "ConfigMap")
            self.assertEqual(policy["schemaRevision"], "0031")
            self.assertEqual(json.loads(config["data"]["policy.json"]), policy)
            self.assertIn("actual 0031 migration ledger/checksums", messages.getvalue())
            # The generated requirement is still a proposal, not a live schema check.
            self.assertEqual(self.cluster.calls, [])

    def test_exact_images_are_promoted_in_order_and_runtime_refs_preserved(self):
        before = copy.deepcopy(self.cluster.deployments)
        plan, receipt = self.plan()
        release.deploy(self.cluster, self.github, Path("."), plan, receipt, lambda *_: None)
        self.assertEqual(self.cluster.calls, list(release.APPS))
        for name in release.APPS:
            self.assertEqual(release.spec_hash(before[name]), release.spec_hash(self.cluster.deployments[name]))
            self.assertTrue(release.checked_image(self.cluster.deployments[name], name).endswith(NEW))

    def test_untested_image_receipt_is_rejected(self):
        plan, receipt = self.plan()
        receipt["verifiedImages"]["backend"] = OLD
        with self.assertRaises(release.Stop):
            release.deploy(self.cluster, self.github, Path("."), plan, receipt, lambda *_: None)
        self.assertEqual(self.cluster.calls, [])

    def test_smoke_failure_restores_all_prior_images_in_reverse_order(self):
        plan, receipt = self.plan()
        def fail(*_):
            raise release.Stop("Smoke failed")
        with self.assertRaisesRegex(release.Stop, "previous application images restored"):
            release.deploy(self.cluster, self.github, Path("."), plan, receipt, fail)
        self.assertEqual(self.cluster.calls, list(release.APPS) + list(reversed(release.APPS)))
        for name in release.APPS:
            self.assertTrue(release.checked_image(self.cluster.deployments[name], name).endswith(OLD))

    def test_committed_patch_with_lost_response_is_also_rolled_back(self):
        plan, receipt = self.plan()
        self.cluster.lose_response = "backend"
        with self.assertRaisesRegex(release.Stop, "previous application images restored"):
            release.deploy(self.cluster, self.github, Path("."), plan, receipt, lambda *_: None)
        self.assertEqual(self.cluster.calls, ["backend", "backend"])
        self.assertTrue(release.checked_image(self.cluster.deployments["backend"], "backend").endswith(OLD))

    def test_readiness_failure_restores_the_changed_image(self):
        plan, receipt = self.plan()
        self.cluster.fail_ready_once = "backend"
        with self.assertRaisesRegex(release.Stop, "previous application images restored"):
            release.deploy(self.cluster, self.github, Path("."), plan, receipt, lambda *_: None)
        self.assertEqual(self.cluster.calls, ["backend", "backend"])

    def test_plan_and_receipt_cannot_substitute_an_unverified_image(self):
        plan, receipt = self.plan()
        plan["apps"]["backend"]["digest"] = OLD
        plan["apps"]["backend"]["image"] = release.INTERNAL + "backend@" + OLD
        receipt["verifiedImages"]["backend"] = OLD
        with self.assertRaisesRegex(release.Stop, "build provenance"):
            release.deploy(self.cluster, self.github, Path("."), plan, receipt, lambda *_: None)
        self.assertEqual(self.cluster.calls, [])

    def test_new_main_mid_rollout_rolls_back_before_promoting_more_images(self):
        plan, receipt = self.plan()
        original = self.cluster.ready
        def ready(name, digest):
            if name == "backend" and digest == NEW:
                self.github.sha = PREVIOUS
            return original(name, digest)
        self.cluster.ready = ready
        with self.assertRaisesRegex(release.Stop, "previous application images restored"):
            release.deploy(self.cluster, self.github, Path("."), plan, receipt, lambda *_: None)
        self.assertEqual(self.cluster.calls, ["backend", "backend"])

    def test_external_image_change_is_not_overwritten_by_rollback(self):
        plan, receipt = self.plan()
        def fail(*_):
            self.cluster.deployments["frontend"]["spec"]["template"]["spec"]["containers"][0]["image"] = release.INTERNAL + "frontend@sha256:" + "3" * 64
            raise release.Stop("External change")
        with self.assertRaisesRegex(release.Stop, "manual image recovery required: frontend"):
            release.deploy(self.cluster, self.github, Path("."), plan, receipt, fail)
        self.assertTrue(release.checked_image(self.cluster.deployments["frontend"], "frontend").endswith("3" * 64))

    def test_personal_wrong_account_expired_and_long_lived_tokens_are_rejected(self):
        subject = "system:serviceaccount:awap-rio:rio-github-release"
        for account, expires, accepted in [(subject, 86400, True), ("personal-user", 86400, False),
                                           (subject, 100, False), (subject, 90 * 86400, False)]:
            claims = base64.urlsafe_b64encode(json.dumps({"sub": account, "exp": 1000 + expires}).encode()).decode().rstrip("=")
            with self.subTest(account=account, expires=expires), patch.dict(release.os.environ, {"RAHTI_RELEASE_TOKEN": "header." + claims + ".signature"}), patch.object(release.time, "time", return_value=1000):
                if accepted:
                    self.assertIsInstance(release.cluster_client(), release.Cluster)
                else:
                    with self.assertRaises(release.Stop):
                        release.cluster_client()

    def test_hosted_smoke_rejects_a_different_html_or_asset_and_payment_flag(self):
        plan, receipt = self.plan()
        html, asset = b"tested html", b"tested asset"
        receipt["html"] = {n: hashlib.sha256(html).hexdigest() for n in release.ORIGINS}
        receipt["assets"] = {n: {"/assets/app.js": hashlib.sha256(asset).hexdigest()} for n in release.ORIGINS}
        failure = None
        def get(origin, path, expected=200):
            headers = Message()
            headers.add_header("Cache-Control", "no-store")
            if path == "/":
                return (b"wrong html" if failure == "html" else html), headers
            if path == "/assets/app.js":
                return (b"wrong asset" if failure == "asset" else asset), headers
            if path == "/api/payments/config":
                return json.dumps({"data": {"enabled": failure != "payments"}}).encode(), headers
            return b'{"success":true,"data":[]}', headers
        with patch.object(release, "http_get", side_effect=get):
            release.public_smoke(plan, receipt)
            for failure in ["html", "asset", "payments"]:
                with self.subTest(failure=failure), self.assertRaises(release.Stop):
                    release.public_smoke(plan, receipt)

    def test_rbac_cannot_read_secrets_exec_create_pods_or_manage_database(self):
        items = activation.objects(self.cluster.policy)["items"]
        role = next(x for x in items if x["kind"] == "Role")
        for rule in role["rules"]:
            self.assertFalse(set(rule["verbs"]) & {"create", "delete", "update", "*"})
            self.assertFalse(set(rule["resources"]) & {"secrets", "pods/exec", "serviceaccounts/token", "*"})
        deployments = next(x for x in role["rules"] if x["resources"] == ["deployments"])
        self.assertEqual(set(deployments["resourceNames"]), set(release.APPS))
        self.assertNotIn("db", deployments["resourceNames"])
        self.assertFalse(items[0]["automountServiceAccountToken"])

    def test_fingerprint_detects_contract_changes_and_ignores_local_credentials(self):
        self.hash_patch.stop()
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "database/migrations").mkdir(parents=True)
            (root / "database/migrations/0024.sql").write_text("old schema")
            (root / "backend").mkdir()
            (root / "backend/.env").write_text("SECRET=never-include")
            with patch.object(release.subprocess, "check_output", return_value=b'database/migrations/0024.sql\0backend/.env\0'):
                first = release.guarded_hash(root)
                (root / "backend/.env").write_text("SECRET=changed")
                self.assertEqual(first, release.guarded_hash(root))
                (root / "database/migrations/0024.sql").write_text("changed schema")
                self.assertNotEqual(first, release.guarded_hash(root))
        self.hash_patch.start()


if __name__ == "__main__":
    unittest.main()
