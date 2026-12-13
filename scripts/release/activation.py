#!/usr/bin/env python3
"""Prepare private RBAC/baseline review files from clean, merged source. No writes to services."""
import argparse
import json
import os
from pathlib import Path
import subprocess

from automatic import (
    APPS, NAMESPACE, ORIGINS, RAHTI, REPOSITORY, REQUIRED_SCHEMA_REVISION,
    checked_image, guarded_hash, spec_hash,
)


def objects(policy):
    rules = [
        {"apiGroups": ["apps"], "resources": ["deployments"], "resourceNames": list(APPS), "verbs": ["get", "patch"]},
        {"apiGroups": [""], "resources": ["pods"], "verbs": ["get", "list"]},
        {"apiGroups": [""], "resources": ["configmaps"], "resourceNames": ["rio-release-baseline"], "verbs": ["get"]},
        {"apiGroups": ["build.openshift.io"], "resources": ["builds"], "verbs": ["get", "list"]},
        {"apiGroups": ["image.openshift.io"], "resources": ["imagestreamimages"], "verbs": ["get"]},
        {"apiGroups": ["image.openshift.io"], "resources": ["imagestreams/layers"], "resourceNames": list(APPS.values()), "verbs": ["get"]},
    ]
    metadata = {"name": "rio-github-release", "namespace": NAMESPACE}
    return {"apiVersion": "v1", "kind": "List", "items": [
        {"apiVersion": "v1", "kind": "ServiceAccount", "metadata": metadata, "automountServiceAccountToken": False},
        {"apiVersion": "rbac.authorization.k8s.io/v1", "kind": "Role", "metadata": metadata, "rules": rules},
        {"apiVersion": "rbac.authorization.k8s.io/v1", "kind": "RoleBinding", "metadata": metadata,
         "roleRef": {"apiGroup": "rbac.authorization.k8s.io", "kind": "Role", "name": "rio-github-release"},
         "subjects": [{"kind": "ServiceAccount", "name": "rio-github-release", "namespace": NAMESPACE}]},
        {"apiVersion": "v1", "kind": "ConfigMap", "metadata": {"name": "rio-release-baseline", "namespace": NAMESPACE},
         "data": {"policy.json": json.dumps(policy, sort_keys=True)}},
    ]}


def read(*args):
    result = subprocess.run(args, capture_output=True, text=True, timeout=30)
    if result.returncode:
        raise SystemExit("Activation preparation failed; check authenticated read access")
    return result.stdout


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    output = args.output.resolve()
    if output.is_relative_to(root) and not output.is_relative_to(root / ".local"):
        raise SystemExit("Use a private .local or external output directory")
    if read("git", "-C", str(root), "status", "--porcelain").strip():
        raise SystemExit("Commit/review/merge the source first; do not baseline unfinished changes")
    main = json.loads(read("gh", "api", "repos/" + REPOSITORY + "/commits/main"))
    if main["commit"]["tree"]["sha"] != read("git", "-C", str(root), "rev-parse", "HEAD^{tree}").strip():
        raise SystemExit("Checkout tree is not the reviewed remote main")
    if read("oc", "config", "view", "--minify", "-o", "jsonpath={.clusters[0].cluster.server}").strip() != RAHTI:
        raise SystemExit("Select the approved Rahti cluster first")
    if read("oc", "project", "-q").strip() != NAMESPACE:
        raise SystemExit("Select the approved project first")
    deployments = {name: json.loads(read("oc", "get", "deployment", name, "-n", NAMESPACE, "-o", "json")) for name in APPS}
    for name, deployment in deployments.items():
        checked_image(deployment, name)
    policy = {"version": 1, "schemaRevision": REQUIRED_SCHEMA_REVISION, "guardedTreeSha256": guarded_hash(root),
              "approvedSource": main["sha"], "origins": ORIGINS, "paymentsEnabled": True,
              "deploymentSpecs": {name: spec_hash(value) for name, value in deployments.items()}}
    os.umask(0o077)
    output.mkdir(parents=True, mode=0o700, exist_ok=False)
    (output / "PROPOSED-resources.json").write_text(json.dumps(objects(policy), indent=2) + "\n")
    (output / "baseline.json").write_text(json.dumps(policy, indent=2) + "\n")
    (output / "PROPOSED-environment.json").write_text(json.dumps({
        "deployment_branch_policy": {"protected_branches": False, "custom_branch_policies": True},
        "prevent_self_review": False, "reviewers": [], "can_admins_bypass": False,
    }, indent=2) + "\n")
    print("Prepared RBAC, baseline and environment review; nothing applied and no token created.")
    print(f"An operator must separately verify the actual {REQUIRED_SCHEMA_REVISION} migration ledger/checksums and runtime baseline.")


if __name__ == "__main__":
    main()
