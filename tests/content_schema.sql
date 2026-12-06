-- Run only against a disposable PostgreSQL database, after applying migrations.
begin;

insert into public.creators (id, username, profile_url)
values ('00000000-0000-0000-0000-000000000001', 'demo', 'https://www.instagram.com/demo/');

insert into public.posts (id, creator_id, url)
values ('DEMO_1', '00000000-0000-0000-0000-000000000001',
        'https://www.instagram.com/reel/DEMO_1/');

do $$
begin
    if not exists (
        select 1 from public.posts p join public.creators c on p.creator_id = c.id
        where p.id = 'DEMO_1' and c.username = 'demo'
          and p.caption = '' and p.imported_at is not null
          and c.bio is null and c.website is null and c.category is null
          and p.hashtags = '{}' and p.mentions = '{}'
          and p.tagged_users = '{}' and p.coauthors = '{}'
          and p.published_at is null and p.duration_seconds is null and p.transcript is null
    ) then
        raise exception 'Creator/post relationship or defaults failed';
    end if;

    begin
        insert into public.creators (username, profile_url) values ('DEMO', 'duplicate');
        raise exception 'Case-insensitive creator uniqueness failed';
    exception when unique_violation then null;
    end;

    begin
        insert into public.creators (username, profile_url) values ('', 'invalid');
        raise exception 'Empty creator username accepted';
    exception when check_violation then null;
    end;

    begin
        insert into public.posts (id, creator_id, url)
        select id, creator_id, 'different-url' from public.posts;
        raise exception 'Duplicate post ID accepted';
    exception when unique_violation then null;
    end;

    begin
        insert into public.posts (id, creator_id, url)
        select 'DEMO_2', creator_id, url from public.posts;
        raise exception 'Duplicate post URL accepted';
    exception when unique_violation then null;
    end;

    begin
        insert into public.posts (id, creator_id, url)
        values ('ORPHAN', gen_random_uuid(), 'orphan-url');
        raise exception 'Post without a creator accepted';
    exception when foreign_key_violation then null;
    end;
end;
$$;

update public.creators
set bio = 'Fashion designer', website = 'https://example.com', category = 'Designer'
where username = 'demo';

update public.posts
set hashtags = array['fashiondesign'], mentions = array['demo_model'],
    tagged_users = array['model'], coauthors = array['photographer'],
    published_at = '2026-12-01T12:00:00Z', duration_seconds = 12.5,
    transcript = 'I make sculptural clothing.'
where id = 'DEMO_1';

do $$
begin
    if not exists (
        select 1 from public.posts p join public.creators c on p.creator_id = c.id
        where p.id = 'DEMO_1'
          and c.bio = 'Fashion designer' and c.website = 'https://example.com'
          and c.category = 'Designer'
          and p.hashtags = array['fashiondesign'] and p.mentions = array['demo_model']
          and p.tagged_users = array['model'] and p.coauthors = array['photographer']
          and p.published_at = '2026-12-01T12:00:00Z'::timestamptz
          and p.duration_seconds = 12.5 and p.transcript = 'I make sculptural clothing.'
    ) then
        raise exception 'Enriched metadata did not round-trip';
    end if;
    begin
        update public.posts set duration_seconds = -1 where id = 'DEMO_1';
        raise exception 'Negative video duration accepted';
    exception when check_violation then null;
    end;
end;
$$;

-- Grant table permissions to verify RLS, not missing grants, blocks browser access.
create role cameo_schema_test nologin;
grant usage on schema public to cameo_schema_test;
grant select, insert on public.creators, public.posts to cameo_schema_test;
set local role cameo_schema_test;

do $$
begin
    if exists (select 1 from public.creators) or exists (select 1 from public.posts) then
        raise exception 'RLS exposed imported content to an unprivileged role';
    end if;
    begin
        insert into public.creators (username, profile_url) values ('browser', 'blocked');
        raise exception 'RLS allowed a browser creator insert';
    exception when insufficient_privilege then null;
    end;
    begin
        insert into public.posts (id, creator_id, url)
        values ('BLOCKED', '00000000-0000-0000-0000-000000000001', 'blocked');
        raise exception 'RLS allowed a browser post insert';
    exception when insufficient_privilege then null;
    end;
end;
$$;

reset role;
rollback;
