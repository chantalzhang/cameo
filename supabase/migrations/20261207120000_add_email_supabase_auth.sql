alter table public.member_profiles
    add column if not exists supabase_user_id uuid references auth.users(id) on delete set null,
    add column if not exists email text,
    add column if not exists handle_verified boolean not null default false;

create unique index if not exists member_profiles_supabase_user_id_idx
    on public.member_profiles (supabase_user_id)
    where supabase_user_id is not null;

create unique index if not exists member_profiles_email_lower_idx
    on public.member_profiles (lower(email))
    where email is not null;

update public.member_profiles
set handle_verified = true
where tiktok_open_id is not null or instagram_user_id is not null;
