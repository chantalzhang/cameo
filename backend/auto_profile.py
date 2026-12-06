"""Automatic creator profile & niche inference via OpenRouter LLM (structured JSON).

Runs once on TikTok/Instagram OAuth sign-in (when a creator has no niches/tags yet)
or on-demand via `POST /me/profile/auto-tag`. Writes human-readable `niches` to
`public.creators.niches` and also maps canonical `roles` & `styles` under the hood
for reciprocal complementarity ranking.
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
        "You are CAMEO's creative profile analyzer. Infer what this creator makes from their "
        "authorized profile and post metadata (and cover images if provided).\n"
        "Return ONLY a JSON object with keys:\n"
        '- "niches": array of 3 to 6 concise, specific creative niche phrases (2-4 words each, lowercase, e.g. "35mm cinematography", "analog synth production", "editorial streetwear", "short-form storytelling")\n'
        '- "roles": array of 1 to 3 slugs strictly from ALLOWED_ROLES\n'
        '- "styles": array of 1 to 3 slugs strictly from ALLOWED_STYLES\n'
        '- "vibe_summary": concise 1-sentence description (max 140 chars) of their creative work & aesthetic\n'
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
        "temperature": 0.2,
        "max_tokens": 300,
        "messages": [{"role": "user", "content": content}],
    }

    req = URLRequest(
        OPENROUTER_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "HTTP-Referer": os.environ.get("CAMEO_APP_URL", "https://cameo-zeta-nine.vercel.app/"),
            "X-Title": "CAMEO Creator Auto-Profiler",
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

    allowed_role_slugs = {r["slug"] for r in valid_roles}
    allowed_style_slugs = {s["slug"] for s in valid_styles}

    niches: list[str] = []
    for n in parsed.get("niches") or []:
        if isinstance(n, str):
            clean = re.sub(r"\s+", " ", n.strip())[:48]
            if clean and clean.lower() not in {x.lower() for x in niches}:
                niches.append(clean)
        if len(niches) >= 6:
            break

    roles = [r for r in (parsed.get("roles") or []) if isinstance(r, str) and r in allowed_role_slugs][:3]
    styles = [s for s in (parsed.get("styles") or []) if isinstance(s, str) and s in allowed_style_slugs][:3]
    vibe_summary = str(parsed.get("vibe_summary") or "").strip()[:180]

    if not niches and not roles and not styles and not vibe_summary:
        return None
    return {
        "niches": niches,
        "roles": roles,
        "styles": styles,
        "vibe_summary": vibe_summary,
    }


def auto_profile_creator(
    connection,
    creator_id,
    *,
    force: bool = False,
    cover_image_urls: list[str] | None = None,
) -> dict | None:
    """Infer and save niches, roles, styles, and vibe_summary for a creator if empty (or force=True)."""
    creator = connection.execute(
        "select username, name, bio, coalesce(niches, '{}'::text[]) as niches from public.creators where id = %s",
        (creator_id,),
    ).fetchone()
    if not creator:
        return None

    if not force and creator["niches"]:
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

    if force and inferred["roles"]:
        connection.execute("delete from public.creator_roles where creator_id = %s", (creator_id,))
    for slug in inferred["roles"]:
        connection.execute(
            "insert into public.creator_roles (creator_id, role_slug) values (%s, %s) on conflict do nothing",
            (creator_id, slug),
        )

    if force and inferred["styles"]:
        connection.execute("delete from public.creator_styles where creator_id = %s", (creator_id,))
    for slug in inferred["styles"]:
        connection.execute(
            "insert into public.creator_styles (creator_id, style_slug) values (%s, %s) on conflict do nothing",
            (creator_id, slug),
        )

    if inferred["niches"] or inferred["vibe_summary"]:
        connection.execute(
            """
            update public.creators
            set niches = case when %s::text[] <> '{}'::text[] then %s::text[] else niches end,
                vibe_summary = coalesce(nullif(%s, ''), vibe_summary)
            where id = %s
            """,
            (inferred["niches"], inferred["niches"], inferred["vibe_summary"], creator_id),
        )

    return inferred
