"""Adaptive, reciprocal multi-platform feed ranking engine for CAMEO.

Combines:
1. Playability & creator diversity gates (inline_playable=true first, 1 best post
   per creator per pass).
2. Deterministic 64-dim semantic concept embeddings over creator bios, vibe summaries,
   captions, hashtags, transcripts, and roles/styles.
3. Weighted 5-signal creator scoring:
   - 30% learned preference (recency-weighted EMA from member_likes)
   - 25% reciprocal complementarity (role_complements on the candidate's primary role, both directions)
   - 20% geometric-mean reciprocal affinity sqrt(aff(A->B) * aff(B->A))
   - 15% artistic / vibe compatibility (styles + semantic cosine similarity + clip cosine)
   - 10% bounded reciprocal exposure (<= 0.05) + freshness
4. MMR diversity reranking with ~15% exploratory slots and TikTok/Instagram interleaving.
5. For a metro viewer with stored vectors, a content match between what the viewer posts and each
   candidate's catalog. It is measured against the metro pool, so it can admit a close untagged
   person and drop a tagged one whose catalog is further away than average.
"""

from __future__ import annotations

import logging
import math
import re
from functools import lru_cache
from time import perf_counter

logger = logging.getLogger(__name__)


# Base SQL candidate fetch (kept compatible with tests and fast single-roundtrip Postgres query)
MEMBER_FEED = """
    with preferences as (
        select %s::uuid as member_id, %s::text[] as roles, %s::text[] as styles
    ),
    liked_creators as (
        select target.creator_id,
               case
                   when likes.created_at >= now() - interval '24 hours' then 2.0
                   else 1.0
               end as recency_weight
        from preferences prefs
        join public.member_likes likes on likes.member_id = prefs.member_id
        join public.member_profiles target on target.id = likes.target_member_id
    ),
    incoming_likes as (
        select source.creator_id
        from preferences prefs
        join public.member_likes likes on likes.target_member_id = prefs.member_id
        join public.member_profiles source on source.id = likes.member_id
    ),
    complementary_roles as (
        select distinct rc.complement_role_slug as slug
        from preferences prefs
        join public.role_complements rc on rc.role_slug = any(prefs.roles)
    ),
    creator_primary as (
        select c.id as creator_id,
            coalesce(c.primary_role, (
                select r.role_slug
                from public.creator_roles r
                where r.creator_id = c.id
                order by case when r.role_slug in ('lifestyle', 'storytelling') then 1 else 0 end,
                         r.role_slug
                limit 1
            )) as primary_role
        from public.creators c
    ),
    reverse_complementary_creators as (
        select prim.creator_id
        from creator_primary prim
        join public.role_complements rc on rc.role_slug = prim.primary_role
        cross join preferences prefs
        where prim.primary_role is not null
          and rc.complement_role_slug = any(prefs.roles)
    ),
    creator_tags as (
        select tags.creator_id, 'role' as kind, tags.role_slug as slug, roles.label
        from public.creator_roles tags
        join public.creative_roles roles on roles.slug = tags.role_slug
        union all
        select tags.creator_id, 'style' as kind, tags.style_slug as slug, styles.label
        from public.creator_styles tags
        join public.creative_styles styles on styles.slug = tags.style_slug
    ),
    liked_tag_counts as (
        select tags.kind, tags.slug,
               count(*) as support,
               sum(liked.recency_weight) as weighted_support
        from creator_tags tags
        join liked_creators liked on liked.creator_id = tags.creator_id
        group by tags.kind, tags.slug
    ),
    tag_signals as (
        select tags.creator_id, tags.kind, tags.slug, tags.label,
            case when tags.kind = 'role' then complementary.slug is not null
                      and tags.slug = prim.primary_role
                 else tags.slug = any(prefs.styles) end as profile_match,
            coalesce(affinity.support, 0) > (liked.creator_id is not null)::int as likes_match,
            case
                when coalesce(affinity.support, 0) > (liked.creator_id is not null)::int
                then coalesce(affinity.weighted_support, 0) - coalesce(liked.recency_weight, 0)
                else 0
            end as weighted_affinity
        from creator_tags tags
        cross join preferences prefs
        left join creator_primary prim on prim.creator_id = tags.creator_id
        left join complementary_roles complementary
            on tags.kind = 'role' and complementary.slug = tags.slug
        left join liked_tag_counts affinity on affinity.kind = tags.kind and affinity.slug = tags.slug
        left join liked_creators liked on liked.creator_id = tags.creator_id
    ),
    creator_scores as (
        select creator_id,
            bool_or(profile_match and kind = 'role') as complementary,
            count(*) filter (where profile_match and kind = 'style') as shared_styles,
            coalesce(sum(weighted_affinity), 0) as affinity,
            array_agg(slug order by slug) filter (where kind = 'role') as all_roles,
            array_agg(slug order by slug) filter (where kind = 'style') as all_styles,
            json_agg(json_build_object('slug', slug, 'label', label) order by slug)
                filter (where profile_match and kind = 'role') as complementary_roles,
            json_agg(json_build_object('slug', slug, 'label', label) order by slug)
                filter (where profile_match and kind = 'style') as profile_styles,
            json_agg(json_build_object('slug', slug, 'label', label) order by slug)
                filter (where likes_match and kind = 'role') as liked_roles,
            json_agg(json_build_object('slug', slug, 'label', label) order by slug)
                filter (where likes_match and kind = 'style') as liked_styles
        from tag_signals
        group by creator_id
    ),
    ranked_posts as (
        select p.id, p.creator_id, p.platform, p.url, p.caption,
               p.hashtags, p.mentions, p.tagged_users, p.coauthors,
               p.published_at, p.duration_seconds, p.transcript,
               p.inline_playable,
               p.embedding[1:256] as post_embedding,
               candidate.id as candidate_member_id,
               candidate.latitude as candidate_lat,
               candidate.longitude as candidate_lon,
               candidate.location_label as candidate_location_label,
               liked.creator_id is not null as liked,
               coalesce(scores.complementary, false) as complementary,
               (rev_comp.creator_id is not null) as reverse_complementary,
               coalesce(scores.shared_styles, 0) as shared_styles,
               coalesce(scores.affinity, 0) as affinity,
               coalesce(scores.all_roles, '{}'::text[]) as all_roles,
               coalesce(scores.all_styles, '{}'::text[]) as all_styles,
               case
                   when incoming.creator_id is not null and liked.creator_id is null then 1
                   else 0
               end as reciprocal_boost,
               coalesce(scores.complementary_roles, '[]'::json) as complementary_roles,
               coalesce(scores.profile_styles, '[]'::json) as profile_styles,
               coalesce(scores.liked_roles, '[]'::json) as liked_roles,
               coalesce(scores.liked_styles, '[]'::json) as liked_styles,
               case
                   when p.inline_playable is true or (candidate.id is not null and p.inline_playable is not false) then 0
                   when p.inline_playable is null then 1
                   else 2
               end as playability_tier,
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
        left join public.member_profiles candidate on candidate.creator_id = p.creator_id
        left join creator_scores scores on scores.creator_id = p.creator_id
        left join liked_creators liked on liked.creator_id = p.creator_id
        left join incoming_likes incoming on incoming.creator_id = p.creator_id
        left join reverse_complementary_creators rev_comp on rev_comp.creator_id = p.creator_id
        cross join preferences prefs
        where (prefs.member_id is null or candidate.id is distinct from prefs.member_id)
          and p.id <> all(%s::text[])
    )
    select rp.id, rp.platform, rp.url, rp.caption,
           rp.hashtags, rp.mentions, rp.tagged_users, rp.coauthors,
           rp.published_at, rp.duration_seconds, rp.transcript,
           rp.inline_playable, rp.post_embedding,
           rp.playability_tier, rp.creator_slot,
           rp.complementary, rp.reverse_complementary,
           rp.shared_styles, rp.affinity, rp.reciprocal_boost,
           rp.candidate_lat, rp.candidate_lon, rp.candidate_location_label,
           rp.all_roles, rp.all_styles,
           c.vibe_summary,
           c.latitude as creator_lat,
           c.longitude as creator_lon,
           c.follower_count as creator_followers,
           c.location_label,
           c.embedding[1:256] as creator_embedding,
           prim.primary_role,
           json_build_object(
               'username', c.username, 'name', c.name, 'profile_url', c.profile_url,
               'bio', c.bio, 'website', c.website, 'category', c.category,
               'member_id', rp.candidate_member_id, 'avatar_url', coalesce(to_jsonb(c)->>'avatar_url', (select to_jsonb(mp)->>'avatar_url' from public.member_profiles mp where mp.id = rp.candidate_member_id))
           ) as creator,
           case when rp.candidate_member_id is not null
                and (select member_id from preferences) is not null then coalesce(
               (
                   select json_build_object('kind', 'connection', 'username', mc.username, 'name', mc.name)
                   from public.member_connections c1
                   join public.member_connections c2
                     on c2.connected_member_id = c1.connected_member_id
                   join public.member_profiles mut on mut.id = c1.connected_member_id
                   join public.creators mc on mc.id = mut.creator_id
                   where c1.member_id = (select member_id from preferences)
                     and c2.member_id = rp.candidate_member_id
                   order by c1.created_at asc
                   limit 1
               ),
               (
                   select json_build_object(
                       'kind', 'shared_follower',
                       'username', f1.follower_username,
                       'name', coalesce(f1.follower_name, f1.follower_username)
                   )
                   from public.member_social_followers f1
                   join public.member_social_followers f2
                     on f2.platform = f1.platform
                    and f2.follower_username = f1.follower_username
                   where f1.member_id = (select member_id from preferences)
                     and f2.member_id = rp.candidate_member_id
                   order by f1.fetched_at asc
                   limit 1
               )
           ) end as mutual,
           rp.liked,
           json_build_object(
               'complementary_roles', rp.complementary_roles,
               'profile_styles', rp.profile_styles,
               'liked_roles', rp.liked_roles,
               'liked_styles', rp.liked_styles
           ) as recommendation
    from ranked_posts rp
    join public.creators c on c.id = rp.creator_id
    left join creator_primary prim on prim.creator_id = c.id
    order by rp.playability_tier asc,
             rp.creator_slot asc,
             rp.complementary desc,
             rp.shared_styles desc,
             rp.affinity desc,
             rp.published_at desc nulls last,
             rp.id desc
    limit %s offset %s
"""


