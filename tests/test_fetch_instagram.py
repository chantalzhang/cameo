import contextlib
from copy import deepcopy
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError

from scripts.fetch_instagram import (
    FetchError, fetch_reels, main, normalize_reels, parse_profile,
)


FIXTURE = json.loads(
    (Path(__file__).parent / "fixtures/apify_reels.json").read_text()
)


class ProfileTests(unittest.TestCase):
    def test_username_and_profile_urls(self):
        for value in (
            "designer", "@designer", "https://instagram.com/designer",
            "https://www.instagram.com/designer/?igsh=example",
        ):
            with self.subTest(value=value):
                self.assertEqual(parse_profile(value), "designer")

    def test_rejects_non_profiles(self):
        for value in (
            "", "https://evil.com/designer", "https://instagram.com.evil.com/a",
            "https://www.instagram.com/reel/ABC/", "https://instagram.com/p/ABC",
            "http://instagram.com/designer", "name/extra", "@bad name",
            "https://user@instagram.com/name", "https://instagram.com/explore/",
        ):
            with self.subTest(value=value), self.assertRaises(ValueError):
                parse_profile(value)


class NormalizeTests(unittest.TestCase):
    def test_minimal_feed_record(self):
        posts, skipped = normalize_reels(FIXTURE)
        self.assertEqual(skipped, 0)
        self.assertEqual(posts, [{
            "id": "DEMO_reel-1",
            "platform": "instagram",
            "url": "https://www.instagram.com/reel/DEMO_reel-1/",
            "creator": {
                "username": "cameo_demo_designer",
                "name": "CAMEO Demo Designer",
                "profile_url": "https://www.instagram.com/cameo_demo_designer/",
            },
            "caption": "Fictional garment-making example. #fashiondesign",
        }])

    def test_url_fallback_and_missing_optional_fields(self):
        posts, _ = normalize_reels([{
            "url": "https://www.instagram.com/reel/ABC_123/",
            "ownerUsername": "demo",
        }])
        self.assertEqual(posts[0]["id"], "ABC_123")
        self.assertEqual(posts[0]["caption"], "")
        self.assertEqual(posts[0]["creator"]["name"], "")

    def test_duplicates(self):
        posts, skipped = normalize_reels(FIXTURE + FIXTURE)
        self.assertEqual(len(posts), 1)
        self.assertEqual(skipped, 0)

    def test_skips_invalid_and_provider_errors(self):
        invalid = [
            None, {"error": "private_profile"}, {},
            {"shortCode": "../bad", "ownerUsername": "demo"},
            {"shortCode": "ABC", "ownerUsername": "bad/name"},
            {"shortCode": "ABC", "ownerUsername": "demo", "caption": []},
            {"url": "https://evil.com/reel/ABC/", "ownerUsername": "demo"},
        ]
        posts, skipped = normalize_reels(invalid + FIXTURE)
        self.assertEqual(len(posts), 1)
        self.assertEqual(skipped, len(invalid))

    def test_empty(self):
        self.assertEqual(normalize_reels([]), ([], 0))


