alter table public.member_profiles
  add column if not exists primary_role_slug text references public.creative_roles(slug)
    on delete set null;
