begin;

do $$
declare
    relation regclass;
begin
    foreach relation in array array[
        'public.member_profiles'::regclass,
        'public.member_sessions'::regclass,
        'public.login_states'::regclass
    ] loop
        if not (select relrowsecurity from pg_class where oid = relation) then
            raise exception 'RLS missing on %', relation;
        end if;
        if exists (select 1 from pg_policy where polrelid = relation) then
            raise exception 'Unexpected browser policy on %', relation;
        end if;
    end loop;
    begin
        insert into public.member_sessions values (
            'fictional-token-hash', '00000000-0000-0000-0000-000000000001', now()
        );
        raise exception 'Session accepted without a member';
    exception when foreign_key_violation then null;
    end;
end;
$$;

rollback;
