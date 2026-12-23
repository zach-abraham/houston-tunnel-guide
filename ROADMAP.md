# Roadmap

Ideas ranked by value against effort. Sources: walk 1 (12/16), comparable apps (Toronto Path, Skyway.run and SkyMap in Minneapolis, HallWiz, plus the 12/16 scan below), and the W3C's cognitive-accessibility wayfinding guidance.

## Shipped 12/16

- Share a route (link and QR code), Food open near me, and the tunnel-vs-outside time comparison (items 1–3 below).
- Colored arrow chips and spoken steps (item 4): each step shows a chip in its tunnel's sign color with the turn as an arrow, and **Read aloud** in walk view speaks each step as you reach it.
- "Locate me" (was "Near me"), and Food, Coffee, Shops and Services chips under the search box, listed closest first (this replaces the single food button).
- Posted business hours (81 of 106 places) with an Open now filter and "closes before you arrive" warnings (part of item 6; building tunnel-door hours still need walks), smarter search with recents, the simplest-route option (item 17), browser tests in `tests/`, and usage stats on the live site (item 5, Cloudflare Web Analytics).
- Spanish (item 18), a "Leave a note on OpenStreetMap" link with a map-refresh safety check (part of item 11), and sign-in with shared reports and a moderator queue (item 10; shared photos are still to do).
- Items 13–16 below: nearest street corner on each step and the live dot, "✓ checked" or "not confirmed" on every place, arrival and "back by" times with a changeable stop length (and a warning when the tunnels close first), and trips that survive a reload, plus an "A new version is ready · Update" banner.

## Shipped 12/17

- Live closures (item 21): a moderator accepts a "door is blocked" report, taps the closed hallway on a small map, and every phone routes around it until it expires or is reopened. Your own report counts on your phone at once, with no signal or account.
- Admin screen (rest of item 10): people, roles, which business runs which listing, and the activity log, behind a second sign-in step with an authenticator app.
- Businesses can send new hours for their own listing; a moderator publishes them with one tap.
- METRORail stops (first half of item 23): on the map, in search, and the closest one on each route. Garages and hotels followed on 12/22.
- One-tap "Still here" and "Gone" checks in survey mode. A moderator's checks go live for everyone.
- Survey walk planner, and tunnel-door hours in survey mode (the recording half of item 6; warnings and routing need the data first). Checking all 43 connected buildings takes about 200 minutes, so plan on four or five walks.
- Backups an admin can download and the owner can restore, a check-in job that watches the site and the database, and a picture for shared links.

## Shipped 12/18

- Design pass, "follow the signs" (references: Awwwards' map and transit entries). The map now draws each tunnel in its sign color and names it (it had its own palette, so the Loop was blue on the map and red on the signs). New trip box and full-screen search, a route that shows as soon as both ends are known, a route overview that leads with the steps, a walking view built around a large sign instead of an empty photo box, drawn icons instead of emoji, a bundled sign typeface, white buttons, and short transitions. Tunnels with no recorded sign color are gray until a walk records them (item 6's walks can note them).

## Shipped 12/22

- Six street addresses with no directions now have them: 930 Main, 919 Milam, 811 Louisiana, 801 Louisiana, 801 Travis and 1111 Louisiana (`outlines` in `data/signs.json`).
- Every building pair was walked in a test (`tests/routes.test.mjs`). Fixed: "Keep straight" steps that changed nothing, last steps that named the neighbor instead of the destination, signs for McKinney Place Garage while walking away from it, and empty-looking routes between buildings that share a tunnel point.
- A reviewed list of missing businesses (`tools/directory-picks.json`), added with `python tools/add_directory.py`: 62 new places, two closed ones removed and Comerica renamed Fifth Third. Of the 45 maybes, a second look the same day added 15, dropped 7 that closed or are in another building, and left 23 in the file.
- "Which sign do you see?" (walk 12/22: lost under 919 Milam because "turn right" means nothing until you know which way you face). Tap the tunnel names on the sign in front of you and the building or a shop you can see; it says which arrow to follow, which building means you went the wrong way, and restarts the steps from there. On the first, route and walking screens.
- Parking and Hotels chips (rest of item 23): eight public garages and three hotels that a source says connect to the tunnels. Left out until someone checks on foot: the Hobby Center, One Market Square, 2 Houston Center, Highlight and Allen Center garages, 1311 Louisiana (tunnel yes, public parking unclear), and the Four Seasons.
- The link preview picture and the sign-in email match the new look.
- Still to look at on a walk: long ways round between close neighbors, which may be tunnels missing from OpenStreetMap: Alley Theatre to Calpine Center, 801 Travis to the Chase Building Annex, 1001 McKinney to 811 Main, City Hall to One Allen Center.

- (12/23) "Get me outside" (item 20): the closest ways up to the street from your building, or from where you are in the middle of a walk, with the street address you come out at. The two doors that open straight onto the street are always listed. No exit has been checked in person yet.

## Borrowed from other wayfinding apps (scan 12/16)

Feature ideas from rival tunnel, skyway and indoor-map apps and their reviews. Ideas only: never copy their data, maps or branding.

