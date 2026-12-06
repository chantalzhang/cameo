-- Support multiple official embedded platforms (Instagram Reels & TikTok) in public.posts.
-- Existing rows default cleanly to 'instagram'.

alter table public.posts
    add column if not exists platform text not null default 'instagram'
        check (platform in ('instagram', 'tiktok'));

create index if not exists posts_platform_playable_idx
    on public.posts (platform, inline_playable, published_at desc nulls last, id desc);
