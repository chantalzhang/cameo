import os
from typing import Annotated
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import StringConstraints
import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row

from backend.auth import AuthUser, get_current_user, router as auth_router
from backend.email_auth import router as email_auth_router
from backend.feed_ranking import MEMBER_FEED, rank_member_feed
from backend.instagram import read_profile, router as instagram_router
from backend.matches import router as matches_router
from backend.remix_api import router as remix_router
from backend.public_preview import router as preview_router
from backend.sessions import database
from backend.tiktok import router as tiktok_router
from backend.trailers import worker_router as trailer_worker_router


FeedPostId = Annotated[str, StringConstraints(min_length=1, max_length=128)]


app = FastAPI(title="CAMEO")
app.include_router(auth_router)
app.include_router(email_auth_router)
app.include_router(instagram_router)
app.include_router(tiktok_router)
app.include_router(matches_router)
app.include_router(remix_router)
app.include_router(preview_router)
app.include_router(trailer_worker_router)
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
         roles: list[str] = Query(default=[]), styles: list[str] = Query(default=[]), inline_only: bool = Query(False)) -> list[dict]:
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
                ),
                ranked_posts as (
                    select p.id, p.creator_id, p.platform, p.url, p.caption,
                           p.hashtags, p.mentions, p.tagged_users, p.coauthors,
                           p.published_at, p.duration_seconds, p.transcript, p.inline_playable,
                           case
                               when p.inline_playable is true then 0
                               when p.inline_playable is null then 1
                               else 2
                           end as playability_tier,
                           scores.complementary,
                           scores.shared_styles,
                           row_number() over (
                               partition by p.creator_id
                               order by
                                   case
                                       when p.inline_playable is true then 0
                                       when p.inline_playable is null then 1
                                       else 2
                                   end asc,
                                   p.published_at desc nulls last,
                                   p.id desc
                           ) as creator_slot
                    from public.posts p
                    join creator_scores scores on scores.id = p.creator_id
                    where (not %s or p.inline_playable is true)
                      and (%s::uuid is null or p.creator_id is distinct from (
                        select creator_id from public.member_profiles where id = %s
                    ))
                ),
                interleaved as (
                    select rp.*,
                           row_number() over (
                               partition by rp.playability_tier, rp.creator_slot,
                                            rp.complementary, rp.shared_styles, rp.platform
                               order by rp.published_at desc nulls last, rp.id desc
                           ) as platform_slot
                    from ranked_posts rp
                )
                select i.id, i.platform, i.url, i.caption,
                       i.hashtags, i.mentions, i.tagged_users, i.coauthors,
                       i.published_at, i.duration_seconds, i.transcript, i.inline_playable,
                       json_build_object(
                           'username', c.username, 'name', c.name, 'profile_url', c.profile_url,
                           'bio', c.bio, 'website', c.website, 'category', c.category,
                           'member_id', (select id from public.member_profiles where creator_id = c.id limit 1)
                       ) as creator
                from interleaved i
                join public.creators c on c.id = i.creator_id
                order by i.playability_tier asc,
                         i.creator_slot asc,
                         i.complementary desc,
                         i.shared_styles desc,
                         i.platform_slot asc,
                         i.platform desc,
                         i.published_at desc nulls last,
                         i.id desc
                limit %s offset %s
            """, (roles, styles, inline_only, member_id, member_id, limit, offset)).fetchall()
    except psycopg.Error:
        raise HTTPException(status_code=503, detail="Feed unavailable.") from None


@app.get("/me/feed")
def member_feed(user: Annotated[AuthUser, Depends(get_current_user)], response: Response,
                limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0),
                exclude: list[FeedPostId] = Query(default=[], max_length=100)):
    with database() as connection:
        profile = read_profile(connection, user.id)
        items = rank_member_feed(connection, user.id, profile, exclude, limit, offset)
    response.headers["Cache-Control"] = "private, no-store"
    return items


@app.get("/catalog")
def catalog():
    with database() as connection:
        return {
            "roles": connection.execute("select slug, label from public.creative_roles order by label").fetchall(),
            "styles": connection.execute("select slug, label from public.creative_styles order by label").fetchall(),
        }
