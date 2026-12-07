from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from backend.auth import AuthUser, get_current_user
from backend.collaboration import generate_idea
from backend.instagram import check_origin, read_profile
from backend.remix_api import attach_remix_trailers, enqueue_remix
from backend.sessions import database
from backend.trailers import attach_trailers, enqueue_trailer


router = APIRouter()
CurrentUser = Annotated[AuthUser, Depends(get_current_user)]


class LikeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target_member_id: UUID


class MessageInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    body: str = Field(min_length=1, max_length=4000, pattern=r"\S")


def require_match(connection, match_id, user_id, *, lock=False):
    query = "select * from public.matches where id = %s"
    if lock:
        query += " for no key update"
    match = connection.execute(query, (match_id,)).fetchone()
    if match is None or user_id not in (match["member_a_id"], match["member_b_id"]):
        raise HTTPException(404, "Match not found.")
    return match


def read_idea(connection, match_id):
    return connection.execute("""
        select * from public.messages where match_id = %s and kind = 'collaboration_idea'
    """, (match_id,)).fetchone()


def ensure_idea(match_id, user_id):
    with database() as connection:
        # Serialize generation per match; the match itself is already committed.
        match = require_match(connection, match_id, user_id, lock=True)
        existing = read_idea(connection, match_id)
        if existing:
            return existing
        profiles = connection.execute("""
            select c.name, c.bio,
                array(select role_slug from public.creator_roles where creator_id = c.id order by role_slug) as roles,
                array(select style_slug from public.creator_styles where creator_id = c.id order by style_slug) as styles
            from public.member_profiles m join public.creators c on c.id = m.creator_id
            where m.id = any(%s) order by m.id
        """, ([match["member_a_id"], match["member_b_id"]],)).fetchall()
        idea = generate_idea(profiles)
        return connection.execute("""
            insert into public.messages (match_id, kind, body)
            values (%s, 'collaboration_idea', %s) returning *
        """, (match_id, idea)).fetchone()


def generate_idea_after_match(match_id, user_id):
    try:
        return ensure_idea(match_id, user_id)
    except HTTPException:
        # The match remains valid if the optional opener is unavailable.
        return None


@router.post("/likes")
def like(request: Request, body: LikeInput, user: CurrentUser, background_tasks: BackgroundTasks,
         defer_idea: bool = Query(False)):
    check_origin(request)
    if body.target_member_id == user.id:
        raise HTTPException(422, "You cannot like yourself.")
    pair = sorted([user.id, body.target_member_id])
    with database() as connection:
        read_profile(connection, user.id)
        target = connection.execute("select 1 from public.member_profiles where id = %s",
                                    (body.target_member_id,)).fetchone()
        if target is None:
            raise HTTPException(404, "Member not found.")
        # Both directions take the same lock so simultaneous likes cannot miss a match.
        connection.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))",
                           (f"cameo-match:{pair[0]}:{pair[1]}",))
        connection.execute("""
            insert into public.member_likes (member_id, target_member_id) values (%s, %s)
            on conflict do nothing
        """, (user.id, body.target_member_id))
        reciprocal = connection.execute("""
            select 1 from public.member_likes where member_id = %s and target_member_id = %s
        """, (body.target_member_id, user.id)).fetchone()
        match, created, idea = None, False, None
        if reciprocal:
            match = connection.execute("""
                insert into public.matches (member_a_id, member_b_id) values (%s, %s)
                on conflict do nothing returning *
            """, pair).fetchone()
            created = match is not None
            if created:
                enqueue_trailer(connection, match["id"])
                enqueue_remix(connection, match["id"])
            else:
                match = connection.execute("""
                    select * from public.matches where member_a_id = %s and member_b_id = %s
                """, pair).fetchone()
            idea = read_idea(connection, match["id"])
    if created and defer_idea:
        background_tasks.add_task(generate_idea_after_match, match["id"], user.id)
    elif created:
        idea = generate_idea_after_match(match["id"], user.id)
    idea_status = None
    if match:
        idea_status = "ready" if idea else "pending" if created and defer_idea else "unavailable"
    return {"matched": match is not None, "match_id": match["id"] if match else None,
            "idea": idea, "idea_status": idea_status}


