alter table public.member_profiles
    add column if not exists avatar_url text;
