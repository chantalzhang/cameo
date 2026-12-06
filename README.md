# CAMEO

Discover people you could create with through their work.

The first increment is a standalone Instagram Reel metadata fetcher. No backend server, database, authentication, recommendations, or AI yet.

## Requirements

- Python 3.13 (standard library only).
- An [Apify account and API token](https://console.apify.com/settings/integrations), with access and sufficient credit for [Instagram Reel Scraper](https://apify.com/apify/instagram-reel-scraper).

## Fetch a few Reels

From the repository root:

```sh
cp .env.example .env
# Edit .env and fill in APIFY_TOKEN, then load it into your shell:
set -a
source .env
set +a

python3 scripts/fetch_instagram.py https://www.instagram.com/CREATOR/ --limit 3
```

Replace `CREATOR` with a real public creator username. A username or `@username` also works; Reel URLs are not accepted as profile input. The default output is `data/instagram-reels.json`; use `--output path/to/reels.json` to change it. Successful runs replace that file.

Each execution starts a potentially billable Apify run. It requests up to three Reels by default and disables paid transcript, shares-count, and video-download add-ons. It makes one request with no automatic retry. On a timeout or connection failure, check your runs in Apify Console before retrying: a run may already have started and incurred charges.

The script reports invalid/error records and skips them, removes duplicate posts, and fails if no usable Reels remain. An empty result does not prove that a profile has no Reels.

The output is an array like this (fictional example, not a playable post):

```json
[
  {
    "id": "DEMO_reel-1",
    "platform": "instagram",
    "url": "https://www.instagram.com/reel/DEMO_reel-1/",
    "creator": {
      "username": "cameo_demo_designer",
      "name": "CAMEO Demo Designer",
      "profile_url": "https://www.instagram.com/cameo_demo_designer/"
    },
    "caption": "Fictional garment-making example. #fashiondesign"
  }
]
```

No video files, temporary media URLs, or comments are saved. `.env` and generated files under `data/` are gitignored. Never put an API token in the frontend or commit one.

## Check playback on a phone

1. Fetch from a real public creator and inspect the saved JSON.
2. Give the UI developer the returned `url` values. Use Instagram's official embed markup/library, not a native `<video>` element with a Reel page URL.
3. Test a few embedded Reels on a phone through the deployed UI, including tap-to-play and scrolling between posts.
4. Provide an “Open on Instagram” link if an embed is unavailable.

A successful fetch is not proof of embeddability. Private, age-restricted, deleted, or embedding-disabled content may not play. Instagram embeds do not provide TikTok-style documented play/pause controls; don't assume scroll-driven autoplay will work.

## Tests

```sh
python3 -m unittest discover -s tests -v
```

These tests use a fictional fixture and mocked HTTP responses. They cover input validation, the Apify request, response normalization, deduplication, failures, and JSON output without spending credits or making network calls. GitHub Actions runs the same command.

The real API call and mobile embed check above are separate manual integration checks; passing unit tests does not validate them.

## Data access

This uses a third-party scraper, not Instagram OAuth or an official Instagram discovery API. Public content is not automatically permission to reuse it; review applicable platform terms and content rights before using it.

Instagram's [oEmbed API](https://developers.facebook.com/docs/instagram-platform/oembed/) is for display, not AI profiling or analysis. This increment does neither. Discovered creators have not registered for CAMEO and must not be presented as participating users.

References: [actor input schema](https://apify.com/apify/instagram-reel-scraper/input-schema), [synchronous run API](https://docs.apify.com/api/v2/act-run-sync-get-dataset-items-post).
