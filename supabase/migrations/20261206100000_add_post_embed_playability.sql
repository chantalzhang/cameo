-- Track whether an external post's official embed plays inline inside CAMEO
-- vs. forcing the user out to "Watch on Instagram".
-- NULL = unchecked, TRUE = verified inline playable, FALSE = external-only / restricted.

alter table public.posts
    add column if not exists inline_playable boolean,
    add column if not exists embed_checked_at timestamptz;

create index if not exists posts_inline_playable_idx
    on public.posts (inline_playable, published_at desc nulls last, id desc);
