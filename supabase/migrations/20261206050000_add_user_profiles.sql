create table public.user_profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    display_name text not null default '' check (length(display_name) <= 100),
    bio text not null default '' check (length(bio) <= 2000),
    instagram_username text check (instagram_username ~ '^[A-Za-z0-9._]{1,30}$')
);

alter table public.user_profiles enable row level security;

create policy own_profile on public.user_profiles
    for all to authenticated
    using ((select auth.uid()) = id)
    with check ((select auth.uid()) = id);

revoke all on public.user_profiles from anon, authenticated;
grant select, insert, update on public.user_profiles to authenticated;
