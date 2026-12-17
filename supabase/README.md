# Accounts, shared reports and moderation

Signing in is optional. Without an account, or with `supabaseUrl` empty in `config.js`, reports stay on the phone.

> **Tested:** GitHub runs `tests.sql` on a real Postgres on every push (`ci-stub.sql` stands in for Supabase's own parts), and `node tests/run.mjs account` checks the app against a fake server.

## Who can do what

| | Signed out | User | Business | Moderator | Admin |
|---|:-:|:-:|:-:|:-:|:-:|
| Use the map and directions | ✓ | ✓ | ✓ | ✓ | ✓ |
| File a report | phone only | ✓ | ✓ | ✓ | ✓ |
| Read reports | | own | own | all | all |
| Review reports (status and note only) | | | | ✓ | ✓ |
| Propose changes to a listing | | | own listings | | |
| Delete their own account | | ✓ | ✓ | ✓ | after a role change |
| Link a business to its listings | | | | | ✓ |
| Change someone's role | | | | | ✓ (not their own) |
| Read the audit log | | | | | ✓ |
| Edit or delete the audit log | | | | | |

The app has screens for signing in, filing reports and reviewing them. Business listings, role changes and the audit log exist in the database only; use the SQL Editor for those for now.

## How it's enforced

The app runs on people's phones, so nothing it does can be trusted. Postgres enforces every rule:

1. **Authentication:** Supabase Auth emails a one-time code. There are no passwords to store or leak.
2. **Least privilege:** all default table grants are revoked, then given back one operation at a time, down to the column. A moderator can set `status` but can't rewrite what was reported.
3. **Row-level security:** policies decide which rows each person can touch.
4. **No self-promotion:** `role` can't be updated directly by anyone. `set_user_role()` is the only way. It checks that the caller is an admin and refuses to change the caller's own role.
5. **Audit trail:** the database itself records reviews and role changes made through the app's API. App users can't write to or edit the log.

6. **Limits:** 20 reports per person per day, counted by the database.
7. **Privacy:** an account is an email address plus the reports sent from it. "Delete my account" erases both.

`tests.sql` acts as each role in turn and checks both what must work and what must be refused.

## Setup

1. Create a free project at [supabase.com](https://supabase.com).
2. **SQL Editor:** paste and run `schema.sql`, then `tests.sql`. The second should end with "all access checks passed". It rolls itself back.
3. Set up **custom SMTP** (Authentication → Emails → SMTP Settings). It's required, not optional: free projects created since June 2026 can't edit the email text without it, and the default email has a sign-in link but no code. The built-in sender also only reaches the project's own team, a couple of emails an hour.
4. **Authentication → Emails:** paste `sign-in-email.html` into both *Magic link or OTP* and *Confirm sign up*, with the subject `{{ .Token }} is your Tunnel Guide code`. In the email provider settings, set the code length to 6 and the expiration to 600 seconds. Set the Site URL (URL Configuration) to the live address.
5. In `config.js`, set `supabaseUrl` and `supabaseAnonKey` (the anon or publishable key, which is meant to be public). **Never** use the `service_role` or secret key: it skips every rule above.
6. In `_headers`, add the exact project URL to `connect-src`, and bump `VERSION` in `sw.js`.
7. Sign in once in the app, then make yourself the first admin in the SQL Editor:

   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'you@example.com');
   ```

   Promote others the same way for now. The SQL Editor runs as the database owner, so it skips the rules *and* the audit log. `set_user_role()` is the audited route: it needs a signed-in admin, so it's for an admin screen in the app, which isn't built yet.
