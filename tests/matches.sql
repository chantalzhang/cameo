begin;

do $$
declare
    relation regclass;
    creator_a uuid;
    creator_b uuid;
    a uuid;
    b uuid;
    room uuid;
begin
    foreach relation in array array[
        'public.member_likes'::regclass, 'public.matches'::regclass, 'public.messages'::regclass
    ] loop
        if not (select relrowsecurity from pg_class where oid = relation)
            or exists (select 1 from pg_policy where polrelid = relation) then
            raise exception 'Missing private-table RLS baseline on %', relation;
        end if;
    end loop;
    insert into public.creators (username, profile_url) values ('schema_a', 'https://example.com') returning id into creator_a;
    insert into public.creators (username, profile_url) values ('schema_b', 'https://example.com') returning id into creator_b;
    insert into public.member_profiles (instagram_user_id, creator_id) values ('schema_a', creator_a) returning id into a;
    insert into public.member_profiles (instagram_user_id, creator_id) values ('schema_b', creator_b) returning id into b;
    begin
        insert into public.member_likes (member_id, target_member_id) values (a, a);
        raise exception 'Self-like accepted';
    exception when check_violation then null;
    end;
    begin
        insert into public.matches (member_a_id, member_b_id) values (a, a);
        raise exception 'Self-match accepted';
    exception when check_violation then null;
    end;
    insert into public.matches (member_a_id, member_b_id) values (least(a,b), greatest(a,b)) returning id into room;
    insert into public.messages (match_id, kind, body) values (room, 'collaboration_idea', 'Fictional schema-test idea');
    begin
        insert into public.messages (match_id, kind, body) values (room, 'collaboration_idea', 'Duplicate idea');
        raise exception 'Duplicate opener accepted';
    exception when unique_violation then null;
    end;
    begin
        insert into public.messages (match_id, sender_member_id, kind, body) values (room, a, 'collaboration_idea', 'Spoofed AI');
        raise exception 'Human sender accepted on AI opener';
    exception when check_violation then null;
    end;
end;
$$;

rollback;
