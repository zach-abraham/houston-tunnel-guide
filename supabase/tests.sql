-- Checks the access rules in schema.sql by acting as each kind of person.
-- Run in the Supabase SQL Editor after schema.sql and everything in updates/. Everything happens in one transaction that is
-- rolled back at the end, so no test people or reports are left behind. Listing ids start with zz-test,
-- which no real listing uses, so it also passes on a database with real data. (Number counters aren't rolled
-- back, so the next real report's number skips ahead a little.)
-- Success: the last result says "all access checks passed". Any failure stops with "FAIL - ...".

begin;

-- ---------------------------------------------------------------- helpers (temporary)
-- code_age: how long ago this person typed a code from their authenticator app (null = email code only).
-- Each test person has one session, with the same id as theirs.
create function pg_temp.act_as(uid uuid, code_age interval default null) returns void language plpgsql as $$
declare
  how jsonb := '[{"method":"otp","timestamp":1}]';
begin
  if code_age is not null then
    how := how || jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now() - code_age)::bigint);
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'session_id', uid,
    'aal', case when code_age is null then 'aal1' else 'aal2' end, 'amr', how)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- The statement must raise an error (permission denied, or a row-level security violation).
create function pg_temp.must_fail(stmt text, label text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when insufficient_privilege or check_violation or sqlstate 'PT429' or sqlstate 'PT409' then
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
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-4000-8000-000000000001', 'user@example.test', now()),
  ('00000000-0000-4000-8000-000000000002', 'moderator@example.test', now()),
  ('00000000-0000-4000-8000-000000000003', 'admin@example.test', now()),
  ('00000000-0000-4000-8000-000000000004', 'owner@example.test', now());
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000ff', 'never-confirmed@example.test');
-- authenticator apps (…a2 and …a3 belong to the moderator and the admin) and the sessions that used them
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at) values
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-000000000002', 'test', 'totp', 'verified', now(), now()),
  ('00000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-000000000003', 'test', 'totp', 'verified', now(), now()),
  ('00000000-0000-4000-8000-0000000000a4', '00000000-0000-4000-8000-000000000004', 'test', 'totp', 'unverified', now(), now()),
  ('00000000-0000-4000-8000-0000000000e3', '00000000-0000-4000-8000-000000000003', 'added later', 'totp', 'verified', now(), now());
insert into auth.sessions (id, user_id, factor_id) values
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a2'),
  ('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000a3');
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
select pg_temp.must_fail($$insert into public.closures (links, expires_at) values ('{1,2}', now() + interval '1 day')$$, 'user closes a passage');
select pg_temp.must_fail($$select public.close_passage((select min(id) from public.reports), '{1,2}', '', 1)$$, 'user accepts their own report and closes a passage');
select pg_temp.must_fail($$select public.mark_place('zz-test-1', true, current_date)$$, 'user marks a business gone');
select pg_temp.must_fail($$select * from public.list_people()$$, 'user lists people and their emails');
select pg_temp.must_fail($$select public.export_backup()$$, 'user downloads a backup');
reset role;

-- ---------------------------------------------------------------- what a blocked report carries
select pg_temp.act_as('00000000-0000-4000-8000-000000000004');
select pg_temp.must_touch($$insert into public.reports (kind, details, links) values ('A door or passage is blocked or locked', 'locked door', '{11,12,12,13}')$$, 1, 'a blocked report says which hallway');
select pg_temp.must_fail($$insert into public.reports (kind, links) values ('Other', '{11,12,13}')$$, 'a report with half a link');
reset role;

