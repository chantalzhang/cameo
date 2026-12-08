alter table public.creators
    add column if not exists latitude double precision,
    add column if not exists longitude double precision,
    add column if not exists location_label text,
    add column if not exists follower_count integer;

create index if not exists creators_follower_count_idx
    on public.creators (follower_count)
    where follower_count is not null;

create index if not exists creators_geo_idx
    on public.creators (latitude, longitude)
    where latitude is not null and longitude is not null;

create table if not exists public.creator_discovery_queue (
    platform text not null check (platform in ('instagram', 'tiktok')),
    username text not null,
    status text not null default 'queued' check (status in ('queued', 'accepted_gta', 'rejected_outside_gta', 'rejected_inactive', 'rejected_unplayable', 'error')),
    source text,
    gta_signals text[] not null default '{}',
    priority integer not null default 1,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    primary key (platform, username)
);

alter table public.creator_discovery_queue enable row level security;
