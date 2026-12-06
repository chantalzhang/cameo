"""Database ranking for the authenticated feed.

Explicit profile matches keep their original priority. Likes break ties using the
number of distinct role and style tags a creator shares with other liked creators.
"""

MEMBER_FEED = """
    with preferences as (
        select %s::uuid as member_id, %s::text[] as roles, %s::text[] as styles
    ),
    liked_creators as (
        select target.creator_id
        from preferences prefs
        join public.member_likes likes on likes.member_id = prefs.member_id
        join public.member_profiles target on target.id = likes.target_member_id
    ),
    complementary_roles as (
        select distinct rc.complement_role_slug as slug
        from preferences prefs
        join public.role_complements rc on rc.role_slug = any(prefs.roles)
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
        select tags.kind, tags.slug, count(*) as support
        from creator_tags tags
        join liked_creators liked on liked.creator_id = tags.creator_id
        group by tags.kind, tags.slug
    ),
    tag_signals as (
        select tags.creator_id, tags.kind, tags.slug, tags.label,
            case when tags.kind = 'role' then complementary.slug is not null
                 else tags.slug = any(prefs.styles) end as profile_match,
            coalesce(affinity.support, 0) > (liked.creator_id is not null)::int as likes_match
        from creator_tags tags
        cross join preferences prefs
        left join complementary_roles complementary
            on tags.kind = 'role' and complementary.slug = tags.slug
        left join liked_tag_counts affinity on affinity.kind = tags.kind and affinity.slug = tags.slug
        left join liked_creators liked on liked.creator_id = tags.creator_id
    ),
    creator_scores as (
        select creator_id,
            bool_or(profile_match and kind = 'role') as complementary,
            count(*) filter (where profile_match and kind = 'style') as shared_styles,
            count(*) filter (where likes_match) as affinity,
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
    )
    select p.id, 'instagram' as platform, p.url, p.caption,
           p.hashtags, p.mentions, p.tagged_users, p.coauthors,
           p.published_at, p.duration_seconds, p.transcript, post_embed.inline_playable,
           json_build_object(
               'username', c.username, 'name', c.name, 'profile_url', c.profile_url,
               'bio', c.bio, 'website', c.website, 'category', c.category,
               'member_id', candidate.id
           ) as creator,
           liked.creator_id is not null as liked,
           json_build_object(
               'complementary_roles', coalesce(scores.complementary_roles, '[]'::json),
               'profile_styles', coalesce(scores.profile_styles, '[]'::json),
               'liked_roles', coalesce(scores.liked_roles, '[]'::json),
               'liked_styles', coalesce(scores.liked_styles, '[]'::json)
           ) as recommendation
    from public.posts p
    join public.creators c on c.id = p.creator_id
    left join public.member_profiles candidate on candidate.creator_id = c.id
    left join creator_scores scores on scores.creator_id = c.id
    left join liked_creators liked on liked.creator_id = c.id
    cross join preferences prefs
    cross join lateral (
        select (to_jsonb(p)->>'inline_playable')::boolean as inline_playable
    ) post_embed
    where candidate.id is distinct from prefs.member_id
      and p.id <> all(%s::text[])
      and (not %s or post_embed.inline_playable is true)
    order by case when post_embed.inline_playable is true then 0
                  when post_embed.inline_playable is null then 1 else 2 end,
             coalesce(scores.complementary, false) desc, coalesce(scores.shared_styles, 0) desc,
             coalesce(scores.affinity, 0) desc, p.published_at desc nulls last, p.id desc
    limit %s offset %s
"""