-- ---------------------------------------------------------------- a moderator
select pg_temp.act_as('00000000-0000-4000-8000-000000000002');
select pg_temp.must_touch($$select 1 from public.reports where details = 'test report'$$, 1, 'moderator sees the queue');
select pg_temp.must_touch($$update public.reports set status = 'fixed', moderator_note = 'thanks' where details = 'test report'$$, 1, 'moderator marks it fixed');
select pg_temp.must_touch($$select 1 from public.reports where details = 'test report' and reviewed_by = '00000000-0000-4000-8000-000000000002' and reviewed_at is not null$$, 1, 'the database stamps who reviewed it and when');
select pg_temp.must_fail($$update public.reports set details = 'rewritten'$$, 'moderator rewrites a report');
select pg_temp.must_fail($$select public.set_user_role('00000000-0000-4000-8000-000000000001', 'moderator')$$, 'moderator promotes someone');
select pg_temp.must_touch($$select 1 from public.audit_log$$, 0, 'moderator reads the audit log (no rows)');
select pg_temp.must_fail($$select * from public.list_people()$$, 'moderator lists people and their emails');
select pg_temp.must_fail($$select public.close_passage((select id from public.reports where details = 'locked door'), '{11,12}', '', 60)$$, 'moderator closes a passage for 60 days');
select pg_temp.must_touch($$select 1 from public.reports where details = 'locked door' and status = 'new'$$, 1, 'and the report stays in the queue when that fails');
select pg_temp.must_touch($$select public.close_passage((select id from public.reports where details = 'locked door'), '{11,12}', 'Door locked for repairs', 7)$$, 1, 'moderator accepts a blocked report and closes the passage');
select pg_temp.must_touch($$select 1 from public.reports where details = 'locked door' and status = 'accepted'$$, 1, 'which marks the report accepted');
select pg_temp.must_fail($$select public.close_passage((select id from public.reports where details = 'locked door'), '{11,12}', '', 7)$$, 'closing the same report twice');
select pg_temp.must_fail($$insert into public.closures (links, expires_at, created_by) values ('{1,2}', now() + interval '1 day', '00000000-0000-4000-8000-000000000003')$$, 'moderator closes a passage in someone else''s name');
select pg_temp.must_fail($$insert into public.closures (links, expires_at) values ('{1,2,3}', now() + interval '1 day')$$, 'a closure with half a link');
select pg_temp.must_touch($$insert into public.closures (links, note, expires_at) values ('{21,22}', 'second', now() + interval '1 day')$$, 1, 'moderator closes another passage');
select pg_temp.must_fail($$update public.closures set note = 'rewritten'$$, 'moderator rewrites a closure');
select pg_temp.must_touch($$update public.closures set lifted = true where note = 'second'$$, 1, 'moderator reopens it');
select pg_temp.must_fail($$update public.closures set lifted = false where note = 'second'$$, 'closing it again without a new closure');
select pg_temp.must_fail($$delete from public.closures$$, 'moderator deletes closures');
select pg_temp.must_touch($$select public.mark_place('zz-test-1', false, current_date)$$, 1, 'moderator confirms a business is still here');
select pg_temp.must_touch($$select public.mark_place('zz-test-2', true, current_date)$$, 1, 'moderator marks a business gone');
select pg_temp.must_fail($$select public.mark_place('zz-test-3', false, current_date + 30)$$, 'a check dated next month');
select pg_temp.must_fail($$select public.mark_place('<b>x</b>', false, current_date)$$, 'a made-up listing id');
select pg_temp.must_fail($$insert into public.place_checks (place_id, gone, seen, author) values ('zz-test-3', true, current_date, '00000000-0000-4000-8000-000000000003')$$, 'moderator checks a listing in someone else''s name');
select pg_temp.must_fail($$update public.place_live set gone = true$$, 'moderator writes the public list directly');
select pg_temp.must_fail($$insert into public.place_live (place_id, hours) values ('zz-test-3', '{"days":[1],"open":"07:00","close":"15:00"}')$$, 'moderator publishes hours no business sent');
reset role;

-- ---------------------------------------------------------------- two people checking the same listing
select pg_temp.act_as('00000000-0000-4000-8000-000000000003');
select pg_temp.must_touch($$select public.mark_place('zz-test-1', true, current_date - 100)$$, 1, 'an old check arrives late from someone else''s phone');
select pg_temp.must_touch($$select 1 from public.place_live where place_id = 'zz-test-1' and not gone and checked = current_date$$, 1, 'and doesn''t replace the newer one');
select pg_temp.must_touch($$select public.mark_place('zz-test-1', true, current_date)$$, 1, 'a newer check the same day');
select pg_temp.must_touch($$select 1 from public.place_live where place_id = 'zz-test-1' and gone$$, 1, 'does');
select pg_temp.must_touch($$select public.mark_place('zz-test-1', false, current_date - 50)$$, 1, 'your own older check arrives late');
select pg_temp.must_touch($$select 1 from public.place_live where place_id = 'zz-test-1' and gone$$, 1, 'and changes nothing');
select pg_temp.must_touch($$delete from public.place_checks where author = '00000000-0000-4000-8000-000000000002'$$, 0, 'taking back someone else''s check (no rows)');
select pg_temp.must_touch($$select public.mark_place('zz-test-1', false, null)$$, 1, 'taking yours back');
select pg_temp.must_touch($$select 1 from public.place_live where place_id = 'zz-test-1' and not gone and checked = current_date$$, 1, 'brings the other person''s check back');
reset role;

-- ---------------------------------------------------------------- an admin who only used the email code
select pg_temp.act_as('00000000-0000-4000-8000-000000000003');
select pg_temp.must_touch($$select 1 from public.reports where details = 'test report'$$, 1, 'admin can still review reports');
select pg_temp.must_touch($$select 1 where public.trust_second_step()$$, 0, 'an email code can''t register an authenticator app (no rows)');
select pg_temp.must_touch($$select 1 from public.audit_log$$, 0, 'admin without the second step reads the audit log (no rows)');
select pg_temp.must_touch($$delete from public.reports$$, 0, 'admin without the second step deletes reports (no rows)');
select pg_temp.must_fail($$select * from public.list_people()$$, 'admin without the second step lists people');
select pg_temp.must_fail($$select public.set_user_role('00000000-0000-4000-8000-000000000004', 'business')$$, 'admin without the second step changes a role');
select pg_temp.must_fail($$insert into public.place_owners (user_id, place_id) values ('00000000-0000-4000-8000-000000000004', 'zz-test-1')$$, 'admin without the second step links an owner');
reset role;

