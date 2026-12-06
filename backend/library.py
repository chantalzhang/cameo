"""Save up to 20 recent Instagram videos when a member links an account."""

from __future__ import annotations

import json
import os
from datetime import datetime
from http.client import IncompleteRead
from urllib.error import URLError
from urllib.request import Request, urlopen

from backend.sessions import database


MAX_VIDEOS = 20
MAX_BYTES = 20_000_000
APIFY_ACTOR = "apify~instagram-reel-scraper"


def download_limited(url: str, limit: int = MAX_BYTES, timeout: int = 45) -> bytes | None:
    if not isinstance(url, str) or not url.startswith("https://"):
        return None
    request = Request(url, headers={"User-Agent": "CAMEO/1.0"})
    try:
        with urlopen(request, timeout=timeout) as response:
            chunks = []
            total = 0
            while True:
                block = response.read(1024 * 256)
                if not block:
                    break
                total += len(block)
                if total > limit:
                    return None
                chunks.append(block)
    except (URLError, OSError, TimeoutError, IncompleteRead):
        return None
    data = b"".join(chunks)
    if len(data) < 1024 or b"ftyp" not in data[:32]:
        return None
    return data


def apify_reels(username: str, limit: int = MAX_VIDEOS) -> list[dict]:
    token = os.environ.get("APIFY_TOKEN", "").strip()
    if not token or not username:
        return []
    body = json.dumps({
        "username": [username],
        "resultsLimit": limit,
        "skipPinnedPosts": True,
    }).encode()
    request = Request(
        "https://api.apify.com/v2/acts/"
        f"{APIFY_ACTOR}/run-sync-get-dataset-items",
        data=body,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"},
        method="POST",
    )
    try:
        with urlopen(request, timeout=120) as response:
            payload = json.load(response)
    except (URLError, OSError, TimeoutError, ValueError):
        return []
    if not isinstance(payload, list):
        return []
    reels = []
    for item in payload:
        if not isinstance(item, dict) or item.get("error"):
            continue
        owner = item.get("ownerUsername") or item.get("owner_username")
        if isinstance(owner, str) and owner.lower() != username.lower():
            continue
        video_url = item.get("videoUrl") or item.get("video_url")
        external_id = str(item.get("shortCode") or item.get("id") or "")
        permalink = item.get("url") or ""
        if not external_id or not isinstance(video_url, str):
            continue
        reels.append({
            "external_id": external_id[:120],
            "permalink": permalink if isinstance(permalink, str) else "",
            "caption": item.get("caption") or "",
            "published_at": item.get("timestamp") or item.get("takenAt"),
            "video_url": video_url,
        })
        if len(reels) >= limit:
            break
    return reels


def _published(value):
    if not value:
        return None
    if isinstance(value, datetime):
        return value
    text = str(value).replace("Z", "+00:00")
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        return None


def store_member_videos(member_id, clips: list[dict]) -> int:
    """Upsert clips that downloaded, keep the 20 newest, and retry failed remixes.

    Downloads that fail are skipped. Existing rows stay until a newer clip replaces them.
    The import of kick is inside the function so this module can load before remix_jobs.
    """
    saved = []
    seen = set()
    for clip in clips:
        external_id = str(clip.get("external_id") or "")
        if not external_id or external_id in seen:
            continue
        data = clip.get("media")
        if not isinstance(data, (bytes, bytearray)):
            data = download_limited(clip.get("video_url") or "")
        if not data or len(data) > MAX_BYTES:
            continue
        seen.add(external_id)
        saved.append((
            external_id,
            clip.get("permalink") or "",
            (clip.get("caption") or "")[:4000],
            _published(clip.get("published_at")),
            len(data),
            bytes(data),
        ))
        if len(saved) >= MAX_VIDEOS:
            break
    if not saved:
        return 0
    with database() as connection:
        for row in saved:
            connection.execute("""
                insert into public.member_source_videos
                    (member_id, external_id, permalink, caption, published_at, byte_size, media)
                values (%s, %s, %s, %s, %s, %s, %s)
                on conflict (member_id, external_id) do update set
                    permalink = excluded.permalink,
                    caption = excluded.caption,
                    published_at = excluded.published_at,
                    byte_size = excluded.byte_size,
                    media = excluded.media,
                    fetched_at = now()
            """, (member_id, *row))
        connection.execute("""
            delete from public.member_source_videos
            where member_id = %s and id not in (
                select id from public.member_source_videos
                where member_id = %s
                order by published_at desc nulls last, fetched_at desc
                limit %s
            )
        """, (member_id, member_id, MAX_VIDEOS))
        refreshed = connection.execute("""
            update public.remix_jobs j
            set status = 'queued', error = null, started_at = null, finished_at = null
            from public.matches m
            where j.match_id = m.id
              and j.status = 'failed'
              and %s in (m.member_a_id, m.member_b_id)
            returning j.match_id
        """, (member_id,)).fetchall()
    from backend.remix_jobs import kick
    for row in refreshed:
        kick(row["match_id"])
    return len(saved)


def library_size(member_id) -> int:
    with database() as connection:
        row = connection.execute(
            "select count(*)::int as n from public.member_source_videos where member_id = %s",
            (member_id,),
        ).fetchone()
    return int(row["n"])


def ingest_member_library(member_id, username: str, graph_posts: list[dict]) -> int:
    """Download Graph media URLs first, then fill from Apify. Returns the stored count."""
    clips = []
    for post in graph_posts or []:
        media_url = post.get("media_url")
        if not media_url:
            continue
        clips.append({
            "external_id": post.get("id"),
            "permalink": post.get("url"),
            "caption": post.get("caption"),
            "published_at": post.get("published_at"),
            "video_url": media_url,
        })
    if clips:
        store_member_videos(member_id, clips)
    size = library_size(member_id)
    if size >= MAX_VIDEOS:
        return size
    have = {str(clip.get("external_id")) for clip in clips}
    extra = [reel for reel in apify_reels(username, MAX_VIDEOS) if reel["external_id"] not in have]
    if extra:
        store_member_videos(member_id, extra)
    return library_size(member_id)
