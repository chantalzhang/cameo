import io
import json
import os
import unittest
from unittest.mock import patch
from urllib.request import Request

from backend.library import apify_reels, download_limited


class LibraryTests(unittest.TestCase):
    def test_download_rejects_non_mp4(self):
        payload = io.BytesIO(b"<html>not a video</html>" + b"x" * 2000)
        with patch("backend.library.urlopen", return_value=payload):
            self.assertIsNone(download_limited("https://cdn.example/clip"))

    def test_download_keeps_a_short_mp4(self):
        body = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 1200
        with patch("backend.library.urlopen", return_value=io.BytesIO(body)):
            self.assertEqual(download_limited("https://cdn.example/clip.mp4"), body)

    def test_apify_maps_reel_items_and_stops_at_the_limit(self):
        items = [
            {"id": "a", "url": "https://www.instagram.com/reel/a/", "caption": "one", "videoUrl": "https://cdn.example/a.mp4"},
            {"shortCode": "b", "videoUrl": "https://cdn.example/b.mp4", "caption": "two"},
            {"id": "skip"},
        ]
        with patch.dict(os.environ, {"APIFY_TOKEN": "test-token"}):
            with patch("backend.library.urlopen", return_value=io.BytesIO(json.dumps(items).encode())) as opened:
                reels = apify_reels("demo", limit=1)
        self.assertEqual(len(reels), 1)
        self.assertEqual(reels[0]["external_id"], "a")
        request = opened.call_args.args[0]
        self.assertIsInstance(request, Request)
        self.assertIn("instagram-reel-scraper", request.full_url)
        self.assertNotIn("test-token", json.dumps(reels))

    def test_apify_is_skipped_without_a_token(self):
        with patch.dict(os.environ, {"APIFY_TOKEN": ""}), patch("backend.library.urlopen") as opened:
            self.assertEqual(apify_reels("demo"), [])
        opened.assert_not_called()


if __name__ == "__main__":
    unittest.main()
