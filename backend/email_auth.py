"""Supabase Auth (email + password) paired with pasted TikTok/Instagram handles.

Proxies Supabase GoTrue REST endpoints (`/auth/v1/signup`, `/auth/v1/token`,
`/auth/v1/recover`, `/auth/v1/user`) and issues CAMEO's standard HttpOnly
`cameo_session` cookie so email-auth members work seamlessly across feed,
matches, chat, and Range-streamed remix videos alongside OAuth members.
"""

from __future__ import annotations

import json
import os
import re
import secrets
from datetime import datetime, timezone
from typing import Literal
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import APIRouter, HTTPException, Request as FastAPIRequest, Response
import psycopg
from pydantic import BaseModel, ConfigDict, Field

from backend.avatars import save_member_avatar
from backend.instagram import SESSION_SECONDS, _capture_vercel_ip_location, check_origin
from backend.public_preview import HOSTS, actor_items, parse_profile
from backend.sessions import SESSION_COOKIE, database, token_hash


router = APIRouter()
DEFAULT_SUPABASE_URL = "https://ekjxjilltnblavluowbz.supabase.co"
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
SIGNUP_SCRAPE_HOURLY_BUDGET = 30


class SignupInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=8, max_length=128)
    platform: Literal["instagram", "tiktok"] = "instagram"
    profile: str = Field(min_length=1, max_length=256)


class LoginInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class ResetPasswordInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(min_length=3, max_length=254)


class UpdatePasswordInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    access_token: str = Field(min_length=20, max_length=4096)
    password: str = Field(min_length=8, max_length=128)


def _supabase_config() -> tuple[str, str]:
    url = (os.environ.get("SUPABASE_URL") or DEFAULT_SUPABASE_URL).strip().rstrip("/")
    key = (
        os.environ.get("SUPABASE_PUBLISHABLE_KEY")
        or os.environ.get("SUPABASE_ANON_KEY")
        or ""
    ).strip()
    if not url or not key:
        raise HTTPException(
            503,
            "Email sign-in is not configured yet (missing SUPABASE_PUBLISHABLE_KEY).",
        )
    return url, key


def _supabase_request(
    method: str,
    path: str,
    payload: dict,
    *,
    bearer: str | None = None,
    is_login: bool = False,
) -> dict:
    url, key = _supabase_config()
    req = Request(
        f"{url}{path}",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "apikey": key,
            "Authorization": f"Bearer {bearer or key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method=method,
    )
    try:
        with urlopen(req, timeout=15) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw.strip() else {}
    except HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            body = json.loads(raw)
        except ValueError:
            body = {}
        msg = (
            body.get("msg")
            or body.get("error_description")
            or body.get("message")
            or "Authentication failed."
        )
        low = str(msg).lower()
        if "already registered" in low or "already exists" in low:
            raise HTTPException(409, "An account with this email already exists. Try signing in.") from None
        if "email not confirmed" in low:
            raise HTTPException(403, "Please confirm your email first, then sign in.") from None
        if is_login and ("invalid login credentials" in low or exc.code in (400, 401)):
            raise HTTPException(401, "Incorrect email or password.") from None
        if exc.code == 401:
            raise HTTPException(401, "This link has expired. Please request a new password reset.") from None
        if exc.code in (400, 422):
            raise HTTPException(422, str(msg)) from None
        if exc.code == 429:
            raise HTTPException(429, "Too many attempts. Please wait a moment and try again.") from None
        raise HTTPException(502, str(msg)) from None
    except (URLError, OSError, ValueError):
        raise HTTPException(503, "Authentication service is temporarily unavailable.") from None


def _normalize_email(email: str) -> str:
    cleaned = email.strip().lower()
    if not _EMAIL_RE.fullmatch(cleaned):
        raise HTTPException(422, "Enter a valid email address.")
    return cleaned


def _parse_forgiving_profile(value: str, platform: str) -> tuple[str, str]:
    raw = value.strip()
    low = raw.lower()
    if low.startswith("http://"):
        raw = "https://" + raw[7:]
    elif low.startswith("https://"):
        raw = "https://" + raw[8:]
    elif any(low.startswith(h + "/") for h in HOSTS):
        raw = "https://" + raw
    return parse_profile(raw, platform)


