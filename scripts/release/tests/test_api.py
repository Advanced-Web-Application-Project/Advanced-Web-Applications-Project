"""Exercise the actual API URL boundary, including GitHub commit comparisons."""
import io
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from automatic import Api, REPOSITORY, Stop


class ApiPaths(unittest.TestCase):
    def setUp(self):
        self.api = Api("https://api.github.com", "synthetic-test-token")
        self.api.opener = Mock()
        self.api.opener.open.side_effect = lambda *args, **kwargs: io.BytesIO(b'{"status":"ahead"}')

    def test_real_transport_accepts_github_base_three_dots_head_range(self):
        path = "/repos/" + REPOSITORY + "/compare/" + "a" * 40 + "..." + "b" * 40
        self.assertEqual(self.api.call(path), {"status": "ahead"})
        request = self.api.opener.open.call_args.args[0]
        self.assertEqual(request.full_url, "https://api.github.com" + path)
        self.assertEqual(request.get_method(), "GET")

    def test_query_parameters_and_image_digests_are_preserved(self):
        for path in ["/api/v1/namespaces/awap-rio/pods?labelSelector=app%3Dbackend",
                     "/apis/image.openshift.io/v1/namespaces/awap-rio/imagestreamimages/backend@sha256:" + "a" * 64]:
            with self.subTest(path=path):
                self.api.call(path)
                self.assertEqual(self.api.opener.open.call_args.args[0].full_url, "https://api.github.com" + path)

    def test_traversal_external_targets_fragments_and_control_characters_never_reach_transport(self):
        for path in ["https://other.invalid/private", "//other.invalid/private", "/api/../secrets",
                     "/api/./secrets", "/api/%2e%2e/secrets", "/api/a%2f..%2fsecrets",
                     "/%2fother.invalid/private", "/api\\..\\secrets", "/api/%5c../secrets",
                     "/api/private#fragment", "/api/private\n"]:
            with self.subTest(path=path), self.assertRaises(Stop):
                self.api.call(path)
        self.api.opener.open.assert_not_called()


if __name__ == "__main__":
    unittest.main()