# 32 domain concept axes + 32 hashed lexical residual dims = 64-dim deterministic semantic space
_CONCEPT_AXES = (
    ("cinematography", "filmmaker", "filmmaking", "film", "cinema", "35mm", "16mm", "camera", "director", "lens", "lighting"),
    ("editing", "color", "grading", "montage", "cut", "post"),
    ("motion", "mograph", "vfx", "kinetic", "typography", "houdini", "blender", "c4d", "3d", "animator_3d", "animation"),
    ("music", "music_producer", "musician", "composer", "score", "synth", "beat", "audio", "track", "vocal", "guitar", "piano", "bass"),
    ("sound", "foley", "mix", "mastering", "spatial", "acoustic"),
    ("photography", "photographer", "portrait", "analog", "darkroom", "photo", "lookbook"),
    ("fashion", "fashion_designer", "fashion_creator_stylist", "garment", "styling", "stylist", "runway", "couture", "outfit", "wardrobe"),
    ("model", "modeling", "editorial", "campaign", "pose"),
    ("graphic", "illustrator", "illustration", "drawing", "sketch", "poster", "branding", "visual_artist", "art", "painting"),
    ("creative_coder", "shader", "glsl", "generative", "touchdesigner", "interactive", "installation", "webgl", "code"),
    ("dancer", "dance", "choreography", "choreographer", "movement", "hiphop", "contemporary"),
    ("chef", "food", "baking", "recipe", "culinary", "kitchen", "pastry", "cook"),
    ("minimal", "minimalist", "clean", "stark", "quiet", "restraint"),
    ("experimental", "avant-garde", "surreal", "abstract", "glitch", "unconventional"),
    ("streetwear", "street", "urban", "sneakers", "skate", "hoodie"),
    ("vintage", "retro", "thrift", "archive", "90s", "y2k", "nostalgic"),
    ("monochrome", "noir", "black", "white", "shadow", "contrast"),
    ("atmospheric", "moody", "nocturnal", "ambient", "dreamy", "ethereal"),
    ("architectural", "architecture", "brutalist", "concrete", "geometry", "city"),
    ("tactile", "handmade", "craft", "grain", "organic", "ceramic", "wood"),
)