def _scrape_profile_and_posts(platform: str, username: str) -> tuple[dict, list[dict]]:
    """Best-effort public scrape via Apify for avatar, bio, and recent posts."""
    fallback = {"name": username, "bio": "", "avatar_url": None}
    try:
        if platform == "instagram":
            items = actor_items(
                "apify~instagram-profile-scraper",
                {"usernames": [username], "includeAboutSection": False},
            )
            profile = next(
                (
                    p
                    for p in items
                    if isinstance(p, dict)
                    and not p.get("error")
                    and str(p.get("username", "")).lower() == username
                ),
                None,
            )
            if not profile:
                return fallback, []
            is_private = profile.get("private") if "private" in profile else profile.get("isPrivate")
            if is_private is True:
                return fallback, []
            posts = []
            for p in (profile.get("latestPosts") or [])[:8]:
                if not isinstance(p, dict):
                    continue
                url = (p.get("url") or "").strip()
                short_code = (p.get("shortCode") or p.get("id") or "").strip()
                if not url and short_code:
                    url = f"https://www.instagram.com/p/{short_code}/"
                if not url:
                    continue
                # Use raw shortCode (matching instagram.py) so OAuth linking deduplicates cleanly
                post_id = short_code or f"ig_{secrets.token_hex(6)}"
                posts.append(
                    {
                        "id": post_id,
                        "platform": "instagram",
                        "url": url,
                        "caption": (p.get("caption") or "")[:2000],
                        "hashtags": [str(h).lstrip("#") for h in (p.get("hashtags") or [])[:15]],
                        "published_at": p.get("timestamp"),
                        "duration_seconds": p.get("videoDuration"),
                        "cover_image_url": p.get("displayUrl"),
                    }
                )
            return (
                {
                    "name": (profile.get("fullName") or username)[:120],
                    "bio": (profile.get("biography") or "")[:4000],
                    "avatar_url": profile.get("profilePicUrlHD") or profile.get("profilePicUrl"),
                },
                posts,
            )

        items = actor_items(
            "clockworks~tiktok-scraper",
            {"profiles": [username], "resultsPerPage": 8, "shouldDownloadVideos": False},
        )
        owned = [
            p
            for p in items
            if isinstance(p, dict)
            and not p.get("error")
            and isinstance(p.get("authorMeta"), dict)
            and str(p["authorMeta"].get("name", "")).lower() == username
        ]
        if not owned:
            return fallback, []
        author = owned[0]["authorMeta"]
        if author.get("privateAccount") or author.get("private"):
            return fallback, []
        posts = []
        for p in owned[:8]:
            vid = str(p.get("id") or "").strip()
            url = (p.get("webVideoUrl") or "").strip() or (
                f"https://www.tiktok.com/@{username}/video/{vid}" if vid else ""
            )
            if not url:
                continue
            created = p.get("createTimeISO")
            if not created and p.get("createTime"):
                try:
                    created = datetime.fromtimestamp(int(p["createTime"]), tz=timezone.utc).isoformat()
                except (TypeError, ValueError):
                    created = None
            # Use raw video ID (matching tiktok.py) so OAuth linking deduplicates cleanly
            post_id = vid or f"tt_{secrets.token_hex(6)}"
            posts.append(
                {
                    "id": post_id,
                    "platform": "tiktok",
                    "url": url,
                    "caption": (p.get("text") or "")[:2000],
                    "hashtags": [
                        str(h.get("name") if isinstance(h, dict) else h).lstrip("#")
                        for h in (p.get("hashtags") or [])[:15]
                    ],
                    "published_at": created,
                    "duration_seconds": (p.get("videoMeta") or {}).get("duration"),
                    "cover_image_url": (p.get("videoMeta") or {}).get("coverUrl"),
                }
            )
        return (
            {
                "name": (author.get("nickName") or username)[:120],
                "bio": (author.get("signature") or "")[:4000],
                "avatar_url": author.get("avatar"),
            },
            posts,
        )
    except HTTPException:
        return fallback, []
    except Exception:
        return fallback, []


def _issue_session_cookie(
    connection, request: FastAPIRequest, response: Response, member_id, secure: bool
) -> None:
    # Revoke any previous session cookie on this browser (prevents session fixation)
    old_session = request.cookies.get(SESSION_COOKIE)
    if old_session:
        connection.execute(
            "delete from public.member_sessions where token_hash = %s",
            (token_hash(old_session),),
        )
    connection.execute("delete from public.member_sessions where expires_at <= now()")

    session = secrets.token_urlsafe(32)
    connection.execute(
        """
        insert into public.member_sessions (token_hash, member_id, expires_at)
        values (%s, %s, now() + (%s * interval '1 second'))
        """,
        (token_hash(session), member_id, SESSION_SECONDS),
    )
    response.set_cookie(
        SESSION_COOKIE,
        session,
        max_age=SESSION_SECONDS,
        httponly=True,
        secure=secure,
        samesite="lax",
    )


