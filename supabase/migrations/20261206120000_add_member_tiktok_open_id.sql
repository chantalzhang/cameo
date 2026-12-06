-- Allow CAMEO members to sign in via TikTok Login Kit, Instagram Login, or both.

alter table public.member_profiles
    alter column instagram_user_id drop not null,
    add column if not exists tiktok_open_id text unique;

do $$
begin
    if not exists (
        select 1 from pg_constraint where conname = 'member_profiles_has_identity'
    ) then
        alter table public.member_profiles
            add constraint member_profiles_has_identity
            check (instagram_user_id is not null or tiktok_open_id is not null);
    end if;
end $$;
