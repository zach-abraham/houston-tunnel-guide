// Report dialog: the "Leave a note on OpenStreetMap" link opens where you are.
import { STUBS, planCFA } from "./helpers.mjs";

export default async function (t) {
  await t.preload(STUBS);
  await t.size(375, 812, true);
  await t.goto();
  await t.click("#reportBtn");
  let href = await t.eval(`document.getElementById("osmNote").href`);
  t.ok(/^https:\/\/www\.openstreetmap\.org\/note\/new#map=19\/29\.7\d+\/-95\.3\d+$/.test(href), `no route: note at the map center (${href})`);
  t.ok(await t.eval(`document.getElementById("osmNote").target === "_blank" && document.getElementById("osmNote").rel.includes("noopener")`), "opens in a new tab, safely");
  await t.shot("report-dialog");
  await t.eval(`document.getElementById("report").close()`);

  await planCFA(t);
  await t.click("#startWalk");
  await t.click("#nextStep"); await t.click("#nextStep");
  await t.click("#reportBtn");
  href = await t.eval(`document.getElementById("osmNote").href`);
  const want = await t.eval(`(() => { const s = window.__tunnel.state, p = s.data.nodes[s.route.steps[s.step].node]; return p[0].toFixed(5) + "/" + p[1].toFixed(5); })()`);
  t.ok(href.endsWith(want), `on a route: note at the current step (${want})`);
  await t.eval(`document.getElementById("report").close()`);
  await t.click("#exitWalk");
  await t.click("#clearRoute");
}
