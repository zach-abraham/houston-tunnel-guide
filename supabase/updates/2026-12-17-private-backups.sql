-- Update 2 (12/17/2026): backups. Run after 2026-12-17-closures-admin-owners.sql: SQL Editor → paste → Run.
-- All or nothing: any error undoes the whole update.
--
-- Supabase's free plan keeps no backups, so a bad query or a lost project would lose every report, closure
-- and check. An admin can now download a copy (People and activity → Backup), and the project owner can put
-- it back from the SQL Editor (supabase/README.md).
--   * Downloading needs the admin role and a fresh authenticator code, like every other admin power, and is
--     written to the audit log.
--   * The file has no email addresses and nothing about anyone's authenticator app. Each person is listed
--     with a fingerprint (hash) of their email, just enough to match them up if they sign in again in a new project.
--   * Restoring only adds what's missing. It never overwrites a row, and never gives anyone a role: an old
--     file must not undo a removed moderator. It lists the access that was there, to give back by hand.

begin;

create function private.email_mark(email text)
returns text
language sql immutable set search_path = ''
as $$
  select encode(sha256(convert_to(lower(trim(email)), 'UTF8')), 'hex');
$$;

create function private.backup_data()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'app', 'tunnel-guide', 'format', 1, 'made', now(),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'mark', private.email_mark(u.email), 'display_name', p.display_name, 'role', p.role, 'created_at', p.created_at) order by p.created_at, p.id)
                        from public.profiles p join auth.users u on u.id = p.id), '[]'),
    'place_owners', coalesce((select jsonb_agg(to_jsonb(t) order by t.user_id, t.place_id) from public.place_owners t), '[]'),
    'reports', coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.reports t), '[]'),
    'place_updates', coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.place_updates t), '[]'),
    'closures', coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.closures t), '[]'),
    'place_checks', coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.place_checks t), '[]'),
    'place_live', coalesce((select jsonb_agg(to_jsonb(t) order by t.place_id) from public.place_live t), '[]'),
    'audit_log', coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.audit_log t), '[]'));
$$;

-- What the app calls.
create function public.export_backup()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_verified_admin() then
    raise exception 'Only admins who just used their second sign-in step can download a backup.' using errcode = '42501';
  end if;
  insert into public.audit_log (actor, action, target) values (auth.uid(), 'backup.export', 'backup:' || to_char(now() at time zone 'utc', 'YYYY-MM-DD'));
  return private.backup_data();
end;
$$;

-- ---------------------------------------------------------------- restoring
-- Rows keep their old numbers. If a newer row already took one, the old row gets a new number, remembered
-- here so that restoring again finds it instead of adding it twice.
create table private.restored (
  tbl text not null,
  was bigint not null,
  now bigint not null,
  primary key (tbl, was, now)
);
alter table private.restored enable row level security;

-- People who signed in again in a new project: the id in the backup, and the one they got here.
create table private.restored_people (
  was uuid not null,
  now uuid not null,
  primary key (was, now)
);
alter table private.restored_people enable row level security;

-- Did this person from a backup delete their account here, under their old id or a new one?
create function private.was_deleted(person uuid)
returns boolean
language sql stable set search_path = ''
as $$
  select exists (
    select 1 from public.audit_log a
    where a.action = 'account.delete' and a.target in (select 'profiles:' || person::text union all select 'profiles:' || r.now::text from private.restored_people r where r.was = person)
  );
$$;

-- Where a row from a backup is now (null = missing). Same number isn't enough: in a new project it can be
-- someone else's row, so something that never changes has to match too.
create function private.live_id(tbl text, item jsonb)
returns bigint
language plpgsql stable set search_path = ''
as $$
declare
  here bigint;
  same text := case tbl
    when 'place_checks' then 'x.place_id = b.place_id and (x.author is null or x.author is not distinct from b.author)' -- checking again changes the dates
    when 'audit_log' then 'x.at = b.at and x.action = b.action'
    else 'x.created_at = b.created_at' end;
