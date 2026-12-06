import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app import app


class HealthTests(unittest.TestCase):
    def test_health(self):
        with TestClient(app) as client:
            response = client.get("/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})


class FeedTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "reels.json"
        patcher = patch("backend.app.FEED_PATH", self.path)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.client = self.enterContext(TestClient(app, raise_server_exceptions=False))

    def test_saved_reels(self):
        posts = [{
            "id": "DEMO_1", "platform": "instagram",
            "url": "https://www.instagram.com/reel/DEMO_1/",
            "creator": {
                "username": "demo", "name": "Demo", "profile_url": "https://www.instagram.com/demo/",
                "bio": "Fashion designer", "website": "https://example.com", "category": "Designer",
            },
            "caption": "Fictional demo post",
            "hashtags": ["fashiondesign"], "mentions": ["demo_model"],
            "tagged_users": ["model"], "coauthors": ["photographer"],
            "published_at": "2026-12-01T12:00:00.000Z",
            "duration_seconds": 12.5, "transcript": None,
        }]
        self.path.write_text(json.dumps(posts))
        response = self.client.get("/feed")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), posts)

    def test_missing_feed_is_empty(self):
        response = self.client.get("/feed")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), [])

    def test_empty_feed(self):
        self.path.write_text("[]")
        self.assertEqual(self.client.get("/feed").json(), [])

    def test_invalid_feed_returns_server_error(self):
        for content in ("not json", "{}", "[null]"):
            with self.subTest(content=content):
                self.path.write_text(content)
                self.assertEqual(self.client.get("/feed").status_code, 500)

    def test_project_files_are_not_served(self):
        for path in ("/.env", "/data/instagram-reels.json"):
            with self.subTest(path=path):
                self.assertEqual(self.client.get(path).status_code, 404)


if __name__ == "__main__":
    unittest.main()
