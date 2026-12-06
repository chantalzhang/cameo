alter table public.creators
    add column bio text,
    add column website text,
    add column category text;

alter table public.posts
    add column hashtags text[] not null default '{}',
    add column mentions text[] not null default '{}',
    add column tagged_users text[] not null default '{}',
    add column coauthors text[] not null default '{}',
    add column published_at timestamptz,
    add column duration_seconds double precision check (duration_seconds >= 0),
    add column transcript text;
