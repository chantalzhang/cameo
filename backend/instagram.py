import json
import os
import secrets
from typing import Annotated
from urllib.error import URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request as URLRequest, urlopen

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse, Response
from pydantic import BaseModel, Field

from backend.avatars import save_member_avatar
from backend.auth import AuthUser, get_current_user
from backend.sessions import SESSION_COOKIE, database, token_hash
from scripts.import_instagram import import_posts
from scripts.tag_creator import tag_creator


router = APIRouter()
STATE_COOKIE = "cameo_instagram_state"
GRAPH = "https://graph.facebook.com/v27.0"
SESSION_SECONDS = 7 * 24 * 60 * 60


def setting(name):
    value = os.environ.get(name, "").strip()
    if not value:
        raise HTTPException(503, "Instagram sign-in is not configured.")
    return value


def app_url(name):
    value = setting(name)
    parsed = urlsplit(value)
    if (not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment
            or (parsed.scheme != "https" and not (
                parsed.scheme == "http" and parsed.hostname in ("localhost", "127.0.0.1")))):
        raise HTTPException(503, "Instagram sign-in is not configured.")
    return value


def check_origin(request):
    parsed = urlsplit(app_url("CAMEO_APP_URL"))
    if request.headers.get("origin") != f"{parsed.scheme}://{parsed.netloc}":
        raise HTTPException(403, "Untrusted request origin.")


def provider_json(request):
    try:
        with urlopen(request, timeout=10) as response:
            result = json.load(response)
        if not isinstance(result, dict) or result.get("error"):
            raise ValueError()
        return result
    except (URLError, OSError, ValueError):
        raise HTTPException(502, "Instagram request failed. Please sign in again.") from None


def instagram_identity(code):
    token = provider_json(URLRequest(f"{GRAPH}/oauth/access_token?" + urlencode({
        "client_id": setting("META_APP_ID"),
        "client_secret": setting("META_APP_SECRET"),
        "redirect_uri": app_url("INSTAGRAM_REDIRECT_URI"),
        "code": code,
    }))).get("access_token")
    if not isinstance(token, str) or not token:
        raise HTTPException(502, "Invalid Instagram response.")
    headers = {"Authorization": f"Bearer {token}"}
    # /me is a business system user, not the Instagram account being connected.
    assigned = provider_json(URLRequest(
        f"{GRAPH}/me/assigned_instagram_accounts?fields=id,username&limit=2", headers=headers,
    ))
    accounts = assigned.get("data")
    if not isinstance(accounts, list) or any(not isinstance(account, dict) for account in accounts):
        raise HTTPException(502, "Invalid Instagram account response.")
    if len(accounts) != 1 or assigned.get("paging", {}).get("next"):
        raise HTTPException(409, "Choose exactly one Instagram account and reconnect.")
    account_id = str(accounts[0].get("id", ""))
    if not account_id.isascii() or not account_id.isdigit():
        raise HTTPException(502, "Invalid Instagram account response.")
    try:
        profile = provider_json(URLRequest(
            f"{GRAPH}/{account_id}?fields=id,username,name,profile_picture_url", headers=headers,
        ))
    except HTTPException as error:
        if error.status_code != 502:
            raise
        profile = provider_json(URLRequest(
            f"{GRAPH}/{account_id}?fields=id,username,name", headers=headers,
        ))
    if (str(profile.get("id", "")) != account_id
            or not isinstance(profile.get("username"), str) or not profile["username"]):
        raise HTTPException(502, "Invalid Instagram profile.")
    profile["user_id"] = profile.pop("id")
    media = provider_json(URLRequest(
        f"{GRAPH}/{profile['user_id']}/media?" + urlencode({
            "fields": "media_product_type,permalink,caption,timestamp", "limit": 25,
        }), headers=headers,
    )).get("data")
    if not isinstance(media, list) or any(not isinstance(item, dict) for item in media):
        raise HTTPException(502, "Invalid Instagram media response.")
    posts = []
    for item in media:
        if item.get("media_product_type") != "REELS":
            continue
        parsed = urlsplit(item.get("permalink") or "")
        parts = parsed.path.strip("/").split("/")
        if parsed.scheme != "https" or parsed.netloc not in ("www.instagram.com", "instagram.com") or len(parts) != 2 or parts[0] != "reel" or not parts[1]:
            raise HTTPException(502, "Invalid Instagram Reel URL.")
        posts.append({
            "id": parts[1], "platform": "instagram",
            "url": f"https://www.instagram.com/reel/{parts[1]}/",
            "creator": {"username": profile["username"], "name": profile.get("name") or profile["username"],
                        "profile_url": f"https://www.instagram.com/{profile['username']}/"},
            "caption": item.get("caption") or "", "published_at": item.get("timestamp"),
        })
        if len(posts) == 20:
            break
    return profile, posts