@lru_cache(maxsize=2048)
def _embed_text(text: str) -> tuple[float, ...]:
    cleaned = re.sub(r"[^a-z0-9_\s-]", " ", (text or "").lower())
    tokens = [t for t in cleaned.split() if len(t) > 1]
    dims = 64
    vec = [0.0] * dims
    if not tokens:
        return tuple(vec)

    for idx, terms in enumerate(_CONCEPT_AXES):
        score = 0.0
        for term in terms:
            for tok in tokens:
                if tok == term:
                    score += 1.2
                elif len(tok) >= 4 and (tok.startswith(term) or term.startswith(tok)):
                    score += 0.5
        if score > 0:
            vec[idx] = math.log1p(score)

    base = len(_CONCEPT_AXES)
    span = dims - base
    for tok in tokens:
        h = 2166136261
        for ch in tok:
            h = ((h ^ ord(ch)) * 16777619) & 0xFFFFFFFF
        vec[base + (h % span)] += 0.25 if (h & 1) == 0 else -0.25

    norm = math.sqrt(sum(v * v for v in vec))
    return tuple(v / norm for v in vec) if norm > 1e-12 else tuple(vec)


def _cosine_unit(a: list[float], b: list[float]) -> float | None:
    na = math.sqrt(sum(v * v for v in a))
    nb = math.sqrt(sum(v * v for v in b))
    if na < 1e-12 or nb < 1e-12:
        return None
    dot = sum(x * y for x, y in zip(a, b))
    return max(0.0, min(1.0, (dot / (na * nb) + 1.0) / 2.0))