-- ---------------------------------------------------------------- an admin setting up the second step
select pg_temp.act_as('00000000-0000-4000-8000-000000000003', interval '1 hour');
select pg_temp.must_fail($$select * from public.list_people()$$, 'admin whose authenticator app isn''t registered yet lists people');
select pg_temp.must_touch($$select 1 where public.trust_second_step()$$, 1, 'the first authenticator app is remembered');
select pg_temp.must_touch($$select 1 from public.audit_log where action = 'step.on' and actor = '00000000-0000-4000-8000-000000000003'$$, 1, 'and that''s logged');
select pg_temp.must_fail($$select 1 from private.trusted_factors$$, 'admin reads the list of authenticator apps');
reset role;
select pg_temp.act_as('00000000-0000-4000-8000-000000000003', interval '13 hours');
select pg_temp.must_fail($$select * from public.list_people()$$, 'admin whose code is 13 hours old lists people');
reset role;
-- a stolen old session can add its own authenticator app in Supabase, and then looks fresh
update auth.sessions set factor_id = '00000000-0000-4000-8000-0000000000e3' where id = '00000000-0000-4000-8000-000000000003';
select pg_temp.act_as('00000000-0000-4000-8000-000000000003', interval '1 minute');
select pg_temp.must_touch($$select 1 where public.trust_second_step()$$, 0, 'a second authenticator app isn''t accepted (no rows)');
select pg_temp.must_fail($$select * from public.list_people()$$, 'and doesn''t open the admin screen');
select pg_temp.must_fail($$select public.set_user_role('00000000-0000-4000-8000-000000000004', 'business')$$, 'or change roles');
reset role;
update auth.sessions set factor_id = '00000000-0000-4000-8000-0000000000a3' where id = '00000000-0000-4000-8000-000000000003';
-- a token from a session that has since been signed out
update auth.sessions set id = '00000000-0000-4000-8000-0000000000ee' where id = '00000000-0000-4000-8000-000000000003';
select pg_temp.act_as('00000000-0000-4000-8000-000000000003', interval '1 minute');
select pg_temp.must_fail($$select * from public.list_people()$$, 'a signed-out session lists people');
reset role;
update auth.sessions set id = '00000000-0000-4000-8000-000000000003' where id = '00000000-0000-4000-8000-0000000000ee';

