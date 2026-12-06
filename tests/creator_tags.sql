-- Run against a disposable database after applying migrations.
begin;

insert into public.creators (id, username, profile_url, category)
values ('00000000-0000-0000-0000-000000000002', 'tag_demo', 'https://example.com', 'Instagram category');

insert into public.creator_roles (creator_id, role_slug)
values ('00000000-0000-0000-0000-000000000002', 'model'),
       ('00000000-0000-0000-0000-000000000002', 'fashion_creator_stylist');
insert into public.creator_styles (creator_id, style_slug)
values ('00000000-0000-0000-0000-000000000002', 'streetwear'),
       ('00000000-0000-0000-0000-000000000002', 'experimental');

do $$
begin
    if (select count(*) from public.creator_roles) <> 2
       or (select count(*) from public.creator_styles) <> 2
       or (select category from public.creators where username = 'tag_demo') <> 'Instagram category'
    then
        raise exception 'Multiple tags or separate Instagram category failed';
    end if;
    begin
        insert into public.creator_roles select * from public.creator_roles;
        raise exception 'Duplicate role assignment accepted';
    exception when unique_violation then null;
    end;
    begin
        insert into public.creator_styles select * from public.creator_styles;
        raise exception 'Duplicate style assignment accepted';
    exception when unique_violation then null;
    end;
    begin
        insert into public.creator_roles values ('00000000-0000-0000-0000-000000000002', 'unknown');
        raise exception 'Unknown role accepted';
    exception when foreign_key_violation then null;
    end;
    begin
        insert into public.creator_styles values ('00000000-0000-0000-0000-000000000002', 'unknown');
        raise exception 'Unknown style accepted';
    exception when foreign_key_violation then null;
    end;
    begin
        insert into public.creator_roles values (gen_random_uuid(), 'model');
        raise exception 'Role assigned to a missing creator';
    exception when foreign_key_violation then null;
    end;
end;
$$;

-- New creative fields can be added as data, without changing the schema.
insert into public.creative_roles (slug, label) values ('game_designer', 'Game designer');
insert into public.creative_styles (slug, label) values ('ambient', 'Ambient');

create role cameo_tags_test nologin;
grant usage on schema public to cameo_tags_test;
grant select, insert on public.creative_roles, public.creative_styles,
    public.creator_roles, public.creator_styles to cameo_tags_test;
set local role cameo_tags_test;

do $$
begin
    if exists (select 1 from public.creative_roles) or exists (select 1 from public.creative_styles)
       or exists (select 1 from public.creator_roles) or exists (select 1 from public.creator_styles)
    then
        raise exception 'RLS exposed creator tags or catalogs';
    end if;
    begin
        insert into public.creator_roles values ('00000000-0000-0000-0000-000000000002', 'photographer');
        raise exception 'RLS allowed a browser role assignment';
    exception when insufficient_privilege then null;
    end;
    begin
        insert into public.creator_styles values ('00000000-0000-0000-0000-000000000002', 'minimal');
        raise exception 'RLS allowed a browser style assignment';
    exception when insufficient_privilege then null;
    end;
end;
$$;

reset role;
delete from public.creators where username = 'tag_demo';
do $$
begin
    if exists (select 1 from public.creator_roles) or exists (select 1 from public.creator_styles) then
        raise exception 'Deleting a creator left orphaned tags';
    end if;
end;
$$;

rollback;
