#!/usr/bin/env python3
"""Read awap-rio and prepare selected JSON patches; never apply them."""
import argparse
import json
import os
from pathlib import Path
import subprocess
from urllib.parse import urlparse

PROJECT = "awap-rio"
SOURCE = "https://github.com/Advanced-Web-Application-Project/Advanced-Web-Applications-Project.git"
APPS = (
    ("frontend", "frontend", "frontend"),
    ("admin-frontend", "admin-frontend", "adminfrontend"),
    ("backend", "backend", "backend"),
)


def guards(resource):
    return [
        {"op": "test", "path": "/metadata/uid", "value": resource["metadata"]["uid"]},
        {"op": "test", "path": "/metadata/resourceVersion", "value": resource["metadata"]["resourceVersion"]},
    ]


def prepare(app, context, stream, deployment, build):
    """Reject unexpected targets and never serialize webhook credential fields."""
    for resource, name in [(deployment, app), (build, app + "-build")]:
        if resource["metadata"].get("namespace") != PROJECT or resource["metadata"]["name"] != name:
            raise ValueError("Unexpected resource identity")
    if build["spec"]["source"].get("contextDir") != context:
        raise ValueError("Unexpected build context")
    source = build["spec"]["source"]["git"]
    parsed = urlparse(source["uri"])
    if parsed.scheme != "https" or parsed.netloc != "github.com" or parsed.query or parsed.fragment:
        raise ValueError("Review the unexpected source before preparing changes")
    if parsed.path.removesuffix(".git") not in (
        "/Santsu4/Advanced-Web-Applications-Project",
        "/Advanced-Web-Application-Project/Advanced-Web-Applications-Project",
    ) or source.get("ref") != "main":
        raise ValueError("Unexpected repository or branch")
    output = build["spec"]["output"]["to"]
    if output.get("kind") != "ImageStreamTag" or output.get("namespace", PROJECT) != PROJECT:
        raise ValueError("Unexpected build output target")
    if output["name"].split(":")[0] != stream:
        raise ValueError("Unexpected image stream")
    containers = deployment["spec"]["template"]["spec"]["containers"]
    if len(containers) != 1 or containers[0]["name"] != app:
        raise ValueError("Unexpected deployment containers")
    prefix = f"image-registry.openshift-image-registry.svc:5000/{PROJECT}/{stream}"
    image = containers[0]["image"]
    if not (image.startswith(prefix + "@sha256:") or image.startswith(prefix + ":")):
        raise ValueError("Unexpected deployment image")
    annotations = deployment["metadata"].get("annotations", {})
    triggers = json.loads(annotations["image.openshift.io/triggers"])
    field = f'spec.template.spec.containers[?(@.name=="{app}")].image'
    if len(triggers) != 1 or triggers[0].get("fieldPath") != field:
        raise ValueError("Unexpected image trigger")
    if triggers[0].get("from") != {"kind": "ImageStreamTag", "name": stream + ":latest"}:
        raise ValueError("Unexpected image trigger source")
    triggers[0]["paused"] = True
    dep_patch = guards(deployment) + [{
        "op": "replace", "path": "/metadata/annotations/image.openshift.io~1triggers",
        "value": json.dumps(triggers, separators=(",", ":")),
    }]
    build_patch = guards(build) + [
        {"op": "replace", "path": "/spec/source/git", "value": {"uri": SOURCE, "ref": "main"}},
        {"op": "replace", "path": "/spec/output/to/name", "value": stream + ":latest"},
    ]
    # Remove only ConfigChange entries, in reverse order. Do not copy, replace or
    # print GitHub triggers: legacy objects can contain inline webhook secrets.
    for index in reversed(range(len(build["spec"].get("triggers", [])))):
        if build["spec"]["triggers"][index].get("type") == "ConfigChange":
            build_patch += [
                {"op": "test", "path": f"/spec/triggers/{index}/type", "value": "ConfigChange"},
                {"op": "remove", "path": f"/spec/triggers/{index}"},
            ]
    return dep_patch, build_patch


def read_oc(*args):
    result = subprocess.run(["oc", *args], capture_output=True, text=True, check=False)
    if result.returncode:
        raise RuntimeError("Read-only oc request failed; check authentication and project access")
    return result.stdout


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="New private directory outside the tracked source")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    output = args.output.resolve()
    if output.is_relative_to(root) and not output.is_relative_to(root / ".local"):
        raise ValueError("Use .local or a private directory outside the checkout")
    if read_oc("project", "-q").strip() != PROJECT:
        raise ValueError("Select the approved awap-rio project first")
    files = {}
    inventory = []
    for app, context, stream in APPS:
        dep = json.loads(read_oc("get", "deployment", app, "-n", PROJECT, "-o", "json"))
        build = json.loads(read_oc("get", "buildconfig", app + "-build", "-n", PROJECT, "-o", "json"))
        dep_patch, build_patch = prepare(app, context, stream, dep, build)
        files[app + "-pause.patch.json"] = dep_patch
        files[app + "-build.patch.json"] = build_patch
        inventory.append({"app": app, "runningImage": dep["spec"]["template"]["spec"]["containers"][0]["image"],
                          "source": build["spec"]["source"]["git"], "output": build["spec"]["output"]["to"]["name"],
                          "proposedOutput": stream + ":latest"})
    os.umask(0o077)
    output.mkdir(mode=0o700, parents=True, exist_ok=False)
    for name, value in files.items():
        (output / name).write_text(json.dumps(value, indent=2) + "\n")
    (output / "inventory.json").write_text(json.dumps(inventory, indent=2) + "\n")
    print(f"Prepared {len(files)} guarded patches in {output}. Nothing applied.")
    print("Review authorization and docs/RELEASE-GATES.md before any live operation.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, RuntimeError) as error:
        raise SystemExit(f"Release preparation stopped: {error}") from None
