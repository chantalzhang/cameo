import os
from typing import Annotated
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row

from backend.auth import AuthUser, get_current_user, router as auth_router
from backend.instagram import read_profile, router as instagram_router
from backend.sessions import database
from backend.matches import router as matches_router
from backend.remix_jobs import router as remix_router


app = FastAPI(title="CAMEO")
app.include_router(auth_router)
app.include_router(instagram_router)
app.include_router(matches_router)
app.include_router(remix_router)
if app_url := os.environ.get("CAMEO_APP_URL"):
    parsed = urlsplit(app_url)
    app.add_middleware(CORSMiddleware, allow_origins=[f"{parsed.scheme}://{parsed.netloc}"],
                       allow_credentials=True, allow_methods=["GET", "PATCH", "POST"],
                       allow_headers=["Content-Type", "Authorization"])


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/feed")
def feed(limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0),
         roles: list[str] = Query(default=[]), styles: list[str] = Query(default=[]),
         inline_only: bool = Query(False)) -> list[dict]:
    return load_feed(limit, offset, roles, styles, inline_only=inline_only)


def load_feed(limit, offset, roles, styles, member_id=None, inline_only=False):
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
            inline_filter = "and p.inline_playable is true" if inline_only else ""
            return connection.execute(f"""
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
                           'bio', c.bio, 'website', c.website, 'category', c.category,
                           'member_id', (select id from public.member_profiles where creator_id = c.id)
                       ) as creator
                from public.posts p join public.creators c on c.id = p.creator_id
                join creator_scores scores on scores.id = c.id
                where (%s::uuid is null or c.id <> (
                    select creator_id from public.member_profiles where id = %s
                ))
                {inline_filter}
                order by case
                             when p.inline_playable is true then 0
                             when p.inline_playable is null then 1
                             else 2
                         end asc,
                         scores.complementary desc, scores.shared_styles desc,
                         p.published_at desc nulls last, p.id desc
                limit %s offset %s
            """, (roles, styles, member_id, member_id, limit, offset)).fetchall()
    except psycopg.Error:
        raise HTTPException(status_code=503, detail="Feed unavailable.") from None


@app.get("/me/feed")
def member_feed(user: Annotated[AuthUser, Depends(get_current_user)],
                limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0),
                inline_only: bool = Query(False)):
    with database() as connection:
        profile = read_profile(connection, user.id)
    return load_feed(limit, offset, profile["roles"], profile["styles"], user.id, inline_only=inline_only)


@app.get("/catalog")
def catalog():
    with database() as connection:
        return {
            "roles": connection.execute("select slug, label from public.creative_roles order by label").fetchall(),
            "styles": connection.execute("select slug, label from public.creative_styles order by label").fetchall(),
        }
