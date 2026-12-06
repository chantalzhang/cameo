create table public.member_profiles (
    id uuid primary key default gen_random_uuid(),
    instagram_user_id text not null unique,
    creator_id uuid not null unique references public.creators (id),
    created_at timestamptz not null default now()
);

create table public.login_states (
    token_hash text primary key,
    expires_at timestamptz not null
);

create table public.member_sessions (
    token_hash text primary key,
    member_id uuid not null references public.member_profiles (id) on delete cascade,
    expires_at timestamptz not null
);

alter table public.member_profiles enable row level security;
alter table public.login_states enable row level security;
alter table public.member_sessions enable row level security;
