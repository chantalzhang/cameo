create table public.creators (
    id uuid primary key default gen_random_uuid(),
    username text not null check (username <> ''),
    name text not null default '',
    profile_url text not null
);

create unique index creators_username_key on public.creators (lower(username));

create table public.posts (
    id text primary key,
    creator_id uuid not null references public.creators (id),
    url text not null unique,
    caption text not null default '',
    imported_at timestamptz not null default now()
);

create index posts_creator_id_idx on public.posts (creator_id);

-- Imported public profiles are discovery content, not registered CAMEO users.
-- Browser clients must not read or write these tables directly.
alter table public.creators enable row level security;
alter table public.posts enable row level security;
