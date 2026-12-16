# Tunnel Guide: notes for Claude

An offline walking-directions web app (PWA) for Houston's downtown pedestrian tunnels. GPS doesn't reach underground, so the app does without it: the user picks the building they're in, follows step cards that name the real signs ("follow the red arrow signs for Downtown Tunnel Loop"), and taps "I'm here". When the phone's location is good (±30 m, usually Wi-Fi), a live dot advances the steps on its own.

- **Live:** https://houston-tunnel-guide.htxautomations.workers.dev/, a Cloudflare Worker with static assets. Every push to `main` auto-deploys in about a minute through Workers Builds; watch the check run "Workers Builds: houston-tunnel-guide".
- **Repo:** github.com/zach-abraham/houston-tunnel-guide (public). This folder is the repo root.

## Layout

| Path | What it is |
|---|---|
| `index.html`, `style.css`, `app.js`, `config.js` | The whole app, plain JS with no build step. `window.__tunnel` exposes state for tests. |
| `sw.js` | Offline cache. **Bump `VERSION` whenever app files or data change**, or installed phones keep the old copy. |
| `_headers` | Cloudflare headers. The CSP allows `'self'` scripts only, so put libraries in `vendor/`, never a CDN. |
| `data/houston.json` | Tunnel graph, buildings and streets, built from OpenStreetMap by `tools/fetch_osm.py` and `tools/build_data.py`. |
| `data/signs.json` | Sign text and arrow color per tunnel, OSM-to-sign building renames, landmarks. |
| `data/places.json` | Businesses. Every entry has `checked: null` until someone confirms it in person. `tools/import_directory.py` imports the Downtown Houston+ listing. |
| `data/photos.json`, `photos/` | Step photos keyed `node:FACING`. Add them with `tools/add_photo.py`. |
| `ROADMAP.md` | Ranked next features. |
| `data/field-notes.md` | Walk notes. **Gitignored on purpose**: it shows where the owner works. Never commit it. |

## Rules

- **Privacy:** photos must not show faces, security desks or badge readers. Crop them, and `add_photo.py` strips metadata. Keep personal details (workplace, schedule) out of anything committed.
- **Map data:** OpenStreetMap, ODbL. Keep the "© OpenStreetMap contributors" credit. Don't trace the Downtown District's PDF map.
- **Before pushing:** test in the browser, at desktop and mobile size, with no console errors. Simulate geolocation by overriding `navigator.geolocation` and feeding positions along `state.route.coords`.
- **Commit messages:** explain the why (cite the field test when relevant) and end with the Co-Authored-By line.
