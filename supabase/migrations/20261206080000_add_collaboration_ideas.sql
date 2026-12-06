alter table public.messages add column kind text not null default 'message'
    check (kind in ('message', 'collaboration_idea'));
alter table public.messages alter column sender_member_id drop not null;
alter table public.messages add constraint messages_sender_kind_check
    check ((kind = 'message' and sender_member_id is not null)
        or (kind = 'collaboration_idea' and sender_member_id is null));

create unique index messages_one_idea_idx on public.messages (match_id)
    where kind = 'collaboration_idea';
