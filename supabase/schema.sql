-- Tunnel Guide: accounts, shared reports and moderation (ROADMAP #10).
-- Run once in a new Supabase project: SQL Editor → paste → Run. Then run tests.sql to check the rules.
--
-- The design in one paragraph: people sign in with an emailed code (Supabase Auth). Each gets a row
-- in public.profiles with one role: user, business, moderator or admin. The app talks to the database
-- with the public "anon" key plus the person's own token, so the app can't be trusted to enforce
-- anything: every rule below is enforced by Postgres itself.
--   * Least privilege: all default grants are revoked, then each table gives back only the exact
--     operations (and columns) a signed-in person needs. Signed-out visitors get nothing.
--   * Row-level security decides which rows: your own reports, or all of them if you moderate.
--   * Nobody can edit their own role. Role changes go through one admin-only function.
--   * Reviews and role changes are written to an append-only audit log that only admins can read.

-- ---------------------------------------------------------------- types
create type public.app_role as enum ('user', 'business', 'moderator', 'admin');
create type public.review_status as enum ('new', 'accepted', 'rejected', 'fixed');

-- ---------------------------------------------------------------- profiles: one row per person
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 60),
  role public.app_role not null default 'user',
  created_at timestamptz not null default now()
);

-- Does the signed-in person have one of these roles? SECURITY DEFINER so policies can ask without
-- tripping over the row-level security on profiles itself. search_path is emptied so nobody can
-- shadow a table or function with their own.
create function public.has_role(variadic roles public.app_role[])
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = any (roles));
$$;

-- Every new sign-up gets a profile with the lowest role.
create function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end;
$$;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- audit log (append-only)
create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid,
  action text not null,
  target text not null,
  details jsonb not null default '{}'
);

-- ---------------------------------------------------------------- reports from the app
create table public.reports (
  id bigint generated always as identity primary key,
  author uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('A business closed or moved', 'Wrong hours', 'A door or passage is blocked or locked',
    'The directions were wrong here', 'Something new to add', 'Other')),
  details text not null default '' check (char_length(details) <= 2000),
  context text not null default '' check (char_length(context) <= 500),
  lat double precision check (lat between 29.70 and 29.80),   -- downtown Houston only
  lng double precision check (lng between -95.42 and -95.32),
  status public.review_status not null default 'new',
  moderator_note text check (char_length(moderator_note) <= 500),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index reports_queue on public.reports (status, created_at);
create index reports_author on public.reports (author);

