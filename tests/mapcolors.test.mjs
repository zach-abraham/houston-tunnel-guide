// The map draws each tunnel in the arrow color of its own signs, the same color as the step chips.
// (Until 12/18 the map had its own palette: the Loop was blue on the map and red on the signs.)
import { STUBS } from "./helpers.mjs";

export default async function (t) {
  await t.preload(STUBS);
  await t.size(375, 812, true);
  await t.goto();
  const signs = JSON.parse(t.read("data/signs.json")).segments;
  // Every solid piece of every tunnel on the map, by tunnel name -> the colors it's drawn in.
  const drawn = await t.eval(`(() => { const out = {}; window.__tunnel.state.layers.tunnels.eachLayer((l) => { if (l.options.dashArray) return; (out[l.options.tunnel] ||= new Set()).add(l.options.color); }); return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v]])); })()`);
  // What the step chip for a sign color looks like.
  const chip = (c) => t.eval(`(() => { const e = document.createElement("span"); e.className = "sign-chip c-${c}"; e.innerHTML = '<span class="mark">x</span>'; document.body.append(e); const v = getComputedStyle(e.querySelector(".mark")).backgroundColor; e.remove(); return v; })()`);
  const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`; };
  const signed = Object.entries(signs).filter(([, s]) => s.color);
  t.ok(signed.length >= 5, `${signed.length} tunnels have a recorded sign color`);
  for (const [name, s] of signed) {
    const colors = drawn[name] || [];
    t.ok(colors.length === 1 && rgb(colors[0]) === (await chip(s.color)), `${name}: drawn ${s.color} like its signs and chips (${colors.join()})`);
  }
  const plain = Object.entries(drawn).filter(([name]) => name && !signs[name]?.color);
  const gray = new Set(plain.flatMap(([, c]) => c));
  t.ok(plain.length > 0 && gray.size === 1 && !signed.some(([name]) => drawn[name]?.includes([...gray][0])), `${plain.length} tunnels with no recorded sign color share one gray (${[...gray].join()})`);

  // Each tunnel is named on the map, once, with its color beside the name.
  const labels = async () => t.eval(`[...document.querySelectorAll(".tunnel-label")].map((e) => ({ text: e.textContent, color: e.querySelector("i").style.backgroundColor, r: (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(e.getBoundingClientRect()) }))`);
  const names = Object.keys(drawn).filter((n) => /\bTunnel\b/.test(n)); // not the passages named after a building
  const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  let seen = new Set();
  for (const [lat, lng, zoom] of [[29.7585, -95.3665, 16], [29.7600, -95.3640, 16], [29.7585, -95.3665, 16.5], [29.7572, -95.3690, 17]]) {
    await t.eval(`void window.__tunnel.map.setView([${lat}, ${lng}], ${zoom}, { animate: false })`); await t.sleep(400);
    const shown = await labels();
    if (!seen.size) {
      t.ok(shown.length === names.length && shown.some((l) => l.text === "Loop") && shown.some((l) => l.text === "Lamar"), `${shown.length} tunnel names on the map (${shown.map((l) => l.text).join(", ")})`);
      t.ok(shown.find((l) => l.text === "Loop").color === (await chip("red")), "the Loop's name carries its red");
    }
    const onScreen = shown.filter((l) => l.r.right > 0 && l.r.left < 375 && l.r.bottom > 0 && l.r.top < 812);
    for (const l of onScreen) seen.add(l.text);
    const clashes = onScreen.flatMap((a, i) => onScreen.slice(i + 1).filter((b) => hit(a.r, b.r)).map((b) => `${a.text}/${b.text}`));
    t.ok(clashes.length === 0, `zoom ${zoom}: ${onScreen.length} names in view, none overlapping${clashes.length ? ": " + clashes.join(", ") : ""}`);
    await t.shot(`names-${zoom}-${Math.round(lat * 1e4) % 100}`);
  }
  t.ok(["Loop", "Lamar", "South Louisiana", "West Dallas", "East McKinney"].every((n) => seen.has(n)), `the tunnels with sign colors show their names around the core (${[...seen].join(", ")})`);
  await t.eval(`void window.__tunnel.map.setView([29.7585, -95.3655], 15, { animate: false })`); await t.sleep(400);
  t.ok((await labels()).length === 0, "zoomed far out, the names step aside");

  // A route still dims the other tunnels and New route brings the colors back.
  await t.eval(`(() => { const T = window.__tunnel; T.setFrom("One Shell Plaza"); T.setTo({ type: "building", name: "Pennzoil Place", label: "Pennzoil Place" }); T.plan(); })()`);
  await t.click("#clearRoute");
  const after = await t.eval(`(() => { let c = null; window.__tunnel.state.layers.tunnels.eachLayer((l) => { if (l.options.tunnel === "Tunnel Loop" && !l.options.dashArray) c = [l.options.color, l.options.opacity]; }); return c; })()`);
  t.ok(rgb(after[0]) === (await chip("red")) && after[1] > 0.9, "after a route, the Loop is back to full red");
}
