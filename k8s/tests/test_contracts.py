"""Source contract checks; these do not contact or validate a live cluster."""
import json
from pathlib import Path
import unittest
import yaml

ROOT = Path(__file__).resolve().parents[2]
K8S = ROOT / "k8s"

def load(name):
    return yaml.safe_load((K8S / name).read_text(encoding="utf-8-sig"))

class DeploymentContracts(unittest.TestCase):
    def test_build_sources_contexts_and_external_webhook_credentials(self):
        builds = list(yaml.safe_load_all((K8S / "buildconfig-docker-build-example.yaml").read_text()))
        self.assertEqual(len(builds), 3)
        self.builds = builds
        for build in builds:
            spec = build["spec"]
            self.assertEqual(spec["source"]["git"], {"uri": "https://github.com/Advanced-Web-Application-Project/Advanced-Web-Applications-Project.git", "ref": "main"})
            context = spec["source"]["contextDir"]
            self.assertTrue((ROOT / context / "Dockerfile").is_file())
            webhook = next(t["github"] for t in spec["triggers"] if t["type"] == "GitHub")
            self.assertEqual(set(webhook), {"secretReference"})
            self.assertEqual(webhook["secretReference"]["name"], build["metadata"]["name"] + "-webhook")
            if context in ["frontend", "admin-frontend"]:
                self.assertIn({"name": "VITE_API_BASE_URL", "value": "/api"}, spec["strategy"]["dockerStrategy"]["buildArgs"])

    def test_build_outputs_deployment_images_and_reviewed_promotion_agree(self):
        builds = list(yaml.safe_load_all((K8S / "buildconfig-docker-build-example.yaml").read_text()))
        for name, filename in [("frontend", "frontend_deployment.yaml"), ("admin-frontend", "admin_frontend_deployment.yaml"), ("backend", "backend_deployment.yaml")]:
            dep = load(filename)
            build = next(b for b in builds if b["metadata"]["name"] == name + "-build")
            tag = build["spec"]["output"]["to"]["name"]
            container = dep["spec"]["template"]["spec"]["containers"][0]
            self.assertTrue(container["image"].endswith("/" + tag))
            stream_file = {"frontend": "frontend_imagestream.yaml", "admin-frontend": "admin_frontend_imagestream.yaml", "backend": "backend_imagestream.yaml"}[name]
            self.assertEqual(load(stream_file)["metadata"]["name"], tag.split(":")[0])
            trigger, = json.loads(dep["metadata"]["annotations"]["image.openshift.io/triggers"])
            self.assertEqual(trigger["from"], {"kind": "ImageStreamTag", "name": tag})
            self.assertTrue(trigger["paused"], "Unreviewed builds must not promote automatically")
            self.assertIn('@.name=="' + container["name"] + '"', trigger["fieldPath"])

    def test_staff_service_route_and_proxy_keep_api_paths_and_https(self):
        dep, service, route = (load(p) for p in ["admin_frontend_deployment.yaml", "admin_frontend_service.yaml", "admin_frontend_route.yaml"])
        labels = dep["spec"]["template"]["metadata"]["labels"]
        self.assertTrue(all(labels.get(k) == v for k, v in service["spec"]["selector"].items()))
        self.assertEqual(route["spec"]["to"]["name"], service["metadata"]["name"])
        self.assertEqual(route["spec"]["port"]["targetPort"], service["spec"]["ports"][0]["targetPort"])
        self.assertEqual(route["spec"]["tls"], {"termination": "edge", "insecureEdgeTerminationPolicy": "Redirect"})
        nginx = (ROOT / "admin-frontend/nginx.conf").read_text()
        self.assertIn("proxy_pass http://backend:3000;", nginx)
        self.assertIn("proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;", nginx)
        self.assertIn("proxy_set_header X-Forwarded-Proto https;", nginx)
        self.assertIn("proxy_set_header X-Forwarded-Host $host;", nginx)

    def test_customer_service_route_and_production_api_path(self):
        dep, service, route = (load(p) for p in ["frontend_deployment.yaml", "frontend_service.yaml", "frontend_route.yaml"])
        self.assertEqual(service["spec"]["selector"], dep["spec"]["template"]["metadata"]["labels"])
        self.assertEqual(route["spec"]["to"]["name"], service["metadata"]["name"])
        self.assertEqual(route["spec"]["port"]["targetPort"], service["spec"]["ports"][0]["targetPort"])
        self.assertEqual(route["spec"]["tls"], {"termination": "edge", "insecureEdgeTerminationPolicy": "Redirect"})
        nginx = (ROOT / "frontend/nginx.conf").read_text()
        self.assertIn("location ^~ /api/ {", nginx)
        self.assertIn("proxy_pass http://backend:3000;", nginx)
        self.assertNotIn("proxy_pass http://backend:3000/;", nginx, "Preserve the /api prefix")
        self.assertIn("proxy_set_header X-Forwarded-Proto https;", nginx)
        self.assertIn("proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;", nginx)
        self.assertIn('add_header Cache-Control "no-store" always;', nginx)
        self.assertIn("try_files $uri $uri/ /index.html;", nginx)
        docker = (ROOT / "frontend/Dockerfile").read_text()
        self.assertIn("ARG VITE_API_BASE_URL=/api", docker)
        self.assertIn("ENV VITE_API_BASE_URL=$VITE_API_BASE_URL", docker)

    def test_runtime_values_are_external_and_timezone_is_explicit(self):
        container = load("backend_deployment.yaml")["spec"]["template"]["spec"]["containers"][0]
        env = {item["name"]: item for item in container["env"]}
        self.assertEqual(env["TZ"]["value"], "Europe/Helsinki")
        self.assertEqual(env["NODE_ENV"]["value"], "production")
        for key in ["DATABASE_URL", "STAFF_SESSION_SECRET"]:
            self.assertEqual(env[key]["valueFrom"]["secretKeyRef"], {"name": "rio-backend-runtime", "key": key})
        for key in ["FRONTEND_URL", "STAFF_FRONTEND_URL", "STAFF_TRUST_PROXY_CIDRS"]:
            self.assertEqual(env[key]["valueFrom"]["configMapKeyRef"], {"name": "rio-runtime", "key": key})
        self.assertNotIn("STAFF_TRUST_PROXY_HOPS", env)
        for app in ["backend", "admin-frontend", "frontend"]:
            ignore = (ROOT / app / ".dockerignore").read_text().splitlines()
            self.assertIn(".env", ignore)
            self.assertIn(".env.*", ignore)

if __name__ == "__main__":
    unittest.main()
