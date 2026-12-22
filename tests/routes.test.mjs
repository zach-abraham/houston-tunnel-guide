// Walk every building pair, both ways, and check that the directions make sense (12/21 route check).
import { STUBS } from "./helpers.mjs";

export default async function (t) {
  await t.preload(STUBS);
  await t.size(1280, 800);
  await t.goto();
  const signs = JSON.parse(t.read("data/signs.json"));

  // One starting building at a time, so the page can catch its breath in between. No map redraws: only the words matter.
  const count = await t.eval(`(() => { const m = window.__tunnel.map; m.fitBounds = m.invalidateSize = () => m; window.__total = {}; return window.__tunnel.state.tunnelBuildings.length; })()`);
  const r = { pairs: 0, routes: 0, bad: {} };
  for (let i = 0; i < count; i++) {
    const one = await t.eval(`(() => {
    const T = window.__tunnel, s = T.state, B = s.tunnelBuildings, a = B[${i}], total = window.__total, bad = { none: [], empty: [], wrongEnd: [], back: [], short: [], uneven: [], cutOff: [], bare: [] };
    let pairs = 0, routes = 0;
    const same = (a, b) => (a || "") === (b || "");
    for (const b of B) {
      if (a === b) continue;
      pairs++; s.route = null;
      T.setFrom(a.name); T.setTo({ type: "building", name: b.name, label: b.name }); T.plan();
      const id = a.name + " → " + b.name, R = s.route;
      if (!R) { if (a.main && b.main) bad.none.push(id); else if (document.getElementById("routeNote").hidden) bad.cutOff.push(id); continue; }
      routes++; total[id] = R.total;
      if (!R.total && !R.steps[0].meta.includes(b.name)) bad.bare.push(id);
      for (const opt of s.routeOpts ? [s.routeOpts.fastest, s.routeOpts.simplest] : [R]) {
        const st = opt.steps, walk = st.filter((x) => x.len != null), last = walk.at(-1);
        if (walk.some((x, i) => i && x.turn === "straight" && x.kind === walk[i - 1].kind && same(x.seg, walk[i - 1].seg))) bad.empty.push(id);
        if (walk.some((x) => x.len < 8 && x !== walk[0] && x !== last)) bad.short.push(id);
        if (walk.some((x) => x.text.includes("toward " + a.name + "."))) bad.back.push(id);
        const toward = last?.text.match(/ toward (.+)\\.$/);
        if ((toward && toward[1] !== b.name) || !st.at(-1).text.includes(b.name)) bad.wrongEnd.push(id);
      }
    }
    if (${i} === B.length - 1) for (const [id, m] of Object.entries(total)) { const other = total[id.split(" → ").reverse().join(" → ")]; if (Math.abs(m - other) > 1) bad.uneven.push(id); }
    return { pairs, routes, bad };
  })()`);
    r.pairs += one.pairs; r.routes += one.routes;
    for (const k in one.bad) (r.bad[k] ||= []).push(...one.bad[k]);
  }
  await t.eval("localStorage.clear()");
  await t.goto(); // a fresh map for the checks below
  t.log(`${r.routes} of ${r.pairs} pairs have a tunnel route`);
  const none = (list) => `${list.length ? `: ${list.length}, e.g. ${list.slice(0, 3).join("; ")}` : ""}`;
  t.ok(!r.bad.none.length, `every pair on the connected network has a route${none(r.bad.none)}`);
  t.ok(!r.bad.cutOff.length, `a pair with no tunnel between them says so${none(r.bad.cutOff)}`);
  t.ok(!r.bad.uneven.length, `the way back is as long as the way there${none(r.bad.uneven)}`);
  t.ok(!r.bad.empty.length, `no "Keep straight" that changes nothing${none(r.bad.empty)}`);
  t.ok(!r.bad.short.length, `no step shorter than a doorway${none(r.bad.short)}`);
  t.ok(!r.bad.bare.length, `buildings that share a tunnel point say there's almost no walk${none(r.bad.bare)}`);
  t.ok(!r.bad.back.length, `no step points toward the building you left${none(r.bad.back)}`);
  t.ok(!r.bad.wrongEnd.length, `the last stretch leads to the destination, not its neighbor${none(r.bad.wrongEnd)}`);

  // Signs that name a place only help on the way to it: past McKinney Place, look for the tunnel's own name.
  const go = (a, b) => t.eval(`(() => { const T = window.__tunnel; T.setFrom(${JSON.stringify(a)}); T.setTo({ type: "building", name: ${JSON.stringify(b)}, label: ${JSON.stringify(b)} }); T.plan();
    return { steps: T.state.route.steps.map((x) => x.text).join(" | "), chips: [...document.querySelectorAll("#steps .sign-chip .label")].map((x) => x.textContent).join(" | "), strip: document.getElementById("signStrip").textContent }; })()`);
  const { sign, away, leadsTo } = signs.segments["East McKinney Tunnel"];
  const there = await go("1001 McKinney", leadsTo), back = await go(leadsTo, "1001 McKinney");
  t.log(there.steps); t.log(back.steps);
  t.ok(there.steps.includes(sign) && there.chips.includes(sign) && !there.steps.includes(away), `toward ${leadsTo}: ${sign}`);
  t.ok(back.steps.includes(away) && back.chips.includes(away) && !(back.steps + back.chips + back.strip).includes(sign), `away from ${leadsTo}: ${away}, in the steps, the chips and the strip`);
  const read = await go("919 Milam", "1000 Main");
  t.log(read.steps);
  t.ok(read.steps.includes("green arrow signs for E. McKinney Tunnel"), "under 919 Milam: the wording on the sign there");
  t.ok((await go("919 Milam", "Bank of America Tower")).steps.includes("orange arrow signs for N. Travis Tunnel"), "N. Travis Tunnel is orange");
  await go(leadsTo, "1001 McKinney");
  await t.eval(`document.getElementById("startWalk").click(); document.getElementById("nextStep").click()`);
  t.ok((await t.text("#walkCard")).includes(away), "and on the big walking sign");
  await t.click("#exitWalk");

  // A business with a known floor and suite says so where you arrive.
  const meta = await t.eval(`(() => { const T = window.__tunnel, s = T.state;
    s.places.push({ id: "x", name: "Test Diner", category: "Food", building: "609 Main", level: "street", suite: "175", hours: null, checked: null }, { id: "y", name: "Test Cafe", category: "Food", building: "919 Milam", level: "tunnel", hours: null, checked: null });
    return ["Test Diner", "Test Cafe"].map((n) => { const p = s.places.find((x) => x.name === n); T.setFrom("1000 Main"); T.setTo({ type: "place", name: p.building, label: n }); T.plan(); return s.route.steps.at(-1).meta; }); })()`);
  t.log(meta.join(" | "));
  t.ok(/Street level: go up/.test(meta[0]) && /Suite 175/.test(meta[0]) && /^Tunnel level · Not confirmed/.test(meta[1]), "arrival names the floor and suite");
  await t.click("#clearRoute");
}
