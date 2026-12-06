"""Probe official Instagram embed responses to classify inline playability.

Sets `public.posts.inline_playable` (`true` = plays inline, `false` = "Watch on Instagram"
or unavailable embed, `null` = transient error / unchecked) and `embed_checked_at = now()`.

Usage:
    python -m scripts.check_embed_playability                 # probe unchecked posts in DATABASE_URL
    python -m scripts.check_embed_playability --recheck       # re-probe all posts
    python -m scripts.check_embed_playability --dry-run       # print results without writing DB
    python -m scripts.check_embed_playability --url https://www.instagram.com/reel/DgfbBWlxV-k/
"""

from __future__ import annotations

import argparse
import os
import re
import sys
import time
from dataclasses import dataclass
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)

# Markers Instagram renders in its official embed HTML when inline video playback is blocked.
BLOCKED_EMBED_MARKERS = (
    "watch on instagram",
    "watchmoreoninstagram",
    "embedisbroken",
    "this post may have been deleted",
    "view this post on instagram",
    "log in to instagram",
    "login_and_signup_page",
)

# Positive markers indicating Instagram's embed HTML includes inline video playback data.
PLAYABLE_VIDEO_MARKERS = (
    "<video",
    "video_url",
    "embeddedmediaimage",
    "embedvideomedia",
    "is_video\":true",
    "is_video\\\":true",
)


@dataclass(frozen=True)
class ProbeResult:
    inline_playable: bool | None
    reason: str


def embed_url_for_post(post_url: str, post_id: str | None = None) -> str:
    clean = (post_url or "").strip().split("?", 1)[0].rstrip("/")
    if not clean and post_id:
        clean = f"https://www.instagram.com/reel/{post_id}"
    if clean.endswith("/embed") or clean.endswith("/embed/captioned"):
        return clean + "/"
    return f"{clean}/embed/captioned/"


def classify_embed_html(html: str) -> ProbeResult:
    """Classify Instagram embed HTML into inline_playable True / False / None."""
    if not html or not html.strip():
        return ProbeResult(None, "empty_response")

    lower = html.lower()

    # Check explicit "Watch on Instagram" / broken / login-wall gates first.
    for marker in BLOCKED_EMBED_MARKERS:
        if marker in lower:
            # Some playable captioned embeds include a small "View this post on Instagram" footer
            # link alongside an actual <video> / video_url payload. Only treat footer text as
            # blocked when no inline video payload is present.
            if marker == "view this post on instagram" and any(
                pos in lower for pos in ("<video", "video_url", "embedvideomedia")
            ):
                continue
            return ProbeResult(False, f"blocked:{marker}")

    if any(marker in lower for marker in PLAYABLE_VIDEO_MARKERS):
        return ProbeResult(True, "inline_video_markup_present")

    # Check for generic reel/video JSON metadata inside Instagram embed scripts.
    if re.search(r'"media_type"\s*:\s*2', html) or "instagram_video" in lower:
        return ProbeResult(True, "inline_video_metadata_present")

    return ProbeResult(None, "inconclusive_markup")


def probe_embed_url(embed_url: str, timeout: float = 10.0) -> ProbeResult:
    req = Request(
        embed_url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml",
            "Accept-Language": "en-US,en;q=0.9",
        },
    )
    try:
        with urlopen(req, timeout=timeout) as resp:
            if resp.status >= 400:
                return ProbeResult(False, f"http_{resp.status}")
            body = resp.read().decode("utf-8", errors="replace")
            return classify_embed_html(body)
    except HTTPError as exc:
        if exc.code in (404, 410):
            return ProbeResult(False, f"http_{exc.code}")
        # 429 / 5xx are transient — do not falsely mark a post unplayable.
        return ProbeResult(None, f"transient_http_{exc.code}")
    except (URLError, TimeoutError, OSError) as exc:
        return ProbeResult(None, f"network_error:{type(exc).__name__}")


def check_database_posts(
    database_url: str,
    *,
    recheck: bool = False,
    limit: int = 200,
    delay_seconds: float = 0.25,
    dry_run: bool = False,
) -> dict[str, int]:
    import psycopg
    from psycopg.conninfo import conninfo_to_dict
    from psycopg.rows import dict_row

    sslmode = conninfo_to_dict(database_url).get("sslmode", "require")
    counts = {"checked": 0, "playable": 0, "blocked": 0, "inconclusive": 0}

    with psycopg.connect(
        database_url, sslmode=sslmode, connect_timeout=10, row_factory=dict_row
    ) as conn:
        where_clause = "" if recheck else "where inline_playable is null"
        rows = conn.execute(
            f"""
            select id, url
            from public.posts
            {where_clause}
            order by published_at desc nulls last, id desc
            limit %s
            """,
            (limit,),
        ).fetchall()

        for row in rows:
            embed_url = embed_url_for_post(row["url"], row["id"])
            result = probe_embed_url(embed_url)
            counts["checked"] += 1
            if result.inline_playable is True:
                counts["playable"] += 1
            elif result.inline_playable is False:
                counts["blocked"] += 1
            else:
                counts["inconclusive"] += 1

            print(
                f"[{row['id']}] inline_playable={result.inline_playable} "
                f"({result.reason}) -> {embed_url}"
            )

            if not dry_run and result.inline_playable is not None:
                conn.execute(
                    """
                    update public.posts
                    set inline_playable = %s, embed_checked_at = now()
                    where id = %s
                    """,
                    (result.inline_playable, row["id"]),
                )
                conn.commit()

            if delay_seconds > 0:
                time.sleep(delay_seconds)

    return counts


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Check Instagram embed inline playability for CAMEO posts."
    )
    parser.add_argument("--url", help="Probe a single Instagram reel URL and exit.")
    parser.add_argument("--recheck", action="store_true", help="Re-probe already checked posts.")
    parser.add_argument("--limit", type=int, default=200, help="Max posts to probe.")
    parser.add_argument("--delay", type=float, default=0.25, help="Delay between requests (seconds).")
    parser.add_argument("--dry-run", action="store_true", help="Do not write results to Postgres.")
    args = parser.parse_args(argv)

    if args.url:
        embed_url = embed_url_for_post(args.url)
        res = probe_embed_url(embed_url)
        print(f"inline_playable={res.inline_playable} reason={res.reason} url={embed_url}")
        return 0

    database_url = os.environ.get("DATABASE_URL", "").strip()
    if not database_url:
        print("DATABASE_URL is not set.", file=sys.stderr)
        return 1

    counts = check_database_posts(
        database_url,
        recheck=args.recheck,
        limit=args.limit,
        delay_seconds=args.delay,
        dry_run=args.dry_run,
    )
    print(f"Done: {counts}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