@router.get("/auth/instagram/start")
def start():
    redirect_uri = app_url("INSTAGRAM_REDIRECT_URI")
    app_url("CAMEO_APP_URL")
    setting("META_APP_SECRET")
    client_id = setting("META_APP_ID")
    config_id = setting("INSTAGRAM_CONFIG_ID")
    state = secrets.token_urlsafe(32)
    with database() as connection:
        connection.execute("delete from public.login_states where expires_at <= now()")
        connection.execute("""
            insert into public.login_states values (%s, now() + interval '10 minutes')
        """, (token_hash(state),))
    response = RedirectResponse("https://www.facebook.com/dialog/oauth?" + urlencode({
        "client_id": client_id, "config_id": config_id, "redirect_uri": redirect_uri,
        "response_type": "code", "state": state, "prompt": "login",
    }), status_code=302)
    response.set_cookie(STATE_COOKIE, state, max_age=600, httponly=True,
                        secure=redirect_uri.startswith("https:"), samesite="lax",
                        path="/auth/instagram")
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


@router.get("/auth/instagram/callback")
def callback(request: Request, state: str = "", code: str = "", error: str = ""):
    cookie = request.cookies.get(STATE_COOKIE, "")
    if not state or not cookie or not secrets.compare_digest(token_hash(state), token_hash(cookie)):
        raise HTTPException(400, "Invalid sign-in state. Please sign in again.")
    # Commit consumption before contacting Meta so codes/states cannot be replayed.
    with database() as connection:
        consumed = connection.execute("""
            delete from public.login_states where token_hash = %s and expires_at > now()
            returning token_hash
        """, (token_hash(state),)).fetchone()
    if consumed is None:
        raise HTTPException(400, "Expired sign-in state. Please sign in again.")
    if error or not code:
        raise HTTPException(400, "Instagram sign-in was not completed.")
    destination = app_url("CAMEO_APP_URL")
    secure = app_url("INSTAGRAM_REDIRECT_URI").startswith("https:")
    profile, posts = instagram_identity(code)
    session = secrets.token_urlsafe(32)
    with database() as connection:
        # Serialize first-time sign-ins for the same verified Instagram identity.
        connection.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))",
                           (str(profile["user_id"]),))
        old_session = request.cookies.get(SESSION_COOKIE)
        existing_session_member = None
        if old_session:
            existing_session_member = connection.execute("""
                select m.*, c.name from public.member_sessions s
                join public.member_profiles m on m.id = s.member_id
                join public.creators c on c.id = m.creator_id
                where s.token_hash = %s and s.expires_at > now()
            """, (token_hash(old_session),)).fetchone()

        member = connection.execute("""select m.*, c.name from public.member_profiles m
                                    join public.creators c on c.id = m.creator_id where instagram_user_id = %s""",
                                    (str(profile["user_id"]),)).fetchone()
        if member:
            connection.execute("update public.creators set username = %s, name = %s, profile_url = %s where id = %s",
                               (profile["username"].lower(), member["name"],
                                f"https://www.instagram.com/{profile['username']}/", member["creator_id"]))
        elif existing_session_member:
            if existing_session_member["instagram_user_id"] is not None:
                raise HTTPException(409, "This CAMEO account already has an Instagram account connected.")
            connection.execute(
                "update public.member_profiles set instagram_user_id = %s where id = %s",
                (str(profile["user_id"]), existing_session_member["id"]),
            )
            member = existing_session_member
        else:
            creator = connection.execute("""
                insert into public.creators (username, name, profile_url) values (%s, %s, %s)
                on conflict (lower(username)) do update set name = excluded.name
                returning id
            """, (profile["username"].lower(), profile.get("name") or profile["username"],
                  f"https://www.instagram.com/{profile['username']}/")).fetchone()
            member = connection.execute("""
                insert into public.member_profiles (instagram_user_id, creator_id) values (%s, %s)
                returning *
            """, (str(profile["user_id"]), creator["id"])).fetchone()
        save_member_avatar(connection, member["id"], profile.get("profile_picture_url"))
        if member.get("name") is not None:
            for post in posts:
                post["creator"]["name"] = member["name"]
        if posts:
            import_posts(connection, posts)
        try:
            with connection.transaction():
                from backend.auto_profile import auto_profile_creator
                auto_profile_creator(connection, member["creator_id"], force=False)
        except Exception:
            pass
        connection.execute("""
            insert into public.member_video_sync_jobs (member_id, status, error, updated_at)
            values (%s, 'queued', null, now())
            on conflict (member_id) do update
              set status = 'queued', error = null, updated_at = now()
        """, (member["id"],))
        try:
            with connection.transaction():
                _capture_vercel_ip_location(request, connection, member["id"])
        except Exception:
            pass
        old_session = request.cookies.get(SESSION_COOKIE)
        if old_session:
            connection.execute("delete from public.member_sessions where token_hash = %s", (token_hash(old_session),))
        connection.execute("delete from public.member_sessions where expires_at <= now()")
        connection.execute("""
            insert into public.member_sessions values (%s, %s, now() + interval '7 days')
        """, (token_hash(session), member["id"]))
    response = RedirectResponse(destination, status_code=303)
    response.set_cookie(SESSION_COOKIE, session, max_age=SESSION_SECONDS, httponly=True,
                        secure=secure, samesite="lax")
    response.delete_cookie(STATE_COOKIE, path="/auth/instagram")
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