begin
  execute format('select x.id from public.%1$I x, jsonb_populate_record(null::public.%1$I, $1) b
                  where %2$s and (x.id = b.id or x.id in (select r.now from private.restored r where r.tbl = %1$L and r.was = b.id)) limit 1', tbl, same)
    into here using item;
  return here;
end;
$$;

-- One table's rows. "who" maps each person's old id to the one they have now; "people" are the columns that
-- hold one, and a row whose "owner" isn't here is left for later.
create function private.restore_rows(tbl text, items jsonb, who jsonb, people text[], owner text default null)
returns table (what text, in_backup bigint, added bigint, note text)
language plpgsql set search_path = ''
as $$
declare
  seq regclass := pg_get_serial_sequence('public.' || tbl, 'id');
  old jsonb;
  item jsonb;
  col text;
  here bigint;
  taken boolean;
  n int;
  waiting int := 0;
  renumbered int := 0;
  undone int := 0;
begin
  what := tbl;
  in_backup := jsonb_array_length(items);
  added := 0;
  -- New rows continue after every number in the backup, including rows that can't come back yet.
  execute format('select setval($1, greatest(nextval($1), (select max(x.id) from public.%I x), (select max((b ->> ''id'')::bigint) from jsonb_array_elements($2) b)))', tbl) using seq, items;

  for old in select b from jsonb_array_elements(items) b order by (b ->> 'id')::bigint loop
    item := old;
    foreach col in array people loop
      -- The log has no link to profiles, so it can keep the id of someone who isn't here.
      item := item || jsonb_build_object(col, coalesce(who -> (old ->> col), case when tbl = 'audit_log' then old -> col end));
    end loop;

    here := private.live_id(tbl, item);
    if here is not null then
      -- Already here. It may have come back before the person did: fill in their name now.
      foreach col in array people loop
        if item ->> col is not null then
          begin
            execute format('update public.%1$I x set %2$I = $1 where x.id = $2 and (x.%2$I is null or x.%2$I = $3) and x.%2$I is distinct from $1', tbl, col)
              using (item ->> col)::uuid, here, (old ->> col)::uuid;
          exception when unique_violation then null; -- they've checked the same listing again since: theirs stays
          end;
        end if;
      end loop;
      continue;
    end if;

    if owner is not null and item ->> owner is null then
      waiting := waiting + 1;
      continue;
    end if;
    -- A check that its own moderator took back since isn't missing.
    if tbl = 'place_checks' and exists (select 1 from public.audit_log a where a.action = 'place.undo' and a.target = 'places:' || (old ->> 'place_id')
        and a.actor::text in (old ->> 'author', item ->> 'author') and a.at > (old ->> 'at')::timestamptz) then
      undone := undone + 1;
      continue;
    end if;
    here := (item ->> 'id')::bigint;
    execute format('select exists (select 1 from public.%I x where x.id = $1)', tbl) into taken using here;
    if taken then
      here := nextval(seq);
      item := item || jsonb_build_object('id', here);
    end if;
    execute format('insert into public.%1$I overriding system value select b.* from jsonb_populate_record(null::public.%1$I, $1) b on conflict do nothing', tbl) using item;
    get diagnostics n = row_count;
    added := added + n;
    if taken and n = 1 then
      insert into private.restored values (tbl, (old ->> 'id')::bigint, here);
      renumbered := renumbered + 1;
    end if;
  end loop;

  note := concat_ws('; ', case when waiting > 0 then waiting || ' left out: whoever wrote them deleted their account or hasn''t signed in here yet (if so, run this again once they have)' end,
    case when renumbered > 0 then renumbered || ' got a new number, since a newer row had theirs' end,
    case when undone > 0 then undone || ' left out: taken back since' end);
  return next;
end;
$$;

-- Put a backup back, from the SQL Editor only (supabase/README.md). Safe to run twice, and again when more
-- people have signed back in. Returns what it found and what it added.
create function private.restore_backup(backup jsonb)
returns table (what text, in_backup bigint, added bigint, note text)
language plpgsql set search_path = ''
as $$
declare
  who jsonb;
  t text;
  n bigint;
begin
  if backup ->> 'app' is distinct from 'tunnel-guide' or backup ->> 'format' is distinct from '1' then
    raise exception 'That isn''t a Tunnel Guide backup this version can read.';
  end if;

  -- Who is who now: the same account, or a new one with the same email address. Not anyone who deleted their
  -- account in this project, even if they've signed up again since.
  select coalesce(jsonb_object_agg(b.id, coalesce(same.id, again.id)) filter (where coalesce(same.id, again.id) is not null), '{}') into who
  from jsonb_to_recordset(backup -> 'people') as b (id uuid, mark text)
  left join public.profiles same on same.id = b.id
  left join lateral (select p.id from auth.users u join public.profiles p on p.id = u.id where private.email_mark(u.email) = b.mark limit 1) again on true
  where not private.was_deleted(b.id);
  insert into private.restored_people select p.key::uuid, p.value::uuid from jsonb_each_text(who) p where p.key <> p.value on conflict do nothing;

  update public.profiles p set display_name = b.display_name
  from jsonb_to_recordset(backup -> 'people') as b (id uuid, display_name text)
  where p.id = (who ->> b.id::text)::uuid and p.display_name is null and b.display_name is not null;

  -- The triggers would apply today's limits to old rows, stamp them with today's date and log them again.
  foreach t in array array['reports', 'place_updates', 'closures', 'place_checks'] loop
    execute format('alter table public.%I disable trigger user', t);
  end loop;

  return query select * from private.restore_rows('reports', backup -> 'reports', who, '{author,reviewed_by}', 'author');
  return query select * from private.restore_rows('place_updates', backup -> 'place_updates', who, '{author,reviewed_by}', 'author');
  return query select * from private.restore_rows('closures',
    coalesce((select jsonb_agg(c - 'report_id') from jsonb_array_elements(backup -> 'closures') c), '[]'), who, '{created_by,lifted_by}');
  return query select * from private.restore_rows('place_checks', backup -> 'place_checks', who, '{author}');
  return query select * from private.restore_rows('audit_log', backup -> 'audit_log', who, '{actor}');

  -- Link each closure to its report, wherever that is now.
  update public.closures x set report_id = private.live_id('reports', r)
  from jsonb_array_elements(backup -> 'closures') c join jsonb_array_elements(backup -> 'reports') r on r -> 'id' = c -> 'report_id'
  where x.id = private.live_id('closures', c) and x.report_id is null and private.live_id('reports', r) is not null;

  foreach t in array array['reports', 'place_updates', 'closures', 'place_checks'] loop
    execute format('alter table public.%I enable trigger user', t);
  end loop;

  -- What everyone sees. Checks: the newest one that's here, the same way the trigger does it. Hours: whichever
  -- were accepted last, of what's live now, what was just put back, and the backup's own copy. That copy counts
  -- while the business that sent them isn't back yet, but not if the request is here and was turned down since.
  insert into public.place_live as l (place_id, hours, hours_on, checked, gone)
    select b.place_id, h.hours, h.hours_on, c.seen, coalesce(c.gone, false)
    from jsonb_populate_recordset(null::public.place_live, backup -> 'place_live') b
    left join lateral (
      select o.hours, o.hours_on from (
        select 1 as rank, x.hours, x.hours_on from public.place_live x where x.place_id = b.place_id
        union all (select 2, u.hours, (u.reviewed_at at time zone 'America/Chicago')::date from public.place_updates u
          where u.place_id = b.place_id and u.status = 'accepted' and u.hours is not null order by u.created_at desc, u.id desc limit 1)
        union all select 3, b.hours, b.hours_on where not exists (select 1 from jsonb_array_elements(backup -> 'place_updates') s
          where s ->> 'place_id' = b.place_id and s ->> 'status' = 'accepted' and private.live_id('place_updates', s) is not null)
      ) o where o.hours is not null order by o.hours_on desc nulls last, o.rank limit 1) h on true
    left join lateral (select x.seen, x.gone from public.place_checks x where x.place_id = b.place_id order by x.seen desc, x.at desc, x.id desc limit 1) c on true
    on conflict (place_id) do update set hours = excluded.hours, hours_on = excluded.hours_on, checked = excluded.checked, gone = excluded.gone
      where (l.hours, l.hours_on, l.checked, l.gone) is distinct from (excluded.hours, excluded.hours_on, excluded.checked, excluded.gone);
  get diagnostics n = row_count;
  return query select 'place_live'::text, jsonb_array_length(backup -> 'place_live')::bigint, n, ''::text;

  insert into public.audit_log (actor, action, target) values (auth.uid(), 'backup.restore', 'backup:' || left(backup ->> 'made', 10));

  -- Roles and listings are access, so a person decides: these had some when the backup was made and don't now.
  return query
    select 'give back by hand'::text, null::bigint, null::bigint,
      concat_ws(' · ', coalesce((select u.email::text from auth.users u where u.id = p.id), 'not signed in here: ' || b.id::text),
        case when b.role <> 'user' and b.role is distinct from p.role::text then 'role: ' || b.role end, 'listings: ' || o.missing)
    from jsonb_to_recordset(backup -> 'people') as b (id uuid, role text)
    left join public.profiles p on p.id = (who ->> b.id::text)::uuid
    left join lateral (
      select string_agg(x.place_id, ', ' order by x.place_id) as missing
      from jsonb_to_recordset(backup -> 'place_owners') as x (user_id uuid, place_id text)
      where x.user_id = b.id and not exists (select 1 from public.place_owners h where h.user_id = p.id and h.place_id = x.place_id)
    ) o on true
    where ((b.role <> 'user' and b.role is distinct from p.role::text) or o.missing is not null)
      and not private.was_deleted(b.id);
end;
$$;

-- "The latest one it sent wins" went by number. A restored row can have a higher number than a newer one, so
-- go by when it was sent. Otherwise the same as before.
create or replace function public.publish_place_update()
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
  from public.place_updates u where u.place_id = new.place_id and u.status = 'accepted' and u.hours is not null order by u.created_at desc, u.id desc limit 1;
  insert into public.place_live as l (place_id, hours, hours_on) values (new.place_id, latest.hours, latest.day)
  on conflict (place_id) do update set hours = excluded.hours, hours_on = excluded.hours_on;
  insert into public.audit_log (actor, action, target, details) values (auth.uid(), 'place.hours', 'places:' || new.place_id, jsonb_build_object('hours', latest.hours));
  return null;
end;
$$;

revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.export_backup() from public, anon;
grant execute on function public.export_backup() to authenticated;

commit;
