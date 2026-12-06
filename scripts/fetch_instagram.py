"""Fetch public Reel metadata through Apify; no video downloads or account login."""

import argparse
import json
import os
from pathlib import Path
import re
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen


ACTOR_URL = (
    "https://api.apify.com/v2/acts/apify~instagram-reel-scraper/"
    "run-sync-get-dataset-items?timeout=120&format=json&clean=true"
)


class FetchError(Exception):
    pass


def parse_profile(value):
    """Accept a username or a public Instagram profile URL, not a post URL."""
    value = value.strip()
    if "://" in value:
        parsed = urlparse(value)
        if (
            parsed.scheme != "https"
            or parsed.netloc not in ("instagram.com", "www.instagram.com")
        ):
            raise ValueError("Use an HTTPS instagram.com profile URL or a username.")
        value = parsed.path.strip("/")
    else:
        value = value.removeprefix("@")

    if not re.fullmatch(r"[A-Za-z0-9._]{1,30}", value) or value.lower() in {
        "reel", "reels", "p", "stories", "explore", "accounts", ".", ".."
    }:
        raise ValueError("Provide a creator username or profile URL, not a Reel URL.")
    return value


def fetch_reels(username, limit, token):
    request = Request(
        ACTOR_URL,
        data=json.dumps({
            "username": [username],
            "resultsLimit": limit,
            "includeSharesCount": False,
            "includeTranscript": False,
            "includeDownloadedVideo": False,
        }).encode(),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urlopen(request, timeout=150) as response:
            items = json.load(response)
    except HTTPError as exc:
        if exc.code in (401, 403):
            raise FetchError(
                "Apify denied access. Check APIFY_TOKEN and access to the actor."
            ) from exc
        if exc.code in (408, 504):
            raise FetchError(
                "Apify timed out. Check the run in Apify Console before retrying; "
                "it may still be running or have incurred charges."
            ) from exc
        raise FetchError(
            f"Apify returned HTTP {exc.code}. Check your balance and actor runs "
            "in Apify Console before retrying."
        ) from exc
    except (TimeoutError, URLError) as exc:
        raise FetchError(
            "Could not complete the Apify request. Check your connection and "
            "Apify Console before retrying; the run may already have started."
        ) from exc
    except (ValueError, UnicodeError) as exc:
        raise FetchError("Apify returned invalid JSON.") from exc

    if not isinstance(items, list):
        raise FetchError("Expected an Apify dataset array.")
    return items


def normalize_reels(items):
    """Keep only the fields needed for a feed, deduplicated by shortcode."""
    posts = []
    seen = set()
    skipped = 0
    for item in items:
        if not isinstance(item, dict) or item.get("error"):
            skipped += 1
            continue
        shortcode = item.get("shortCode")
        if not shortcode:
            parsed = urlparse(str(item.get("url", "")))
            match = re.fullmatch(r"/(?:reel|p)/([A-Za-z0-9_-]+)/?", parsed.path)
            if parsed.hostname in ("instagram.com", "www.instagram.com") and match:
                shortcode = match.group(1)
        username = item.get("ownerUsername")
        caption = item.get("caption")
        if caption is None:
            caption = ""
        name = item.get("ownerFullName")
        if name is None:
            name = ""
        if (
            not isinstance(shortcode, str)
            or not re.fullmatch(r"[A-Za-z0-9_-]+", shortcode)
            or not isinstance(username, str)
            or not re.fullmatch(r"[A-Za-z0-9._]{1,30}", username)
            or not isinstance(caption, str)
            or not isinstance(name, str)
        ):
            skipped += 1
            continue
        if shortcode in seen:
            continue
        seen.add(shortcode)
        posts.append({
            "id": shortcode,
            "platform": "instagram",
            "url": f"https://www.instagram.com/reel/{shortcode}/",
            "creator": {
                "username": username,
                "name": name,
                "profile_url": f"https://www.instagram.com/{username}/",
            },
            "caption": caption,
        })
    return posts, skipped


def positive_int(value):
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("Limit must be at least 1.")
    return number


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", help="Public Instagram profile URL or username")
    parser.add_argument("--limit", type=positive_int, default=3)
    parser.add_argument("--output", type=Path, default=Path("data/instagram-reels.json"))
    args = parser.parse_args(argv)
    try:
        username = parse_profile(args.profile)
    except ValueError as exc:
        parser.error(str(exc))
    token = os.environ.get("APIFY_TOKEN", "").strip()
    if not token:
        parser.error("Set APIFY_TOKEN in your environment before running.")

    try:
        posts, skipped = normalize_reels(fetch_reels(username, args.limit, token))
        if skipped:
            print(f"Skipped {skipped} invalid or error record(s).", file=sys.stderr)
        if not posts:
            raise FetchError(
                "No usable Reels returned. The profile may be private, empty, "
                "unavailable, or the actor may have failed. Check Apify Console."
            )
        posts = posts[:args.limit]
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(
            json.dumps(posts, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
    except (FetchError, OSError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    print(f"Saved {len(posts)} Reel(s) to {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
