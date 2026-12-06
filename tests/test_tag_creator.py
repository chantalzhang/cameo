import contextlib
import io
import os
import unittest
from unittest.mock import patch

import psycopg
from psycopg.conninfo import make_conninfo

from scripts.import_instagram import import_posts
from scripts.tag_creator import main, tag_creator


class TagCliTests(unittest.TestCase):
    @patch("scripts.tag_creator.psycopg.connect")
    def test_requires_tags_and_configuration(self, connect):
        with patch.dict(os.environ, {"DATABASE_URL": ""}):
            for args in (["demo"], ["demo", "--roles", "model"]):
                with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                    main(args)
        connect.assert_not_called()

    @patch("scripts.tag_creator.psycopg.connect")
    def test_errors_do_not_expose_credentials(self, connect):
        connect.side_effect = psycopg.OperationalError("secret password")
        with patch.dict(os.environ, {"DATABASE_URL": "postgresql://localhost/cameo"}):
            with contextlib.redirect_stderr(io.StringIO()) as stderr:
                self.assertEqual(main(["demo", "--roles", "model"]), 1)
        self.assertNotIn("secret", stderr.getvalue())


@unittest.skipUnless(os.environ.get("TEST_DATABASE_URL"), "Needs a disposable PostgreSQL database")
class TagDatabaseTests(unittest.TestCase):
    def setUp(self):
        # Destructive tests: only use a disposable TEST_DATABASE_URL.
        self.url = make_conninfo(os.environ["TEST_DATABASE_URL"], sslmode="disable")
        self.connection = psycopg.connect(self.url, autocommit=True)
        self.addCleanup(self.connection.close)
        self.connection.execute("truncate public.posts, public.creators cascade")
        self.connection.execute(
            "insert into creators (username, profile_url) values ('demo', 'https://example.com')"
        )

    def tags(self, table, column):
        return [row[0] for row in self.connection.execute(
            psycopg.sql.SQL("select {} from {} order by {}").format(
                psycopg.sql.Identifier(column), psycopg.sql.Identifier(table),
                psycopg.sql.Identifier(column),
            )
        ).fetchall()]

    def test_multiple_roles_and_styles_without_duplicates(self):
        for _ in range(2):
            tag_creator(self.connection, "@DEMO", roles=["model", "photographer", "model"],
                        styles=["streetwear", "experimental"])
        self.assertEqual(self.tags("creator_roles", "role_slug"), ["model", "photographer"])
        self.assertEqual(self.tags("creator_styles", "style_slug"), ["experimental", "streetwear"])

    def test_replacement_omission_and_explicit_clear(self):
        tag_creator(self.connection, "demo", roles=["model"], styles=["streetwear"])
        tag_creator(self.connection, "demo", roles=["filmmaker"])
        self.assertEqual(self.tags("creator_roles", "role_slug"), ["filmmaker"])
        self.assertEqual(self.tags("creator_styles", "style_slug"), ["streetwear"])
        tag_creator(self.connection, "demo", styles=[])
        self.assertEqual(self.tags("creator_styles", "style_slug"), [])
        self.assertEqual(self.tags("creator_roles", "role_slug"), ["filmmaker"])

    def test_reimport_does_not_erase_curated_tags(self):
        tag_creator(self.connection, "demo", roles=["model"], styles=["streetwear"])
        import_posts(self.connection, [{
            "id": "DEMO_1", "platform": "instagram", "url": "https://www.instagram.com/reel/DEMO_1/",
            "creator": {"username": "demo", "profile_url": "https://example.com"},
        }])
        self.assertEqual(self.tags("creator_roles", "role_slug"), ["model"])
        self.assertEqual(self.tags("creator_styles", "style_slug"), ["streetwear"])

    def test_invalid_tag_rolls_back_both_groups(self):
        tag_creator(self.connection, "demo", roles=["model"], styles=["streetwear"])
        with self.assertRaises(psycopg.errors.ForeignKeyViolation):
            tag_creator(self.connection, "demo", roles=["filmmaker"], styles=["unknown"])
        self.assertEqual(self.tags("creator_roles", "role_slug"), ["model"])
        self.assertEqual(self.tags("creator_styles", "style_slug"), ["streetwear"])

    def test_unknown_creator_is_not_created(self):
        with self.assertRaisesRegex(ValueError, "Import their content first"):
            tag_creator(self.connection, "missing", roles=["model"])
        self.assertEqual(self.connection.execute("select count(*) from creators").fetchone()[0], 1)

    def test_cli_commits_tags(self):
        with patch.dict(os.environ, {"DATABASE_URL": self.url}):
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(main(["demo", "--roles", "model", "--styles", "minimal"]), 0)
        self.assertEqual(self.tags("creator_roles", "role_slug"), ["model"])
        self.assertEqual(self.tags("creator_styles", "style_slug"), ["minimal"])
        with patch.dict(os.environ, {"DATABASE_URL": self.url}):
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(main(["demo", "--roles"]), 0)
        self.assertEqual(self.tags("creator_roles", "role_slug"), [])
        self.assertEqual(self.tags("creator_styles", "style_slug"), ["minimal"])


if __name__ == "__main__":
    unittest.main()
