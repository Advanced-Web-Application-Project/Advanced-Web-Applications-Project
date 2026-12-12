#!/usr/bin/env python3
"""Exercise the exact candidate containers against the runner's disposable DB."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import time
import urllib.error
import urllib.request

from automatic import APPS, Stop, provenance, save

LOCAL_ORIGINS = {"frontend": "https://customer.example.invalid", "admin-frontend": "https://staff.example.invalid"}


def docker(*args, env=None):
    result = subprocess.run(["docker", *args], env=env, capture_output=True, timeout=180)
    if result.returncode:
        raise Stop("Candidate container operation failed: " + args[0])
    return result.stdout.decode()


def get(path, origin, port=8080, expected=200):
    request = urllib.request.Request(f"http://127.0.0.1:{port}" + path,
                                     headers={"Origin": origin, "X-Forwarded-Proto": "https", "Cache-Control": "no-cache"})
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            status, body, headers = response.status, response.read(8 * 1024 * 1024), response.headers
    except urllib.error.HTTPError as error:
        status, body, headers = error.code, error.read(65536), error.headers
    if status != expected:
        raise Stop("Candidate HTTP contract failed: " + path)
    return body, headers


def frontend_check(name, port=8080):
    origin = LOCAL_ORIGINS[name]
    request = lambda path, expected=200: get(path, origin, port=port, expected=expected)
    body, headers = request("/")
    if "no-store" not in headers.get("Cache-Control", ""):
        raise Stop("Candidate HTML needs no-store")
    paths = re.findall(r'(?:src|href)=["\'](/assets/[^"\']+)["\']', body.decode())
    if not paths or not any(p.endswith(".js") for p in paths):
        raise Stop("Candidate HTML has no built assets")
    assets = {}
    for path in paths:
        if not re.fullmatch(r"/assets/[A-Za-z0-9._/-]+", path) or ".." in path:
            raise Stop("Unexpected candidate asset path")
        asset, _ = request(path)
        assets[path] = hashlib.sha256(asset).hexdigest()
    deep_link = "/account/sign-in" if name == "frontend" else "/screenings"
    if request(deep_link)[0] != body:
        raise Stop("Candidate deep-link fallback failed")
    request("/assets/rio-release-absent.js", expected=404)
    if name == "frontend":
        request("/api", expected=404)
    # The disposable database has migrations but no programme/location fixtures.
    # RIO intentionally returns a JSON 404 for an empty city list.
    cities = json.loads(request("/api/cities", expected=404)[0])
    if cities != {"success": False, "error": "No cities found"}:
        raise Stop("Candidate empty-city proxy contract failed")
    films = json.loads(request("/api/films")[0])
    if films.get("success") is not True or not isinstance(films.get("data"), list):
        raise Stop("Candidate proxy/API contract failed")
    request("/api/" + ("customer" if name == "frontend" else "staff") + "/session", expected=401)
    return assets


def wait_http(port, origin):
    for _ in range(30):
        try:
            body, _ = get("/api/films", origin, port=port)
            data = json.loads(body)
            if data.get("success") is True and isinstance(data.get("data"), list):
                return
        except (Stop, urllib.error.URLError, TimeoutError, ValueError):
            pass
        time.sleep(1)
    raise Stop("Candidate container did not start")


def check(plan):
    # Native runner DB, initialized by the shared CI helper. No live URL allowed.
    if os.environ.get("DATABASE_URL") != "postgresql://rio_ci@127.0.0.1:55439/rio_test_ci":
        raise Stop("Container checks require the disposable runner database")
    receipt = {"sha": plan["sha"], "verifiedImages": {}, "assets": {}, "html": {}}
    names = ["rio-release-backend", "rio-release-frontend", "rio-release-admin-frontend"]
    try:
        for name, candidate in plan["apps"].items():
            image = candidate["pullImage"]
            print("Checking exact candidate image: " + name, flush=True)
            docker("pull", image)
            metadata = json.loads(docker("image", "inspect", image))[0]
            provenance(metadata["Config"].get("Labels", {}), plan["sha"], name)
            if image not in metadata.get("RepoDigests", []):
                raise Stop("Pulled container digest differs from approved image")
            receipt["verifiedImages"][name] = candidate["digest"]
        env = {**os.environ, "NODE_ENV": "production", "PORT": "3000", "TZ": "Europe/Helsinki",
               "FRONTEND_URL": LOCAL_ORIGINS["frontend"], "STAFF_FRONTEND_URL": LOCAL_ORIGINS["admin-frontend"],
               "STAFF_SESSION_SECRET": secrets.token_urlsafe(32), "CUSTOMER_SESSION_SECRET": secrets.token_urlsafe(32),
               "STAFF_TRUST_PROXY_CIDRS": "127.0.0.1/32", "STAFF_TRUST_PROXY_HOPS": "0", "STRIPE_PAYMENTS_ENABLED": "false"}
        allowed = ["DATABASE_URL", "NODE_ENV", "PORT", "TZ", "FRONTEND_URL", "STAFF_FRONTEND_URL", "STAFF_SESSION_SECRET",
                   "CUSTOMER_SESSION_SECRET", "STAFF_TRUST_PROXY_CIDRS", "STAFF_TRUST_PROXY_HOPS", "STRIPE_PAYMENTS_ENABLED"]
        flags = [value for key in allowed for value in ["--env", key]]
        # Host networking is Linux-runner-only and reaches the ephemeral native DB.
        # No host mounts, Docker socket, Rahti token, SMTP or provider keys enter containers.
        docker("run", "--detach", "--name", names[0], "--network", "host", *flags, plan["apps"]["backend"]["pullImage"], env=env)
        print("Checking candidate backend readiness", flush=True)
        wait_http(3000, LOCAL_ORIGINS["frontend"])
        for name in ["frontend", "admin-frontend"]:
            container = "rio-release-" + name
            docker("run", "--detach", "--name", container, "--network", "host", "--add-host", "backend:127.0.0.1", plan["apps"][name]["pullImage"])
            try:
                print("Checking candidate frontend contracts: " + name, flush=True)
                wait_http(8080, LOCAL_ORIGINS[name])
                receipt["assets"][name] = frontend_check(name)
                receipt["html"][name] = hashlib.sha256(get("/", LOCAL_ORIGINS[name])[0]).hexdigest()
            finally:
                docker("rm", "--force", container)
        return receipt
    finally:
        # Best effort for owned containers only; never remove arbitrary runner resources.
        for name in names:
            subprocess.run(["docker", "rm", "--force", name], capture_output=True, check=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, required=True)
    args = parser.parse_args()
    try:
        result = check(json.loads((args.directory / "plan.json").read_text()))
        save(args.directory / "artifact-receipt.json", result)
        print("Exact candidate containers passed disposable database/proxy/static checks")
    except Stop as error:
        # Authored phase/path errors are safe; never print raw Docker logs/env.
        raise SystemExit(str(error) + "; no promotion authorized") from None
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        raise SystemExit("Candidate artifact checks failed; no promotion authorized") from None
