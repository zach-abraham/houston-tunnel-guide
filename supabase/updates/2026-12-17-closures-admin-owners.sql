-- Update 1 (12/17/2026): live closures, live listing details, and a second sign-in step for admins.
-- Run after schema.sql: SQL Editor → paste → Run. All or nothing: any error undoes the whole update.
--
--   * closures: a moderator accepts a "door or passage is blocked" report and marks the closed stretch.
--     Every phone routes around it until it expires or someone reopens it.
--   * place_live: small corrections on top of data/places.json: hours a business sent in (once a
--     moderator accepts them), "seen in person on 12/17", and "this place is gone".
--   * Both are readable without signing in, so they hold nothing personal: no names, no reporter's
--     words, no "who". Who did it goes to the audit log, which only admins can read.
--   * Admin powers (roles, email addresses, owner links, audit log) need a code from the person's own
--     authenticator app in the last 12 hours. A stolen inbox or an old session isn't enough.

begin;

-- ---------------------------------------------------------------- the second sign-in step
-- Supabase Auth writes into the signed token how the person signed in: "aal" is aal2 once they've used a
-- second factor, and "amr" says which and when. Nothing the app sends can change either.
--
-- That alone isn't enough: Supabase lets any signed-in session that ever used a second factor add another
-- authenticator app, however long ago that was. A stolen old session could add its own and look fresh.
-- So each person's first authenticator app is remembered here, and only that one counts. Changing it
-- takes the project owner (supabase/README.md). This schema isn't reachable through the API.
create schema private;
revoke all on schema private from public, anon, authenticated;
create table private.trusted_factors (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  factor_id uuid not null,
  since timestamptz not null default now()
);
alter table private.trusted_factors enable row level security;

-- Did this session use a second factor in the last 12 hours, and which one? Null if not.
-- auth.sessions holds the factor the session last used.
create function private.fresh_factor()
returns uuid
language sql stable security definer set search_path = ''
as $$
  select s.factor_id
  from auth.sessions s join auth.mfa_factors f on f.id = s.factor_id and f.user_id = s.user_id and f.status = 'verified'
  where s.id = (auth.jwt() ->> 'session_id')::uuid and s.user_id = auth.uid() and auth.jwt() ->> 'aal' = 'aal2' and exists (
    select 1
    from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end) as used
    where used ->> 'method' = 'totp'
      and to_timestamp((used ->> 'timestamp')::double precision) > now() - interval '12 hours'
  );
$$;

create function public.second_step_fresh()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from private.trusted_factors t where t.user_id = auth.uid() and t.factor_id = private.fresh_factor());
$$;

-- The app calls this right after a code is accepted. The first time, it remembers the authenticator app.
-- Later it only answers whether the one just used is the remembered one.
create function public.trust_second_step()
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  used uuid := private.fresh_factor();
begin
  if used is null then
    return false;
  end if;
  insert into private.trusted_factors (user_id, factor_id) values (auth.uid(), used) on conflict (user_id) do nothing;
  if found then
    insert into public.audit_log (actor, action, target) values (auth.uid(), 'step.on', 'profiles:' || auth.uid()::text);
  end if;
  return public.second_step_fresh();
end;
$$;

-- Has this person finished setting up two-step sign-in (and not removed it since)?
create function private.has_second_step(person uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from private.trusted_factors t join auth.mfa_factors f on f.id = t.factor_id and f.user_id = t.user_id
    where t.user_id = person and f.status = 'verified'
  );
$$;

create function public.is_verified_admin()
returns boolean
language sql stable set search_path = ''
as $$
  select public.has_role('admin') and public.second_step_fresh();
$$;

-- Existing admin-only rules now ask for it too.
drop policy "admins read the audit log" on public.audit_log;
create policy "admins read the audit log" on public.audit_log
  for select to authenticated using ((select public.is_verified_admin()));

drop policy "admins delete reports" on public.reports;
create policy "admins delete reports" on public.reports
  for delete to authenticated using ((select public.is_verified_admin()));

drop policy "admins link owners" on public.place_owners;
create policy "admins link owners" on public.place_owners
  for insert to authenticated with check ((select public.is_verified_admin()));

drop policy "admins unlink owners" on public.place_owners;
create policy "admins unlink owners" on public.place_owners
  for delete to authenticated using ((select public.is_verified_admin()));