-- ---------------------------------------------------------------- an admin with a fresh code
select pg_temp.act_as('00000000-0000-4000-8000-000000000003', interval '1 hour');
select pg_temp.must_touch($$select 1 from public.list_people('@EXAMPLE.test') where id::text like '00000000-0000-4000-8000-00000000000_'$$, 4, 'admin lists people');
select pg_temp.must_touch($$select 1 from public.list_people('moderator@example.test')$$, 1, 'or finds one by email');
select pg_temp.must_touch($$select 1 from public.list_people('never-confirmed')$$, 0, 'without the ones who never used their code');
select pg_temp.must_touch($$select 1 from public.list_people('%')$$, 0, 'and wildcards are just letters');
select pg_temp.must_touch($$select 1 from public.audit_log where action = 'closure.add' and actor = '00000000-0000-4000-8000-000000000002'$$, 2, 'closures are logged');
select pg_temp.must_touch($$select 1 from public.audit_log where action = 'closure.lift' and actor = '00000000-0000-4000-8000-000000000002'$$, 1, 'so is reopening one');
select pg_temp.must_touch($$select 1 from public.audit_log where actor = '00000000-0000-4000-8000-000000000002' and (action, target) in (('place.seen', 'places:zz-test-1'), ('place.gone', 'places:zz-test-2'))$$, 2, 'and listing checks');
select pg_temp.must_fail($$select public.set_user_role('00000000-0000-4000-8000-000000000002', 'admin')$$, 'making someone admin before their authenticator app is registered');
reset role;
-- a moderator can set theirs up, and it doesn't make them an admin
select pg_temp.act_as('00000000-0000-4000-8000-000000000002', interval '1 minute');
select pg_temp.must_touch($$select 1 where public.trust_second_step()$$, 1, 'a moderator registers an authenticator app');
select pg_temp.must_fail($$select public.set_user_role('00000000-0000-4000-8000-000000000001', 'moderator')$$, 'moderator with a fresh code promotes someone');
select pg_temp.must_fail($$select * from public.list_people()$$, 'moderator with a fresh code lists people');
reset role;
select pg_temp.act_as('00000000-0000-4000-8000-000000000003', interval '1 hour');
select pg_temp.must_touch($$select 1 from public.list_people('moderator@example.test') where role = 'moderator' and two_step$$, 1, 'the list shows who has a second step');
select pg_temp.must_touch($$select 1 from public.list_people('owner@example.test') where not two_step$$, 1, 'and a half-finished one doesn''t count');
select pg_temp.must_fail($$select public.set_user_role('00000000-0000-4000-8000-000000000004', 'admin')$$, 'making someone admin before they have a second step');
select pg_temp.must_touch($$select 1 from public.audit_log where action = 'closure.add' and actor = '00000000-0000-4000-8000-000000000002'$$, 2, 'closures are logged');
select pg_temp.must_touch($$select 1 from public.audit_log where action = 'closure.lift' and actor = '00000000-0000-4000-8000-000000000002'$$, 1, 'so is reopening one');
select pg_temp.must_touch($$select 1 from public.audit_log where (action, target) in (('place.seen', 'places:zz-test-1'), ('place.gone', 'places:zz-test-2'))$$, 2, 'and listing checks');
select pg_temp.must_touch($$select 1 from public.audit_log where action = 'review.fixed' and actor = '00000000-0000-4000-8000-000000000002'$$, 1, 'admin sees the review in the audit log');
select public.set_user_role('00000000-0000-4000-8000-000000000004', 'business');
select pg_temp.must_touch($$select 1 from public.audit_log where action = 'role.change' and target = 'profiles:00000000-0000-4000-8000-000000000004'$$, 1, 'a role change is logged');
select pg_temp.must_fail($$select public.set_user_role('00000000-0000-4000-8000-000000000003', 'user')$$, 'admin demotes themselves');
select pg_temp.must_fail($$update public.audit_log set action = 'nothing happened'$$, 'admin edits the audit log');
select pg_temp.must_fail($$delete from public.audit_log$$, 'admin deletes the audit log');
select pg_temp.must_fail($$select public.delete_my_account()$$, 'the admin deletes their own account');
select pg_temp.must_touch($$insert into public.place_owners (user_id, place_id) values ('00000000-0000-4000-8000-000000000004', 'zz-test-own')$$, 1, 'admin links an owner to a listing');
select pg_temp.must_touch($$select 1 from public.audit_log where action = 'owner.link' and details ->> 'place' = 'zz-test-own'$$, 1, 'which is logged');
select pg_temp.must_touch($$select 1 from public.list_people() where places = '{zz-test-own}'$$, 1, 'and shows in the people list');
select public.set_user_role('00000000-0000-4000-8000-000000000002', 'admin');
select pg_temp.must_touch($$select 1 from public.profiles where id = '00000000-0000-4000-8000-000000000002' and role = 'admin'$$, 1, 'someone with a second step can become admin');
select public.set_user_role('00000000-0000-4000-8000-000000000002', 'moderator');
reset role;

-- ---------------------------------------------------------------- a business owner
select pg_temp.act_as('00000000-0000-4000-8000-000000000004');
select pg_temp.must_touch($$insert into public.place_updates (place_id, note) values ('zz-test-own', 'new hours')$$, 1, 'owner updates their own listing');
select pg_temp.must_fail($$insert into public.place_updates (place_id, note) values ('zz-test-1', 'closed!')$$, 'owner updates someone else''s listing');
select pg_temp.must_fail($$insert into public.place_updates (place_id, hours) values ('zz-test-own', '{"days":[1],"open":"7am","close":"15:00"}')$$, 'owner sends hours that aren''t times');
select pg_temp.must_fail($$insert into public.place_updates (place_id, hours) values ('zz-test-own', '{"days":[9],"open":"07:00","close":"15:00"}')$$, 'owner sends a tenth day');
select pg_temp.must_fail($$insert into public.place_updates (place_id, hours) values ('zz-test-own', '{"days":[1],"open":"07:00","close":"15:00","x":"<script>"}')$$, 'owner sends extra fields');
select pg_temp.must_touch($$insert into public.place_updates (place_id, hours) values ('zz-test-own', '{"days":[1],"open":"07:00","close":"12:00"}')$$, 1, 'owner sends hours');
select pg_temp.must_touch($$insert into public.place_updates (place_id, hours) values ('zz-test-own', '{"days":[1,2,3],"open":"07:00","close":"15:00"}')$$, 1, 'then corrects them');
select pg_temp.must_touch($$select 1 from public.place_live where place_id = 'zz-test-own'$$, 0, 'which aren''t live yet');
select pg_temp.must_touch($$update public.place_updates set status = 'accepted'$$, 0, 'owner accepts their own update (no rows)');
select pg_temp.must_touch($$select 1 from public.reports where author <> auth.uid()$$, 0, 'owner sees other people''s reports (no rows)');
select pg_temp.must_fail($$insert into public.place_owners (user_id, place_id) values ('00000000-0000-4000-8000-000000000004', 'zz-test-1')$$, 'owner claims another listing');
reset role;
select pg_temp.act_as('00000000-0000-4000-8000-000000000002');
select pg_temp.must_touch($$update public.place_updates set status = 'accepted' where hours ->> 'close' = '15:00' and place_id = 'zz-test-own'$$, 1, 'moderator accepts the hours');
select pg_temp.must_touch($$update public.place_updates set status = 'accepted' where hours ->> 'close' = '12:00' and place_id = 'zz-test-own'$$, 1, 'then gets to an older request from the same business');
reset role;

