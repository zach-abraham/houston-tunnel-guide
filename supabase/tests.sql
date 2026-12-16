-- Checks the access rules in schema.sql by acting as each kind of person.
-- Run in the Supabase SQL Editor after schema.sql. Everything happens in one transaction that is
-- rolled back at the end, so no test people or reports are left behind.
-- Success: the last result says "all access checks passed". Any failure stops with "FAIL - ...".

begin;

-- ---------------------------------------------------------------- helpers (temporary)
create function pg_temp.act_as(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- The statement must raise an error (permission denied, or a row-level security violation).
create function pg_temp.must_fail(stmt text, label text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when insufficient_privilege or check_violation or sqlstate 'PT429' then
    raise notice 'ok - % (%)', label, sqlerrm;
    return;
  end;
  raise exception 'FAIL - % was allowed', label;
end $$;
-- The statement must run and touch exactly n rows.
create function pg_temp.must_touch(stmt text, n int, label text) returns void language plpgsql as $$
declare got int;
begin
  execute stmt;
  get diagnostics got = row_count;
  if got <> n then raise exception 'FAIL - %: % rows, expected %', label, got, n; end if;
  raise notice 'ok - %', label;
end $$;

-- ---------------------------------------------------------------- people
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000001', 'user@example.test'),
  ('00000000-0000-4000-8000-000000000002', 'moderator@example.test'),
  ('00000000-0000-4000-8000-000000000003', 'admin@example.test'),
  ('00000000-0000-4000-8000-000000000004', 'owner@example.test');
select pg_temp.must_touch($$select 1 from public.profiles where id::text like '00000000-0000-4000-8000-00000000000_' and role = 'user'$$, 4, 'each sign-up gets a profile with the lowest role');
update public.profiles set role = 'moderator' where id = '00000000-0000-4000-8000-000000000002';
update public.profiles set role = 'admin' where id = '00000000-0000-4000-8000-000000000003';

-- ---------------------------------------------------------------- a regular user
select pg_temp.act_as('00000000-0000-4000-8000-000000000001');
select pg_temp.must_touch($$insert into public.reports (kind, details) values ('Wrong hours', 'test report')$$, 1, 'user files a report');
select pg_temp.must_fail($$insert into public.reports (kind, status) values ('Other', 'accepted')$$, 'user files a pre-approved report');
select pg_temp.must_fail($$insert into public.reports (kind, author) values ('Other', '00000000-0000-4000-8000-000000000002')$$, 'user files a report as someone else');
select pg_temp.must_touch($$select 1 from public.reports where details = 'test report'$$, 1, 'user sees their own report');
select pg_temp.must_touch($$update public.reports set status = 'accepted'$$, 0, 'user approves their own report (no rows)');
select pg_temp.must_touch($$delete from public.reports$$, 0, 'user deletes reports (no rows)');
select pg_temp.must_touch($$select 1 from public.profiles$$, 1, 'user sees only their own profile');
select pg_temp.must_touch($$update public.profiles set display_name = 'Test' where id = '00000000-0000-4000-8000-000000000001'$$, 1, 'user sets their display name');
select pg_temp.must_fail($$update public.profiles set role = 'admin' where id = '00000000-0000-4000-8000-000000000001'$$, 'user makes themselves admin');
select pg_temp.must_fail($$select public.set_user_role('00000000-0000-4000-8000-000000000001', 'admin')$$, 'user calls the role function');
select pg_temp.must_touch($$select 1 from public.audit_log$$, 0, 'user reads the audit log (no rows)');
select pg_temp.must_fail($$insert into public.audit_log (action, target) values ('x', 'y')$$, 'user writes to the audit log');
select pg_temp.must_touch($$insert into public.reports (kind) select 'Other' from generate_series(1, 19)$$, 19, 'user files 20 reports in a day');
select pg_temp.must_fail($$insert into public.reports (kind) values ('Other')$$, 'user files a 21st report');
reset role;

-- ---------------------------------------------------------------- a moderator
select pg_temp.act_as('00000000-0000-4000-8000-000000000002');
select pg_temp.must_touch($$select 1 from public.reports where details = 'test report'$$, 1, 'moderator sees the queue');
select pg_temp.must_touch($$update public.reports set status = 'fixed', moderator_note = 'thanks' where details = 'test report'$$, 1, 'moderator marks it fixed');
select pg_temp.must_touch($$select 1 from public.reports where details = 'test report' and reviewed_by = '00000000-0000-4000-8000-000000000002' and reviewed_at is not null$$, 1, 'the database stamps who reviewed it and when');
select pg_temp.must_fail($$update public.reports set details = 'rewritten'$$, 'moderator rewrites a report');
select pg_temp.must_fail($$select public.set_user_role('00000000-0000-4000-8000-000000000001', 'moderator')$$, 'moderator promotes someone');
select pg_temp.must_touch($$select 1 from public.audit_log$$, 0, 'moderator reads the audit log (no rows)');
reset role;

-- ---------------------------------------------------------------- an admin
select pg_temp.act_as('00000000-0000-4000-8000-000000000003');
select pg_temp.must_touch($$select 1 from public.audit_log where action = 'review.fixed' and actor = '00000000-0000-4000-8000-000000000002'$$, 1, 'admin sees the review in the audit log');
select public.set_user_role('00000000-0000-4000-8000-000000000004', 'business');
select pg_temp.must_touch($$select 1 from public.audit_log where action = 'role.change' and target = 'profiles:00000000-0000-4000-8000-000000000004'$$, 1, 'a role change is logged');
select pg_temp.must_fail($$select public.set_user_role('00000000-0000-4000-8000-000000000003', 'user')$$, 'admin demotes themselves');
select pg_temp.must_fail($$update public.audit_log set action = 'nothing happened'$$, 'admin edits the audit log');
select pg_temp.must_fail($$delete from public.audit_log$$, 'admin deletes the audit log');
select pg_temp.must_fail($$select public.delete_my_account()$$, 'the admin deletes their own account');
select pg_temp.must_touch($$insert into public.place_owners (user_id, place_id) values ('00000000-0000-4000-8000-000000000004', 'cfa-one-allen-center')$$, 1, 'admin links an owner to a listing');
reset role;

-- ---------------------------------------------------------------- a business owner
select pg_temp.act_as('00000000-0000-4000-8000-000000000004');
select pg_temp.must_touch($$insert into public.place_updates (place_id, note) values ('cfa-one-allen-center', 'new hours')$$, 1, 'owner updates their own listing');
select pg_temp.must_fail($$insert into public.place_updates (place_id, note) values ('dir-a1', 'closed!')$$, 'owner updates someone else''s listing');
select pg_temp.must_touch($$select 1 from public.reports$$, 0, 'owner sees other people''s reports (no rows)');
select pg_temp.must_fail($$insert into public.place_owners (user_id, place_id) values ('00000000-0000-4000-8000-000000000004', 'dir-a1')$$, 'owner claims another listing');
reset role;

-- ---------------------------------------------------------------- deleting your account
select pg_temp.act_as('00000000-0000-4000-8000-000000000001');
select pg_temp.must_touch($$select public.delete_my_account()$$, 1, 'user deletes their account');
reset role;
select pg_temp.must_touch($$
  select 1 from auth.users where id = '00000000-0000-4000-8000-000000000001'
  union all select 1 from public.profiles where id = '00000000-0000-4000-8000-000000000001'
  union all select 1 from public.reports where author = '00000000-0000-4000-8000-000000000001'$$, 0, 'their email, profile and reports are gone');
select pg_temp.must_touch($$select 1 from public.profiles where id::text like '00000000-0000-4000-8000-00000000000_'$$, 3, 'and nobody else is');

-- ---------------------------------------------------------------- signed out
select set_config('request.jwt.claims', '', true), set_config('role', 'anon', true);
select pg_temp.must_fail($$select 1 from public.reports$$, 'signed-out visitor reads reports');
select pg_temp.must_fail($$insert into public.reports (kind) values ('Other')$$, 'signed-out visitor files a report');
select pg_temp.must_fail($$select 1 from public.profiles$$, 'signed-out visitor reads profiles');
select pg_temp.must_fail($$select public.set_user_role('00000000-0000-4000-8000-000000000002', 'admin')$$, 'signed-out visitor changes a role');
select pg_temp.must_fail($$select public.delete_my_account()$$, 'signed-out visitor deletes an account');
reset role;

select 'all access checks passed' as result;
rollback;