-- Linking and unlinking an owner decides who can speak for a business, so it goes in the log.
create function public.log_owner_link()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  link public.place_owners := case when tg_op = 'INSERT' then new else old end;
begin
  insert into public.audit_log (actor, action, target, details)
  values (auth.uid(), case when tg_op = 'INSERT' then 'owner.link' else 'owner.unlink' end, 'profiles:' || link.user_id::text,
          jsonb_build_object('place', link.place_id));
  return null;
end;
$$;
create trigger place_owners_log after insert or delete on public.place_owners for each row execute function public.log_owner_link();

create or replace function public.set_user_role(target uuid, new_role public.app_role)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  old_role public.app_role;
begin
  if not public.is_verified_admin() then
    raise exception 'Only admins who just used their second sign-in step can change roles.' using errcode = '42501';
  end if;
  if target = auth.uid() then
    raise exception 'Admins can''t change their own role (so there is always one left).' using errcode = '42501';
  end if;
  select p.role into old_role from public.profiles p where p.id = target for update;
  if not found then
    raise exception 'No such person.' using errcode = 'P0002';
  end if;
  -- The first authenticator app is set up with the email code alone. Making someone admin before they've
  -- done that would let whoever reads their email set up their own.
  if new_role = 'admin' and not private.has_second_step(target) then
    raise exception 'They need to turn on two-step sign-in first.' using errcode = 'PT409'; -- HTTP 409
  end if;
  update public.profiles p set role = new_role where p.id = target;
  insert into public.audit_log (actor, action, target, details)
  values (auth.uid(), 'role.change', 'profiles:' || target::text, jsonb_build_object('from', old_role, 'to', new_role));
end;
$$;

-- The people list for the admin screen. Email addresses live in Supabase's own auth schema, which the
-- API can't reach, so this is the only way to see them. People who asked for a code but never used it
-- are left out, so junk sign-ups can't push real ones off the list.
create function public.list_people(search text default '')
returns table (id uuid, email text, display_name text, role public.app_role, joined timestamptz, last_seen timestamptz, two_step boolean, places text[])
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_verified_admin() then
    raise exception 'Only admins who just used their second sign-in step can list people.' using errcode = '42501';
  end if;
  return query
    select p.id, u.email::text, p.display_name, p.role, p.created_at, u.last_sign_in_at, private.has_second_step(p.id),
      coalesce((select array_agg(o.place_id order by o.place_id) from public.place_owners o where o.user_id = p.id), '{}')
    from public.profiles p join auth.users u on u.id = p.id
    where (u.email_confirmed_at is not null or p.role <> 'user')
      and position(lower(trim(list_people.search)) in lower(u.email || ' ' || coalesce(p.display_name, ''))) > 0
    order by p.role desc, u.email
    limit 200;
end;
$$;

-- ---------------------------------------------------------------- live closures
-- Which hallway a "blocked" report is about: pairs of tunnel points (from, to, from, to, ...).
create function public.valid_links(links bigint[])
returns boolean
language sql immutable set search_path = ''
as $$
  select array_ndims(links) = 1 and cardinality(links) between 2 and 120 and cardinality(links) % 2 = 0 and array_position(links, null) is null;
$$;
alter table public.reports add column links bigint[] check (links is null or public.valid_links(links));
grant insert (links) on public.reports to authenticated;

create table public.closures (
  id bigint generated always as identity primary key,
  report_id bigint references public.reports (id) on delete set null,
  links bigint[] not null check (public.valid_links(links)),
  note text not null default '' check (char_length(note) <= 200),  -- written by the moderator, shown to everyone
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  -- Every closure runs out, so a forgotten one can't send people the long way forever.
  expires_at timestamptz not null check (expires_at > created_at and expires_at <= created_at + interval '31 days'),
  lifted boolean not null default false,
  lifted_by uuid references public.profiles (id) on delete set null,
  lifted_at timestamptz
);
create index closures_active on public.closures (expires_at) where not lifted;

create function public.log_closure()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.audit_log (actor, action, target, details)
    values (auth.uid(), 'closure.add', 'closures:' || new.id::text, jsonb_build_object('note', new.note, 'until', new.expires_at, 'report', new.report_id));
  elsif new.lifted and not old.lifted then
    new.lifted_by := auth.uid();
    new.lifted_at := now();
    insert into public.audit_log (actor, action, target) values (auth.uid(), 'closure.lift', 'closures:' || new.id::text);
  elsif old.lifted and not new.lifted then
    raise exception 'A reopened passage needs a new closure.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger closures_log_add after insert on public.closures for each row execute function public.log_closure();
