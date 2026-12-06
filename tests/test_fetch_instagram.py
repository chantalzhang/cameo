import contextlib
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from scripts.fetch_instagram import fetch_reels, main, normalize_reels, parse_profile


# Fictional provider response, not a playable post.
REEL = {"shortCode": "DEMO_1", "ownerUsername": "demo", "caption": "Garment making"}


class FetchTests(unittest.TestCase):
    def test_profile_input(self):
        for value in ("demo", "@demo", "https://www.instagram.com/demo/?igsh=test"):
            self.assertEqual(parse_profile(value), "demo")
        for value in ("", "https://example.com/demo", "https://instagram.com/reel/ABC/"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                parse_profile(value)

    def test_feed_record_and_deduplication(self):
        self.assertEqual(normalize_reels([REEL, REEL]), [{
            "id": "DEMO_1", "platform": "instagram",
            "url": "https://www.instagram.com/reel/DEMO_1/",
            "creator": {
                "username": "demo", "name": "",
                "profile_url": "https://www.instagram.com/demo/",
            },
            "caption": "Garment making",
            "hashtags": [], "mentions": [], "published_at": None,
            "duration_seconds": None, "transcript": None,
        }])

    def test_enriched_metadata(self):
        post = normalize_reels([{
            **REEL, "hashtags": ["fashiondesign"], "mentions": ["demo_model"],
            "timestamp": "2026-12-01T12:00:00.000Z", "videoDuration": 12.5,
        }])[0]
        self.assertEqual(post["hashtags"], ["fashiondesign"])
        self.assertEqual(post["mentions"], ["demo_model"])
        self.assertEqual(post["published_at"], "2026-12-01T12:00:00.000Z")
        self.assertEqual(post["duration_seconds"], 12.5)

    def test_null_optional_metadata(self):
        post = normalize_reels([{
            **REEL, "hashtags": None, "mentions": None, "timestamp": None,
            "videoDuration": 0, "transcript": None,
        }])[0]
        self.assertEqual(post["hashtags"], [])
        self.assertEqual(post["mentions"], [])
        self.assertIsNone(post["published_at"])
        self.assertEqual(post["duration_seconds"], 0)
        self.assertIsNone(post["transcript"])

    @patch("scripts.fetch_instagram.urlopen")
    def test_transcript_flag_and_unavailable_transcripts(self, urlopen):
        for transcript in ("I make sculptural clothing.", None):
            with self.subTest(transcript=transcript), tempfile.TemporaryDirectory() as directory:
                item = {**REEL, "transcript": transcript}
                urlopen.return_value.__enter__.return_value = io.StringIO(json.dumps([item]))
                output = Path(directory) / "reels.json"
                with patch.dict(os.environ, {"APIFY_TOKEN": "test-token"}):
                    with contextlib.redirect_stdout(io.StringIO()):
                        self.assertEqual(main(["demo", "--transcript", "--output", str(output)]), 0)
                self.assertEqual(json.loads(output.read_text())[0]["transcript"], transcript)
                request = json.loads(urlopen.call_args.args[0].data)
                self.assertTrue(request["includeTranscript"])
                self.assertFalse(request["includeDownloadedVideo"])
                self.assertFalse(request["includeSharesCount"])

    def test_rejects_empty_or_invalid_datasets(self):
        for items in ([], {}, [None], [{"error": "private_profile"}], [{}]):
            with self.subTest(items=items), self.assertRaises(ValueError):
                normalize_reels(items)

    @patch("scripts.fetch_instagram.urlopen")
    def test_request_and_file_output(self, urlopen):
        urlopen.return_value.__enter__.return_value = io.StringIO(json.dumps([REEL]))
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "nested/reels.json"
            with patch.dict(os.environ, {"APIFY_TOKEN": "test-token"}):
                with contextlib.redirect_stdout(io.StringIO()):
                    self.assertEqual(main(["@demo", "--output", str(output)]), 0)
            self.assertEqual(json.loads(output.read_text()), normalize_reels([REEL]))
        request = urlopen.call_args.args[0]
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(request.get_header("Authorization"), "Bearer test-token")
        self.assertNotIn("test-token", request.full_url)
        self.assertEqual(json.loads(request.data), {
            "username": ["demo"], "resultsLimit": 3,
            "includeSharesCount": False, "includeTranscript": False,
            "includeDownloadedVideo": False,
        })
        self.assertEqual(urlopen.call_args.kwargs["timeout"], 150)

    @patch("scripts.fetch_instagram.urlopen")
    def test_result_limit(self, urlopen):
        items = [REEL, {**REEL, "shortCode": "DEMO_2"}]
        urlopen.return_value.__enter__.return_value = io.StringIO(json.dumps(items))
        self.assertEqual(len(fetch_reels("demo", 1, "test-token")), 1)

    @patch("scripts.fetch_instagram.urlopen")
    def test_invalid_input_never_calls_api(self, urlopen):
        with patch.dict(os.environ, {"APIFY_TOKEN": ""}):
            for args in (["demo"], ["demo", "--limit", "0"], ["https://example.com/a"]):
                with contextlib.redirect_stderr(io.StringIO()):
                    with self.assertRaises(SystemExit):
                        main(args)
        urlopen.assert_not_called()

    @patch("scripts.fetch_instagram.urlopen")
    def test_failures_preserve_existing_output(self, urlopen):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "reels.json"
            output.write_text("existing")
            for error in (HTTPError("https://api.apify.com", 401, "Unauthorized", {}, None),
                          TimeoutError(), ValueError("Invalid JSON")):
                urlopen.side_effect = error
                with patch.dict(os.environ, {"APIFY_TOKEN": "test-token"}):
                    with contextlib.redirect_stderr(io.StringIO()):
                        self.assertEqual(main(["demo", "--output", str(output)]), 1)
                self.assertEqual(output.read_text(), "existing")


if __name__ == "__main__":
    unittest.main()
