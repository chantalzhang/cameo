from datetime import datetime
import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import psycopg
from psycopg.conninfo import make_conninfo

from backend.app import app
from scripts.import_instagram import import_posts
from scripts.tag_creator import tag_creator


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
        self.assertEqual(self.query.call_args.args[1], ([], [], None, None, False, 20, 0))
        self.assertEqual(self.connect.call_args.kwargs["sslmode"], "require")

    def test_pagination_parameters(self):
        self.client.get("/feed?limit=2&offset=4")
        self.assertEqual(self.query.call_args.args[1], ([], [], None, None, False, 2, 4))

    def test_profile_parameters_are_bound(self):
        self.client.get("/feed?roles=model&roles=filmmaker&styles=streetwear")
        self.assertEqual(self.query.call_args.args[1], (["model", "filmmaker"], ["streetwear"], None, None, False, 20, 0))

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
        expected = {key: value for key, value in POST.items() if key != "published_at"}
        expected["creator"] = {**POST["creator"], "member_id": None}
        expected["inline_playable"] = None
        self.assertEqual(actual, expected)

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

    def test_inline_playability_orders_and_filters_posts(self):
        import_posts(self.connection, [
            {**POST, "id": name, "url": f"https://www.instagram.com/reel/{name}/"}
            for name in ("inline", "unknown", "external")
        ])
        self.connection.execute("update public.posts set inline_playable = (id = 'inline') where id <> 'unknown'")
        results = self.client.get("/feed").json()
        self.assertEqual([(row["id"], row["inline_playable"]) for row in results],
                         [("inline", True), ("unknown", None), ("external", False)])
        self.assertEqual(self.client.get("/feed?inline_only=true").json(), [results[0]])

    def test_complementary_roles_then_styles_then_recency(self):
        for username, roles, styles, date in (
            ("designer", ["fashion_designer"], ["streetwear"], "2026-01-01T00:00:00Z"),
            ("photo", ["photographer", "filmmaker"], ["editorial"], "2026-02-01T00:00:00Z"),
            ("model", ["model"], ["streetwear"], "2026-03-01T00:00:00Z"),
            ("untagged", [], [], "2026-04-01T00:00:00Z"),
        ):
            import_posts(self.connection, [{
                **POST, "id": username, "url": f"https://www.instagram.com/reel/{username}/",
                "published_at": date,
                "creator": {**POST["creator"], "username": username},
            }])
            tag_creator(self.connection, username, roles=roles, styles=styles)
        model_feed = self.client.get("/feed?roles=model&styles=streetwear").json()
        designer_feed = self.client.get("/feed?roles=fashion_designer&styles=streetwear").json()
        self.assertEqual([p["id"] for p in model_feed], ["designer", "photo", "model", "untagged"])
        self.assertEqual([p["id"] for p in designer_feed], ["model", "photo", "designer", "untagged"])
        pages = [self.client.get(f"/feed?roles=model&styles=streetwear&limit=1&offset={i}").json()[0]
                 for i in range(4)]
        self.assertEqual(pages, model_feed)
        self.assertEqual(len({p["id"] for p in model_feed}), 4)

    def test_cross_category_role_ranking(self):
        for username, role in (("cook", "chef"), ("photo", "photographer"),
                               ("music", "musician"), ("code", "creative_coder")):
            import_posts(self.connection, [{
                **POST, "id": username, "url": f"https://www.instagram.com/reel/{username}/",
                "creator": {**POST["creator"], "username": username},
            }])
            tag_creator(self.connection, username, roles=[role])
        cook = self.client.get("/feed?roles=chef")
        music = self.client.get("/feed?roles=musician")
        self.assertEqual(cook.status_code, 200)
        self.assertEqual(music.status_code, 200)
        self.assertEqual(cook.json()[0]["id"], "photo")
        self.assertEqual(music.json()[0]["id"], "code")
        self.assertEqual({p["id"] for p in cook.json()}, {p["id"] for p in music.json()})

    def test_unknown_role_or_style(self):
        for query in ("roles=unknown", "styles=unknown", "roles=model&roles=unknown"):
            with self.subTest(query=query):
                response = self.client.get(f"/feed?{query}")
                self.assertEqual(response.status_code, 422)
                self.assertEqual(response.json(), {"detail": "Unknown role or style."})

    def test_style_only_ranking_and_duplicate_preferences(self):
        for username, styles in (("plain", []), ("street", ["streetwear"]),
                                 ("both", ["streetwear", "experimental"])):
            import_posts(self.connection, [{
                **POST, "id": username, "url": f"https://www.instagram.com/reel/{username}/",
                "creator": {**POST["creator"], "username": username},
            }])
            tag_creator(self.connection, username, styles=styles)
        response = self.client.get("/feed?styles=streetwear&styles=experimental&styles=streetwear")
        self.assertEqual([p["id"] for p in response.json()], ["both", "street", "plain"])

    def test_empty_database(self):
        response = self.client.get("/feed")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), [])


if __name__ == "__main__":
    unittest.main()