-- ---------------------------------------------------------------- backups
select pg_temp.act_as('00000000-0000-4000-8000-000000000003');
select pg_temp.must_fail($$select public.export_backup()$$, 'admin without the second step downloads a backup');
reset role;
select pg_temp.act_as('00000000-0000-4000-8000-000000000002', interval '1 minute');
select pg_temp.must_fail($$select public.export_backup()$$, 'moderator with a fresh code downloads a backup');
reset role;
select pg_temp.act_as('00000000-0000-4000-8000-000000000003', interval '1 hour');
select pg_temp.must_fail($$select private.backup_data()$$, 'admin skips the log by calling the inner function');
select pg_temp.must_fail($$select * from private.restore_backup('{}')$$, 'admin restores a backup through the app');
select pg_temp.must_touch($$select 1 where (public.export_backup() -> 'reports') @> '[{"details": "test report"}]'$$, 1, 'admin downloads a backup, reports and all');
select pg_temp.must_touch($$select 1 from public.audit_log where action = 'backup.export' and actor = '00000000-0000-4000-8000-000000000003'$$, 1, 'and that''s logged');
reset role;
create temp table kept as select private.backup_data() as b;
select pg_temp.must_touch($$select 1 from kept where jsonb_array_length(b -> 'people') = (select count(*) from public.profiles) and jsonb_array_length(b -> 'audit_log') = (select count(*) from public.audit_log)$$, 1, 'the backup holds everyone and the whole log');
select pg_temp.must_touch($$select 1 from kept, auth.users u where u.email like '%@example.test' and position(u.email in b::text) > 0$$, 0, 'but no email addresses');
select pg_temp.must_touch($$select 1 from kept, auth.mfa_factors f where position(f.id::text in b::text) > 0$$, 0, 'and nothing about authenticator apps');
select pg_temp.must_touch($$select 1 from kept, lateral private.restore_backup(b) r where r.added > 0$$, 0, 'restoring when nothing is missing adds nothing');
delete from public.closures where links = '{11,12}';
delete from public.reports where author::text like '00000000-0000-4000-8000-00000000000_';
delete from public.place_checks where place_id like 'zz-test-%';
delete from public.place_updates where place_id = 'zz-test-own';
delete from public.place_live where place_id like 'zz-test-%';
delete from public.place_owners where place_id = 'zz-test-own';
delete from public.audit_log where action = 'role.change' and target = 'profiles:00000000-0000-4000-8000-000000000004';
update public.profiles set role = 'user' where id = '00000000-0000-4000-8000-000000000002'; -- a moderator who was let go since
select pg_temp.must_touch($$select 1 from kept, lateral private.restore_backup(b) r where r.what = 'give back by hand' and r.note in ('moderator@example.test · role: moderator', 'owner@example.test · listings: zz-test-own')$$, 2, 'restoring lists the access that''s gone, by today''s email address');
select pg_temp.must_touch($$select 1 from kept where (b -> 'reports') = (private.backup_data() -> 'reports') and (b -> 'closures') = (private.backup_data() -> 'closures') and (b -> 'place_checks') = (private.backup_data() -> 'place_checks')
  and (b -> 'place_updates') = (private.backup_data() -> 'place_updates') and (b -> 'place_live') = (private.backup_data() -> 'place_live')$$, 1, 'every deleted row is back exactly as it was: dates, reviewers and all');
