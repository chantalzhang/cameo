create table public.member_source_videos (
    id uuid primary key default gen_random_uuid(),
    member_id uuid not null references public.member_profiles (id) on delete cascade,
    external_id text not null check (external_id <> ''),
    permalink text not null,
    caption text not null default '',
    published_at timestamptz,
    byte_size integer not null check (byte_size > 0 and byte_size <= 20000000),
    media bytea not null,
    fetched_at timestamptz not null default now(),
    unique (member_id, external_id)
);

create index member_source_videos_member_idx
    on public.member_source_videos (member_id, published_at desc nulls last);

create table public.member_video_sync_jobs (
    member_id uuid primary key references public.member_profiles (id) on delete cascade,
    status text not null check (status in ('queued', 'running', 'ready', 'failed')),
    error text,
    updated_at timestamptz not null default now()
);

create table public.remix_jobs (
    match_id uuid primary key references public.matches (id) on delete cascade,
    status text not null check (status in ('queued', 'running', 'ready', 'failed')),
    error text,
    timeline jsonb,
    output bytea,
    created_at timestamptz not null default now(),
    started_at timestamptz,
    finished_at timestamptz
);

alter table public.member_source_videos enable row level security;
alter table public.member_video_sync_jobs enable row level security;
alter table public.remix_jobs enable row level security;