@router.get("/matches")
def list_matches(response: Response, user: CurrentUser, limit: int = Query(20, ge=1, le=100),
                 offset: int = Query(0, ge=0)):
    response.headers["Cache-Control"] = "no-store"
    with database() as connection:
        matches = connection.execute("""
            select m.*,
                'adult_pair'::text as conversation_mode,
                json_build_object('member_id', partner.id, 'username', c.username,
                                  'name', c.name, 'profile_url', c.profile_url,
                                  'avatar_url', to_jsonb(partner)->>'avatar_url', 'platforms', coalesce(nullif(array_remove(array[case when partner.tiktok_open_id is not null then 'tiktok' end, case when partner.instagram_user_id is not null then 'instagram' end], null), '{}'::text[]), case when c.profile_url ilike '%%tiktok.com%%' then array['tiktok'] when c.profile_url ilike '%%instagram.com%%' then array['instagram'] else '{}'::text[] end)) as partner,
                coalesce(
                    (
                        select json_build_object('member_id', mut.id, 'username', mc.username, 'name', mc.name)
                        from public.member_connections c1
                        join public.member_connections c2
                          on c2.connected_member_id = c1.connected_member_id
                        join public.member_profiles mut on mut.id = c1.connected_member_id
                        join public.creators mc on mc.id = mut.creator_id
                        where c1.member_id = m.member_a_id
                          and c2.member_id = m.member_b_id
                        order by c1.created_at asc
                        limit 1
                    ),
                    (
                        select json_build_object(
                            'member_id', null,
                            'username', f1.follower_username,
                            'name', coalesce(f1.follower_name, f1.follower_username)
                        )
                        from public.member_social_followers f1
                        join public.member_social_followers f2
                          on f2.platform = f1.platform
                         and f2.follower_username = f1.follower_username
                        where f1.member_id = m.member_a_id
                          and f2.member_id = m.member_b_id
                        order by f1.fetched_at asc
                        limit 1
                    )
                ) as mutual,
                (select row_to_json(msg) from public.messages msg
                 where msg.match_id = m.id and msg.kind = 'collaboration_idea') as idea,
                (
                    select row_to_json(msg) from (
                        select id, sender_member_id, kind, body, created_at
                        from public.messages
                        where match_id = m.id and kind <> 'collaboration_idea'
                        order by id desc
                        limit 1
                    ) msg
                ) as latest_message
            from public.matches m
            join public.member_profiles partner on partner.id =
                case when m.member_a_id = %s then m.member_b_id else m.member_a_id end
            join public.creators c on c.id = partner.creator_id
            where %s in (m.member_a_id, m.member_b_id)
            order by m.created_at desc, m.id desc limit %s offset %s
        """, (user.id, user.id, limit, offset)).fetchall()
        matches = attach_trailers(connection, matches)
        return attach_remix_trailers(connection, matches)


@router.get("/matches/{match_id}/messages")
def messages(match_id: UUID, response: Response, user: CurrentUser, after_id: int = Query(0, ge=0),
             limit: int = Query(50, ge=1, le=100)):
    response.headers["Cache-Control"] = "no-store"
    with database() as connection:
        require_match(connection, match_id, user.id)
        return connection.execute("""
            select * from public.messages where match_id = %s and id > %s
            order by id limit %s
        """, (match_id, after_id, limit)).fetchall()


@router.post("/matches/{match_id}/messages", status_code=201)
def send_message(match_id: UUID, request: Request, body: MessageInput, user: CurrentUser):
    check_origin(request)
    with database() as connection:
        require_match(connection, match_id, user.id)
        return connection.execute("""
            insert into public.messages (match_id, sender_member_id, kind, body)
            values (%s, %s, 'message', %s) returning *
        """, (match_id, user.id, body.body.strip())).fetchone()


@router.post("/matches/{match_id}/idea")
def collaboration_idea(match_id: UUID, request: Request, user: CurrentUser):
    check_origin(request)
    return ensure_idea(match_id, user.id)
