"""Public-profile demo snapshots. Never creates members, sessions, or social actions."""

import json
import os
import re
from typing import Literal
from html.parser import HTMLParser
from urllib.error import URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field
from psycopg.types.json import Jsonb

from backend.auto_profile import infer_profile_with_openrouter
from backend.sessions import database
from backend.feed_ranking import rank_member_feed


router = APIRouter()
HOSTS = {"instagram.com": "instagram", "www.instagram.com": "instagram",
         "tiktok.com": "tiktok", "www.tiktok.com": "tiktok", "m.tiktok.com": "tiktok"}


class PreviewInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    platform: Literal["instagram", "tiktok"] = "instagram"
    profile: str = Field(min_length=1, max_length=256)


def parse_profile(value, platform):
    value = value.strip()
    low = value.lower()
    if low.startswith("http://"):
        value = "https://" + value[7:]
    elif low.startswith("https://"):
        value = "https://" + value[8:]
    elif any(low.startswith(host + "/") for host in HOSTS):
        value = "https://" + value
    if "://" in value:
        parsed = urlsplit(value)
        host = (parsed.hostname or "").lower()
        if parsed.username or parsed.password or parsed.scheme != "https" or parsed.port is not None or host not in HOSTS:
            raise HTTPException(422, "Use an Instagram or TikTok profile link, not another website.")
        platform = HOSTS[host]
        value = parsed.path.strip("/")
        if platform == "tiktok" and not value.startswith("@"):
            raise HTTPException(422, "Use a TikTok profile link, not a video link.")
    username = value.removeprefix("@").lower()
    maximum = 30 if platform == "instagram" else 24
    if (not re.fullmatch(r"[a-z0-9_][a-z0-9._]{0," + str(maximum - 1) + r"}", username)
            or ".." in username or username.endswith(".")
            or username in {"p", "reel", "reels", "explore", "stories", "accounts"}):
        raise HTTPException(422, "Enter a profile username or link, not a post or video link.")
    return platform, username


def actor_items(actor, payload):
    token = os.environ.get("APIFY_TOKEN", "").strip()
    if not token:
        raise HTTPException(503, "Public profile lookup is unavailable. Try a profile already in the feed.")
    request = Request(
        f"https://api.apify.com/v2/acts/{actor}/run-sync-get-dataset-items?timeout=50&format=json&clean=true",
        data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"}, method="POST",
    )
    try:
        with urlopen(request, timeout=55) as response:
            items = json.load(response)
    except (URLError, OSError, ValueError):
        raise HTTPException(502, "Could not load this public profile. Please try another profile.") from None
    if not isinstance(items, list):
        raise HTTPException(502, "Could not load this public profile.")
    return items


class ProfileMetadata(HTMLParser):
    def __init__(self):
        super().__init__()
        self.meta = {}

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "meta":
            self.meta[attrs.get("property") or attrs.get("name")] = attrs.get("content", "")


def fetch_public_metadata(platform, username):
    profile_url = f"https://www.instagram.com/{username}/" if platform == "instagram" else f"https://www.tiktok.com/@{username}"
    url = profile_url if platform == "instagram" else "https://www.tiktok.com/oembed?" + urlencode({"url": profile_url})
    try:
        with urlopen(Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=10) as response:
            raw = response.read(2_000_000).decode("utf-8")
        if platform == "tiktok":
            data = json.loads(raw)
            if parse_profile(data.get("author_url", ""), platform) != (platform, username):
                raise ValueError("Different author")
            return {"name": data.get("author_name") or username, "bio": ""}, []
        parser = ProfileMetadata()
        parser.feed(raw)
        if parse_profile(parser.meta.get("og:url", ""), platform) != (platform, username):
            raise ValueError("Different profile")
        title = parser.meta.get("og:title", "")
        name = re.match(r"(.*?)\s*\(@" + re.escape(username) + r"\)", title, re.IGNORECASE)
        if not name:
            raise ValueError("No profile title")
        bio = parser.meta.get("description", "").partition(" on Instagram: ")[2].strip('"')
        return {"name": name.group(1) or username, "bio": bio}, []
    except (URLError, OSError, ValueError, HTTPException):
        raise HTTPException(404, "Could not read public metadata for this profile.") from None


