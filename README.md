# Tunnel Guide (pilot)

**Walking directions through downtown Houston's pedestrian tunnels, where GPS doesn't reach.** You pick the building you're in, follow steps that name the real signs overhead, and tap **I'm here** at each turn. Everything is stored on the phone, so it works with no signal, in English and Spanish.

**[Open the app](https://houston-tunnel-guide.htxautomations.workers.dev/)**

<img src="docs/walking.png" alt="The walking screen: a large arrow in the tunnel's sign color, the sign to look for, and the route on a map" width="300">

## Why

The tunnels link dozens of downtown buildings, and it's easy to get lost in them. The app is tested by walking it. On one walk the steps were right and I still went the wrong way, because "turn right" means nothing when you don't know which way you're facing. So now there's a screen where you tap the tunnel names on the sign in front of you, and it tells you which one to follow.

## Who can do what

Anyone who signs in can report a locked door or a closed shop. A confirmed report changes the directions on everyone's phone, so a false one could send people the wrong way. That makes access control matter.

| Role | Can do | Can't do |
|---|---|---|
| User | Send reports and read their own | Read anyone else's |
| Business | Send new hours for its own listing | Publish them |
| Moderator | Review reports, close a passage | Rewrite what was reported, see email addresses |
| Admin | Change roles, read the audit log | Change their own role, edit the log |

The app runs on people's phones, so it's treated as untrusted. The database enforces every rule:

- **Least privilege:** all default access is removed, then given back one action at a time, down to single columns.
- **Row-level security:** the database decides which rows each person can touch.
- **Step-up sign-in:** an emailed code is enough to send a report. Changing roles or reading the log also needs an authenticator app code from the last 12 hours.
- **No self-promotion:** roles change through one function, which checks that the caller is an admin and refuses to change their own role.
- **Audit log:** the database records reviews, closures and role changes itself, and nobody using the app can edit it.

One problem to design around: the sign-in service lets an older session add a new authenticator app, so someone with a stolen inbox could have added their own and passed the second step. The database now remembers each person's first authenticator app and accepts no other.

The full rules are in [supabase/README.md](supabase/README.md).

## How it's tested

Every push runs more than 500 browser checks at phone and desktop size. A separate test acts as each role on a real Postgres database, and checks what must be refused as well as what must work.

## How it was built

I built it with Claude Code, an AI coding tool. I chose the problem, walked the tunnels, decided what to build and tested it on site. The AI wrote most of the code.

**Built with:** JavaScript (no framework), Postgres and Supabase, Cloudflare Workers, GitHub Actions, OpenStreetMap data.

## What isn't done

Most shop listings and building exits haven't been checked in person, and the app says so. Door hours and step-free routes need more walks. [ROADMAP.md](ROADMAP.md) has the rest.

---

The rest of this page is the detail: every feature, how to run it, and how the data is kept up to date.

## What's in the pilot

- Offline map of about 4.5 miles of mapped tunnels and 56 tunnel-connected buildings (from OpenStreetMap).
- A trip box with two lines, **From** and **To**. Tapping either opens a search screen with its box at the top, so the phone's keyboard never covers the results. **Locate me** (first in the From list, and a button on the map) uses the phone's location (GPS outside, Wi-Fi underground) to pick the building you're in. The route shows as soon as both ends are known; there is no "Get directions" button.
- Category chips (Food, Coffee, Shops, Services) list places closest first by tunnel walking time from your building.
- Search for a building or business. Routing finds the shortest tunnel path, prefers flat paths over stairs, and avoids unconfirmed links when it can.
- Step-by-step directions with distances and landmarks. The route overview leads with the time, the destination's hours and the signs you'll follow in order; **Way back** turns the trip around. The walk view shows one step at a time as a sign: a large arrow in the tunnel's color, the name to look for overhead, the next turn, and how far is left.
- The map draws each tunnel in the arrow color of its signs (red Loop, blue Lamar and so on) and names it; a tunnel whose sign color isn't recorded yet is gray. Each step shows a chip in the same color, with the turn drawn as an arrow. **Read aloud** in walk view speaks each step as you reach it.
- Each step and the live dot name the nearest street corner ("nearest corner: McKinney & Travis"). Routes show the arrival time and when you'd be back with a 15–60 min stop.
- Places show "✓ checked" with a date, or "not confirmed".
- Posted hours for about 80 places (from each business's own page or its Downtown Houston+ listing; see `hoursSource`). Lists show open, closing soon, closed or unknown; an **Open now** chip filters them, and a route warns when the place will be closed by the time you arrive.
- Search handles typos ("chikfila") and everyday words ("atm", "haircut", "lunch"), and the empty To box shows recent places.
- A **Fastest | Simplest** choice appears when a route with fewer turns exists.
- English and Spanish (Menu → Language). Spanish phones get Spanish automatically; directions, hours, search words and the voice all switch. Sign text and building and business names stay as posted.
- An open trip survives closing the app (for 3 hours). When a new version is deployed, the app shows an **Update** button instead of needing a close and reopen.
- Tunnel hours banner (weekdays 6 AM–6 PM, Central) and open/closed status for businesses with known hours.
- **Survey mode** (Menu): add a photo of each turn and add businesses as you walk. Photos are shrunk, and their location data is stripped when they're saved.
- **Report a problem**: reports are saved on the phone and can be exported.
- **Closed passages:** when a moderator confirms a locked door, every phone gets a banner and routes go around it. Report one yourself and your own phone avoids it at once, even with no signal.
- **METRORail:** downtown stops are on the map and in search ("train", "Main Street Square"), and each route names the closest stop.
- In survey mode, **Still here** and **Gone** buttons confirm each listing with one tap, and each building's tunnel-door hours can be typed in or photographed.
- **Plan a survey walk** picks the round trip from your building that checks the most in the time you have, as a checklist with directions between stops.
- A shared link shows a picture and a short description in Messages and other apps.
- **Get me outside** lists the closest ways up to the street from your building or from the middle of a walk, with steps to each.
- Installable to the home screen (PWA) and cached for offline use.

## Run it on your computer

```
cd pilot
python -m http.server 8642
```

Then open http://localhost:8642. To test on your phone on the same Wi-Fi, use your PC's address instead of localhost. Offline install needs HTTPS, so test that after you deploy.

## Live site

**https://houston-tunnel-guide.htxautomations.workers.dev/**

It runs as a Cloudflare Worker with static assets, connected to this repo. `_headers` sets the cache rules and the security headers (CSP, nosniff, Permissions-Policy).

Every push to `main` republishes the site in about a minute. On an iPhone, open the link in Safari, then tap Share and Add to Home Screen. Open it once with signal so it saves itself for offline use.

To publish changes:

```
git add -A
git commit -m "Describe the change"
git push
```

When the data or app files change, also bump `VERSION` in `sw.js` so installed copies update.

## Look

The app is meant to look like the signs in the tunnels (design review 12/18, using Awwwards' map and transit entries as references):

- **Color means one thing:** the tunnel whose arrows you follow. The map, the step blocks, the route line and the walking sign all take it from `data/signs.json`. Buttons are white on black so none is mistaken for a tunnel. Open, closing soon and closed use small green, amber and red text.
- **Lettering:** headings, numbers, buttons and signs use Overpass, drawn from US highway-sign lettering. It is bundled in `vendor/overpass/` (SIL Open Font License) so it works offline and no outside font host is contacted.
- **Icons** are drawn (`ICON` in `app.js`, placed with `<span data-icon="name">`), never emoji, so the app looks the same on every phone.
- **Phone layout:** the map runs edge to edge with floating controls. The menu is always in the corner; a back button joins it on a route ("new route") and while walking ("back to the list").

## Tests

```
node tests/run.mjs
```

This runs the app in headless Chrome at desktop and phone size, with fake location, speech and clock, and checks directions, voice, categories, trip resume and the update banner. It needs Node 22+ and Chrome or Edge; there's nothing to install. Screenshots land in `tests/out/`. GitHub Actions runs it on every push (the "Tests" check).

## Update the map data

```
pip install truststore pillow
python tools/fetch_osm.py --refresh   # download tunnels, buildings and streets from OpenStreetMap
python tools/build_data.py            # rebuild data/houston.json
```

GitHub does this every Monday (`.github/workflows/map-refresh.yml`) and offers any change as a pull request or an issue.

`python tools/check_map.py` then compares the new build with the last commit and lists anything that would break: places whose building dropped out, step photos or landmarks whose tunnel point vanished, sign colors for renamed tunnels. In the app, **Report it** links to a new OpenStreetMap note at the spot you're looking at.

`build_data.py` reports how many miles are mapped and which pieces aren't connected. Dashed lines are joins the script guessed (dead ends within 25 m of another tunnel). Confirm them on a walk. If a tunnel is missing or wrong, fix it in OpenStreetMap: it's free, the whole community benefits, and the next `--refresh` picks it up.

## Link preview

`icons/preview.png` is the picture other apps show for a shared link. `node tools/make_preview.mjs` redraws it from the map data.

## Business directory

`data/places.json` holds every tunnel business. Entries come from four places:

- Downtown Houston+'s public tunnel listing: `python tools/import_directory.py` downloads it, matches each street address to a tunnel building using OSM address tags plus a short table of known addresses and the linked outlines in `data/signs.json`, and adds anything new. Addresses it can't match keep their street address and show as "not on the map yet".
- Directory signs photographed on walks.
- Survey mode.
- [Overture Maps](https://docs.overturemaps.org/guides/places), an open list of places. `python tools/import_overture.py` finds businesses in the tunnel buildings that the app doesn't have and writes them to `data/raw/` for review; it never changes the app. The reviewed list is `tools/directory-picks.json`, and `python tools/add_directory.py` adds it. An entry can carry a `level` ("tunnel" or "street") and a `suite`, only when a source says so; the last step of a route shows them.

Everything stays marked "not confirmed" until someone sees it in person.

## Sign names, colors and landmarks

`data/signs.json` makes the directions match the real signs:

- **Segments:** each tunnel's sign text and arrow color, keyed by its OpenStreetMap name. The color is also how the map draws that tunnel, so recording a color on a walk turns a gray tunnel into its real color. The steps then read like "Turn left and follow the red arrow signs for Downtown Tunnel Loop."
- **Building names:** renames OSM names to what the signs say (for example, McKinney Garage becomes McKinney Place).
- **Outlines:** street addresses for buildings OpenStreetMap draws without a name (for example, 919 Milam), so businesses there get directions. The map builder reads these.
- **Signs that name a place** (`leadsTo`, `away`): the green arrows read "McKinney Place Garage" on the way there. Walking away from it, the steps use the tunnel's own name. `at` gives the exact wording seen at one junction (by tunnel point).
- **Landmarks:** buildings you pass but don't walk under, for example CenterPoint Energy Tower.

To add a single photo someone sent you, run `python tools/add_photo.py photo.jpg NODE:FACING --crop 0,0,1,0.6`. In survey mode, each step card shows its photo key.

## Accounts and shared reports

`account.js`, `staff.js` and `supabase/` add sign-in by emailed code, shared reports, a moderator queue, live closures, hours sent in by businesses and an admin screen, with user, business, moderator and admin roles enforced by Postgres row-level security. Admin powers, which include downloading a backup, also need a code from an authenticator app. Signing in is optional: everything else works without it. Emptying `supabaseUrl` in `config.js` turns it off. See [supabase/README.md](supabase/README.md) for the role table, how each rule is enforced, backups, and setup.

`.github/workflows/check-in.yml` opens the live site and reads the two public lists every 6 hours. That tells us when something is down, and keeps Supabase from pausing the free project in a quiet week.

## After a walk

1. On the phone: Menu, then Export, to get `tunnel-survey-DATE.json`.
2. `python tools/import_survey.py tunnel-survey-DATE.json`. This copies the photos into `photos/`, adds the new places to `data/places.json`, records the Still here and Gone taps, puts tunnel-door hours in `data/doors.json`, and prints any reports. Photos of door signs go to `data/raw/doors/`, which stays on your PC: read the hours off them into `data/doors.json`, then delete them.
3. Bump `VERSION` in `sw.js` so phones pick up the new data.

## First walk plan

Start with the Tunnel Loop and the route from 1000 Main to One Allen Center.

- Weekdays only, before 6 PM. Ask building security if photos are OK, and stop if asked.
- Photograph each decision point while facing the way you'll walk. Never photograph security desks, badge readers or faces.
- Add every business you pass, with its hours if posted.

## Data and licenses

- Tunnel, building and street outlines: © OpenStreetMap contributors, [ODbL 1.0](https://www.openstreetmap.org/copyright). Credit is shown on the map. If you publish improved tunnel geometry, share it back to OSM under the same license.
- Businesses (`data/places.json`) and turn photos are this project's own data. Don't copy Google, Yelp or the Downtown District PDF map.
- Leaflet 1.9.4 (BSD-2-Clause) is in `vendor/leaflet/`.
- Overpass (SIL Open Font License 1.1, © The Overpass Project Authors) is in `vendor/overpass/`, with its license. It's the Latin subset from Google Fonts.

## Next steps (from the research report)

- Shared photos.
- Sponsored listings sold directly to businesses with Stripe Payment Links.
- Use the per-building door hours from survey walks: warn before a building closes, and route around closed ones.
