import datetime
import json
import os
import re
import secrets
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request as URLRequest, urlopen

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse

from backend.avatars import save_member_avatar
from backend.sessions import SESSION_COOKIE, database, token_hash


router = APIRouter()
TIKTOK_STATE_COOKIE = "cameo_tiktok_state"
TIKTOK_API = "https://open.tiktokapis.com"
SESSION_SECONDS = 7 * 24 * 60 * 60


def _setting(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise HTTPException(503, f"TikTok sign-in is not configured ({name}).")
    return value


def _app_url(name: str) -> str:
    value = _setting(name)
    parsed = urlsplit(value)
    if (
        not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or (
            parsed.scheme != "https"
            and not (parsed.scheme == "http" and parsed.hostname in ("localhost", "127.0.0.1"))
        )
    ):
        raise HTTPException(503, f"TikTok sign-in URL is misconfigured ({name}).")
    return value


def _provider_json(req: URLRequest) -> dict:
    try:
        with urlopen(req, timeout=12) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except HTTPError as exc:
        try:
            body = json.loads(exc.read().decode("utf-8", errors="replace"))
            msg = body.get("error_description") or body.get("error", {}).get("message") or str(exc.code)
        except Exception:
            msg = str(exc.code)
        raise HTTPException(502, f"TikTok API request failed: {msg}") from None
    except (URLError, TimeoutError, ValueError):
        raise HTTPException(502, "Could not reach TikTok API.") from None


def _slugify_handle(raw: str, open_id: str) -> str:
    cleaned = re.sub(r"[^a-z0-9._]", "", (raw or "").strip().lower().lstrip("@"))
    if len(cleaned) >= 2:
        return cleaned[:30]
    suffix = re.sub(r"[^a-z0-9]", "", open_id.lower())[:8] or "creator"
    return f"tiktok_{suffix}"


def _extract_hashtags(text: str) -> list[str]:
    found = re.findall(r"#([A-Za-z0-9_]+)", text or "")
    seen: list[str] = []
    for tag in found:
        low = tag.lower()
        if low not in seen:
            seen.append(low)
    return seen


def tiktok_identity_and_videos(code: str, redirect_uri: str) -> tuple[dict, list[dict]]:
    token_req = URLRequest(
        f"{TIKTOK_API}/v2/oauth/token/",
        data=urlencode(
            {
                "client_key": _setting("TIKTOK_CLIENT_KEY"),
                "client_secret": _setting("TIKTOK_CLIENT_SECRET"),
                "code": code,
                "grant_type": "authorization_code",
                "redirect_uri": redirect_uri,
            }
        ).encode("utf-8"),
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    token_data = _provider_json(token_req)
    access_token = token_data.get("access_token")
    open_id = token_data.get("open_id")
    granted_scopes = set(
        s.strip() for s in str(token_data.get("scope") or "").split(",") if s.strip()
    )
    if not access_token or not open_id:
        raise HTTPException(400, "TikTok sign-in did not return an access token.")

    # 1. Fetch authorized user profile (user.info.basic)
    info_fields = "open_id,display_name,avatar_url"
    if "user.info.profile" in granted_scopes:
        info_fields += ",username,bio_description,profile_deep_link"

    info_req = URLRequest(
        f"{TIKTOK_API}/v2/user/info/?{urlencode({'fields': info_fields})}",
        headers={"Authorization": f"Bearer {access_token}"},
        method="GET",
    )
    info_payload = _provider_json(info_req)
    user_obj = (info_payload.get("data") or {}).get("user") or {}

    display_name = (user_obj.get("display_name") or "TikTok Creator").strip()
    raw_username = user_obj.get("username") or display_name
    username = _slugify_handle(raw_username, open_id)
    profile_url = (
        user_obj.get("profile_deep_link") or f"https://www.tiktok.com/@{username}"
    ).strip()
    bio = (user_obj.get("bio_description") or "").strip()

    profile = {
        "open_id": str(open_id),
        "username": username,
        "name": display_name,
        "profile_url": profile_url,
        "bio": bio,
        "avatar_url": user_obj.get("avatar_url"),
    }

    # 2. Fetch up to 20 public videos if video.list scope was granted
    videos: list[dict] = []
    if "video.list" in granted_scopes:
        try:
            list_fields = "id,title,video_description,cover_image_url,share_url,duration,create_time"
            list_req = URLRequest(
                f"{TIKTOK_API}/v2/video/list/?{urlencode({'fields': list_fields})}",
                data=json.dumps({"max_count": 20}).encode("utf-8"),
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Content-Type": "application/json",
                },
                method="POST",
            )
            list_payload = _provider_json(list_req)
            raw_videos = (list_payload.get("data") or {}).get("videos") or []
            for item in raw_videos[:20]:
                vid = str(item.get("id") or "").strip()
                if not vid.isdigit():
                    continue
                caption = (item.get("video_description") or item.get("title") or "").strip()
                create_time = item.get("create_time")
                published_at = None
                if isinstance(create_time, (int, float)) and create_time > 0:
                    published_at = datetime.datetime.fromtimestamp(
                        create_time, tz=datetime.timezone.utc
                    ).isoformat()
                duration = item.get("duration")
                videos.append(
                    {
                        "id": vid,
                        "url": f"https://www.tiktok.com/@{username}/video/{vid}",
                        "caption": caption,
                        "hashtags": _extract_hashtags(caption),
                        "published_at": published_at,
                        "duration_seconds": float(duration) if isinstance(duration, (int, float)) and duration >= 0 else None,
                        "cover_image_url": item.get("cover_image_url"),
                    }
                )
        except HTTPException:
            # Never fail TikTok login if video list is temporarily unavailable or empty
            videos = []

    return profile, videos


@router.get("/auth/tiktok/start")
def tiktok_start():
    redirect_uri = _app_url("TIKTOK_REDIRECT_URI")
    _app_url("CAMEO_APP_URL")
    _setting("TIKTOK_CLIENT_SECRET")
    client_key = _setting("TIKTOK_CLIENT_KEY")
    state = secrets.token_urlsafe(32)

    with database() as connection:
        connection.execute("delete from public.login_states where expires_at <= now()")
        connection.execute(
            "insert into public.login_states values (%s, now() + interval '10 minutes')",
            (token_hash(state),),
        )

    scopes = os.environ.get("TIKTOK_SCOPES", "user.info.basic,video.list").strip()
    auth_url = "https://www.tiktok.com/v2/auth/authorize/?" + urlencode(
        {
            "client_key": client_key,
            "response_type": "code",
            "scope": scopes,
            "redirect_uri": redirect_uri,
            "state": state,
        }
    )
    response = RedirectResponse(auth_url, status_code=302)
    response.set_cookie(
        TIKTOK_STATE_COOKIE,
        state,
        max_age=600,
        httponly=True,
        secure=redirect_uri.startswith("https:"),
        samesite="lax",
        path="/auth/tiktok",
    )
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


@router.get("/auth/tiktok/callback")
def tiktok_callback(request: Request, state: str = "", code: str = "", error: str = ""):
    cookie = request.cookies.get(TIKTOK_STATE_COOKIE, "")
    if not state or not cookie or not secrets.compare_digest(token_hash(state), token_hash(cookie)):
        raise HTTPException(400, "Invalid TikTok sign-in state. Please sign in again.")

    with database() as connection:
        consumed = connection.execute(
            """
            delete from public.login_states where token_hash = %s and expires_at > now()
            returning token_hash
            """,
            (token_hash(state),),
        ).fetchone()
    if consumed is None:
        raise HTTPException(400, "Expired TikTok sign-in state. Please sign in again.")
    if error or not code:
        raise HTTPException(400, "TikTok sign-in was not completed.")

    destination = _app_url("CAMEO_APP_URL")
    redirect_uri = _app_url("TIKTOK_REDIRECT_URI")
    secure = redirect_uri.startswith("https:")

    profile, videos = tiktok_identity_and_videos(code, redirect_uri)
    session = secrets.token_urlsafe(32)

    with database() as connection:
        connection.execute(
            "select pg_advisory_xact_lock(hashtextextended(%s, 0))",
            (f"tiktok:{profile['open_id']}",),
        )

        # Check if user already has an active CAMEO session to link TikTok to their existing account
        old_session = request.cookies.get(SESSION_COOKIE)
        existing_session_member = None
        if old_session:
            existing_session_member = connection.execute(
                """
                select m.id, m.creator_id
                from public.member_sessions s
                join public.member_profiles m on m.id = s.member_id
                where s.token_hash = %s and s.expires_at > now()
                """,
                (token_hash(old_session),),
            ).fetchone()

        member = connection.execute(
            "select id, creator_id from public.member_profiles where tiktok_open_id = %s",
            (profile["open_id"],),
        ).fetchone()

        if member:
            creator_id = member["creator_id"]
        elif existing_session_member:
            connection.execute(
                "update public.member_profiles set tiktok_open_id = %s where id = %s",
                (profile["open_id"], existing_session_member["id"]),
            )
            member = existing_session_member
            creator_id = member["creator_id"]
        else:
            # Ensure unique creator username without hijacking an existing unrelated creator
            username = profile["username"]
            taken = connection.execute(
                "select id from public.creators where lower(username) = lower(%s)",
                (username,),
            ).fetchone()
            if taken:
                suffix = re.sub(r"[^a-z0-9]", "", profile["open_id"].lower())[:6]
                username = f"{username}_{suffix}"

            creator = connection.execute(
                """
                insert into public.creators (username, name, profile_url, bio)
                values (%s, %s, %s, %s)
                returning id
                """,
                (username, profile["name"], profile["profile_url"], profile["bio"]),
            ).fetchone()
            creator_id = creator["id"]
            member = connection.execute(
                """
                insert into public.member_profiles (tiktok_open_id, creator_id)
                values (%s, %s)
                returning id, creator_id
                """,
                (profile["open_id"], creator_id),
            ).fetchone()

        save_member_avatar(connection, member["id"], profile.get("avatar_url"))

        # Import authorized TikTok videos into unified public.posts
        for v in videos:
            connection.execute(
                """
                insert into public.posts (
                    id, creator_id, platform, url, caption, hashtags,
                    published_at, duration_seconds, inline_playable, embed_checked_at
                )
                values (%s, %s, 'tiktok', %s, %s, %s, %s, %s, true, now())
                on conflict (id) do update set
                    platform = 'tiktok',
                    url = excluded.url,
                    caption = excluded.caption,
                    hashtags = excluded.hashtags,
                    published_at = coalesce(excluded.published_at, public.posts.published_at),
                    duration_seconds = coalesce(excluded.duration_seconds, public.posts.duration_seconds),
                    inline_playable = true,
                    embed_checked_at = now()
                """,
                (
                    v["id"],
                    creator_id,
                    v["url"],
                    v["caption"],
                    v["hashtags"],
                    v["published_at"],
                    v["duration_seconds"],
                ),
            )

        # Auto-infer roles, styles, and canonical niches via OpenRouter if not already tagged
        try:
            with connection.transaction():
                from backend.auto_profile import auto_profile_creator
                cover_urls = [v["cover_image_url"] for v in videos if v.get("cover_image_url")]
                auto_profile_creator(connection, creator_id, force=False, cover_image_urls=cover_urls)
        except Exception:
            pass

        # Immediately queue background source video download for the remix engine
        connection.execute(
            """
            insert into public.member_video_sync_jobs (member_id, status, error, updated_at)
            values (%s, 'queued', null, now())
            on conflict (member_id) do update
              set status = 'queued', error = null, updated_at = now()
            """,
            (member["id"],),
        )
        try:
            with connection.transaction():
                from backend.instagram import _capture_vercel_ip_location
                _capture_vercel_ip_location(request, connection, member["id"])
        except Exception:
            pass

        if old_session:
            connection.execute(
                "delete from public.member_sessions where token_hash = %s",
                (token_hash(old_session),),
            )
        connection.execute("delete from public.member_sessions where expires_at <= now()")
        connection.execute(
            "insert into public.member_sessions values (%s, %s, now() + interval '7 days')",
            (token_hash(session), member["id"]),
        )

    response = RedirectResponse(destination, status_code=303)
    response.set_cookie(
        SESSION_COOKIE,
        session,
        max_age=SESSION_SECONDS,
        httponly=True,
        secure=secure,
        samesite="lax",
    )
    response.delete_cookie(TIKTOK_STATE_COOKIE, path="/auth/tiktok")
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response
