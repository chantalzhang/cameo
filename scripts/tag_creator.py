"""Set curated creator tags. Omitted groups stay unchanged; empty groups clear them."""

import argparse
import os
import sys

import psycopg
from psycopg import sql
from psycopg.rows import tuple_row
from psycopg.conninfo import conninfo_to_dict


def tag_creator(connection, username, *, roles=None, styles=None):
    if roles is None and styles is None:
        raise ValueError("Supply --roles, --styles, or both.")
    with connection.transaction(), connection.cursor(row_factory=tuple_row) as cursor:
        creator = cursor.execute(
            "select id from public.creators where lower(username) = lower(%s) for update",
            (username.removeprefix("@"),),
        ).fetchone()
        if creator is None:
            raise ValueError("Creator not found. Import their content first.")
        for table, column, tags in (
            ("creator_roles", "role_slug", roles),
            ("creator_styles", "style_slug", styles),
        ):
            if tags is None:
                continue
            connection.execute(sql.SQL("delete from public.{} where creator_id = %s")
                               .format(sql.Identifier(table)), (creator[0],))
            for tag in sorted(set(tags)):
                connection.execute(
                    sql.SQL("insert into public.{} (creator_id, {}) values (%s, %s)")
                    .format(sql.Identifier(table), sql.Identifier(column)), (creator[0], tag),
                )


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("username", help="Imported Instagram username")
    parser.add_argument("--roles", nargs="*", help="Replace roles with these catalog slugs; empty clears")
    parser.add_argument("--styles", nargs="*", help="Replace styles with these catalog slugs; empty clears")
    args = parser.parse_args(argv)
    if args.roles is None and args.styles is None:
        parser.error("Supply --roles, --styles, or both.")
    database_url = os.environ.get("DATABASE_URL", "").strip()
    if not database_url:
        parser.error("Set DATABASE_URL to your backend PostgreSQL connection string.")
    try:
        sslmode = conninfo_to_dict(database_url).get("sslmode", "require")
        with psycopg.connect(database_url, sslmode=sslmode, connect_timeout=5) as connection:
            tag_creator(connection, args.username, roles=args.roles, styles=args.styles)
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except psycopg.Error:
        print("Tag update failed. Check catalog slugs, DATABASE_URL, and applied migrations.",
              file=sys.stderr)
        return 1
    print("Creator tags updated.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
