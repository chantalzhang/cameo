create table public.member_likes (
    member_id uuid not null references public.member_profiles (id) on delete cascade,
    target_member_id uuid not null references public.member_profiles (id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (member_id, target_member_id),
    check (member_id <> target_member_id)
);

create table public.matches (
    id uuid primary key default gen_random_uuid(),
    member_a_id uuid not null references public.member_profiles (id) on delete cascade,
    member_b_id uuid not null references public.member_profiles (id) on delete cascade,
    created_at timestamptz not null default now(),
    unique (member_a_id, member_b_id),
    check (member_a_id < member_b_id)
);

alter table public.member_likes enable row level security;
alter table public.matches enable row level security;
