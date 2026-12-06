from contextlib import contextmanager
from hashlib import sha256
import os

from fastapi import HTTPException
import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row


SESSION_COOKIE = "cameo_session"


def token_hash(token):
    return sha256(token.encode()).hexdigest()


@contextmanager
def database():
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        raise HTTPException(503, "Database unavailable.")
    try:
        with psycopg.connect(url, sslmode=conninfo_to_dict(url).get("sslmode", "require"),
                             connect_timeout=5, row_factory=dict_row) as connection:
            yield connection
    except psycopg.Error:
        raise HTTPException(503, "Database unavailable.") from None


def session_user(token):
    with database() as connection:
        row = connection.execute("""
            select member_id from public.member_sessions
            where token_hash = %s and expires_at > now()
        """, (token_hash(token),)).fetchone()
    if row is None:
        raise HTTPException(401, "Invalid or expired session.")
    return row["member_id"]