@router.post("/auth/logout", status_code=204)
def logout(request: Request):
    check_origin(request)
    with database() as connection:
        connection.execute("delete from public.member_sessions where token_hash = %s",
                           (token_hash(request.cookies.get(SESSION_COOKIE, "")),))
    response = Response(status_code=204)
    response.delete_cookie(SESSION_COOKIE)
    return response


class ProfileUpdate(BaseModel):
    name: str = Field(max_length=200)
    bio: str = Field(max_length=2000)
    niches: list[str] | None = Field(default=None, max_length=12)
    primary_role_slug: str | None = Field(default=None, max_length=64)
    roles: list[str] | None = Field(default=None, max_length=20)
    styles: list[str] | None = Field(default=None, max_length=20)


def read_profile(connection, user_id):
    profile = connection.execute("""
        select m.id, c.username, c.name, c.bio, c.profile_url, c.vibe_summary,
            coalesce(c.niches, '{}'::text[]) as niches,
            array_remove(array[
                case when m.tiktok_open_id is not null then 'tiktok' end,
                case when m.instagram_user_id is not null then 'instagram' end
            ], null) as connected_platforms,
            case when exists (
                select 1 from public.creator_roles cr
                where cr.creator_id = c.id and cr.role_slug = m.primary_role_slug
            ) then m.primary_role_slug end as primary_role_slug,
            array(select role_slug from public.creator_roles where creator_id = c.id order by role_slug) as roles,
            array(select style_slug from public.creator_styles where creator_id = c.id order by style_slug) as styles
        from public.member_profiles m join public.creators c on c.id = m.creator_id
        where m.id = %s
    """, (user_id,)).fetchone()
    if profile is None:
        raise HTTPException(404, "Connect TikTok or Instagram to create a CAMEO profile.")
    return profile


@router.get("/me/profile")
def get_profile(user: Annotated[AuthUser, Depends(get_current_user)]):
    with database() as connection:
        return read_profile(connection, user.id)


@router.post("/me/profile/auto-tag")
def auto_tag_profile(request: Request, user: Annotated[AuthUser, Depends(get_current_user)]):
    check_origin(request)
    from backend.auto_profile import auto_profile_creator

    with database() as connection:
        row = connection.execute(
            "select creator_id from public.member_profiles where id = %s",
            (user.id,),
        ).fetchone()
        if row is None:
            raise HTTPException(404, "Connect TikTok or Instagram to create a CAMEO profile.")
        auto_profile_creator(connection, row["creator_id"], force=True)
        return read_profile(connection, user.id)


