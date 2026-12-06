"""Import official oEmbed-verified TikTok videos into CAMEO's unified Supabase catalog.

Upserts creators into `public.creators`, posts into `public.posts` (with platform='tiktok'),
and tags into `public.creator_roles` and `public.creator_styles`.

Usage:
    python -m scripts.import_tiktok /tmp/tiktok_verified_catalog.json
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path


def import_tiktok_catalog(database_url: str, items: list[dict]) -> dict[str, int]:
    import psycopg
    from psycopg.conninfo import conninfo_to_dict
    from psycopg.rows import dict_row

    sslmode = conninfo_to_dict(database_url).get("sslmode", "require")
    counts = {"creators": 0, "posts": 0, "roles": 0, "styles": 0}

    with psycopg.connect(
        database_url, sslmode=sslmode, connect_timeout=10, row_factory=dict_row
    ) as conn:
        valid_roles = {
            r["slug"]
            for r in conn.execute("select slug from public.creative_roles").fetchall()
        }
        valid_styles = {
            r["slug"]
            for r in conn.execute("select slug from public.creative_styles").fetchall()
        }

        for item in items:
            creator = item["creator"]
            url = item["url"].strip()
            if "/video/" not in url or "tiktok.com/@" not in url:
                continue
            username = creator["username"].strip().lstrip("@").lower()
            name = (creator.get("name") or username).strip()
            profile_url = (
                creator.get("profile_url") or f"https://www.tiktok.com/@{username}"
            ).strip()
            bio = (creator.get("bio") or "").strip()
            category = (creator.get("category") or "").strip() or None

            creator_row = conn.execute(
                """
                insert into public.creators (username, name, profile_url, bio, category)
                values (%s, %s, %s, %s, %s)
                on conflict (lower(username)) do update set
                    bio = coalesce(nullif(public.creators.bio, ''), excluded.bio),
                    category = coalesce(public.creators.category, excluded.category)
                returning id
                """,
                (username, name, profile_url, bio, category),
            ).fetchone()
            creator_id = creator_row["id"]
            counts["creators"] += 1

            hashtags = [
                h.strip().lstrip("#").lower()
                for h in (item.get("hashtags") or [])
                if h and h.strip()
            ]
            inline_playable = item.get("inline_playable", True)

            conn.execute(
                """
                insert into public.posts (
                    id, creator_id, platform, url, caption, hashtags,
                    published_at, duration_seconds, inline_playable, embed_checked_at
                )
                values (%s, %s, 'tiktok', %s, %s, %s, %s, %s, %s, now())
                on conflict (id) do update set
                    platform = 'tiktok',
                    url = excluded.url,
                    caption = excluded.caption,
                    hashtags = excluded.hashtags,
                    published_at = coalesce(excluded.published_at, public.posts.published_at),
                    duration_seconds = coalesce(excluded.duration_seconds, public.posts.duration_seconds),
                    inline_playable = excluded.inline_playable,
                    embed_checked_at = now()
                """,
                (
                    str(item["id"]),
                    creator_id,
                    item["url"].strip(),
                    (item.get("caption") or "").strip(),
                    hashtags,
                    item.get("published_at"),
                    item.get("duration_seconds"),
                    inline_playable,
                ),
            )
            counts["posts"] += 1

            for role in item.get("roles") or []:
                if role in valid_roles:
                    conn.execute(
                        """
                        insert into public.creator_roles (creator_id, role_slug)
                        values (%s, %s)
                        on conflict do nothing
                        """,
                        (creator_id, role),
                    )
                    counts["roles"] += 1

            for style in item.get("styles") or []:
                if style in valid_styles:
                    conn.execute(
                        """
                        insert into public.creator_styles (creator_id, style_slug)
                        values (%s, %s)
                        on conflict do nothing
                        """,
                        (creator_id, style),
                    )
                    counts["styles"] += 1

        conn.commit()
    return counts


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Import verified TikTok catalog into Supabase.")
    parser.add_argument("catalog_path", help="Path to verified TikTok JSON array.")
    args = parser.parse_args(argv)

    database_url = os.environ.get("DATABASE_URL", "").strip()
    if not database_url:
        print("DATABASE_URL is not set.", file=sys.stderr)
        return 1

    items = json.loads(Path(args.catalog_path).read_text(encoding="utf-8"))
    counts = import_tiktok_catalog(database_url, items)
    print(f"Imported TikTok catalog: {counts}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