def fetch_public_profile(platform, username):
    public = None
    try:
        public = fetch_public_metadata(platform, username)
        if public[0]["bio"]:
            return public
    except HTTPException:
        pass
    try:
        return fetch_apify_profile(platform, username)
    except HTTPException:
        if public:
            return public
        raise HTTPException(404, "No readable public profile found. Try another public profile.") from None


def fetch_apify_profile(platform, username):
    unavailable = HTTPException(404, "No readable public profile found. Private accounts cannot be previewed.")
    if platform == "instagram":
        items = actor_items("apify~instagram-profile-scraper", {"usernames": [username], "includeAboutSection": False})
        profile = next((p for p in items if isinstance(p, dict) and not p.get("error")
                        and str(p.get("username", "")).lower() == username), None)
        if not profile:
            raise unavailable
        is_private = profile.get("private") if "private" in profile else profile.get("isPrivate")
        if is_private is not False:
            raise unavailable
        return {"name": profile.get("fullName") or username, "bio": profile.get("biography") or ""}, [
            {"caption": p.get("caption") or ""} for p in (profile.get("latestPosts") or [])[:3] if isinstance(p, dict)
        ]
    items = actor_items("clockworks~tiktok-scraper", {
        "profiles": [username], "resultsPerPage": 3, "shouldDownloadVideos": False,
    })
    owned = [p for p in items if isinstance(p, dict) and not p.get("error")
             and isinstance(p.get("authorMeta"), dict)
             and str(p["authorMeta"].get("name", "")).lower() == username]
    if not owned:
        raise unavailable
    author = owned[0]["authorMeta"]
    if author.get("privateAccount") or author.get("private"):
        raise unavailable
    return {"name": author.get("nickName") or username, "bio": author.get("signature") or ""}, [
        {"caption": p.get("text") or ""} for p in owned[:3]
    ]


def catalog_profile(connection, platform, username, profile_url):
    catalog = connection.execute("""
        select c.name, c.bio, c.primary_role,
            array(select role_slug from public.creator_roles where creator_id = c.id order by role_slug) as roles,
            array(select style_slug from public.creator_styles where creator_id = c.id order by style_slug) as styles
        from public.creators c where lower(c.username) = %s
          and c.profile_url in (%s, %s)
    """, (username, profile_url, profile_url.rstrip("/"))).fetchone()
    if catalog:
        return {"platform": platform, "username": username, "profile_url": profile_url,
                "name": catalog["name"] or username, "bio": catalog["bio"] or "",
                "roles": catalog["roles"], "styles": catalog["styles"],
                "primary_role": catalog["primary_role"]}
    return None


@router.get("/demo/feed")
def preview_feed(response: Response, platform: Literal["instagram", "tiktok"], username: str = Query(max_length=30),
                 limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0),
                 roles: list[str] = Query(default=[]), styles: list[str] = Query(default=[])):
    response.headers["Cache-Control"] = "no-store"
    platform, username = parse_profile(username, platform)
    profile_url = f"https://www.instagram.com/{username}/" if platform == "instagram" else f"https://www.tiktok.com/@{username}"
    with database() as connection:
        cached = connection.execute("""
            select profile from public.public_profile_previews
            where platform = %s and username = %s and requested_at >= now() - interval '24 hours'
        """, (platform, username)).fetchone()
        profile = (cached["profile"] if cached else None) or catalog_profile(connection, platform, username, profile_url)
        if not profile:
            raise HTTPException(404, "Preview expired. Paste the public profile again.")
        unknown = connection.execute("""
            select slug from unnest(%s::text[]) requested(slug)
            where slug not in (select slug from public.creative_roles)
            union all
            select slug from unnest(%s::text[]) requested(slug)
            where slug not in (select slug from public.creative_styles)
        """, (roles, styles)).fetchall()
        if unknown:
            raise HTTPException(422, "Unknown role or style.")
        # Local demo choices never edit the public snapshot or a real member.
        profile = {**profile, "roles": roles, "styles": styles}
        return rank_member_feed(connection, None, profile, [], limit, offset)