@router.patch("/me/profile")
def update_profile(request: Request, body: ProfileUpdate, user: Annotated[AuthUser, Depends(get_current_user)]):
    check_origin(request)
    with database() as connection:
        # Keep username-based tagging attached to this member during a reconnect/rename.
        connection.execute("""
            select c.id from public.creators c join public.member_profiles m on m.creator_id = c.id
            where m.id = %s for update of c
        """, (user.id,))
        profile = read_profile(connection, user.id)
        next_roles = body.roles if body.roles is not None else profile["roles"]
        primary_set = "primary_role_slug" in body.model_fields_set
        if primary_set and body.primary_role_slug is not None and body.primary_role_slug not in next_roles:
            raise HTTPException(422, "Primary role must be one of your selected roles.")
        if body.roles is not None or body.styles is not None:
            next_styles = body.styles if body.styles is not None else profile["styles"]
            unknown = connection.execute("""
                select slug from unnest(%s::text[]) as requested(slug)
                where slug not in (select slug from public.creative_roles)
                union all
                select slug from unnest(%s::text[]) as requested(slug)
                where slug not in (select slug from public.creative_styles)
            """, (next_roles, next_styles)).fetchall()
            if unknown:
                raise HTTPException(422, "Unknown role or style.")
            tag_creator(connection, profile["username"], roles=next_roles, styles=next_styles)
            canonical_niches = [
                row["label"]
                for row in connection.execute("""
                    select label from public.creative_roles where slug = any(%s::text[])
                    order by slug
                """, (next_roles,)).fetchall()
            ] + [
                row["label"]
                for row in connection.execute("""
                    select label from public.creative_styles where slug = any(%s::text[])
                    order by slug
                """, (next_styles,)).fetchall()
            ]
            connection.execute("""
                update public.creators set name = %s, bio = %s, niches = %s, vibe_summary = null
                where id = (select creator_id from public.member_profiles where id = %s)
            """, (body.name, body.bio, canonical_niches, user.id))
        else:
            connection.execute("""
                update public.creators set name = %s, bio = %s
                where id = (select creator_id from public.member_profiles where id = %s)
            """, (body.name, body.bio, user.id))
        if primary_set:
            connection.execute(
                "update public.member_profiles set primary_role_slug = %s where id = %s",
                (body.primary_role_slug, user.id),
            )
        elif body.roles is not None:
            connection.execute("""
                update public.member_profiles set primary_role_slug = null
                where id = %s and primary_role_slug <> all(%s::text[])
            """, (user.id, next_roles))
        return read_profile(connection, user.id)


def _parse_coord(raw: str | None, low: float, high: float) -> float | None:
    if raw is None:
        return None
    try:
        val = float(raw)
    except (TypeError, ValueError):
        return None
    if low <= val <= high:
        return val
    return None


def _capture_vercel_ip_location(request: Request, connection, member_id) -> bool:
    lat = _parse_coord(request.headers.get("x-vercel-ip-latitude"), -90.0, 90.0)
    lon = _parse_coord(request.headers.get("x-vercel-ip-longitude"), -180.0, 180.0)
    if lat is None or lon is None:
        return False
    city = (request.headers.get("x-vercel-ip-city") or "").strip()[:120] or None
    connection.execute("""
        update public.member_profiles
        set latitude = coalesce(latitude, %s),
            longitude = coalesce(longitude, %s),
            location_label = coalesce(location_label, %s),
            location_updated_at = coalesce(location_updated_at, now())
        where id = %s
    """, (lat, lon, city, member_id))
    return True


class LocationUpdate(BaseModel):
    latitude: float | None = Field(default=None, ge=-90.0, le=90.0)
    longitude: float | None = Field(default=None, ge=-180.0, le=180.0)
    label: str | None = Field(default=None, max_length=120)


@router.post("/me/location")
def update_location(request: Request, body: LocationUpdate, user: Annotated[AuthUser, Depends(get_current_user)]):
    check_origin(request)
    lat = body.latitude
    lon = body.longitude
    label = (body.label or "").strip()[:120] or None
    if lat is None or lon is None:
        lat = _parse_coord(request.headers.get("x-vercel-ip-latitude"), -90.0, 90.0)
        lon = _parse_coord(request.headers.get("x-vercel-ip-longitude"), -180.0, 180.0)
        if not label:
            label = (request.headers.get("x-vercel-ip-city") or "").strip()[:120] or None
    if lat is None or lon is None:
        return {"updated": False}
    with database() as connection:
        connection.execute("""
            update public.member_profiles
            set latitude = %s,
                longitude = %s,
                location_label = coalesce(%s, location_label),
                location_updated_at = now()
            where id = %s
        """, (lat, lon, label, user.id))
    return {"updated": True, "latitude": lat, "longitude": lon, "label": label}
