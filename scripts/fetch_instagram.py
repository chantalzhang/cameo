"""Fetch public Instagram Reel metadata through Apify."""

import argparse
import json
import os
from pathlib import Path
import re
import sys
from urllib.error import URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen


def parse_profile(value):
    value = value.strip()
    if "://" in value:
        parsed = urlparse(value)
        if parsed.scheme != "https" or parsed.netloc not in (
            "instagram.com", "www.instagram.com"
        ):
            raise ValueError("Use an Instagram profile URL or username.")
        value = parsed.path.strip("/")
    value = value.removeprefix("@")
    if not re.fullmatch(r"[A-Za-z0-9._]{1,30}", value) or value in {
        ".", "..", "reel", "reels", "p", "explore", "stories", "accounts"
    }:
        raise ValueError("Use a creator profile, not a Reel URL.")
    return value


def normalize_reels(items):
    if not isinstance(items, list) or not items:
        raise ValueError("No Reel dataset returned; check the run in Apify Console.")
    posts = {}
    for item in items:
        if not isinstance(item, dict) or item.get("error"):
            raise ValueError("Apify returned an error record; check Apify Console.")
        shortcode, username = item.get("shortCode"), item.get("ownerUsername")
        if not shortcode or not username:
            raise ValueError("A Reel is missing its shortcode or creator username.")
        posts[shortcode] = {
            "id": shortcode,
            "platform": "instagram",
            "url": f"https://www.instagram.com/reel/{shortcode}/",
            "creator": {
                "username": username,
                "name": item.get("ownerFullName") or "",
                "profile_url": f"https://www.instagram.com/{username}/",
            },
            "caption": item.get("caption") or "",
            "hashtags": item.get("hashtags") or [],
            "mentions": item.get("mentions") or [],
            "tagged_users": [user["username"] for user in item.get("taggedUsers") or []],
            "coauthors": [user["username"] for user in item.get("coauthorProducers") or []],
            "published_at": item.get("timestamp"),
            "duration_seconds": item.get("videoDuration"),
            "transcript": item.get("transcript"),
        }
    return list(posts.values())


def fetch_dataset(actor, payload, token):
    request = Request(
        f"https://api.apify.com/v2/acts/{actor}/run-sync-get-dataset-items"
        "?timeout=120&format=json&clean=true",
        data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    with urlopen(request, timeout=150) as response:
        return json.load(response)


def fetch_reels(username, limit, token, *, include_transcript=False):
    items = fetch_dataset("apify~instagram-reel-scraper", {
        "username": [username], "resultsLimit": limit,
        "includeSharesCount": False, "includeTranscript": include_transcript,
        "includeDownloadedVideo": False,
    }, token)
    return normalize_reels(items)[:limit]


def enrich_profiles(posts, token):
    usernames = sorted({post["creator"]["username"].lower() for post in posts})
    items = fetch_dataset("apify~instagram-profile-scraper", {
        "usernames": usernames, "includeAboutSection": False,
    }, token)
    if not isinstance(items, list):
        raise ValueError("Expected an Apify profile dataset array.")
    profiles = {}
    for item in items:
        if not isinstance(item, dict) or item.get("error") or not item.get("username"):
            raise ValueError("Profile lookup failed; check the run in Apify Console.")
        profiles[item["username"].lower()] = item
    for post in posts:
        creator = post["creator"]
        profile = profiles.get(creator["username"].lower(), {})
        creator.update(bio=profile.get("biography"), website=profile.get("externalUrl"),
                       category=profile.get("businessCategoryName"))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", help="Public Instagram profile URL or username")
    parser.add_argument("--limit", type=int, default=3)
    parser.add_argument("--transcript", action="store_true",
                        help="Request audio transcripts (paid Apify add-on; may be unavailable).")
    parser.add_argument("--profile", dest="include_profile", action="store_true",
                        help="Fetch creator bios, websites, and categories (extra billable Apify run).")
    parser.add_argument("--output", type=Path, default=Path("data/instagram-reels.json"))
    args = parser.parse_args(argv)
    try:
        username = parse_profile(args.profile)
    except ValueError as exc:
        parser.error(str(exc))
    if args.limit < 1:
        parser.error("--limit must be at least 1.")
    token = os.environ.get("APIFY_TOKEN", "").strip()
    if not token:
        parser.error("Set APIFY_TOKEN in your environment.")

    try:
        posts = fetch_reels(username, args.limit, token, include_transcript=args.transcript)
        if args.include_profile:
            enrich_profiles(posts, token)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(posts, indent=2) + "\n", encoding="utf-8")
    except (URLError, OSError, ValueError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        print("Check Apify Console before retrying; a run may already be billable.",
              file=sys.stderr)
        return 1
    print(f"Saved {len(posts)} Reel(s) to {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
