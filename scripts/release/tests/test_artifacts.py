"""Exercise artifact HTTP checks through a real ephemeral local server."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hashlib
import threading
import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import artifacts
from automatic import Stop


class Handler(BaseHTTPRequestHandler):
    broken = None

    def do_GET(self):
        status = 200
        body = b'<html><script src="/assets/app.js"></script></html>'
        if self.path == '/assets/app.js':
            body = b'console.log("fixture");'
            if self.broken == 'asset':
                status = 404
        elif self.path.startswith('/assets/') or self.path == '/api':
            status = 404
        elif self.path.endswith('/session'):
            status = 401
        elif self.path.startswith('/api/'):
            body = b'{"success":true,"data":[]}'
            if self.broken == 'proxy':
                body = b'<html>incorrect API fallback</html>'
        self.send_response(status)
        if self.broken != 'cache':
            self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


class ArtifactHttpChecks(unittest.TestCase):
    def setUp(self):
        Handler.broken = None
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever)
        self.thread.start()
        self.addCleanup(self.close)

    def close(self):
        self.server.shutdown()
        self.thread.join()
        self.server.server_close()

    def test_hashes_actual_served_asset_and_checks_deep_link_proxy_and_session(self):
        result = artifacts.frontend_check('frontend', self.server.server_port)
        self.assertEqual(result, {'/assets/app.js': hashlib.sha256(b'console.log("fixture");').hexdigest()})

    def test_missing_asset_cache_policy_and_html_api_fallback_fail_closed(self):
        for fault in ['asset', 'cache', 'proxy']:
            with self.subTest(fault=fault):
                Handler.broken = fault
                with self.assertRaises((Stop, ValueError)):
                    artifacts.frontend_check('frontend', self.server.server_port)


if __name__ == '__main__':
    unittest.main()