select pg_temp.must_touch($$select 1 from kept, jsonb_array_elements(b -> 'audit_log') x where not exists (select 1 from public.audit_log a where to_jsonb(a) = x)$$, 0, 'and so is the log');
select pg_temp.must_touch($$select 1 from public.audit_log a, kept where a.id > (select max((x ->> 'id')::bigint) from jsonb_array_elements(b -> 'audit_log') x) and a.action in ('place.seen', 'place.gone', 'closure.add', 'place.hours')$$, 0, 'without logging old checks and closures again as if they were new');
select pg_temp.must_touch($$select 1 from public.profiles where id = '00000000-0000-4000-8000-000000000002' and role = 'user'$$, 1, 'a removed moderator stays removed');
select pg_temp.must_touch($$select 1 from public.place_owners where place_id = 'zz-test-own'$$, 0, 'and nobody gets a listing back (no rows)');
select pg_temp.must_touch($$select 1 from pg_catalog.pg_trigger t where t.tgrelid in ('public.reports'::regclass, 'public.closures'::regclass, 'public.place_checks'::regclass, 'public.place_updates'::regclass) and t.tgenabled = 'D'$$, 0, 'the triggers are back on (none off)');
update public.profiles set role = 'moderator' where id = '00000000-0000-4000-8000-000000000002';
insert into public.place_owners (user_id, place_id) values ('00000000-0000-4000-8000-000000000004', 'zz-test-own');
select pg_temp.act_as('00000000-0000-4000-8000-000000000004');
select pg_temp.must_touch($$insert into public.place_updates (place_id, note) values ('zz-test-own', 'after the restore')$$, 1, 'and new rows still get a free number');
reset role;
-- a new project: the same person signs in again and gets a new id
delete from auth.users where id = '00000000-0000-4000-8000-000000000004';
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-4000-8000-0000000000b4', 'Owner@Example.test', now());
select pg_temp.must_touch($$select 1 from kept, lateral private.restore_backup(b) r where r.what = 'place_updates' and r.added = 3$$, 1, 'someone who signs in again with the same email, in a new project');
select pg_temp.must_touch($$select 1 from public.reports where author = '00000000-0000-4000-8000-0000000000b4' and details = 'locked door'$$, 1, 'gets their reports back under their new id');
delete from auth.users where id = '00000000-0000-4000-8000-0000000000b4';

-- a new project that's already in use: newer rows have taken some of the old numbers, and the people in the
-- backup aren't back yet
create temp table taken as select (select max(id) from public.reports) as report, (select last_value + 4 from public.reports_id_seq) as later, (select max(id) from public.closures) as closure, (select max(id) from public.audit_log) as log;
create temp table other as select jsonb_build_object('app', 'tunnel-guide', 'format', 1, 'made', '2026-01-06',
  'people', jsonb_build_array(jsonb_build_object('id', '00000000-0000-4000-8000-0000000000c1', 'mark', private.email_mark('later@example.test'), 'display_name', 'Lee', 'role', 'business')),
  'place_owners', '[]'::jsonb,
  'reports', jsonb_build_array(
    jsonb_build_object('id', report, 'author', '00000000-0000-4000-8000-0000000000c1', 'kind', 'A door or passage is blocked or locked', 'details', 'zz old door', 'context', '', 'status', 'accepted', 'reviewed_by', null, 'created_at', '2026-01-05T12:00:00Z'),
    jsonb_build_object('id', later, 'author', '00000000-0000-4000-8000-0000000000c1', 'kind', 'Other', 'details', 'zz old other', 'context', '', 'status', 'new', 'created_at', '2026-01-05T13:00:00Z')),
  'place_updates', jsonb_build_array(jsonb_build_object('id', 1, 'place_id', 'zz-test-8', 'author', '00000000-0000-4000-8000-0000000000c1', 'hours', '{"days":[1],"open":"07:00","close":"15:00"}'::jsonb, 'note', '', 'status', 'accepted', 'reviewed_at', '2026-01-05T13:00:00Z', 'created_at', '2026-01-05T12:00:00Z')),
  'closures', jsonb_build_array(jsonb_build_object('id', closure, 'report_id', report, 'links', '[41,42]'::jsonb, 'note', 'zz old closure', 'created_by', '00000000-0000-4000-8000-0000000000c1', 'created_at', '2026-01-05T14:00:00Z', 'expires_at', '2026-01-09T14:00:00Z', 'lifted', false)),
  'place_checks', jsonb_build_array(jsonb_build_object('id', (select max(id) + 5 from public.place_checks), 'place_id', 'zz-test-8', 'author', '00000000-0000-4000-8000-0000000000c1', 'gone', false, 'seen', '2026-01-05', 'at', '2026-01-05T12:00:00Z')),
  'place_live', '[{"place_id":"zz-test-8","hours":{"days":[1],"open":"07:00","close":"15:00"},"hours_on":"2026-01-05","checked":"2026-01-05","gone":false}]'::jsonb,
  'audit_log', jsonb_build_array(jsonb_build_object('id', log, 'at', '2026-01-05T12:00:00Z', 'actor', '00000000-0000-4000-8000-0000000000c1', 'action', 'zz.old', 'target', 'x:1', 'details', '{}'::jsonb))) as b from taken;