create trigger closures_log_lift before update on public.closures for each row execute function public.log_closure();

-- Accept a report and close its passage in one step, so there's never an accepted report with nothing
-- behind it. Runs with the caller's own rights: the table rules below still decide.
create function public.close_passage(report bigint, links bigint[], note text, days int)
returns bigint
language plpgsql set search_path = ''
as $$
declare
  new_id bigint;
begin
  update public.reports r set status = 'accepted' where r.id = report and r.status = 'new';
  if not found then
    raise exception 'Already reviewed, or not yours to review.' using errcode = 'PT409'; -- HTTP 409
  end if;
  insert into public.closures (report_id, links, note, expires_at)
  values (report, close_passage.links, coalesce(close_passage.note, ''), now() + make_interval(days => days))
  returning id into new_id;
  return new_id;
end;
$$;

-- ---------------------------------------------------------------- live listing details
-- Same shape as "hours" in data/places.json: {"days":[1,2,3,4,5],"open":"07:00","close":"15:00"}.
-- Checked here because every phone reads it.
create function public.valid_hours(h jsonb)
returns boolean
language sql immutable set search_path = ''
as $$
  select case
    when h is null or jsonb_typeof(h) <> 'object' then false
    when jsonb_typeof(h -> 'days') is distinct from 'array' or jsonb_typeof(h -> 'open') is distinct from 'string' or jsonb_typeof(h -> 'close') is distinct from 'string' then false
    else (select count(*) from jsonb_object_keys(h)) = 3
      and jsonb_array_length(h -> 'days') between 1 and 7
      and (h -> 'days') <@ '[0,1,2,3,4,5,6]'::jsonb
      and (h ->> 'open') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      and (h ->> 'close') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      and (h ->> 'open') collate "C" < (h ->> 'close') collate "C"
  end;
$$;
alter table public.place_updates add constraint place_updates_hours_ok check (hours is null or public.valid_hours(hours));

-- What everyone sees. Nobody writes here directly: the triggers below fill it in from the two tables
-- that record who said what (place_checks and place_updates).
create table public.place_live (
  place_id text primary key check (place_id ~ '^[a-z0-9-]{1,80}$'),
  hours jsonb check (hours is null or public.valid_hours(hours)),
  hours_on date,                        -- when the business's hours were accepted
  checked date,                         -- last seen in person
  gone boolean not null default false
);

-- "Still here" and "Gone" from survey mode: each moderator's latest check of each listing. The one with
-- the newest date wins, so a phone that was offline for a week can't overwrite a newer check, and
-- taking yours back brings the previous one back.
create table public.place_checks (
  id bigint generated always as identity primary key,
  place_id text not null check (place_id ~ '^[a-z0-9-]{1,80}$'),
  author uuid default auth.uid() references public.profiles (id) on delete set null,
  gone boolean not null,
  seen date not null check (seen > '2026-01-01'),
  at timestamptz not null default now(),
  unique (place_id, author)
);

create function public.stamp_check()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.seen > current_date + 1 then -- a day of slack for time zones
    raise exception 'That date is in the future.' using errcode = '23514';
  end if;
  new.at := now();
  return new;
end;
$$;
create trigger place_checks_stamp before insert or update of gone, seen on public.place_checks for each row execute function public.stamp_check();

create function public.publish_check()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  place text := case when tg_op = 'DELETE' then old.place_id else new.place_id end;
  latest record;
begin
  select c.gone, c.seen into latest from public.place_checks c where c.place_id = place order by c.seen desc, c.at desc, c.id desc limit 1;
  insert into public.place_live as l (place_id, gone, checked) values (place, coalesce(latest.gone, false), latest.seen)
  on conflict (place_id) do update set gone = excluded.gone, checked = excluded.checked;
  insert into public.audit_log (actor, action, target, details)
  values (auth.uid(), case when tg_op = 'DELETE' then 'place.undo' when new.gone then 'place.gone' else 'place.seen' end,
          'places:' || place, case when tg_op = 'DELETE' then '{}'::jsonb else jsonb_build_object('seen', new.seen) end);
  return null;
end;
$$;
create trigger place_checks_publish after insert or delete or update of gone, seen on public.place_checks for each row execute function public.publish_check();

