"""Automatic creator niche selection via OpenRouter LLM (strictly from existing catalog).

Runs once on TikTok/Instagram OAuth sign-in (when a creator has no roles/styles yet)
or on-demand via `POST /me/profile/auto-tag`. The LLM strictly selects from the
existing `public.creative_roles` and `public.creative_styles` catalog—never inventing
arbitrary free-text niches.
"""

from __future__ import annotations

import json
import os
import re
from urllib.error import HTTPError, URLError
from urllib.request import Request as URLRequest, urlopen


OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
DEFAULT_MODEL = "openai/gpt-4o-mini"


def _parse_json_object(text: str) -> dict | None:
    if not text:
        return None
    cleaned = text.strip()
    fence = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", cleaned, re.S)
    if fence:
        cleaned = fence.group(1)
    else:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            cleaned = cleaned[start : end + 1]
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None
    except ValueError:
        return None


def infer_profile_with_openrouter(
    *,
    name: str,
    username: str,
    bio: str,
    posts: list[dict],
    valid_roles: list[dict],
    valid_styles: list[dict],
    cover_image_urls: list[str] | None = None,
    timeout: float = 10.0,
) -> dict | None:
    api_key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    if not api_key:
        return None

    model = os.environ.get("OPENROUTER_MODEL", DEFAULT_MODEL).strip() or DEFAULT_MODEL
    role_catalog = ", ".join(f"{r['slug']} ({r['label']})" for r in valid_roles)
    style_catalog = ", ".join(f"{s['slug']} ({s['label']})" for s in valid_styles)

    post_lines = []
    for p in posts[:8]:
        caption = (p.get("caption") or "").strip()
        transcript = (p.get("transcript") or "").strip()
        tags = " ".join(f"#{h}" for h in (p.get("hashtags") or [])[:8])
        snippet = " | ".join(part for part in (caption[:220], transcript[:160], tags) if part)
        if snippet:
            post_lines.append(f"- {snippet}")

    prompt_text = (
        "You are CAMEO's creative profile classifier. Select the closest-matching niches for this "
        "creator STRICTLY from ALLOWED_ROLES and ALLOWED_STYLES based on their profile, posts, "
        "and cover images (if provided). Do NOT invent new niches, and NEVER return empty arrays: "
        "even if the creator's posts are casual vlogs, coding/hackathons, or mixed content, always "
        "choose the closest available slugs from the lists (e.g. filmmaker for video/vlogs/editing, "
        "creative_coder for tech/hackathons, etc.).\n"
        "Return ONLY a JSON object with keys:\n"
        '- "roles": non-empty array of 1 to 3 slugs strictly from ALLOWED_ROLES\n'
        '- "styles": non-empty array of 1 to 2 slugs strictly from ALLOWED_STYLES\n'
        "Do not infer sensitive personal traits (age, gender, ethnicity, private info).\n\n"
        f"ALLOWED_ROLES: {role_catalog}\n"
        f"ALLOWED_STYLES: {style_catalog}\n\n"
        f"Creator: {name} (@{username})\n"
        f"Bio: {bio or '(none)'}\n"
        f"Recent posts:\n" + ("\n".join(post_lines) if post_lines else "- (no captions yet)")
    )

    content: str | list[dict] = prompt_text
    valid_thumbs = [u for u in (cover_image_urls or [])[:3] if isinstance(u, str) and u.startswith("https://")]
    if valid_thumbs:
        content = [{"type": "text", "text": prompt_text}] + [
            {"type": "image_url", "image_url": {"url": u}} for u in valid_thumbs
        ]

    payload = {
        "model": model,
        "temperature": 0.1,
        "max_tokens": 160,
        "messages": [{"role": "user", "content": content}],
    }

    req = URLRequest(
        OPENROUTER_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "HTTP-Referer": os.environ.get("CAMEO_APP_URL", "https://cameo-zeta-nine.vercel.app/"),
            "X-Title": "CAMEO Creator Niche Classifier",
        },
        method="POST",
    )

    try:
        with urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except (HTTPError, URLError, TimeoutError, ValueError):
        return None

    choices = data.get("choices") or []
    if not choices:
        return None
    raw_text = (choices[0].get("message") or {}).get("content") or ""
    parsed = _parse_json_object(raw_text)
    if not parsed:
        return None

    role_labels = {r["slug"]: r["label"] for r in valid_roles}
    style_labels = {s["slug"]: s["label"] for s in valid_styles}

    roles = list(dict.fromkeys(r for r in (parsed.get("roles") or []) if isinstance(r, str) and r in role_labels))[:3]
    styles = list(dict.fromkeys(s for s in (parsed.get("styles") or []) if isinstance(s, str) and s in style_labels))[:2]
    niches = [role_labels[r] for r in roles] + [style_labels[s] for s in styles]

    if not roles and not styles:
        return None
    return {
        "roles": roles,
        "styles": styles,
        "niches": niches,
    }


def auto_profile_creator(
    connection,
    creator_id,
    *,
    force: bool = False,
    cover_image_urls: list[str] | None = None,
) -> dict | None:
    """Select canonical niches (roles + styles) for a creator if empty (or force=True)."""
    existing_roles = [
        r["role_slug"]
        for r in connection.execute(
            "select role_slug from public.creator_roles where creator_id = %s",
            (creator_id,),
        ).fetchall()
    ]
    existing_styles = [
        r["style_slug"]
        for r in connection.execute(
            "select style_slug from public.creator_styles where creator_id = %s",
            (creator_id,),
        ).fetchall()
    ]
    if not force and (existing_roles or existing_styles):
        return None

    creator = connection.execute(
        "select username, name, bio from public.creators where id = %s",
        (creator_id,),
    ).fetchone()
    if not creator:
        return None

    posts = connection.execute(
        """
        select caption, hashtags, transcript
        from public.posts
        where creator_id = %s
        order by published_at desc nulls last, id desc
        limit 8
        """,
        (creator_id,),
    ).fetchall()

    valid_roles = connection.execute(
        "select slug, label from public.creative_roles order by slug"
    ).fetchall()
    valid_styles = connection.execute(
        "select slug, label from public.creative_styles order by slug"
    ).fetchall()

    inferred = infer_profile_with_openrouter(
        name=creator["name"] or creator["username"],
        username=creator["username"],
        bio=creator["bio"] or "",
        posts=posts,
        valid_roles=valid_roles,
        valid_styles=valid_styles,
        cover_image_urls=cover_image_urls,
    )
    if not inferred:
        return None

    if force:
        connection.execute("delete from public.creator_roles where creator_id = %s", (creator_id,))
        connection.execute("delete from public.creator_styles where creator_id = %s", (creator_id,))

    for slug in inferred["roles"]:
        connection.execute(
            "insert into public.creator_roles (creator_id, role_slug) values (%s, %s) on conflict do nothing",
            (creator_id, slug),
        )
    for slug in inferred["styles"]:
        connection.execute(
            "insert into public.creator_styles (creator_id, style_slug) values (%s, %s) on conflict do nothing",
            (creator_id, slug),
        )

    connection.execute(
        "update public.creators set niches = %s, vibe_summary = null where id = %s",
        (inferred["niches"], creator_id),
    )

    return inferred
