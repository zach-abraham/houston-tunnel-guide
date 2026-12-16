# Roadmap

Ideas ranked by value against effort. Sources: walk 1 (12/16), comparable apps (Toronto Path, Skyway.run and SkyMap in Minneapolis, HallWiz), and the W3C's cognitive-accessibility wayfinding guidance.

## Shipped 12/16

- Share a route (link and QR code), Food open near me, and the tunnel-vs-outside time comparison (items 1–3 below).
- Colored arrow chips and spoken steps (item 4): each step shows a chip in its tunnel's sign color with the turn as an arrow, and **Read aloud** in walk view speaks each step as you reach it.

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
