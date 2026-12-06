from datetime import datetime
import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import psycopg
from psycopg.conninfo import make_conninfo

from backend.app import app
from scripts.import_instagram import import_posts


POST = {
    "id": "DEMO_1", "platform": "instagram", "url": "https://www.instagram.com/reel/DEMO_1/",
    "creator": {
        "username": "demo", "name": "Demo", "profile_url": "https://www.instagram.com/demo/",
        "bio": "Fashion designer", "website": "https://example.com", "category": "Designer",
    },
    "caption": "Fictional demo post", "hashtags": ["fashiondesign"], "mentions": ["demo_model"],
    "tagged_users": ["model"], "coauthors": ["photographer"],
    "published_at": "2026-12-01T12:00:00Z", "duration_seconds": 12.5, "transcript": None,
}


class HealthTests(unittest.TestCase):
    def test_health(self):
        with TestClient(app) as client:
            response = client.get("/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})


class FeedTests(unittest.TestCase):
    def setUp(self):
        self.client = self.enterContext(TestClient(app))
        self.enterContext(patch.dict(os.environ, {"DATABASE_URL": "postgresql://localhost/cameo"}))
        self.connect = self.enterContext(patch("backend.app.psycopg.connect"))
        self.query = self.connect.return_value.__enter__.return_value.execute
        self.query.return_value.fetchall.return_value = []

    def test_empty_feed_and_defaults(self):
        response = self.client.get("/feed")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), [])
        self.assertEqual(self.query.call_args.args[1], (20, 0))
        self.assertEqual(self.connect.call_args.kwargs["sslmode"], "require")

    def test_pagination_parameters(self):
        self.client.get("/feed?limit=2&offset=4")
        self.assertEqual(self.query.call_args.args[1], (2, 4))

    def test_invalid_pagination_never_connects(self):
        for query in ("limit=0", "limit=101", "limit=nope", "offset=-1"):
            with self.subTest(query=query):
                self.assertEqual(self.client.get(f"/feed?{query}").status_code, 422)
        self.connect.assert_not_called()

    def test_missing_database_configuration(self):
        with patch.dict(os.environ, {"DATABASE_URL": ""}):
            self.assertEqual(self.client.get("/feed").status_code, 503)
        self.connect.assert_not_called()

    def test_database_errors_do_not_leak_details(self):
        for target in (self.connect, self.query):
            with self.subTest(target=target):
                target.side_effect = psycopg.OperationalError("secret-password and internal SQL")
                response = self.client.get("/feed")
                self.assertEqual(response.status_code, 503)
                self.assertEqual(response.json(), {"detail": "Feed unavailable."})
                target.side_effect = None

    def test_project_files_are_not_served(self):
        for path in ("/.env", "/data/instagram-reels.json"):
            with self.subTest(path=path):
                self.assertEqual(self.client.get(path).status_code, 404)


@unittest.skipUnless(os.environ.get("TEST_DATABASE_URL"), "Needs a disposable PostgreSQL database")
class FeedDatabaseTests(unittest.TestCase):
    def setUp(self):
        # Destructive tests: never point TEST_DATABASE_URL at a real project.
        url = make_conninfo(os.environ["TEST_DATABASE_URL"], sslmode="disable")
        self.connection = psycopg.connect(url, autocommit=True)
        self.addCleanup(self.connection.close)
        self.connection.execute("truncate public.posts, public.creators cascade")
        self.enterContext(patch.dict(os.environ, {"DATABASE_URL": url}))
        self.client = self.enterContext(TestClient(app))

    def test_enriched_feed_shape(self):
        import_posts(self.connection, [POST])
        response = self.client.get("/feed")
        self.assertEqual(response.status_code, 200)
        actual = response.json()[0]
        published_at = actual.pop("published_at")
        self.assertEqual(datetime.fromisoformat(published_at.replace("Z", "+00:00")),
                         datetime.fromisoformat(POST["published_at"].replace("Z", "+00:00")))
        self.assertEqual(actual, {key: value for key, value in POST.items() if key != "published_at"})

    def test_ordering_and_pagination(self):
        posts = [{**POST, "id": name, "url": f"https://www.instagram.com/reel/{name}/"}
                 for name in ("A", "B", "C", "D")]
        posts[2]["published_at"] = None
        posts[3]["published_at"] = "2026-12-02T12:00:00Z"
        import_posts(self.connection, posts)
        pages = [self.client.get(f"/feed?limit=1&offset={offset}").json() for offset in range(4)]
        self.assertEqual([page[0]["id"] for page in pages], ["D", "B", "A", "C"])
        self.assertEqual(self.client.get("/feed?offset=4").json(), [])
        self.assertEqual(self.client.get("/feed?limit=1").json(), pages[0])

    def test_empty_database(self):
        response = self.client.get("/feed")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), [])


if __name__ == "__main__":
    unittest.main()