-- ---------------------------------------------------------------- business owners and their updates
-- An admin links a 'business' account to the listings it runs (place_id = id in data/places.json).
create table public.place_owners (
  user_id uuid not null references public.profiles (id) on delete cascade,
  place_id text not null check (char_length(place_id) <= 80),
  primary key (user_id, place_id)
);
-- Hours or details an owner wants changed on their own listing. A moderator reviews them.
create table public.place_updates (
  id bigint generated always as identity primary key,
  place_id text not null check (char_length(place_id) <= 80),
  author uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  hours jsonb,
  note text not null default '' check (char_length(note) <= 1000),
  status public.review_status not null default 'new',
  moderator_note text check (char_length(moderator_note) <= 500),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index place_updates_queue on public.place_updates (status, created_at);

-- When a moderator changes a status: stamp who and when, and log it. The stamps come from the
-- database, not the app, so they can't be forged.
create function public.stamp_review()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
    insert into public.audit_log (actor, action, target, details)
    values (auth.uid(), 'review.' || new.status::text, tg_table_name::text || ':' || new.id::text,
            jsonb_build_object('from', old.status, 'to', new.status));
  end if;
  return new;
end;
$$;
create trigger reports_stamp before update on public.reports for each row execute function public.stamp_review();
create trigger place_updates_stamp before update on public.place_updates for each row execute function public.stamp_review();

-- At most 20 reports and 20 listing updates per person in any 24 hours, so one account can't bury the
-- moderators. The lock makes simultaneous requests wait their turn instead of all slipping under the limit.
create function public.limit_per_day()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  recent int;
begin
  perform pg_advisory_xact_lock(hashtextextended(tg_table_name::text || new.author::text, 0));
  execute format('select count(*) from public.%I where author = $1 and created_at > now() - interval ''24 hours''', tg_table_name)
    into recent using new.author;
  if recent >= 20 then
    -- The API turns a PT429 error into HTTP 429 (too many requests), which the app explains.
    raise exception 'Daily limit reached. Please try again tomorrow.' using errcode = 'PT429';
  end if;
  return new;
end;
$$;
create trigger reports_limit before insert on public.reports for each row execute function public.limit_per_day();
create trigger place_updates_limit before insert on public.place_updates for each row execute function public.limit_per_day();

-- ---------------------------------------------------------------- deleting your own account
-- Removes the sign-in (and the email address with it). The profile, reports and listing updates go too,
-- through "on delete cascade". It takes no argument, so it can only ever delete the caller.
create function public.delete_my_account()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if public.has_role('admin') then
    raise exception 'Admins can''t delete themselves. Ask another admin to change your role first.' using errcode = '42501';
  end if;
  insert into public.audit_log (actor, action, target) values (auth.uid(), 'account.delete', 'profiles:' || auth.uid()::text);
  delete from auth.users where id = auth.uid();
end;
$$;

-- ---------------------------------------------------------------- changing roles (admins only)
create function public.set_user_role(target uuid, new_role public.app_role)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  old_role public.app_role;
begin
  if not public.has_role('admin') then
    raise exception 'Only admins can change roles.' using errcode = '42501';
  end if;
  if target = auth.uid() then
    raise exception 'Admins can''t change their own role (so there is always one left).' using errcode = '42501';
  end if;
  select p.role into old_role from public.profiles p where p.id = target for update;
  if not found then
    raise exception 'No such person.' using errcode = 'P0002';
  end if;
  update public.profiles p set role = new_role where p.id = target;
  insert into public.audit_log (actor, action, target, details)
  values (auth.uid(), 'role.change', 'profiles:' || target::text, jsonb_build_object('from', old_role, 'to', new_role));
end;
$$;

-- ---------------------------------------------------------------- privileges: start from nothing
-- Supabase grants everything on new public tables to anon and authenticated by default. Take it all
-- back, then give signed-in people only what each feature needs. Column lists matter: a moderator can
-- set a status and a note but can't rewrite what someone reported, and nobody can touch "role".
revoke all on public.profiles, public.audit_log, public.reports, public.place_owners, public.place_updates from anon, authenticated;

grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

grant select on public.audit_log to authenticated;

grant select, delete on public.reports to authenticated;
grant insert (kind, details, context, lat, lng) on public.reports to authenticated;
grant update (status, moderator_note) on public.reports to authenticated;

grant select, insert, delete on public.place_owners to authenticated;

grant select on public.place_updates to authenticated;
grant insert (place_id, hours, note) on public.place_updates to authenticated;
grant update (status, moderator_note) on public.place_updates to authenticated;

revoke all on function public.has_role(public.app_role[]) from public, anon;
revoke all on function public.set_user_role(uuid, public.app_role) from public, anon;
revoke all on function public.delete_my_account() from public, anon;
revoke all on function public.limit_per_day() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.stamp_review() from public, anon, authenticated;
grant execute on function public.has_role(public.app_role[]) to authenticated;
grant execute on function public.set_user_role(uuid, public.app_role) to authenticated;
grant execute on function public.delete_my_account() to authenticated;

-- ---------------------------------------------------------------- row-level security
alter table public.profiles enable row level security;
alter table public.audit_log enable row level security;
alter table public.reports enable row level security;
alter table public.place_owners enable row level security;
alter table public.place_updates enable row level security;

-- profiles: see yourself; moderators and admins see everyone
create policy "read own profile, or all as staff" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select public.has_role('moderator', 'admin')));
create policy "edit own display name" on public.profiles
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- audit log: admins read; there is no insert, update or delete policy for anyone
create policy "admins read the audit log" on public.audit_log
  for select to authenticated
  using ((select public.has_role('admin')));

-- reports: write your own, read your own; staff read all and review; admins delete
create policy "file a report as yourself" on public.reports
  for insert to authenticated
  with check (author = (select auth.uid()) and status = 'new' and reviewed_by is null);
create policy "read own reports, or all as staff" on public.reports
  for select to authenticated
  using (author = (select auth.uid()) or (select public.has_role('moderator', 'admin')));
create policy "staff review reports" on public.reports
  for update to authenticated
  using ((select public.has_role('moderator', 'admin')))
  with check ((select public.has_role('moderator', 'admin')));
create policy "admins delete reports" on public.reports
  for delete to authenticated
  using ((select public.has_role('admin')));

-- place owners: see your own links; admins manage them
create policy "read own listings, or all as staff" on public.place_owners
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.has_role('moderator', 'admin')));
create policy "admins link owners" on public.place_owners
  for insert to authenticated
  with check ((select public.has_role('admin')));
create policy "admins unlink owners" on public.place_owners
  for delete to authenticated
  using ((select public.has_role('admin')));

-- place updates: only a business account, and only for a listing it owns
create policy "owners update their own listing" on public.place_updates
  for insert to authenticated
  with check (
    author = (select auth.uid()) and status = 'new' and reviewed_by is null
    and (select public.has_role('business'))
    and exists (select 1 from public.place_owners o where o.user_id = (select auth.uid()) and o.place_id = place_updates.place_id)
  );
create policy "read own updates, or all as staff" on public.place_updates
  for select to authenticated
  using (author = (select auth.uid()) or (select public.has_role('moderator', 'admin')));
create policy "staff review updates" on public.place_updates
  for update to authenticated
  using ((select public.has_role('moderator', 'admin')))
  with check ((select public.has_role('moderator', 'admin')));
