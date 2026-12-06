# CAMEO

Discover people you could create with through their work.

First step: fetch public Instagram Reel metadata through [Apify](https://apify.com/apify/instagram-reel-scraper). Requires Python 3.13 (no dependencies), an Apify token, and sufficient account credit.

## Run

```sh
cp .env.example .env
# Fill in APIFY_TOKEN in .env, then:
set -a; source .env; set +a
python3 scripts/fetch_instagram.py https://www.instagram.com/CREATOR/ --limit 3
```

Replace `CREATOR` with a real public creator. Usernames and `@username` also work. Output goes to `data/instagram-reels.json`; override with `--output path/to/reels.json`.

Each record contains `id`, `platform`, `url`, `creator` (username, name, profile_url), and `caption`. Duplicate posts are removed; empty or malformed results fail rather than writing a partial feed. No videos or comments are saved. Tokens and generated data are gitignored.

Each run can cost credits. Paid add-ons are disabled and there are no automatic retries. If a request fails, check Apify Console before retrying: a run may already be billable.

## Verify

```sh
python3 -m unittest discover -s tests -v
```

Tests use fictional data and mocked HTTP—no API calls or credits. GitHub Actions runs the same tests.

For the live check, fetch real posts and give the UI developer their `url` values to render using [Instagram's official embeds](https://developers.facebook.com/docs/instagram-platform/oembed/). Test playback on a phone; successful fetching doesn't guarantee embeddability or autoplay. Provide an “Open on Instagram” fallback for unavailable posts.

This is a third-party scraper, not Instagram OAuth. Review platform terms and content rights before use. Discovered creators aren't CAMEO members, and oEmbed data must not be used for AI profiling.
