"""Import saved Instagram JSON into PostgreSQL after applying the Supabase migrations."""

import argparse
import json
import os
from pathlib import Path
import sys

import psycopg
from psycopg import sql
from psycopg.rows import tuple_row


POST_METADATA = (
    "caption", "hashtags", "mentions", "tagged_users", "coauthors",
    "published_at", "duration_seconds", "transcript",
)


def import_posts(connection, posts):
    if not isinstance(posts, list) or not posts:
        raise ValueError("Expected a non-empty array of saved Instagram Reels.")
    with connection.transaction(), connection.cursor(row_factory=tuple_row) as cursor:
        for post in posts:
            if post["platform"] != "instagram":
                raise ValueError("Only Instagram records are supported.")
            creator = post["creator"]
            creator_id = cursor.execute("""
                insert into public.creators (username, name, profile_url, bio, website, category)
                values (%s, %s, %s, %s, %s, %s)
                on conflict (lower(username)) do update set
                    name = excluded.name, profile_url = excluded.profile_url,
                    bio = coalesce(excluded.bio, creators.bio),
                    website = coalesce(excluded.website, creators.website),
                    category = coalesce(excluded.category, creators.category)
                returning id
            """, (creator["username"].lower(), creator.get("name", ""), creator["profile_url"],
                  creator.get("bio"), creator.get("website"), creator.get("category"))).fetchone()[0]
            values = {"id": post["id"], "creator_id": creator_id, "url": post["url"]}
            values.update({key: post[key] for key in POST_METADATA if post.get(key) is not None})
            query = sql.SQL("""
                insert into public.posts ({}) values ({})
                on conflict (id) do update set {}
            """).format(
                sql.SQL(", ").join(sql.Identifier(key) for key in values),
                sql.SQL(", ").join(sql.Placeholder() for _ in values),
                sql.SQL(", ").join(
                    sql.SQL("{} = excluded.{}").format(sql.Identifier(key), sql.Identifier(key))
                    for key in values if key != "id"
                ),
            )
            connection.execute(query, list(values.values()))
    return len(posts)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", nargs="?", type=Path, default=Path("data/instagram-reels.json"))
    args = parser.parse_args(argv)
    database_url = os.environ.get("DATABASE_URL", "").strip()
    if not database_url:
        parser.error("Set DATABASE_URL to your backend PostgreSQL connection string.")
    try:
        posts = json.loads(args.input.read_text(encoding="utf-8"))
        with psycopg.connect(database_url) as connection:
            count = import_posts(connection, posts)
    except (OSError, ValueError, KeyError, TypeError, psycopg.Error):
        print("Import failed. Check the input JSON, DATABASE_URL, and applied migrations.",
              file=sys.stderr)
        return 1
    print(f"Imported {count} Reel record(s); existing creators and posts were updated.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
