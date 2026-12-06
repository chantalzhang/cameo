alter table public.member_profiles
    add column latitude double precision check (latitude between -90 and 90),
    add column longitude double precision check (longitude between -180 and 180),
    add column location_label text,
    add column location_updated_at timestamptz;

create table public.member_connections (
    member_id uuid not null references public.member_profiles (id) on delete cascade,
    connected_member_id uuid not null references public.member_profiles (id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (member_id, connected_member_id),
    check (member_id <> connected_member_id)
);

create table public.member_social_followers (
    member_id uuid not null references public.member_profiles (id) on delete cascade,
    platform text not null check (platform in ('instagram', 'tiktok')),
    follower_username text not null check (follower_username <> ''),
    follower_name text,
    fetched_at timestamptz not null default now(),
    primary key (member_id, platform, follower_username)
);

alter table public.member_connections enable row level security;
alter table public.member_social_followers enable row level security;
