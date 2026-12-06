from urllib.parse import urlsplit

from psycopg.errors import UndefinedColumn


def save_member_avatar(connection, member_id, value):
    if not isinstance(value, str) or not value or len(value) > 4096:
        return
    try:
        parsed = urlsplit(value)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
            return
    except ValueError:
        return

    try:
        with connection.transaction():
            connection.execute(
                "update public.member_profiles set avatar_url = %s where id = %s",
                (value, member_id),
            )
    except UndefinedColumn:
        # Keep OAuth working if the application deploys before the database migration.
        pass
