# Tunnel Guide: notes for Claude

An offline walking-directions web app (PWA) for Houston's downtown pedestrian tunnels. GPS doesn't reach underground, so the app does without it: the user picks the building they're in, follows step cards that name the real signs ("follow the red arrow signs for Downtown Tunnel Loop"), and taps "I'm here". When the phone's location is good (±30 m, usually Wi-Fi), a live dot advances the steps on its own.

- **Live:** https://houston-tunnel-guide.htxautomations.workers.dev/, a Cloudflare Worker with static assets. Every push to `main` auto-deploys in about a minute through Workers Builds; watch the check run "Workers Builds: houston-tunnel-guide".
- **Repo:** github.com/zach-abraham/houston-tunnel-guide (public). This folder is the repo root.

## Layout

| Path | What it is |
|---|---|
| `index.html`, `style.css`, `app.js`, `config.js` | The whole app, plain JS with no build step. `window.__tunnel` exposes state for tests. `config.js` holds `analyticsToken` (Cloudflare Web Analytics, counted on `analyticsHost` only; empty = off). |
| `i18n.js` | English and Spanish interface text. app.js uses `tr("key", ...)`; index.html uses `data-i18n*` attributes. Add every new string to both languages (the Spanish test fails on leftover English). Never translate sign, building or business names. |
| `sw.js` | Offline cache. **Bump `VERSION` whenever app files or data change**, or installed phones keep the old copy. |
| `_headers` | Cloudflare headers. The CSP allows `'self'` scripts only (plus Cloudflare's analytics beacon), so put libraries and fonts in `vendor/`, never a CDN. |
| `data/houston.json` | Tunnel graph, buildings and streets, plus METRORail stops (`rail`), built from OpenStreetMap by `tools/fetch_osm.py` and `tools/build_data.py`. |
| `data/signs.json` | Sign text and arrow color per tunnel, OSM-to-sign building renames, landmarks, and `outlines` (street addresses for buildings OSM leaves unnamed; rerun `tools/build_data.py` after changing them). The color drives both the step chips and the tunnel's line on the map (`--sign-*` in style.css; gray until recorded), so color means one thing everywhere. |
| `data/places.json` | Businesses. Every entry has `checked: null` until someone confirms it in person. `tools/import_directory.py` imports the Downtown Houston+ listing. `building` must be a building on the map (`tests/addresses.test.mjs`). `tools/import_overture.py` finds missing ones for review and `tools/add_directory.py` adds the reviewed list in `tools/directory-picks.json`. |
| `data/photos.json`, `photos/` | Step photos keyed `node:FACING`. Add them with `tools/add_photo.py`. |
| `survey.js` | Survey mode's tunnel-door hours and walk planner. The photos, places and "Still here" taps are in app.js. `tools/import_survey.py` puts door hours in `data/doors.json` (made by the first import; the app doesn't read it yet). |
| `icons/preview.png` | The picture for shared links, drawn by `tools/make_preview.mjs`. Leave `og:url` out of `index.html`: it would drop the shared route. |
| `account.js`, `staff.js`, `supabase/` | `account.js`: optional sign-in and the admins' second step (authenticator app). `staff.js`: review queue, closing a passage, admin screen, backups, business hours. Off if `supabaseUrl` is empty in `config.js`; setup steps and the role table are in `supabase/README.md`. `schema.sql` is already live, so never edit it: add a dated file to `supabase/updates/` and run it in Supabase's SQL Editor before pushing code that needs it. The sign-in email is `supabase/sign-in-email.html`, pasted into two Supabase templates. The database enforces every rule, so never rely on the app for access control, and never put a service_role key in the repo. Extend `tests.sql` with every update. Restoring a backup goes through `tools/restore_backup.py`: never paste one into a query, since people's own words are in it. |
| Live data | Closed passages (`closures`) and listing fixes (`place_live`) come from Supabase at startup, every 5 minutes and when the app comes back; `loadLive`/`applyLive` in app.js check them again and keep the last copy for underground. `places.json` stays the base layer. |
| `tests/` | Browser tests: `node tests/run.mjs` (all) or `node tests/run.mjs trip` (one file). |
| `.github/workflows/` | `tests.yml` runs on every push. `map-refresh.yml` rebuilds the map from OpenStreetMap on Mondays and offers changes as a pull request or issue. `check-in.yml` reads the live site and database every 6 hours, so Supabase doesn't pause the free project and an outage sends an email. Pushing changes here needs a GitHub login with the `workflow` scope. |
| `ROADMAP.md` | Ranked next features. |
| `data/field-notes.md` | Walk notes. **Gitignored on purpose**: it shows where the owner works. Never commit it. |

## Rules

- **Privacy:** photos must not show faces, security desks or badge readers. Crop them, and `add_photo.py` strips metadata. Keep personal details (workplace, schedule) out of anything committed.
- **Map data:** OpenStreetMap, ODbL. Keep the "© OpenStreetMap contributors" credit. Don't trace the Downtown District's PDF map.
- **Before pushing:** run `node tests/run.mjs` (headless Chrome, desktop and phone size, fails on console errors). Add or extend a `tests/*.test.mjs` for each feature; `tests/helpers.mjs` fakes geolocation (`__geo.push`), speech (`__spoken`) and the clock (`sessionStorage.__shift`); `tests/fake-supabase.mjs` is a stand-in for the database's API, and the runner blanks `supabaseUrl` so no test touches the live project. The runner starts its own Chrome on a free port: never attach to a fixed debugging port, since another Chrome on this PC uses 9333. GitHub Actions runs the same tests on every push ("Tests" check), plus `supabase/tests.sql` on a real Postgres. Cloudflare deploys regardless, so a red X needs a quick fix.
- **Trip resume:** an open route comes back after a reload (localStorage `trip`, 3 hours). Tests that reload to see the planner must tap New route first.
- **Look ("follow the signs", 12/18):** color belongs to the tunnels. A tunnel's sign color (`--sign-*`, from `data/signs.json`) is used for its line on the map, its step blocks, the route line and the walking sign, and for nothing else: buttons are white on black, and status text is small green, amber or red. Don't use emoji as icons: add a drawing to `ICON` in app.js and place it with `<span data-icon="name">`. The typeface (Overpass, `vendor/overpass/`, OFL) is bundled; never load fonts from another host. `tests/design.test.mjs` and `tests/mapcolors.test.mjs` hold these rules.
- **Screens:** the sheet shows one of `#planner`, `#result` (route overview) or `#walk`; `syncView` in app.js follows whichever is unhidden and shows the matching back button (`#clearRoute` on a route, `#exitWalk` while walking) beside the menu, which stays reachable on every screen. Picking a start or destination goes through the search screen (`openSearch`, which adds a history entry so the phone's Back button closes it), and `afterPick` draws the route as soon as both ends are known, so there is no "Get directions" button and New route clears the destination. Toasts show at the top: the bottom belongs to "I'm here" and the keyboard.
- **Commit messages:** explain the why (cite the field test when relevant) and end with the Co-Authored-By line.
