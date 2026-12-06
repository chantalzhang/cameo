create table public.role_complements (
    role_slug text not null references public.creative_roles (slug),
    complement_role_slug text not null references public.creative_roles (slug),
    primary key (role_slug, complement_role_slug),
    check (role_slug <> complement_role_slug)
);

insert into public.role_complements (role_slug, complement_role_slug)
select role_slug, unnest(complements)
from (values
    ('model', array['fashion_designer', 'photographer', 'filmmaker', 'fashion_creator_stylist']),
    ('fashion_creator_stylist', array['fashion_designer', 'photographer', 'filmmaker', 'model']),
    ('fashion_designer', array['model', 'fashion_creator_stylist', 'photographer', 'filmmaker']),
    ('photographer', array['model', 'fashion_designer', 'fashion_creator_stylist']),
    ('filmmaker', array['model', 'fashion_designer', 'fashion_creator_stylist'])
) as mapping(role_slug, complements);

alter table public.role_complements enable row level security;
