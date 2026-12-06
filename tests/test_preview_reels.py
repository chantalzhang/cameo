import contextlib
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts.preview_reels import main, render_preview


POST = {"id": "DEMO_1", "creator": {"username": "demo"}}


class PreviewTests(unittest.TestCase):
    def test_official_embed_and_fallback(self):
        html = render_preview([POST, {**POST, "id": "DEMO_2"}])
        self.assertEqual(html.count("<blockquote"), 2)
        self.assertIn('data-instgrm-permalink="https://www.instagram.com/reel/DEMO_1/"', html)
        self.assertIn('src="https://www.instagram.com/embed.js"', html)
        self.assertIn('name="viewport"', html)
        self.assertIn('target="_blank" rel="noopener"', html)

    def test_escapes_creator_text_and_ignores_supplied_url(self):
        html = render_preview([{
            **POST, "url": "javascript:alert(1)",
            "creator": {"username": "<script>bad()</script>"},
        }])
        self.assertIn("&lt;script&gt;bad()&lt;/script&gt;", html)
        self.assertNotIn("<script>bad()", html)
        self.assertNotIn("javascript:", html)

    def test_invalid_content(self):
        for posts in ([], {}, [{**POST, "id": '../bad'}]):
            with self.subTest(posts=posts), self.assertRaises(ValueError):
                render_preview(posts)

    @patch("scripts.preview_reels.HTTPServer")
    def test_only_generated_page_is_served(self, server):
        def check_page():
            address, handler = server.call_args.args
            self.assertEqual(address, ("127.0.0.1", 8001))
            directory = Path(handler.keywords["directory"])
            self.assertEqual([p.name for p in directory.iterdir()], ["index.html"])
            self.assertIn("DEMO_1", (directory / "index.html").read_text())
            raise KeyboardInterrupt

        server.return_value.__enter__.return_value.serve_forever.side_effect = check_page
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "reels.json"
            source.write_text('[{"id":"DEMO_1","creator":{"username":"demo"}}]')
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(main([str(source)]), 0)
            served_directory = server.call_args.args[1].keywords["directory"]
            self.assertFalse(Path(served_directory).exists())

    @patch("scripts.preview_reels.HTTPServer")
    def test_missing_file_does_not_start_server(self, server):
        with tempfile.TemporaryDirectory() as directory:
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(main([str(Path(directory) / "missing.json")]), 1)
        server.assert_not_called()


if __name__ == "__main__":
    unittest.main()
