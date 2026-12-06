create table public.creative_roles (
    slug text primary key,
    label text not null
);

create table public.creative_styles (
    slug text primary key,
    label text not null
);

create table public.creator_roles (
    creator_id uuid not null references public.creators (id) on delete cascade,
    role_slug text not null references public.creative_roles (slug),
    primary key (creator_id, role_slug)
);

create table public.creator_styles (
    creator_id uuid not null references public.creators (id) on delete cascade,
    style_slug text not null references public.creative_styles (slug),
    primary key (creator_id, style_slug)
);

insert into public.creative_roles (slug, label) values
    ('model', 'Model'),
    ('fashion_creator_stylist', 'Fashion creator / stylist'),
    ('fashion_designer', 'Fashion designer'),
    ('photographer', 'Photographer'),
    ('filmmaker', 'Filmmaker / videographer');

insert into public.creative_styles (slug, label) values
    ('streetwear', 'Streetwear'),
    ('editorial', 'Editorial / high-fashion'),
    ('minimal', 'Minimal'),
    ('experimental', 'Experimental / avant-garde'),
    ('vintage', 'Vintage / retro');

alter table public.creative_roles enable row level security;
alter table public.creative_styles enable row level security;
alter table public.creator_roles enable row level security;
alter table public.creator_styles enable row level security;