def _create_member_row(connection, sb_user_id: str, email: str, username: str, profile_url: str):
    """Create creator + member_profiles atomically under advisory locks.

    Never attaches an unverified email signup to an existing catalog creator row.
    """
    connection.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", (f"email:{email}",))
    connection.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", (f"handle:{username}",))

    if connection.execute(
        "select 1 from public.member_profiles where supabase_user_id = %s or lower(email) = %s",
        (sb_user_id, email),
    ).fetchone():
        raise HTTPException(409, "An account with this email already exists. Try signing in.")

    if connection.execute(
        "select 1 from public.creators where lower(username) = %s",
        (username,),
    ).fetchone():
        raise HTTPException(
            409,
            f"@{username} is already on CAMEO. Sign in or link your account via OAuth to claim it.",
        )

    creator_id = connection.execute(
        """
        insert into public.creators (username, name, profile_url, bio)
        values (%s, %s, %s, '')
        returning id
        """,
        (username, username, profile_url),
    ).fetchone()["id"]

    member_id = connection.execute(
        """
        insert into public.member_profiles (supabase_user_id, email, creator_id, handle_verified)
        values (%s, %s, %s, false)
        returning id
        """,
        (sb_user_id, email, creator_id),
    ).fetchone()["id"]

    return member_id, creator_id


@router.post("/auth/signup")
def email_signup(body: SignupInput, request: FastAPIRequest, response: Response):
    check_origin(request)
    response.headers["Cache-Control"] = "no-store"
    email = _normalize_email(body.email)
    platform, username = _parse_forgiving_profile(body.profile, body.platform)
    profile_url = (
        f"https://www.instagram.com/{username}/"
        if platform == "instagram"
        else f"https://www.tiktok.com/@{username}"
    )

    # Pre-check availability before creating a Supabase auth.users row
    with database() as connection:
        if connection.execute(
            "select 1 from public.member_profiles where lower(email) = %s",
            (email,),
        ).fetchone():
            raise HTTPException(409, "An account with this email already exists. Try signing in.")

        if connection.execute(
            "select 1 from public.creators where lower(username) = %s",
            (username,),
        ).fetchone():
            raise HTTPException(
                409,
                f"@{username} is already on CAMEO. Sign in or link your account via OAuth to claim it.",
            )

        recent_signups = connection.execute(
            """
            select count(*) as n from public.member_profiles
            where email is not null and created_at >= now() - interval '1 hour'
            """
        ).fetchone()["n"]
        allow_scrape = recent_signups < SIGNUP_SCRAPE_HOURLY_BUDGET

    # 1. Create user in Supabase Auth
    auth_res = _supabase_request(
        "POST",
        "/auth/v1/signup",
        {
            "email": email,
            "password": body.password,
            "data": {"platform": platform, "username": username},
        },
        is_login=False,
    )
    sb_user = auth_res.get("user") if isinstance(auth_res.get("user"), dict) else auth_res
    sb_user_id = sb_user.get("id") if isinstance(sb_user, dict) else None
    if not sb_user_id:
        raise HTTPException(502, "Could not create your account. Please try again.")
    if isinstance(sb_user.get("identities"), list) and len(sb_user["identities"]) == 0:
        raise HTTPException(409, "An account with this email already exists. Try signing in.")

    secure = request.url.scheme == "https" or os.environ.get("CAMEO_APP_URL", "").startswith("https:")
    has_session = bool(auth_res.get("access_token"))

    # 2. Immediately commit creator + member_profiles + session BEFORE slow external scrapes
    #    so an Apify/OpenRouter timeout can never leave an orphaned Supabase auth.users row.
    try:
        with database() as connection:
            member_id, creator_id = _create_member_row(
                connection, sb_user_id, email, username, profile_url
            )
            try:
                with connection.transaction():
                    _capture_vercel_ip_location(request, connection, member_id)
            except Exception:
                pass
            if has_session:
                _issue_session_cookie(connection, request, response, member_id, secure)
    except psycopg.errors.UniqueViolation:
        raise HTTPException(409, "This email or username is already registered.") from None

    # 3. Best-effort enrichment (Apify scrape + OpenRouter auto-tagging + video sync queue)
    if allow_scrape:
        scraped, posts = _scrape_profile_and_posts(platform, username)
        try:
            with database() as connection:
                connection.execute(
                    """
                    update public.creators
                    set name = coalesce(nullif(%s, ''), name),
                        bio = coalesce(nullif(%s, ''), bio)
                    where id = %s
                    """,
                    (scraped["name"], scraped["bio"], creator_id),
                )
                if scraped.get("avatar_url"):
                    try:
                        with connection.transaction():
                            save_member_avatar(connection, member_id, scraped["avatar_url"])
                    except Exception:
                        pass

                for p in posts:
                    try:
                        with connection.transaction():
                            connection.execute(
                                """
                                insert into public.posts (
                                    id, creator_id, platform, url, caption, hashtags,
                                    published_at, duration_seconds, inline_playable, embed_checked_at
                                )
                                values (%s, %s, %s, %s, %s, %s, %s, %s, true, now())
                                on conflict (id) do nothing
                                """,
                                (
                                    p["id"],
                                    creator_id,
                                    p["platform"],
                                    p["url"],
                                    p["caption"],
                                    p["hashtags"],
                                    p["published_at"],
                                    p["duration_seconds"],
                                ),
                            )
                    except Exception:
                        pass

                try:
                    with connection.transaction():
                        from backend.auto_profile import auto_profile_creator
                        covers = [p["cover_image_url"] for p in posts if p.get("cover_image_url")]
                        auto_profile_creator(connection, creator_id, force=False, cover_image_urls=covers)
                except Exception:
                    pass

                if posts:
                    try:
                        with connection.transaction():
                            connection.execute(
                                """
                                insert into public.member_video_sync_jobs (member_id, status, error, updated_at)
                                values (%s, 'queued', null, now())
                                on conflict (member_id) do update set
                                    status = 'queued', error = null, updated_at = now()
                                """,
                                (member_id,),
                            )
                    except Exception:
                        pass
        except Exception:
            # Member account & session are already safely committed
            pass

    if has_session:
        return {"status": "signed_in", "id": str(member_id), "username": username}
    return {
        "status": "confirm_email",
        "id": str(member_id),
        "username": username,
        "message": "Check your email to confirm your account, then sign in.",
    }