@router.post("/demo/profile")
def preview(body: PreviewInput, response: Response):
    response.headers["Cache-Control"] = "no-store"
    platform, username = parse_profile(body.profile, body.platform)
    profile_url = f"https://www.instagram.com/{username}/" if platform == "instagram" else f"https://www.tiktok.com/@{username}"
    # One shared budget across Vercel instances; commit reservations before paid calls.
    with database() as connection:
        connection.execute("select pg_advisory_xact_lock(hashtextextended('cameo:public-preview-budget', 0))")
        connection.execute("""
            delete from public.public_profile_previews
            where requested_at < now() - interval '24 hours'
               or (profile is null and requested_at < now() - interval '5 minutes')
        """)
        cached = connection.execute(
            "select profile from public.public_profile_previews where platform = %s and username = %s", (platform, username)
        ).fetchone()
        if cached and cached["profile"] is None:
            raise HTTPException(429, "This profile was requested recently. Try another profile or retry in a few minutes.")
        catalog = catalog_profile(connection, platform, username, profile_url)
        known = (cached["profile"] if cached else None) or catalog
        if known and known.get("roles"):
            return known
        if known and (known.get("bio") or ""):
            roles = connection.execute("select slug, label from public.creative_roles order by slug").fetchall()
            styles = connection.execute("select slug, label from public.creative_styles order by slug").fetchall()
            inferred = infer_profile_with_openrouter(
                name=known.get("name") or username, username=username, bio=known.get("bio") or "", posts=[],
                valid_roles=roles, valid_styles=styles,
            ) or {}
            if inferred.get("roles"):
                snapshot = {**known, "roles": inferred.get("roles", []), "styles": inferred.get("styles", [])}
                if cached:
                    connection.execute(
                        "update public.public_profile_previews set profile = %s where platform = %s and username = %s",
                        (Jsonb(snapshot), platform, username),
                    )
                else:
                    connection.execute(
                        "insert into public.public_profile_previews (platform, username, profile) values (%s, %s, %s)",
                        (platform, username, Jsonb(snapshot)),
                    )
                return snapshot
            if cached:
                return known
        used = connection.execute("""
            select count(*) as n from public.public_profile_previews
            where requested_at >= now() - interval '1 hour'
        """).fetchone()["n"]
        if used >= 1000:
            raise HTTPException(429, "The demo profile lookup limit has been reached. Please try again later.")
        connection.execute("insert into public.public_profile_previews (platform, username) values (%s, %s)", (platform, username))
        roles = connection.execute("select slug, label from public.creative_roles order by slug").fetchall()
        styles = connection.execute("select slug, label from public.creative_styles order by slug").fetchall()
    profile, posts = fetch_public_profile(platform, username)
    inferred = infer_profile_with_openrouter(
        name=profile["name"], username=username, bio=profile["bio"], posts=posts,
        valid_roles=roles, valid_styles=styles,
    ) if profile["bio"] or posts else None
    inferred = inferred or {}
    snapshot = {"platform": platform, "username": username, "profile_url": profile_url,
                "name": str(profile["name"])[:120], "bio": str(profile["bio"])[:4000],
                "roles": inferred.get("roles", []), "styles": inferred.get("styles", [])}
    with database() as connection:
        connection.execute("update public.public_profile_previews set profile = %s where platform = %s and username = %s",
                           (Jsonb(snapshot), platform, username))
    return snapshot
