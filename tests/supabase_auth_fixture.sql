-- Disposable PostgreSQL CI only: emulate the Supabase-owned auth objects.
-- This tests RLS policies, not token verification or the real Supabase service.
create schema auth;
create table auth.users (id uuid primary key);
create role authenticated nologin;
create role anon nologin;
create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth, public to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon;