-- One tap in the app. "seen" empty takes your own check back. An older check never replaces your newer one.
-- Runs with the caller's own rights: the table rules below decide.
create function public.mark_place(place text, is_gone boolean, seen date)
returns void
language plpgsql set search_path = ''
as $$
begin
  if mark_place.seen is null then
    delete from public.place_checks c where c.place_id = place and c.author = auth.uid();
  else
    insert into public.place_checks as c (place_id, gone, seen) values (place, is_gone, mark_place.seen)
    on conflict (place_id, author) do update set gone = excluded.gone, seen = excluded.seen where excluded.seen >= c.seen;
  end if;
end;
$$;

-- Accepting a business's new hours publishes them. The latest one it sent wins, whatever order they're
-- reviewed in.
create function public.publish_place_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  latest record;
begin
  if new.hours is null or new.status is not distinct from old.status or 'accepted' not in (new.status, old.status) then
    return null;
  end if;
  select u.hours, (u.reviewed_at at time zone 'America/Chicago')::date as day into latest
  from public.place_updates u where u.place_id = new.place_id and u.status = 'accepted' and u.hours is not null order by u.id desc limit 1;
  insert into public.place_live as l (place_id, hours, hours_on) values (new.place_id, latest.hours, latest.day)
  on conflict (place_id) do update set hours = excluded.hours, hours_on = excluded.hours_on;
  insert into public.audit_log (actor, action, target, details) values (auth.uid(), 'place.hours', 'places:' || new.place_id, jsonb_build_object('hours', latest.hours));
  return null;
end;
$$;
create trigger place_updates_publish after update on public.place_updates for each row execute function public.publish_place_update();

-- ---------------------------------------------------------------- privileges: start from nothing again
revoke all on public.closures, public.place_live, public.place_checks from anon, authenticated;
-- Public: the columns a phone needs, and not who did it or which report it came from.
grant select (id, links, note, created_at, expires_at) on public.closures to anon, authenticated;
grant select on public.place_live to anon, authenticated;
-- Staff (the policies below decide who that is)
grant insert (report_id, links, note, expires_at) on public.closures to authenticated;
grant update (lifted) on public.closures to authenticated;
grant select, delete on public.place_checks to authenticated;
grant insert (place_id, gone, seen), update (gone, seen) on public.place_checks to authenticated;

revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.second_step_fresh(), public.trust_second_step(), public.is_verified_admin(), public.list_people(text),
  public.close_passage(bigint, bigint[], text, int), public.mark_place(text, boolean, date),
  public.valid_links(bigint[]), public.valid_hours(jsonb) from public, anon;
revoke all on function public.log_owner_link(), public.log_closure(), public.stamp_check(), public.publish_check(), public.publish_place_update()
  from public, anon, authenticated;
grant execute on function public.second_step_fresh(), public.trust_second_step(), public.is_verified_admin(), public.list_people(text),
  public.close_passage(bigint, bigint[], text, int), public.mark_place(text, boolean, date),
  public.valid_links(bigint[]), public.valid_hours(jsonb) to authenticated;

-- ---------------------------------------------------------------- row-level security
alter table public.closures enable row level security;
alter table public.place_live enable row level security;
alter table public.place_checks enable row level security;

create policy "anyone reads active closures" on public.closures
  for select to anon, authenticated using (not lifted and expires_at > now());
create policy "staff read all closures" on public.closures
  for select to authenticated using ((select public.has_role('moderator', 'admin')));
create policy "staff add closures" on public.closures
  for insert to authenticated
  with check (created_by = (select auth.uid()) and not lifted and (select public.has_role('moderator', 'admin')));
create policy "staff reopen passages" on public.closures
  for update to authenticated
  using ((select public.has_role('moderator', 'admin')))
  with check ((select public.has_role('moderator', 'admin')));

create policy "anyone reads live listing details" on public.place_live
  for select to anon, authenticated using (true);

create policy "staff read listing checks" on public.place_checks
  for select to authenticated using ((select public.has_role('moderator', 'admin')));
create policy "staff check listings as themselves" on public.place_checks
  for insert to authenticated
  with check (author = (select auth.uid()) and (select public.has_role('moderator', 'admin')));
create policy "staff change their own checks" on public.place_checks
  for update to authenticated
  using (author = (select auth.uid()) and (select public.has_role('moderator', 'admin')))
  with check (author = (select auth.uid()) and (select public.has_role('moderator', 'admin')));
create policy "staff take back their own checks" on public.place_checks
  for delete to authenticated
  using (author = (select auth.uid()) and (select public.has_role('moderator', 'admin')));

commit;
