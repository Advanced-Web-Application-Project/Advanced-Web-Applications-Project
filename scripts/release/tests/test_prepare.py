"""Exercise guarded release preparation with synthetic resources, never a cluster."""
import copy
import importlib.util
import json
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("prepare", Path(__file__).resolve().parents[1] / "prepare.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


def resources():
    dep = {"metadata": {"name": "frontend", "namespace": "awap-rio", "uid": "dep-id", "resourceVersion": "7",
                        "annotations": {"image.openshift.io/triggers": json.dumps([{
                            "from": {"kind": "ImageStreamTag", "name": "frontend:latest"},
                            "fieldPath": 'spec.template.spec.containers[?(@.name=="frontend")].image'}])}},
           "spec": {"template": {"spec": {"containers": [{"name": "frontend", "image":
               "image-registry.openshift-image-registry.svc:5000/awap-rio/frontend@sha256:" + "a" * 64}]}}}}
    build = {"metadata": {"name": "frontend-build", "namespace": "awap-rio", "uid": "build-id", "resourceVersion": "9"},
             "spec": {"source": {"contextDir": "frontend", "git": {
                 "uri": "https://github.com/Santsu4/Advanced-Web-Applications-Project", "ref": "main"}},
                 "output": {"to": {"kind": "ImageStreamTag", "name": "frontend:v1"}},
                 "triggers": [{"type": "ConfigChange"}, {"type": "GitHub", "github": {"secret": "SENSITIVE-SENTINEL"}},
                              {"type": "ConfigChange"}]}}
    return dep, build


class ReleasePreparation(unittest.TestCase):
    def test_scoped_patches_keep_image_and_webhook_credentials_out(self):
        dep, build = resources()
        original = copy.deepcopy((dep, build))
        pause, patch = release.prepare("frontend", "frontend", "frontend", dep, build)
        self.assertEqual((dep, build), original)
        self.assertEqual(pause[:2], release.guards(dep))
        self.assertTrue(json.loads(pause[-1]["value"])[0]["paused"])
        self.assertNotIn("SENSITIVE-SENTINEL", json.dumps(patch))
        self.assertFalse(any(p["path"].endswith("/image") for p in pause + patch))
        self.assertEqual([p["path"] for p in patch if p["op"] == "remove"], ["/spec/triggers/2", "/spec/triggers/0"])
        self.assertEqual(patch[2]["value"], {"uri": release.SOURCE, "ref": "main"})
        self.assertEqual(patch[3]["value"], "frontend:latest")

    def test_refuses_unexpected_namespace_source_context_and_target(self):
        changes = [
            lambda d, b: d["metadata"].update(namespace="other-project"),
            lambda d, b: b["spec"]["source"]["git"].update(uri="https://token@github.com/unknown/repo"),
            lambda d, b: b["spec"]["source"]["git"].update(ref="other-branch"),
            lambda d, b: b["spec"]["source"].update(contextDir="backend"),
            lambda d, b: b["spec"]["output"]["to"].update(namespace="other-project"),
            lambda d, b: b["spec"]["output"]["to"].update(name="backend:latest"),
            lambda d, b: d["spec"]["template"]["spec"]["containers"][0].update(image="external/image:latest"),
            lambda d, b: d["metadata"]["annotations"].update({"image.openshift.io/triggers": "[]"}),
        ]
        for change in changes:
            with self.subTest(change=change):
                dep, build = resources()
                change(dep, build)
                with self.assertRaises(ValueError):
                    release.prepare("frontend", "frontend", "frontend", dep, build)

    def test_canonical_source_without_config_trigger_is_supported(self):
        dep, build = resources()
        build["spec"]["source"]["git"] = {"uri": release.SOURCE, "ref": "main"}
        build["spec"]["triggers"] = [build["spec"]["triggers"][1]]
        _, patch = release.prepare("frontend", "frontend", "frontend", dep, build)
        self.assertFalse(any(p["op"] == "remove" for p in patch))


if __name__ == "__main__":
    unittest.main()
