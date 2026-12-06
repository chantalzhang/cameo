import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from scripts.check_embed_playability import (
    classify_embed_html,
    embed_url_for_post,
    probe_embed_url,
)


class EmbedPlayabilityTests(unittest.TestCase):
    def test_embed_url_normalization(self):
        self.assertEqual(
            embed_url_for_post("https://www.instagram.com/reel/DgfbBWlxV-k/?igsh=123"),
            "https://www.instagram.com/reel/DgfbBWlxV-k/embed/captioned/",
        )
        self.assertEqual(
            embed_url_for_post("https://www.instagram.com/reel/DgfbBWlxV-k/embed/captioned/"),
            "https://www.instagram.com/reel/DgfbBWlxV-k/embed/captioned/",
        )

    def test_classifies_watch_on_instagram_as_false(self):
        html = '<div class="EmbedIsBroken"><a>Watch on Instagram</a></div>'
        res = classify_embed_html(html)
        self.assertIs(res.inline_playable, False)

    def test_classifies_inline_video_markup_as_true(self):
        html = '<div class="EmbedVideoMedia"><video src="https://cdn.example/v.mp4"></video><a href="#">View this post on Instagram</a></div>'
        res = classify_embed_html(html)
        self.assertIs(res.inline_playable, True)

    def test_classifies_empty_as_inconclusive(self):
        res = classify_embed_html("")
        self.assertIsNone(res.inline_playable)

    def test_transient_429_does_not_mark_post_unplayable(self):
        err = HTTPError("https://www.instagram.com/reel/abc/embed/captioned/", 429, "Too Many Requests", {}, None)
        with patch("scripts.check_embed_playability.urlopen", side_effect=err):
            res = probe_embed_url("https://www.instagram.com/reel/abc/embed/captioned/")
        self.assertIsNone(res.inline_playable)

    def test_404_marks_post_unplayable(self):
        err = HTTPError("https://www.instagram.com/reel/abc/embed/captioned/", 404, "Not Found", {}, None)
        with patch("scripts.check_embed_playability.urlopen", side_effect=err):
            res = probe_embed_url("https://www.instagram.com/reel/abc/embed/captioned/")
        self.assertIs(res.inline_playable, False)


if __name__ == "__main__":
    unittest.main()