**No new data needed**

13. **Street overhead.** *(shipped 12/16)* Each step and the live dot say which street you're under ("under Main at McKinney"), from the streets already in `houston.json`. Calgary's +15 consultation asked for maps "useful to people who know streets" ([report](https://www.calgary.ca/content/dam/www/uep/facilities/plus-15-wayfinding-what-we-heard.pdf)), and SkyMap shows road names.
14. **"Checked in person" badges.** *(shipped 12/16)* Show "checked 12/16" or "not confirmed" on every place and connection. The old Houston Tunnels app's reviews are mostly about stale listings ([App Store](https://apps.apple.com/us/app/houston-tunnels/id894379931)).
15. **Arrival and "back by" times.** *(shipped 12/16)* "Arrive 12:14 · back at your start by 12:52 if you stay 25 min." This is for lunch trips. SkyMap shows arrival times.
16. **Resume a trip after a reload, plus an update banner.** *(shipped 12/16)* An open route survives the app being closed, and "New map data, tap to update" replaces the silent service-worker swap. Hospital wayfinding apps lose users when trips stop midway.
17. **Simplest route.** *(shipped 12/16)* An option for the fewest turns, staying on the main named tunnels, even if it's a little longer. Toronto's PATH map highlights main routes.
18. **Spanish interface and voice.** *(shipped 12/16)* HallWiz, RESO.City and Gozio offer more than one language.

**Needs walk data**

19. **Restrooms, ATMs and elevators chips** in the category row (Apple Maps indoor Browse, SkyMap, WalkUnderMTL). Washrooms were among the things Calgary respondents most often said were missing.
20. **"Get me outside".** *(shipped 12/23; exits still need checking on walks)* The nearest way up to the street, naming the street. HTX Tunnels claims it. Houston has only two direct street entrances, so the rest go through a lobby.
21. **Closure and detour alerts.** *(shipped 12/17, from shared reports instead of a file)* A small `closures.json` fetched when online, shown as a banner, with closed parts left out of routes. HallWiz pushes out closed sections without an app update. This is separate from regular hours (item 6).
22. **Level cues.** Which elevator button to press, and whether it's stairs or an escalator (Minneapolis tells people to press "SK"). Pairs with item 7.
23. **Nearest METRORail stop** *(shipped 12/17)*, **and garages and hotels connected to the tunnels** *(shipped 12/22)*, for visitors and drivers.
24. **"You may walk through" note.** Tell first-timers that lobbies are open to tunnel walkers on weekdays. A Calgary respondent thought the +15 was private for months. Confirm the wording with Downtown Houston+ first.

**Avoid** (from rival reviews): surprise charges and pop-up ads, a dot that jumps backward (ours already never moves back), drawing unverified links as real (ours are dashed), slow or crashing screens, hidden controls, and color-only cues (our chips keep text).

## Next: quick wins, no new data needed

1. **Share a route.** A link or QR code that opens the same route on someone else's phone. On walk 1, two strangers asked for directions to Chick-fil-A, and this turns that moment into a new user.
2. **Lunch near me.** Shows what's open now near your building, sorted by walking time. Office workers learn their routes within weeks, so "what's open and close" is the reason to keep opening the app.
3. **Tunnel or outside.** Shows the street walking time next to the tunnel time. On walk 1, going outside was faster (7–8 min versus 10). Toronto Path offers "fastest" or "stay inside".
4. **Colored arrow chips and spoken steps.** Each step gets a colored dot matching the sign (red Loop, yellow S. Louisiana and so on), and the app can read each step aloud as you reach it. The W3C recommends landmarks, one action per step, and text plus audio.
5. **Usage stats.** Cloudflare Web Analytics is free, privacy-friendly and cookieless; the CSP needs updating for it. This is how the 3-month "is anyone using it" checkpoint gets measured.

## Needs data from walks

6. **Building hours and closing warnings.** Record each building's tunnel hours (photos of the door signs), warn "this building closes in 20 min", and route around closed segments. Skyway.run and SkyMap both say this is their most valued feature.
7. **Lobby-to-tunnel photos.** "Go down to the tunnel level in 1000 Main" doesn't say where the escalator is. Add one photo per building. Toronto Path's main draw is photos of its 170+ entrances.
8. **Step-free routes.** A toggle that avoids stairs and shows elevators. Many of the north tunnels have stairs that aren't ADA-compliant.
9. **Missing links.** Does the Lamar Tunnel continue west of 1111 Travis? CenterPoint Energy Tower has no tunnel points. Fix these in OpenStreetMap after each walk.

## Bigger pieces (also the portfolio)

10. **Shared reports and photos with moderation.** Supabase with user, moderator, admin and business roles enforced by row-level security. This is the IAM portfolio piece.
11. **Weekly map refresh.** A GitHub Action runs `fetch_osm.py` and `build_data.py` every week and deploys, plus a "Fix this on OpenStreetMap" link in the app (Skyway.run syncs with OSM weekly).
12. **QR "you are here" signs at junctions,** only with building permission. Pair this with the Downtown Houston+ pitch once usage numbers exist.
