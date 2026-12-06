"""Preview saved Reels locally, serving only a generated HTML page."""

import argparse
from functools import partial
from html import escape
from http.server import HTTPServer, SimpleHTTPRequestHandler
import json
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory


def render_preview(posts):
    if not isinstance(posts, list) or not posts:
        raise ValueError("Expected a non-empty array of saved Reels.")
    cards = []
    for post in posts:
        shortcode = post["id"]
        if not isinstance(shortcode, str) or not re.fullmatch(r"[A-Za-z0-9_-]+", shortcode):
            raise ValueError("Invalid Reel shortcode.")
        url = f"https://www.instagram.com/reel/{shortcode}/"
        username = escape(post["creator"]["username"])
        cards.append(f"""<section><p>@{username}</p>
<blockquote class="instagram-media" data-instgrm-permalink="{url}" data-instgrm-version="14">
<a href="{url}">Open on Instagram</a></blockquote>
<p><a href="{url}" target="_blank" rel="noopener">Open on Instagram</a></p></section>""")
    return """<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CAMEO · Reel playback check</title>
<style>
body { margin: 0 auto; padding: 16px; max-width: 540px; font-family: system-ui; background: #111; color: #eee; }
section { margin: 24px 0 48px; }
a { color: #9cd9ff; }
.instagram-media { min-width: 0 !important; width: 100% !important; }
</style>
<h1>Reel playback check</h1>
<p>Tap each Reel to test playback. These are public posts, not participating CAMEO users.</p>
""" + "\n".join(cards) + """
<script async src="https://www.instagram.com/embed.js"></script>
</html>
"""


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", nargs="?", type=Path, default=Path("data/instagram-reels.json"))
    parser.add_argument("--port", type=int, default=8001)
    args = parser.parse_args(argv)
    try:
        html = render_preview(json.loads(args.input.read_text(encoding="utf-8")))
        with TemporaryDirectory(prefix="cameo-preview-") as directory:
            (Path(directory) / "index.html").write_text(html, encoding="utf-8")
            handler = partial(SimpleHTTPRequestHandler, directory=directory)
            with HTTPServer(("127.0.0.1", args.port), handler) as server:
                print(f"Preview: http://127.0.0.1:{server.server_port}", flush=True)
                print("Press Ctrl+C to stop. Only the generated page is served.", flush=True)
                server.serve_forever()
    except KeyboardInterrupt:
        pass
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