@router.post("/auth/login")
def email_login(body: LoginInput, request: FastAPIRequest, response: Response):
    check_origin(request)
    response.headers["Cache-Control"] = "no-store"
    email = _normalize_email(body.email)

    auth_res = _supabase_request(
        "POST",
        "/auth/v1/token?grant_type=password",
        {"email": email, "password": body.password},
        is_login=True,
    )
    sb_user = auth_res.get("user") if isinstance(auth_res.get("user"), dict) else {}
    sb_user_id = sb_user.get("id")
    if not sb_user_id:
        raise HTTPException(401, "Incorrect email or password.")

    secure = request.url.scheme == "https" or os.environ.get("CAMEO_APP_URL", "").startswith("https:")

    with database() as connection:
        member = connection.execute(
            """
            select mp.id, mp.supabase_user_id, c.username
            from public.member_profiles mp
            join public.creators c on c.id = mp.creator_id
            where mp.supabase_user_id = %s
               or (mp.supabase_user_id is null and lower(mp.email) = %s)
            limit 1
            """,
            (sb_user_id, email),
        ).fetchone()

        if member is None:
            # Lazy recovery if a previous signup ever timed out after Supabase created auth.users
            meta = sb_user.get("user_metadata") if isinstance(sb_user.get("user_metadata"), dict) else {}
            meta_username = str(meta.get("username") or "").strip().lower()
            meta_platform = meta.get("platform") if meta.get("platform") in ("instagram", "tiktok") else "instagram"
            if meta_username:
                profile_url = (
                    f"https://www.instagram.com/{meta_username}/"
                    if meta_platform == "instagram"
                    else f"https://www.tiktok.com/@{meta_username}"
                )
                member_id, _ = _create_member_row(connection, sb_user_id, email, meta_username, profile_url)
                member = {"id": member_id, "supabase_user_id": sb_user_id, "username": meta_username}
            else:
                raise HTTPException(404, "No CAMEO profile found for this email. Please create an account.")
        elif member["supabase_user_id"] is None:
            connection.execute(
                "update public.member_profiles set supabase_user_id = %s where id = %s",
                (sb_user_id, member["id"]),
            )

        try:
            with connection.transaction():
                _capture_vercel_ip_location(request, connection, member["id"])
        except Exception:
            pass

        _issue_session_cookie(connection, request, response, member["id"], secure)

    return {"status": "signed_in", "id": str(member["id"]), "username": member["username"]}


@router.post("/auth/reset-password")
def email_reset_password(body: ResetPasswordInput, request: FastAPIRequest, response: Response):
    check_origin(request)
    response.headers["Cache-Control"] = "no-store"
    email = _normalize_email(body.email)
    app_url = (os.environ.get("CAMEO_APP_URL") or "").strip().rstrip("/")
    payload: dict = {"email": email}
    if app_url:
        payload["redirect_to"] = f"{app_url}/login"
    try:
        _supabase_request("POST", "/auth/v1/recover", payload, is_login=False)
    except HTTPException:
        pass
    return {"sent": True, "message": "If an account exists for that email, a reset link has been sent."}


@router.post("/auth/update-password")
def email_update_password(body: UpdatePasswordInput, request: FastAPIRequest, response: Response):
    check_origin(request)
    response.headers["Cache-Control"] = "no-store"
    _supabase_request(
        "PUT",
        "/auth/v1/user",
        {"password": body.password},
        bearer=body.access_token,
        is_login=False,
    )
    return {"updated": True, "message": "Password updated. You can sign in now."}
