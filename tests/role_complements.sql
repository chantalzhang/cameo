-- Run against a disposable database after applying migrations.
begin;

do $$
begin
    if not exists (
        select 1 from public.role_complements
        where role_slug = 'model' and complement_role_slug = 'fashion_designer'
    ) or exists (
        select 1 from public.role_complements
        where role_slug = 'photographer' and complement_role_slug = 'filmmaker'
    ) then
        raise exception 'Role rules differ from the curated mapping';
    end if;
    begin
        insert into public.role_complements values ('model', 'model');
        raise exception 'Same-role complement accepted';
    exception when check_violation then null;
    end;
    begin
        insert into public.role_complements values ('model', 'unknown');
        raise exception 'Unknown complementary role accepted';
    exception when foreign_key_violation then null;
    end;
    if not (select relrowsecurity from pg_class where oid = 'public.role_complements'::regclass) then
        raise exception 'RLS is not enabled on role rules';
    end if;
end;
$$;

rollback;
