// METRORail stops: on the map, in search, as a destination, and the closest one to where you're going.
import { STUBS, planCFA, clockTo } from "./helpers.mjs";

export default async function (t) {
  await t.preload(STUBS);
  await t.size(375, 812, true);
  await clockTo(t, 3, "11:30");
  const rail = await t.eval(`window.__tunnel.state.rail.map((s) => ({ name: s.name, lines: s.lines, n: s.at.length }))`);
  const named = (n) => rail.find((s) => s.name === n);
  t.ok(named("Main Street Square")?.lines.join() === "Red" && named("Central Station Rusk")?.lines.join() === "Green,Purple" && named("Theater District")?.lines.join() === "Green,Purple", `${rail.length} stops, with their lines`);
  t.ok((await t.eval(`document.querySelectorAll(".rail").length`)) === rail.reduce((n, s) => n + s.n, 0), "every platform is on the map");
  // The map data puts Bell on Bell Street, not two blocks over like OpenStreetMap's own station point.
  const off = await t.eval(`(() => { const s = window.__tunnel.state; const m = (a, b) => Math.hypot((a[0] - b[0]) * 110540, (a[1] - b[1]) * 96600);
    return Math.max(...s.rail.filter((r) => r.lines.includes("Red")).flatMap((r) => r.at.map((p) => Math.min(...s.data.streets.filter((x) => x.name === "Main Street").flatMap((x) => x.line).map((q) => m(p, q)))))); })()`);
  t.ok(off < 90, `Red Line stops sit on Main Street (worst ${Math.round(off)} m from a mapped point)`);

  const search = (q) => t.eval(`(() => { const i = document.getElementById("to"); i.focus(); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event("input")); return [...document.querySelectorAll("#suggest li[data-i]")].map((li) => li.textContent); })()`);
  await t.eval(`window.__tunnel.setFrom("One Allen Center")`);
  for (const q of ["train", "metrorail", "red line", "tren"]) t.ok((await search(q)).some((x) => /^Main Street Square \(METRORail\)/.test(x)), `"${q}" finds the stops`);
  t.ok(/^Bell \(METRORail\)/.test((await search("bell metro"))[0]), "a stop by name");
  const hit = (await search("main street square"))[0];
  t.ok(/^Main Street Square \(METRORail\)\d+ min walk · Red Line · come up at .+, then \d+ min outside$/.test(hit), `result: "${hit}"`);
  await t.shot("mobile-search");
  await t.eval(`document.querySelector("#suggest li[data-i]").click()`); // both ends are known now, so the route shows by itself
  const end = await t.eval(`(() => { const s = window.__tunnel.state.route.steps.at(-1); return { text: s.text, meta: s.meta }; })()`);
  t.ok(/^Go up to the street at .+\. The Main Street Square stop is about \d+ min outside\.$/.test(end.text) && /Red Line/.test(end.meta), `last step: "${end.text}"`);
  t.ok(!(await t.visible("#railNote")), "no extra rail line when you're already going to one");
  await t.shot("mobile-route");

  // it survives a reload, a share link and the recent list like any other destination
  const label = `window.__tunnel.state.to?.label`;
  await t.goto();
  t.ok((await t.eval(label)) === "Main Street Square (METRORail)" && (await t.eval(`window.__tunnel.state.route.steps.at(-1).text`)) === end.text, "the trip comes back after a reload");
  await t.click("#shareRoute");
  const link = await t.eval(`window.__tunnel.state.shareUrl`);
  await t.eval(`document.getElementById("shareDlg").close()`);
  await t.click("#clearRoute");
  await t.goto(link.slice(t.base.length));
  t.ok((await t.eval(label)) === "Main Street Square (METRORail)" && (await t.eval(`window.__tunnel.state.route.steps.at(-1).text`)) === end.text, "a shared link opens the same route");
  await t.click("#clearRoute");
  await search("");
  t.ok(/^Main Street Square \(METRORail\)/.test(await t.text("#suggest li[data-i]")), "it's in the recent list");

  // the closest stop to a normal destination
  await planCFA(t);
  t.ok((await t.visible("#railNote")) && /^METRORail near One Allen Center: .+ \((Red Line|Green and Purple Lines)\), about \d+ min outside\.$/.test(await t.text("#railNote")), `on a route: "${await t.text("#railNote")}"`);
  await t.click("#clearRoute");

  // the sign on the map
  await t.size(1280, 800);
  await t.goto();
  await t.eval(`document.querySelector(".rail").closest(".leaflet-marker-icon").click()`); await t.sleep(400);
  t.ok(/\(METRORail\)/.test(await t.text(".leaflet-popup-content")) && /Line/.test(await t.text(".leaflet-popup-content")), `map sign: "${await t.text(".leaflet-popup-content")}"`);
  const readable = `(() => { const lum = (c) => { const [r, g, b] = c.match(/\\d+/g).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const s = getComputedStyle(document.querySelector(".leaflet-popup-content .btn")), [a, b] = [lum(s.color), lum(s.backgroundColor)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); })()`;
  const contrast = await t.eval(readable);
  t.ok(contrast > 4.5, `its button is readable (contrast ${contrast.toFixed(1)})`);
  await t.shot("desktop-popup");
  await t.eval(`window.__tunnel.setFrom("1000 Main")`);
  await t.click('.leaflet-popup-content [data-act="to"]');
  t.ok(/\(METRORail\)$/.test(await t.eval(label)) && (await t.visible("#result")), "Go here plans the way to it");
  await t.eval(`localStorage.setItem("lang", "es")`);
  await t.goto();
  t.ok(/^Suba a la calle en .+\. La parada .+ está a unos \d+ min por fuera\.$/.test(await t.eval(`window.__tunnel.state.route.steps.at(-1).text`)), "in Spanish too");
  await t.click("#clearRoute");
}
