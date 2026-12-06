create table public.messages (
    id bigint generated always as identity primary key,
    match_id uuid not null references public.matches (id) on delete cascade,
    sender_member_id uuid not null references public.member_profiles (id) on delete cascade,
    body text not null check (char_length(body) <= 4000 and body ~ '[^[:space:]]'),
    created_at timestamptz not null default now()
);

create index messages_match_id_idx on public.messages (match_id, id);

alter table public.messages enable row level security;
