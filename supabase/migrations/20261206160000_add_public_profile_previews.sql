create table public.public_profile_previews (
    platform text not null check (platform in ('instagram', 'tiktok')),
    username text not null,
    profile jsonb,
    requested_at timestamptz not null default now(),
    primary key (platform, username)
);

alter table public.public_profile_previews enable row level security;
