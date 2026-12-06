create table public.match_trailers (
    match_id uuid primary key references public.matches (id) on delete cascade,
    status text not null default 'processing' check (status in ('processing', 'ready', 'failed')),
    created_at timestamptz not null default now(),
    completed_at timestamptz,
    lease_token uuid,
    lease_expires_at timestamptz,
    attempts integer not null default 0 check (attempts >= 0),
    video_url text,
    poster_url text,
    check ((status = 'ready') = (video_url is not null)),
    check (poster_url is null or status = 'ready'),
    check ((status = 'processing') = (completed_at is null)),
    check (lease_expires_at is null or (lease_token is not null and status = 'processing'))
);

create index match_trailers_queue_idx on public.match_trailers (created_at, match_id)
    where status = 'processing';

alter table public.match_trailers enable row level security;
