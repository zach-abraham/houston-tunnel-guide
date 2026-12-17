# Accounts, shared reports and moderation

Signing in is optional. Without an account, or with `supabaseUrl` empty in `config.js`, reports stay on the phone.

> **Tested:** GitHub runs `tests.sql` on a real Postgres on every push (`ci-stub.sql` stands in for Supabase's own parts), and `node tests/run.mjs account` checks the app against a fake server.

## Who can do what

| | Signed out | User | Business | Moderator | Admin |
|---|:-:|:-:|:-:|:-:|:-:|
| Use the map and directions | ✓ | ✓ | ✓ | ✓ | ✓ |
| File a report | phone only | ✓ | ✓ | ✓ | ✓ |
| See closed passages and live listing fixes | ✓ | ✓ | ✓ | ✓ | ✓ |
| Read reports | | own | own | all | all |
| Review reports (status and note only) | | | | ✓ | ✓ |
| Close a passage, or reopen it | | | | ✓ | ✓ |
| Mark a listing "still here" or "gone" for everyone | | | | ✓ | ✓ |
| Send new hours for a listing | | | own listings | | |
| Publish a business's new hours | | | | ✓ | ✓ |
| Delete their own account | | ✓ | ✓ | ✓ | after a role change |
| See people and their email addresses | | | | | ✓ 🔐 |
| Link a business to its listings | | | | | ✓ 🔐 |
| Change someone's role | | | | | ✓ 🔐 (not their own) |
| Read the audit log | | | | | ✓ 🔐 |
| Download a backup | | | | | ✓ 🔐 |
| Restore a backup | | | | | project owner only |
| Edit or delete the audit log | | | | | |

🔐 = also needs a code from an authenticator app in the last 12 hours (two-step sign-in).

The screens are in the app's menu: **Review reports**, **People and activity** (admins) and **My listings** (businesses).

## How it's enforced

The app runs on people's phones, so nothing it does can be trusted. Postgres enforces every rule:

1. **Authentication:** Supabase Auth emails a one-time code. There are no passwords to store or leak.
2. **Least privilege:** all default table grants are revoked, then given back one operation at a time, down to the column. A moderator can set `status` but can't rewrite what was reported.
3. **Row-level security:** policies decide which rows each person can touch.
4. **No self-promotion:** `role` can't be updated directly by anyone. `set_user_role()` is the only way. It checks that the caller is an admin and refuses to change the caller's own role.
5. **Audit trail:** the database itself records reviews, closures, listing checks, owner links and role changes made through the app's API. App users can't write to or edit the log.
6. **Step-up sign-in for admins:** an email code is enough to review reports, but not to see people, change roles or read the log. Those need a code from the person's own authenticator app in the last 12 hours. The database reads that from the signed token and the session, and it remembers each person's first authenticator app and accepts no other: Supabase itself lets an old session add a new one. So a stolen inbox or an old session isn't enough. Nobody can be made admin until they've set up their app, because the first setup only needs the email code.
7. **Public data holds nothing personal:** `closures` and `place_live` are readable without signing in. Column grants keep who closed a passage, and which report it came from, out of reach. Reporters' words are never published; the note on a closure is the moderator's own.
8. **Nothing lasts by accident:** every closure has an end date, 31 days at most. Hours and hallways are checked by the database before they're stored, because every phone reads them.
9. **Limits:** 20 reports and 20 listing updates per person per day, counted by the database.
10. **Privacy:** an account is an email address plus the reports sent from it. "Delete my account" erases both. A backup made earlier still has the reports, though not the address, so backup files are deleted after 90 days (the app says this before you confirm).
11. **Backups can't widen access:** the file has no email addresses or authenticator details, downloading one is logged, and restoring one never gives anyone a role or a listing.

`tests.sql` acts as each role in turn and checks both what must work and what must be refused.

## Setup

1. Create a free project at [supabase.com](https://supabase.com).
2. **SQL Editor:** paste and run `schema.sql`, then each file in `updates/` in date order, then `tests.sql`. The last should end with "all access checks passed". It rolls itself back.
3. Set up **custom SMTP** (Authentication → Emails → SMTP Settings). It's required, not optional: free projects created since June 2026 can't edit the email text without it, and the default email has a sign-in link but no code. The built-in sender also only reaches the project's own team, a couple of emails an hour.
4. **Authentication → Emails:** paste `sign-in-email.html` into both *Magic link or OTP* and *Confirm sign up*, with the subject `{{ .Token }} is your Tunnel Guide code`. In the email provider settings, set the code length to 6 and the expiration to 600 seconds. Set the Site URL (URL Configuration) to the live address.
5. In `config.js`, set `supabaseUrl` and `supabaseAnonKey` (the anon or publishable key, which is meant to be public). **Never** use the `service_role` or secret key: it skips every rule above.
6. In `_headers`, add the exact project URL to `connect-src`, and bump `VERSION` in `sw.js`.
7. Sign in once in the app, then make yourself the first admin in the SQL Editor:

   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'you@example.com');
   ```

   Promote everyone else from **People and activity** in the app, which logs it. The SQL Editor runs as the database owner, so it skips the rules *and* the audit log.
8. Open **People and activity** right away and set up your authenticator app. Until you do, whoever can read your email could set up theirs.

## Changing the rules later

`schema.sql` is the starting point and is never edited after it has been run. Each change is a new dated file in `updates/`, wrapped in one transaction. Run it in the SQL Editor *before* pushing app code that needs it, and add its checks to `tests.sql`.

## Backups

The free plan keeps none. **People and activity → Backup** downloads everything as one file, and the tab says when the last one is more than a month old. Keep them somewhere private and delete any older than 90 days: people's reports are in there, and the app promises that limit when someone deletes their account. Each person is listed with a hash of their email address, which hides it from a casual look but not from someone who already has a guess to check.

To put one back:

```
python tools/restore_backup.py path/to/tunnel-guide-backup-YYYY-MM-DD.json
```

Then open the `.restore.sql` file it makes, run all of it in the SQL Editor, and delete it. **Never paste a backup into a query yourself:** it's full of text other people typed, the SQL Editor runs as the database owner, and a report written to look like SQL could run as one. The tool packs the file so that it can only be data.

- It only adds what's missing, so it's safe to run twice. It lists what it added and what it left out. Newer hours, reopened passages and checks someone took back stay as they are now. Reports an admin deleted do come back.
- It never changes a role or a listing's owner. The lines that say *give back by hand* show the access people had then and don't have now: check each one, then use **People and activity**.
- **In a new project:** run the setup steps, then restore right away, before people use it. Reports and business hours wait for the person who sent them: have people sign in again with the same email address, then run it again. If new reports came in first, nothing is lost, but some old ones get new numbers.
- People who deleted their account in this project stay deleted. A new project can't know about accounts deleted in the old one after the backup was made, or deleted in the new one before the first restore, so if someone like that signs up again, their old reports come back to them.
- If you've moved projects more than once, restore only the newest project's backup: it already has the rest.
- It doesn't bring back sign-ins or authenticator apps: those belong to Supabase.

## If an admin loses their authenticator app

The setup key saved during setup works in any authenticator app. Without it, the project owner can remove the old one in the SQL Editor, and the app offers setup again at the next sign-in:

```sql
delete from auth.mfa_factors where user_id = (select id from auth.users where email = 'you@example.com');
delete from private.trusted_factors where user_id = (select id from auth.users where email = 'you@example.com');
```

Turning on two-step sign-in, or entering a new code, signs that person out on devices that only used the email code.
