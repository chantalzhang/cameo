import os

from fastapi import FastAPI, HTTPException, Query
import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row

from backend.auth import router as auth_router
from backend.profiles import router as profiles_router


app = FastAPI(title="CAMEO")
app.include_router(auth_router)
app.include_router(profiles_router)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/feed")
def feed(limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0)) -> list[dict]:
    database_url = os.environ.get("DATABASE_URL", "").strip()
    if not database_url:
        raise HTTPException(status_code=503, detail="Feed unavailable.")
    try:
        sslmode = conninfo_to_dict(database_url).get("sslmode", "require")
        with psycopg.connect(database_url, sslmode=sslmode,
                             connect_timeout=5, row_factory=dict_row) as connection:
            return connection.execute("""
                select p.id, 'instagram' as platform, p.url, p.caption,
                       p.hashtags, p.mentions, p.tagged_users, p.coauthors,
                       p.published_at, p.duration_seconds, p.transcript,
                       json_build_object(
                           'username', c.username, 'name', c.name, 'profile_url', c.profile_url,
                           'bio', c.bio, 'website', c.website, 'category', c.category
                       ) as creator
                from public.posts p join public.creators c on c.id = p.creator_id
                order by p.published_at desc nulls last, p.id desc
                limit %s offset %s
            """, (limit, offset)).fetchall()
    except psycopg.Error:
        raise HTTPException(status_code=503, detail="Feed unavailable.") from None
