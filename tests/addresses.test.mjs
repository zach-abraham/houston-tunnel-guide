// Every business has to lead somewhere: its building must be one the app can route to.
// Until 12/21, 14 businesses were filed under a street address the map had no building for (no directions),
// and the five at 1001 McKinney were filed under McKinney Place, the garage across Main Street.
import { STUBS } from "./helpers.mjs";

export default async function (t) {
  await t.preload(STUBS);
  await t.size(375, 812, true);
  await t.goto();

  const signs = JSON.parse(t.read("data/signs.json")), map = JSON.parse(t.read("data/houston.json"));
  const outline = new Map(map.buildings.map((b) => [b.id, b]));
  for (const [id, link] of Object.entries(signs.outlines)) {
    const b = outline.get(id), name = signs.buildingNames[b?.name] || b?.name;
    t.ok(b?.tunnel && (!link.name || link.name === b.name) && link.addresses.length && link.evidence, `${link.addresses[0]} is linked to an outline over a tunnel (${name})`);
  }

  const lost = await t.eval(`(() => { const s = window.__tunnel.state, names = new Set(s.tunnelBuildings.map((b) => b.name)); return s.places.filter((p) => !names.has(p.building)).map((p) => p.name + " @ " + p.building); })()`);
  t.ok(lost.length === 0, `every business is in a building the app knows${lost.length ? `: ${lost.join(", ")}` : ""}`);

  // From 1000 Main (on the connected network), each business gives a real route.
  const noRoute = await t.eval(`(() => { const T = window.__tunnel, s = T.state, bad = [];
    for (const p of s.places) { if (p.building === "1000 Main") continue;
      T.setFrom("1000 Main"); T.setTo({ type: "place", name: p.building, label: p.name }); T.plan();
      const last = s.route?.steps.at(-1);
      if (last?.kind !== "arrive" || !last.text.includes(p.building)) bad.push(p.name + " @ " + p.building); }
    return bad; })()`);
  t.ok(noRoute.length === 0, `every business can be walked to from 1000 Main${noRoute.length ? `: not ${noRoute.join(", ")}` : ""}`);

  // The three that were wrong or missing, by name
  const goTo = (name) => t.eval(`(() => { const T = window.__tunnel, s = T.state, p = s.places.find((x) => x.name === ${JSON.stringify(name)});
    T.setFrom("The Shops at Houston Center"); T.setTo({ type: "place", name: p.building, label: p.name }); T.plan();
    return { building: p.building, end: s.data.nodes[s.route.path.at(-1)], total: Math.round(s.route.total) }; })()`);
  const deli = await goTo("Deli Deluxe"), star = await goTo("Star Chef"), rose = await goTo("R.Rose Clothier");
  t.log(JSON.stringify({ deli, star, rose }));
  t.ok(deli.building === "1001 McKinney" && star.building === "McKinney Place" && rose.building === "919 Milam", "1001 McKinney, 930 Main and 919 Milam are three different buildings");
  t.ok(deli.total < star.total, "coming from Houston Center you reach 1001 McKinney before McKinney Place");

  // An address finds its building
  for (const [q, want] of [["930 Main", "McKinney Place"], ["1001 McKinney", "1001 McKinney"], ["1111 Louisiana", "CenterPoint Energy Tower (1111 Louisiana)"], ["801 Travis", "801 Travis"]]) {
    await t.eval(`(() => { window.__tunnel.setTo(null); document.getElementById("toBtn").click(); const i = document.getElementById("to"); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    await t.sleep(250);
    const list = await t.text("#suggest");
    t.ok(list.includes(want), `searching "${q}" offers ${want}`);
    await t.click("#searchBack"); await t.sleep(250);
  }
  await t.eval(`(() => { const T = window.__tunnel; T.setFrom("1000 Main"); T.setTo({ type: "building", name: "919 Milam", label: "919 Milam" }); T.plan(); })()`);
  await t.sleep(500);
  await t.shot("milam");
  await t.click("#clearRoute");
}
