import os

from fastapi import FastAPI, HTTPException, Query
import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row

from backend.auth import router as auth_router


app = FastAPI(title="CAMEO")
app.include_router(auth_router)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/feed")
def feed(limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0),
         roles: list[str] = Query(default=[]), styles: list[str] = Query(default=[])) -> list[dict]:
    database_url = os.environ.get("DATABASE_URL", "").strip()
    if not database_url:
        raise HTTPException(status_code=503, detail="Feed unavailable.")
    try:
        sslmode = conninfo_to_dict(database_url).get("sslmode", "require")
        with psycopg.connect(database_url, sslmode=sslmode,
                             connect_timeout=5, row_factory=dict_row) as connection:
            if roles or styles:
                unknown = connection.execute("""
                    select slug from unnest(%s::text[]) as requested(slug)
                    where slug not in (select slug from public.creative_roles)
                    union all
                    select slug from unnest(%s::text[]) as requested(slug)
                    where slug not in (select slug from public.creative_styles)
                """, (roles, styles)).fetchall()
                if unknown:
                    raise HTTPException(status_code=422, detail="Unknown role or style.")
            return connection.execute("""
                with creator_scores as (
                    select c.id,
                        exists (
                            select 1 from public.creator_roles cr
                            join public.role_complements rc on rc.complement_role_slug = cr.role_slug
                            where cr.creator_id = c.id and rc.role_slug = any(%s)
                        ) as complementary,
                        (select count(*) from public.creator_styles cs
                         where cs.creator_id = c.id and cs.style_slug = any(%s)) as shared_styles
                    from public.creators c
                )
                select p.id, 'instagram' as platform, p.url, p.caption,
                       p.hashtags, p.mentions, p.tagged_users, p.coauthors,
                       p.published_at, p.duration_seconds, p.transcript,
                       json_build_object(
                           'username', c.username, 'name', c.name, 'profile_url', c.profile_url,
                           'bio', c.bio, 'website', c.website, 'category', c.category
                       ) as creator
                from public.posts p join public.creators c on c.id = p.creator_id
                join creator_scores scores on scores.id = c.id
                order by scores.complementary desc, scores.shared_styles desc,
                         p.published_at desc nulls last, p.id desc
                limit %s offset %s
            """, (roles, styles, limit, offset)).fetchall()
    except psycopg.Error:
        raise HTTPException(status_code=503, detail="Feed unavailable.") from None
