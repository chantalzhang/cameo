from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict

from backend.auth import AuthUser, get_current_user
from backend.instagram import check_origin, read_profile
from backend.sessions import database


router = APIRouter()
CurrentUser = Annotated[AuthUser, Depends(get_current_user)]


class LikeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target_member_id: UUID


@router.post("/likes")
def like(request: Request, body: LikeInput, user: CurrentUser):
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
        match = None
        if reciprocal:
            match = connection.execute("""
                insert into public.matches (member_a_id, member_b_id) values (%s, %s)
                on conflict do nothing returning *
            """, pair).fetchone()
            if match is None:
                match = connection.execute("""
                    select * from public.matches where member_a_id = %s and member_b_id = %s
                """, pair).fetchone()
    return {"matched": match is not None, "match_id": match["id"] if match else None}


@router.get("/matches")
def list_matches(response: Response, user: CurrentUser, limit: int = Query(20, ge=1, le=100),
                 offset: int = Query(0, ge=0)):
    response.headers["Cache-Control"] = "no-store"
    with database() as connection:
        return connection.execute("""
            select m.*,
                json_build_object('member_id', partner.id, 'username', c.username,
                                  'name', c.name, 'profile_url', c.profile_url) as partner
            from public.matches m
            join public.member_profiles partner on partner.id =
                case when m.member_a_id = %s then m.member_b_id else m.member_a_id end
            join public.creators c on c.id = partner.creator_id
            where %s in (m.member_a_id, m.member_b_id)
            order by m.created_at desc, m.id desc limit %s offset %s
        """, (user.id, user.id, limit, offset)).fetchall()


