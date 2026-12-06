begin;
do $$
declare relation regclass;
begin
    foreach relation in array array['public.member_likes'::regclass, 'public.matches'::regclass, 'public.messages'::regclass] loop
        if not (select relrowsecurity from pg_class where oid = relation)
            or exists (select 1 from pg_policy where polrelid = relation) then
            raise exception 'Missing private-table RLS baseline on %', relation;
        end if;
    end loop;
end;
$$;
rollback;
