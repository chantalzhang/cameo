-- Disposable database only, using the Supabase auth fixture.
begin;
insert into auth.users (id) values
    ('00000000-0000-0000-0000-000000000001'),
    ('00000000-0000-0000-0000-000000000002'),
    ('00000000-0000-0000-0000-000000000003');
insert into public.user_profiles (id, display_name)
values ('00000000-0000-0000-0000-000000000002', 'Other user');

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into public.user_profiles (id, display_name)
values (auth.uid(), 'My profile');
update public.user_profiles set bio = 'My private bio' where id = auth.uid();

do $$
declare affected integer;
begin
    if (select count(*) from public.user_profiles) <> 1
       or (select bio from public.user_profiles) <> 'My private bio' then
        raise exception 'Own-profile access or cross-user read isolation failed';
    end if;
    update public.user_profiles set bio = 'Hacked'
    where id = '00000000-0000-0000-0000-000000000002';
    get diagnostics affected = row_count;
    if affected <> 0 then raise exception 'Cross-user update allowed'; end if;
    begin
        insert into public.user_profiles (id)
        values ('00000000-0000-0000-0000-000000000003');
        raise exception 'Cross-user insert allowed';
    exception when insufficient_privilege then null;
    end;
end;
$$;

set local role anon;
do $$
begin
    begin
        perform * from public.user_profiles;
        raise exception 'Anonymous profile read allowed';
    exception when insufficient_privilege then null;
    end;
end;
$$;

reset role;
delete from auth.users where id = '00000000-0000-0000-0000-000000000001';
do $$
begin
    if exists (select 1 from public.user_profiles
               where id = '00000000-0000-0000-0000-000000000001') then
        raise exception 'Deleted auth user left an orphaned profile';
    end if;
end;
$$;
rollback;
