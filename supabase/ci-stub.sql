-- Stand-in for the parts of Supabase that schema.sql and tests.sql rely on, so the access rules can be
-- checked on a plain Postgres (GitHub Actions does this on every push).
-- NEVER run this in a real Supabase project: it already has all of this.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema auth;
create table auth.users (id uuid primary key, email text);
-- The signed-in person's id, from the request's token (same logic as Supabase's own function).
create function auth.uid() returns uuid language sql stable as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid;
$$;
grant usage on schema auth, public to anon, authenticated, service_role;

-- Supabase opens up everything new in "public" by default. schema.sql has to take that back, so the
-- stand-in must be just as generous or the tests would prove nothing.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
