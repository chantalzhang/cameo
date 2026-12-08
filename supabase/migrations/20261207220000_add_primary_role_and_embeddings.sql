-- Primary-role complementarity, GTA locality, and clip embeddings for the member feed.

-- Live already has these; fresh databases (CI) need them before the ranker selects them.
alter table public.creators add column if not exists latitude double precision check (latitude between -90 and 90);
alter table public.creators add column if not exists longitude double precision check (longitude between -180 and 180);
alter table public.creators add column if not exists location_label text;
alter table public.creators add column if not exists follower_count bigint check (follower_count >= 0);

insert into public.creative_roles (slug, label) values
    ('startup_builder', 'Startup founder'),
    ('tech', 'Tech'),
    ('gaming', 'Gaming'),
    ('lifestyle', 'Lifestyle'),
    ('storytelling', 'Storyteller')
on conflict (slug) do nothing;

alter table public.creators add column if not exists primary_role text references public.creative_roles (slug);
alter table public.creators add column if not exists embedding double precision[];
alter table public.posts add column if not exists embedding double precision[];

update public.creators c
set primary_role = (
  select r.role_slug from public.creator_roles r
  where r.creator_id = c.id
  order by case when r.role_slug in ('lifestyle', 'storytelling') then 1 else 0 end, r.role_slug
  limit 1
)
where c.primary_role is null;

delete from public.role_complements
where complement_role_slug in ('lifestyle', 'storytelling');

insert into public.role_complements (role_slug, complement_role_slug) values
  ('startup_builder', 'tech'),
  ('startup_builder', 'creative_coder'),
  ('startup_builder', 'filmmaker'),
  ('tech', 'startup_builder'),
  ('tech', 'creative_coder'),
  ('tech', 'filmmaker'),
  ('tech', 'gaming'),
  ('creative_coder', 'tech'),
  ('creative_coder', 'startup_builder')
on conflict do nothing;