def _blend_vectors(vectors_and_weights: list[tuple[list[float], float]]) -> list[float]:
    valid = [(v, w) for v, w in vectors_and_weights if w > 0 and any(abs(x) > 1e-12 for x in v)]
    if not valid:
        return [0.0] * 64
    out = [0.0] * 64
    for v, w in valid:
        for i, val in enumerate(v):
            out[i] += val * w
    norm = math.sqrt(sum(x * x for x in out))
    return [x / norm for x in out] if norm > 1e-12 else out


def _strip_internal_fields(row: dict) -> dict:
    return {
        "id": row["id"],
        "platform": row["platform"],
        "url": row["url"],
        "caption": row["caption"],
        "hashtags": row["hashtags"],
        "mentions": row["mentions"],
        "tagged_users": row["tagged_users"],
        "coauthors": row["coauthors"],
        "published_at": row["published_at"],
        "duration_seconds": row["duration_seconds"],
        "transcript": row["transcript"],
        "inline_playable": row.get("inline_playable"),
        "creator": row["creator"],
        "mutual": row.get("mutual"),
        "liked": row["liked"],
        "recommendation": row["recommendation"],
    }


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def _proximity_boost(v_lat: float | None, v_lon: float | None, c_lat: float | None, c_lon: float | None) -> float:
    if v_lat is None or v_lon is None or c_lat is None or c_lon is None:
        return 0.0
    dist_km = _haversine_km(v_lat, v_lon, c_lat, c_lon)
    if dist_km <= 0.5:
        return 0.90  # Same building / campus
    if dist_km <= 5.0:
        return 0.50  # Same neighborhood
    if dist_km <= 25.0:
        return 0.20  # Same city
    if dist_km <= 100.0:
        return 0.08  # Same metro
    return 0.0


_GTA_NAMES = (
    "toronto", "mississauga", "scarborough", "north york", "etobicoke",
    "brampton", "vaughan", "markham", "richmond hill", "oakville",
    "burlington", "pickering", "ajax", "whitby", "oshawa", "milton",
    "newmarket", "aurora", "queen west", "kensington",
)
_DOWNTOWN_TORONTO = (43.6532, -79.3832)
_GTA_RADIUS_KM = 75.0
_GTA_LABEL = re.compile(r"\b(?:" + "|".join(re.escape(name) for name in _GTA_NAMES) + r")\b", re.IGNORECASE)

# Clip cosine is scored on the raw [0, 1] scale; a clip with no text or vector gets
# the same neutral value as every other blank clip so shared captions never reorder.
_CLIP_WEIGHT = 1.0
_CLIP_NEUTRAL = 0.25

# Stored vectors are read as a 256-value prefix (the slices in the SQL above). The offline
# text-embedding-3 models keep their meaning when truncated, and the full 1536 values
# tripled the query time.
# Content match = how close a candidate's catalog is to what the viewer posts. The clip
# on screen carries _MATCH_CLIP of it and the person's whole catalog carries the rest.
_MATCH_CLIP = 0.3
_MATCH_WEIGHT = 0.25
# Measured in standard deviations above the metro average. A tagged complement or peer
# must be at least average; an untagged person needs a clearly close catalog.
_MATCH_FLOOR = 0.0
_MATCH_DOOR = 1.0
_MATCH_MIN_POOL = 20
_PEER_BOOST_METRO = 0.17
# Catalog coordinates are a city centre, so they can say "same city" and no more.
_CITY_BOOST = 0.20


def _gta_label(label: str | None) -> bool:
    return bool(label and _GTA_LABEL.search(label))


def _coord_pair(lat, lon) -> tuple[float, float] | None:
    return (float(lat), float(lon)) if lat is not None and lon is not None else None


def _stored_vector(value) -> list[float] | None:
    if not isinstance(value, (list, tuple)) or not value:
        return None
    try:
        vec = [float(item) for item in value]
    except (TypeError, ValueError):
        return None
    if not all(math.isfinite(v) for v in vec) or not any(abs(v) > 1e-12 for v in vec):
        return None
    return vec


