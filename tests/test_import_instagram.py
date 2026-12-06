import contextlib
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import psycopg

from scripts.import_instagram import import_posts, main


POST = {
    "id": "DEMO_1", "platform": "instagram", "url": "https://www.instagram.com/reel/DEMO_1/",
    "creator": {"username": "demo", "name": "Demo", "profile_url": "https://www.instagram.com/demo/"},
    "caption": "Fictional demo",
}


class ImportCliTests(unittest.TestCase):
    @patch("scripts.import_instagram.psycopg.connect")
    def test_requires_database_url(self, connect):
        with patch.dict(os.environ, {"DATABASE_URL": ""}):
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                main([])
        connect.assert_not_called()

    @patch("scripts.import_instagram.psycopg.connect")
    def test_invalid_json_does_not_connect(self, connect):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "reels.json"
            source.write_text("not JSON")
            with patch.dict(os.environ, {"DATABASE_URL": "test-only"}):
                with contextlib.redirect_stderr(io.StringIO()):
                    self.assertEqual(main([str(source)]), 1)
        connect.assert_not_called()


@unittest.skipUnless(os.environ.get("TEST_DATABASE_URL"), "Needs a disposable PostgreSQL database")
class ImportDatabaseTests(unittest.TestCase):
    def setUp(self):
        # Destructive tests: never point TEST_DATABASE_URL at a real project.
        self.connection = psycopg.connect(os.environ["TEST_DATABASE_URL"], autocommit=True)
        self.addCleanup(self.connection.close)
        self.connection.execute("truncate public.posts, public.creators cascade")

    def test_repeated_imports_update_without_duplicates(self):
        import_posts(self.connection, [POST])
        changed = {**POST, "caption": "Updated", "creator": {**POST["creator"], "username": "DEMO"}}
        import_posts(self.connection, [changed, {**changed, "id": "DEMO_2", "url": "second-url"}])
        self.assertEqual(self.connection.execute("select count(*) from creators").fetchone()[0], 1)
        self.assertEqual(self.connection.execute("select count(*) from posts").fetchone()[0], 2)
        self.assertEqual(self.connection.execute(
            "select caption from posts where id = 'DEMO_1'"
        ).fetchone()[0], "Updated")

    def test_enrichment_survives_import_without_optional_metadata(self):
        enriched = {
            **POST, "hashtags": ["fashion"], "mentions": ["model"], "tagged_users": ["stylist"],
            "coauthors": ["photographer"], "published_at": "2026-12-01T12:00:00Z",
            "duration_seconds": 12.5, "transcript": "I make clothing.",
            "creator": {**POST["creator"], "bio": "Designer", "website": "https://example.com",
                        "category": "Fashion"},
        }
        import_posts(self.connection, [enriched])
        import_posts(self.connection, [{**POST, "transcript": None}])
        row = self.connection.execute("""
            select c.bio, c.website, c.category, p.hashtags, p.mentions, p.tagged_users,
                   p.coauthors, p.published_at, p.duration_seconds, p.transcript
            from posts p join creators c on c.id = p.creator_id
        """).fetchone()
        self.assertEqual(row[:7], ("Designer", "https://example.com", "Fashion", ["fashion"],
                                   ["model"], ["stylist"], ["photographer"]))
        self.assertEqual(row[7].isoformat(), "2026-12-01T12:00:00+00:00")
        self.assertEqual(row[8:], (12.5, "I make clothing."))

    def test_explicit_empty_tags_replace_previous_tags(self):
        import_posts(self.connection, [{**POST, "hashtags": ["fashion"]}])
        import_posts(self.connection, [{**POST, "hashtags": []}])
        self.assertEqual(self.connection.execute("select hashtags from posts").fetchone()[0], [])

    def test_bad_record_rolls_back_entire_batch(self):
        invalid = {**POST, "id": "BAD", "url": "bad-url", "duration_seconds": -1}
        with self.assertRaises(psycopg.errors.CheckViolation):
            import_posts(self.connection, [POST, invalid])
        self.assertEqual(self.connection.execute("select count(*) from creators").fetchone()[0], 0)
        self.assertEqual(self.connection.execute("select count(*) from posts").fetchone()[0], 0)

    def test_cli_commits_saved_json(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "reels.json"
            source.write_text(json.dumps([POST]))
            with patch.dict(os.environ, {"DATABASE_URL": os.environ["TEST_DATABASE_URL"]}):
                with contextlib.redirect_stdout(io.StringIO()):
                    self.assertEqual(main([str(source)]), 0)
        self.assertEqual(self.connection.execute("select count(*) from posts").fetchone()[0], 1)


if __name__ == "__main__":
    unittest.main()
