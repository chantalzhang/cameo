alter table public.member_profiles
    add column if not exists supabase_user_id uuid,
    add column if not exists email text,
    add column if not exists handle_verified boolean not null default false;

-- Supabase provides auth.users. Plain Postgres CI does not, so the foreign key is added only there.
do $$
begin
    if to_regclass('auth.users') is not null
       and not exists (
           select 1 from pg_constraint
           where conname = 'member_profiles_supabase_user_id_fkey'
       ) then
        alter table public.member_profiles
            add constraint member_profiles_supabase_user_id_fkey
            foreign key (supabase_user_id) references auth.users (id) on delete set null;
    end if;
end $$;

create unique index if not exists member_profiles_supabase_user_id_idx
    on public.member_profiles (supabase_user_id)
    where supabase_user_id is not null;

create unique index if not exists member_profiles_email_lower_idx
    on public.member_profiles (lower(email))
    where email is not null;

update public.member_profiles
set handle_verified = true
where tiktok_open_id is not null or instagram_user_id is not null;