select pg_temp.act_as('00000000-0000-4000-8000-000000000002');
select pg_temp.must_touch($$select public.mark_place('zz-test-8', true, current_date)$$, 1, 'a moderator has already checked a listing that''s in the backup');
reset role;
select pg_temp.must_touch($$select 1 from other, lateral private.restore_backup(b) r where (r.what = 'reports' and r.added = 0 and r.note like '2 left out%') or (r.what = 'closures' and r.added = 1 and r.note like '1 got a new number%') or (r.what = 'place_checks' and r.added = 1) or (r.what = 'audit_log' and r.added = 1)$$, 4, 'restoring says what waits for its author and what got a new number');
select pg_temp.must_touch($$select 1 from public.closures where note = 'zz old closure' and report_id is null and created_by is null$$, 1, 'a closure isn''t pinned on whichever report has the old number now');
select pg_temp.must_touch($$select 1 from public.place_live where place_id = 'zz-test-8' and hours ->> 'close' = '15:00' and gone and checked = current_date$$, 1, 'a listing gets its old hours back and keeps the newer check');
select pg_temp.act_as('00000000-0000-4000-8000-000000000002');
select pg_temp.must_touch($$insert into public.reports (kind, details) values ('Other', 'zz new one')$$, 1, 'a new report comes in before the authors are back');
reset role;
select pg_temp.must_touch($$select 1 from public.reports, taken where details = 'zz new one' and id > later$$, 1, 'and doesn''t take a number the backup still needs');
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-4000-8000-0000000000c2', 'later@example.test', now());
select pg_temp.must_touch($$select 1 from other, lateral private.restore_backup(b) r where (r.what in ('reports') and r.added = 2) or (r.what = 'place_updates' and r.added = 1) or (r.what in ('closures', 'place_checks', 'audit_log', 'place_live') and r.added = 0)$$, 6, 'once they sign in, running it again adds the rest and nothing twice');
select pg_temp.must_touch($$select 1 from public.closures c join public.reports r on r.id = c.report_id where c.note = 'zz old closure' and r.details = 'zz old door' and c.created_by = '00000000-0000-4000-8000-0000000000c2'$$, 1, 'and links the closure to its own report and person');
select pg_temp.must_touch($$select 1 from public.place_checks where place_id = 'zz-test-8' and author = '00000000-0000-4000-8000-0000000000c2'
  union all select 1 from public.audit_log where action = 'zz.old' and actor = '00000000-0000-4000-8000-0000000000c2'$$, 2, 'and their checks and log entries to them');
select pg_temp.must_touch($$select 1 from other, lateral private.restore_backup(b) r where r.added > 0$$, 0, 'a third time adds nothing');
select pg_temp.must_touch($$select 1 from public.profiles where id = '00000000-0000-4000-8000-0000000000c2' and role = 'user' and display_name = 'Lee'$$, 1, 'their name is back, their role isn''t');

-- what has changed since the backup stays changed
create function pg_temp.hours_until(shuts text) returns jsonb language sql as $$ select jsonb_build_object('days', '[1]'::jsonb, 'open', '07:00', 'close', shuts) $$;
update public.place_live set hours = pg_temp.hours_until('17:00'), hours_on = '2026-01-20' where place_id = 'zz-test-8';
select pg_temp.must_touch($$select 1 from other, lateral private.restore_backup(b) r where r.what = 'place_live' and r.added = 0$$, 1, 'restoring leaves newer live hours alone');
select pg_temp.must_touch($$select 1 from public.place_live where place_id = 'zz-test-8' and hours ->> 'close' = '17:00'$$, 1, 'so the shop still closes at 5');
update public.place_updates set status = 'rejected' where place_id = 'zz-test-8'; -- a moderator turns the hours down after all, which takes them off
update public.place_live set hours = null, hours_on = null where place_id = 'zz-test-8';
select pg_temp.must_touch($$select 1 from other, lateral private.restore_backup(b) r where r.what = 'place_live' and r.added = 0$$, 1, 'hours turned down since the backup stay off');
create temp table checked as select private.backup_data() as b;
update public.place_checks set at = now() - interval '1 minute' where place_id = 'zz-test-8'; -- time stands still inside a transaction
update checked set b = private.backup_data();
select pg_temp.act_as('00000000-0000-4000-8000-000000000002');
select pg_temp.must_touch($$select public.mark_place('zz-test-8', false, null)$$, 1, 'the moderator takes "Gone" back');
reset role;
select pg_temp.must_touch($$select 1 from checked, lateral private.restore_backup(b) r where r.what = 'place_checks' and r.added = 0 and r.note like '1 left out: taken back%'$$, 1, 'and restoring doesn''t bring it back');
select pg_temp.must_touch($$select 1 from public.place_live where place_id = 'zz-test-8' and not gone$$, 1, 'so the shop stays listed');
-- someone else's check with the same number and listing isn't the same check
select pg_temp.must_touch($$select 1 from (select jsonb_set(b, '{place_checks}', (select jsonb_agg(c || '{"author":"00000000-0000-4000-8000-0000000000d1","gone":true,"seen":"2026-01-06"}') from jsonb_array_elements(b -> 'place_checks') c)) as b from other) o, lateral private.restore_backup(b) r where r.what = 'place_checks' and r.added = 1$$, 1, 'two people''s checks of one listing are both kept, even with the same number');
-- deleting the new account counts for the old one too
select pg_temp.act_as('00000000-0000-4000-8000-0000000000c2');
select pg_temp.must_touch($$select public.delete_my_account()$$, 1, 'someone whose reports were restored deletes their new account');
reset role;
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-4000-8000-0000000000c3', 'later@example.test', now());
select pg_temp.must_touch($$select 1 from other, lateral private.restore_backup(b) r where r.what = 'reports' and r.added > 0$$, 0, 'restoring again doesn''t bring their reports back, even if they sign up again');
delete from auth.users where id = '00000000-0000-4000-8000-0000000000c3';