def _clip_match(viewer_stored: list[float] | None, viewer_hash: list[float], row: dict) -> float:
    # Stored vectors come from an offline model, so only compare them with each other.
    post_stored = _stored_vector(row.get("post_embedding"))
    if post_stored is not None and viewer_stored is not None and len(post_stored) == len(viewer_stored):
        viewer_vec, clip_vec = viewer_stored, post_stored
    else:
        clip_text = " ".join(
            [
                row.get("caption") or "",
                row.get("transcript") or "",
                " ".join(row.get("hashtags") or []),
            ]
        )
        viewer_vec, clip_vec = viewer_hash, _embed_text(clip_text)
    unit = _cosine_unit(viewer_vec, clip_vec)
    return _CLIP_NEUTRAL if unit is None else max(0.0, 2.0 * unit - 1.0)


def _unit(vec: list[float] | None) -> list[float] | None:
    if not vec:
        return None
    norm = math.sqrt(sum(v * v for v in vec))
    return [v / norm for v in vec] if norm > 1e-12 else None


def _content_vector(profile_vec: list[float] | None, clip_vecs: list[list[float]]) -> list[float] | None:
    """One vector for a person: their profile text and the average of their clips, equally weighted."""
    parts = []
    profile_unit = _unit(profile_vec)
    if profile_unit is not None:
        parts.append(profile_unit)
    clips = [clip for clip in clip_vecs if clip is not None and (not parts or len(clip) == len(parts[0]))]
    clips = [clip for clip in clips if len(clip) == len(clips[0])]
    if clips:
        parts.append(_unit([sum(values) / len(clips) for values in zip(*clips)]))
    parts = [part for part in parts if part is not None]
    if not parts:
        return None
    return _unit([sum(values) / len(parts) for values in zip(*parts)])