class FetchTests(unittest.TestCase):
    @patch("scripts.fetch_instagram.urlopen")
    def test_request_and_dataset(self, urlopen):
        urlopen.return_value.__enter__.return_value = io.StringIO(json.dumps(FIXTURE))
        self.assertEqual(fetch_reels("demo", 3, "secret-token"), FIXTURE)
        request = urlopen.call_args.args[0]
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(request.get_header("Authorization"), "Bearer secret-token")
        self.assertNotIn("secret-token", request.full_url)
        self.assertEqual(json.loads(request.data), {
            "username": ["demo"],
            "resultsLimit": 3,
            "includeSharesCount": False,
            "includeTranscript": False,
            "includeDownloadedVideo": False,
        })
        self.assertEqual(urlopen.call_args.kwargs["timeout"], 150)

    @patch("scripts.fetch_instagram.urlopen")
    def test_http_failures(self, urlopen):
        for code, message in (
            (401, "denied access"), (403, "denied access"),
            (408, "timed out"), (504, "timed out"),
            (429, "HTTP 429"), (500, "HTTP 500"),
        ):
            with self.subTest(code=code):
                urlopen.side_effect = HTTPError("https://api.apify.com", code, "", {}, None)
                with self.assertRaisesRegex(FetchError, message):
                    fetch_reels("demo", 3, "secret-token")

    @patch("scripts.fetch_instagram.urlopen")
    def test_network_failures(self, urlopen):
        for error in (URLError("offline"), TimeoutError()):
            urlopen.side_effect = error
            with self.assertRaisesRegex(FetchError, "run may already have started"):
                fetch_reels("demo", 3, "secret-token")

    @patch("scripts.fetch_instagram.urlopen")
    def test_invalid_response(self, urlopen):
        for body, message in (("not json", "invalid JSON"), ('{"error": "oops"}', "array")):
            urlopen.return_value.__enter__.return_value = io.StringIO(body)
            with self.assertRaisesRegex(FetchError, message):
                fetch_reels("demo", 3, "secret-token")


class CliTests(unittest.TestCase):
    def setUp(self):
        self.stdout = contextlib.redirect_stdout(io.StringIO())
        self.stderr = contextlib.redirect_stderr(io.StringIO())
        self.stdout.__enter__()
        self.stderr.__enter__()
        self.addCleanup(self.stdout.__exit__, None, None, None)
        self.addCleanup(self.stderr.__exit__, None, None, None)

    @patch.dict(os.environ, {"APIFY_TOKEN": "test-token"})
    @patch("scripts.fetch_instagram.fetch_reels", return_value=FIXTURE)
    def test_writes_file(self, fetch):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "nested/reels.json"
            self.assertEqual(main(["@demo", "--output", str(output)]), 0)
            self.assertEqual(json.loads(output.read_text()), normalize_reels(FIXTURE)[0])
            fetch.assert_called_once_with("demo", 3, "test-token")

    @patch.dict(os.environ, {"APIFY_TOKEN": "test-token"})
    @patch("scripts.fetch_instagram.fetch_reels")
    def test_limit_is_respected(self, fetch):
        extra = deepcopy(FIXTURE[0])
        extra["shortCode"] = "another"
        fetch.return_value = FIXTURE + [extra]
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "reels.json"
            self.assertEqual(main(["demo", "--limit", "1", "--output", str(output)]), 0)
            self.assertEqual(len(json.loads(output.read_text())), 1)

    @patch.dict(os.environ, {"APIFY_TOKEN": ""})
    @patch("scripts.fetch_instagram.fetch_reels")
    def test_requires_token_without_network(self, fetch):
        with self.assertRaises(SystemExit) as exc:
            main(["demo"])
        self.assertEqual(exc.exception.code, 2)
        fetch.assert_not_called()

    @patch("scripts.fetch_instagram.fetch_reels")
    def test_invalid_input_without_network(self, fetch):
        for args in (["demo", "--limit", "0"], ["demo", "--limit", "bad"],
                     ["https://example.com/demo"]):
            with self.subTest(args=args), self.assertRaises(SystemExit):
                main(args)
        fetch.assert_not_called()

    @patch.dict(os.environ, {"APIFY_TOKEN": "test-token"})
    @patch("scripts.fetch_instagram.fetch_reels")
    def test_failures_preserve_existing_output(self, fetch):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "reels.json"
            output.write_text("existing")
            for result in ([], [{"error": "private_profile"}]):
                fetch.return_value = result
                self.assertEqual(main(["demo", "--output", str(output)]), 1)
                self.assertEqual(output.read_text(), "existing")
            fetch.side_effect = FetchError("API unavailable")
            self.assertEqual(main(["demo", "--output", str(output)]), 1)
            self.assertEqual(output.read_text(), "existing")


if __name__ == "__main__":
    unittest.main()