-- ---------------------------------------------------------------- deleting your account
select pg_temp.act_as('00000000-0000-4000-8000-000000000001');
select pg_temp.must_touch($$select public.delete_my_account()$$, 1, 'user deletes their account');
reset role;
select pg_temp.must_touch($$
  select 1 from auth.users where id = '00000000-0000-4000-8000-000000000001'
  union all select 1 from public.profiles where id = '00000000-0000-4000-8000-000000000001'
  union all select 1 from public.reports where author = '00000000-0000-4000-8000-000000000001'$$, 0, 'their email, profile and reports are gone');
select pg_temp.must_touch($$select 1 from public.profiles where id::text like '00000000-0000-4000-8000-00000000000_'$$, 2, 'and nobody else is');
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-4000-8000-0000000000b1', 'user@example.test', now());
select pg_temp.must_touch($$select 1 from kept, lateral private.restore_backup(b) r where r.what = 'reports' and r.added > 0$$, 0, 'restoring an older backup adds none of them back');
select pg_temp.must_touch($$select 1 from public.reports where author = '00000000-0000-4000-8000-0000000000b1'$$, 0, 'even if they''ve signed up again (no rows)');

-- ---------------------------------------------------------------- signed out
insert into public.closures (links, note, created_by, created_at, expires_at) values ('{31,32}', 'expired', null, now() - interval '2 days', now() - interval '1 day');
select set_config('request.jwt.claims', '', true), set_config('role', 'anon', true);
select pg_temp.must_touch($$select id, links, note, created_at, expires_at from public.closures where links = '{11,12}'$$, 1, 'signed-out visitor sees the active closure');
select pg_temp.must_touch($$select id from public.closures where note in ('second', 'expired')$$, 0, 'but not reopened or expired ones');
select pg_temp.must_fail($$select created_by from public.closures$$, 'signed-out visitor sees who closed it');
select pg_temp.must_fail($$select report_id from public.closures$$, 'signed-out visitor sees which report it came from');
select pg_temp.must_touch($$select 1 from public.place_live where place_id = 'zz-test-own' and hours ->> 'close' = '15:00'$$, 1, 'signed-out visitor sees the accepted hours, and the latest ones won');
select pg_temp.must_touch($$select 1 from public.place_live where place_id = 'zz-test-2' and gone$$, 1, 'and which business is gone');
select pg_temp.must_fail($$insert into public.closures (links, expires_at) values ('{1,2}', now() + interval '1 day')$$, 'signed-out visitor closes a passage');
select pg_temp.must_fail($$update public.closures set lifted = true$$, 'signed-out visitor reopens a passage');
select pg_temp.must_fail($$insert into public.place_live (place_id, gone) values ('zz-test-1', true)$$, 'signed-out visitor marks a business gone');
select pg_temp.must_fail($$select 1 from public.place_checks$$, 'signed-out visitor sees who checked what');
select pg_temp.must_fail($$select public.trust_second_step()$$, 'signed-out visitor registers an authenticator app');
select pg_temp.must_fail($$select public.close_passage(1, '{1,2}', '', 1)$$, 'signed-out visitor calls close_passage');
select pg_temp.must_fail($$select * from public.list_people()$$, 'signed-out visitor lists people');
select pg_temp.must_fail($$select public.export_backup()$$, 'signed-out visitor downloads a backup');
select pg_temp.must_fail($$select 1 from public.place_updates$$, 'signed-out visitor reads what businesses sent in');
select pg_temp.must_fail($$select 1 from public.reports$$, 'signed-out visitor reads reports');
select pg_temp.must_fail($$insert into public.reports (kind) values ('Other')$$, 'signed-out visitor files a report');
select pg_temp.must_fail($$select 1 from public.profiles$$, 'signed-out visitor reads profiles');
select pg_temp.must_fail($$select public.set_user_role('00000000-0000-4000-8000-000000000002', 'admin')$$, 'signed-out visitor changes a role');
select pg_temp.must_fail($$select public.delete_my_account()$$, 'signed-out visitor deletes an account');
reset role;

select 'all access checks passed' as result;
rollback;