def _dot(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


def _place_boost(viewer_pin, viewer_coords, row: dict) -> float:
    candidate_pin = _coord_pair(row.get("candidate_lat"), row.get("candidate_lon"))
    if viewer_pin and candidate_pin:
        return _proximity_boost(*viewer_pin, *candidate_pin)
    candidate = candidate_pin or _coord_pair(row.get("creator_lat"), row.get("creator_lon"))
    if not viewer_coords or not candidate:
        return 0.0
    return min(_CITY_BOOST, _proximity_boost(*viewer_coords, *candidate))


def _content_match(pool: list[dict], viewer_vec: list[float], viewer_handle: str, anchor) -> tuple[dict, bool]:
    """Score every playable metro clip against the viewer's own content, relative to the metro pool."""
    people: dict[str, dict] = {}
    for row in pool:
        handle = (row["creator"].get("username") or "").lower()
        if (viewer_handle and handle == viewer_handle) or not _in_metro(row, anchor):
            continue
        person = people.setdefault(
            handle, {"profile": _stored_vector(row.get("creator_embedding")), "clips": [], "shown": []}
        )
        clip = _unit(_stored_vector(row.get("post_embedding")))
        if clip is not None and len(clip) != len(viewer_vec):
            clip = None
        if clip is not None:
            person["clips"].append(clip)
        if row.get("inline_playable") is True:
            person["shown"].append((row["id"], clip))

    raw: dict[str, float] = {}
    best: list[float] = []
    for person in people.values():
        profile = person["profile"] if person["profile"] and len(person["profile"]) == len(viewer_vec) else None
        person_vec = _content_vector(profile, person["clips"])
        if person_vec is None or not person["shown"]:
            continue
        person_match = _dot(viewer_vec, person_vec)
        for post_id, clip in person["shown"]:
            clip_match = _dot(viewer_vec, clip) if clip is not None else person_match
            raw[post_id] = _MATCH_CLIP * clip_match + (1.0 - _MATCH_CLIP) * person_match
        best.append(max(raw[post_id] for post_id, _ in person["shown"]))
    if len(best) < 2:
        return {}, False
    mean = sum(best) / len(best)
    spread = math.sqrt(sum((value - mean) ** 2 for value in best) / len(best))
    if spread < 1e-9:
        return {}, False
    return {post_id: (value - mean) / spread for post_id, value in raw.items()}, len(best) >= _MATCH_MIN_POOL


def _in_metro(row: dict, anchor: tuple[float, float]) -> bool:
    # The catalog row has to place the person. A member pin must not pull an
    # unlocated import onto a metro page.
    coords = _coord_pair(row.get("creator_lat"), row.get("creator_lon"))
    label = (row.get("location_label") or "").strip()
    if coords is None and not label:
        return False
    if coords is not None:
        return _haversine_km(anchor[0], anchor[1], coords[0], coords[1]) <= _GTA_RADIUS_KM
    return _gta_label(label)


def _follower_penalty(viewer: int | None, candidate: int | None) -> float:
    if not viewer or not candidate or viewer <= 0 or candidate <= 0:
        return 0.0
    gap = abs(math.log10(viewer) - math.log10(candidate))
    return min(0.25, max(0.0, gap - 0.5) * 0.2)


def _viewer_complement_roles(profile: dict) -> list[str]:
    """One role opens the SQL complement door. A chosen primary wins; otherwise the first non-lifestyle tag."""
    roles = list(profile.get("roles") or [])
    if not roles:
        return []
    chosen = profile.get("primary_role_slug") or profile.get("primary_role")
    if chosen and chosen in roles:
        return [chosen]
    preferred = sorted(role for role in roles if role not in ("lifestyle", "storytelling"))
    return [preferred[0] if preferred else sorted(roles)[0]]


def rank_member_feed(connection, user_id, profile: dict, exclude: list[str], limit: int, offset: int) -> list[dict]:
    """Full adaptive, reciprocal, location-aware, MMR-diversified multi-platform feed ranking."""
    started = perf_counter()
    member_coords = creator_coords = None
    member_label = creator_label = None
    viewer_followers = None
    viewer_embedding = None
    viewer_username = (profile or {}).get("username")
    if user_id:
        member = connection.execute(
            """
            select m.latitude, m.longitude, m.location_label,
                   c.latitude as creator_lat, c.longitude as creator_lon,
                   c.location_label as creator_label,
                   c.follower_count, c.username, c.embedding[1:256] as embedding
            from public.member_profiles m
            left join public.creators c on c.id = m.creator_id
            where m.id = %s
            """,
            (user_id,),
        ).fetchone()
        if member:
            member_coords = _coord_pair(member["latitude"], member["longitude"])
            member_label = member["location_label"]
            creator_coords = _coord_pair(member["creator_lat"], member["creator_lon"])
            creator_label = member["creator_label"]
            viewer_followers = member["follower_count"]
            viewer_username = viewer_username or member["username"]
            viewer_embedding = _stored_vector(member["embedding"])
    viewer_clips: list = []
    if viewer_username:
        creator = connection.execute(
            """
            select id, latitude, longitude, follower_count, location_label,
                   embedding[1:256] as embedding
            from public.creators where lower(username) = lower(%s)
            """,
            (viewer_username,),
        ).fetchone()
        if creator:
            creator_coords = creator_coords or _coord_pair(creator["latitude"], creator["longitude"])
            creator_label = creator_label or creator["location_label"]
            if viewer_followers is None:
                viewer_followers = creator["follower_count"]
            viewer_embedding = viewer_embedding or _stored_vector(creator["embedding"])
            viewer_clips = [
                _stored_vector(clip["embedding"])
                for clip in connection.execute(
                    "select embedding[1:256] as embedding from public.posts"
                    " where creator_id = %s and embedding is not null",
                    (creator["id"],),
                ).fetchall()
            ]
    viewer_content = _content_vector(viewer_embedding, [_unit(clip) for clip in viewer_clips])
    complement_roles = _viewer_complement_roles(profile)
    viewer_coords = member_coords or creator_coords
    viewer_label = (member_label or "").strip() or (creator_label or "").strip()
    coords_in_gta = viewer_coords is not None and (
        _haversine_km(viewer_coords[0], viewer_coords[1], *_DOWNTOWN_TORONTO) <= _GTA_RADIUS_KM
    )
    viewer_in_gta = coords_in_gta or _gta_label(viewer_label)
    # A viewer gated by label alone is measured from downtown Toronto, not from far-away coordinates.
    metro_anchor = viewer_coords if coords_in_gta else _DOWNTOWN_TORONTO

    # The window functions already scan every post; a gated viewer takes a wider pool so the
    # metro filter still has local complements after unlocated accounts are removed.
    pool = connection.execute(
        MEMBER_FEED,
        (user_id, complement_roles, profile["styles"], exclude, 1500 if viewer_in_gta else 400, 0),
    ).fetchall()
    candidates_loaded = perf_counter()
    if not pool:
        return []

    # Build user's identity & learned preference vectors
    user_text = " ".join(
        [
            profile.get("bio") or "",
            profile.get("vibe_summary") or "",
            " ".join(profile.get("niches") or []),
            " ".join(profile.get("roles") or []),
            " ".join(profile.get("styles") or []),
        ]
    )
    user_identity_vec = _embed_text(user_text)

    # Compute recency-weighted EMA preference vector from creators this user already liked
    liked_rows = connection.execute(
        """
        select c.bio, c.vibe_summary, c.category,
               array(select role_slug from public.creator_roles where creator_id = c.id) as roles,
               array(select style_slug from public.creator_styles where creator_id = c.id) as styles,
               case when likes.created_at >= now() - interval '24 hours' then 2.0::float8 else 1.0::float8 end as w
        from public.member_likes likes
        join public.member_profiles target on target.id = likes.target_member_id
        join public.creators c on c.id = target.creator_id
        where likes.member_id = %s
        order by likes.created_at asc
        """,
        (user_id,),
    ).fetchall() if user_id is not None else []
    inputs_loaded = perf_counter()

    short_pref = list(user_identity_vec)
    long_pref = list(user_identity_vec)
    for idx, lr in enumerate(liked_rows):
        diminish = 1.0 / math.sqrt(idx + 1)
        ltext = " ".join(
            [
                lr.get("bio") or "",
                lr.get("vibe_summary") or "",
                lr.get("category") or "",
                " ".join(lr.get("roles") or []),
                " ".join(lr.get("styles") or []),
            ]
        )
        lvec = _embed_text(ltext)
        weight = float(lr["w"])
        a_short = min(0.5, 0.20 * weight * diminish)
        a_long = min(0.15, 0.03 * weight * diminish)
        short_pref = _blend_vectors([(short_pref, 1.0 - a_short), (lvec, a_short)])
        long_pref = _blend_vectors([(long_pref, 1.0 - a_long), (lvec, a_long)])

    combined_pref = _blend_vectors([
        (short_pref, 0.30),
        (long_pref, 0.45),
        (user_identity_vec, 0.25),
    ])

    user_roles = set(profile.get("roles") or [])
    viewer_handle = (viewer_username or "").strip().lower()
    match: dict = {}
    match_gates = False
    if viewer_in_gta and viewer_content is not None:
        match, match_gates = _content_match(pool, viewer_content, viewer_handle, metro_anchor)

    # Score every candidate in the pool using our 5-component reciprocal model
    scored = []
    for row in pool:
        creator_obj = row["creator"]
        primary = row.get("primary_role")
        same_role = bool(primary and primary in user_roles)
        # GTA viewers only see playable local clips. A tagged complement or peer stays unless their
        # catalog is further from the viewer's than the metro average; an untagged person gets in
        # only when it is clearly close. The page is left short rather than padded.
        closeness = match.get(row["id"])
        if viewer_in_gta:
            if (
                (viewer_handle and (creator_obj.get("username") or "").lower() == viewer_handle)
                or row.get("inline_playable") is not True
                or not _in_metro(row, metro_anchor)
            ):
                continue
            tagged = bool(row["complementary"] or same_role)
            if match_gates:
                if closeness is None:
                    continue
                if closeness < _MATCH_DOOR and not (tagged and closeness >= _MATCH_FLOOR):
                    continue
            elif not tagged:
                continue
        cand_text = " ".join(
            [
                creator_obj.get("bio") or "",
                row.get("vibe_summary") or "",
                creator_obj.get("category") or "",
                row.get("caption") or "",
                row.get("transcript") or "",
                " ".join(row.get("hashtags") or []),
                " ".join(row.get("all_roles") or []),
                " ".join(row.get("all_styles") or []),
            ]
        )
        cand_vec = _embed_text(cand_text)
        clip_sim = _clip_match(viewer_content or viewer_embedding, user_identity_vec, row)

        # 1. Learned preference (30%)
        pref_sim = _cosine_unit(combined_pref, cand_vec)
        tag_aff = min(1.0, float(row["affinity"]) / 4.0) if row["affinity"] else 0.0
        learned_pref = (0.65 * pref_sim + 0.35 * tag_aff) if pref_sim is not None else tag_aff

        # 2. Reciprocal complementarity (25%). Same-role creators get a smaller nudge below.
        dir_ab = 1.0 if row["complementary"] else 0.25
        dir_ba = 1.0 if row["reverse_complementary"] else 0.25
        complementarity = (dir_ab + dir_ba) / 2.0

        # 3. Geometric-mean reciprocal affinity (20%)
        aff_ab = max(0.05, 0.55 * learned_pref + 0.45 * dir_ab)
        art_sim = _cosine_unit(user_identity_vec, cand_vec) or 0.5
        aff_ba = max(0.05, 0.55 * dir_ba + 0.45 * art_sim)
        reciprocal_intent = math.sqrt(aff_ab * aff_ba)

        # 4. Artistic / vibe compatibility (15%), including how on-niche the shown clip is.
        style_score = min(1.0, float(row["shared_styles"]) / 2.0) if row["shared_styles"] else 0.0
        artistic_compat = 0.60 * art_sim + 0.40 * style_score + _CLIP_WEIGHT * clip_sim

        # 5. Intro readiness (10%) + creator location + a soft audience-size penalty.
        readiness = 0.85 if creator_obj.get("member_id") else 0.65
        prox_boost = _place_boost(member_coords, viewer_coords, row)
        recip_boost = 0.95 if row["reciprocal_boost"] else 0.0
        # Inside a metro page, someone who does the same craft leads. A complement
        # still wins when the clip itself is much closer than that peer's clip.
        similar_boost = (_PEER_BOOST_METRO if viewer_in_gta else 0.05) if same_role else 0.0
        match_boost = _MATCH_WEIGHT * max(-2.0, min(3.0, closeness)) if closeness is not None else 0.0
        size_penalty = _follower_penalty(viewer_followers, row.get("creator_followers"))

        base_score = (
            0.30 * learned_pref
            + 0.25 * complementarity
            + 0.20 * reciprocal_intent
            + 0.15 * artistic_compat
            + 0.10 * readiness
        )
        total_score = base_score + prox_boost + recip_boost + similar_boost + match_boost - size_penalty

        scored.append(
            {
                "row": row,
                "vec": cand_vec,
                "score": total_score,
                "complementarity": complementarity,
                "tier": 0 if viewer_in_gta else int(row["playability_tier"]),
                "slot": 0 if viewer_in_gta else int(row["creator_slot"]),
                "platform": row["platform"],
                "roles": set(row.get("all_roles") or []),
            }
        )

    if viewer_in_gta:
        # Every gated row is playable, so keep each creator's best-scoring clip in one MMR group.
        best_clip: dict[str, dict] = {}
        for item in scored:
            handle = (item["row"]["creator"].get("username") or item["row"]["id"]).lower()
            previous = best_clip.get(handle)
            if previous is None or item["score"] > previous["score"]:
                best_clip[handle] = item
        scored = list(best_clip.values())

    # Group by (playability_tier, creator_slot) so inline-playable=true & 1-per-creator always hold,
    # then apply MMR diversity + 15% exploration + TikTok/Instagram interleaving within each group.
    scored_at = perf_counter()
    groups: dict[tuple[int, int], list[dict]] = {}
    for item in scored:
        key = (item["tier"], item["slot"])
        groups.setdefault(key, []).append(item)

    ordered: list[dict] = []
    wanted = offset + limit
    for key in sorted(groups.keys()):
        if len(ordered) >= wanted:
            break
        remaining = sorted(
            groups[key],
            key=lambda x: (x["score"], str(x["row"].get("published_at") or ""), x["row"]["id"]),
            reverse=True,
        )
        selected_group: list[dict] = []
        while remaining and len(ordered) + len(selected_group) < wanted:
            step = len(selected_group)
            want_explore = (not viewer_in_gta) and step >= 3 and step % 5 == 4
            last_platform = selected_group[-1]["platform"] if selected_group else None
            has_other_platform = last_platform is not None and any(
                c["platform"] != last_platform for c in remaining
            )

            best_idx = 0
            best_obj = -1e9
            for i, cand in enumerate(remaining):
                max_red = 0.0
                for prev in selected_group[-6:]:
                    vsim = _cosine_unit(cand["vec"], prev["vec"]) or 0.5
                    role_overlap = 1.0 if (cand["roles"] and cand["roles"] & prev["roles"]) else 0.0
                    red = 0.65 * vsim + 0.35 * role_overlap
                    if red > max_red:
                        max_red = red

                # Gentle platform interleaving bonus so TikTok and Instagram alternate naturally
                interleave_bonus = 0.045 if (has_other_platform and cand["platform"] != last_platform) else 0.0

                if want_explore:
                    obj = 0.45 * cand["score"] + 0.45 * (1.0 - max_red) + 0.10 * cand["complementarity"] + interleave_bonus
                else:
                    obj = 0.75 * cand["score"] - 0.25 * max_red + interleave_bonus

                if obj > best_obj:
                    best_obj = obj
                    best_idx = i

            chosen = remaining.pop(best_idx)
            selected_group.append(chosen)
        ordered.extend(selected_group)

    logger.info(
        "feed_rank guest=%s candidates=%d candidate_sql_ms=%.1f preference_inputs_ms=%.1f scoring_ms=%.1f mmr_ms=%.1f",
        user_id is None, len(pool), (candidates_loaded - started) * 1000,
        (inputs_loaded - candidates_loaded) * 1000, (scored_at - inputs_loaded) * 1000,
        (perf_counter() - scored_at) * 1000,
    )
    page = ordered[offset : offset + limit]
    return [_strip_internal_fields(item["row"]) for item in page]
