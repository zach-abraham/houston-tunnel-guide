// Fastest | Simplest: offered only when a route with fewer turns exists and isn't much longer.
import { STUBS } from "./helpers.mjs";

export default async function (t) {
  await t.preload(STUBS);
  await t.size(1280, 800);
  await t.goto();

  // Survey building pairs on the connected network: how often is there a simpler option?
  const survey = await t.eval(`(() => {
    const T = window.__tunnel, s = T.state, main = s.tunnelBuildings.filter((b) => b.main).map((b) => b.name);
    let pairs = 0, offered = 0, example = null;
    for (const a of main) for (const b of main) {
      if (a === b) continue;
      T.setFrom(a); T.setTo({ type: "building", name: b, label: b }); T.plan();
      if (!s.route?.steps.length) continue;
      pairs++;
      const o = s.routeOpts;
      if (o) {
        offered++;
        const turns = (k) => o[k].steps.filter((x) => x.turn && x.turn !== "straight").length;
        const gain = turns("fastest") - turns("simplest");
        if (!example || gain > example.gain) example = { from: a, to: b, gain, fast: [Math.round(o.fastest.total), turns("fastest")], simple: [Math.round(o.simplest.total), turns("simplest")] };
      }
    }
    return { pairs, offered, example };
  })()`);
  t.log(`simplest offered for ${survey.offered} of ${survey.pairs} building pairs; best example:`, JSON.stringify(survey.example));
  t.ok(survey.offered > 0 && survey.example, "some routes have a simpler option");
  t.ok(survey.offered < survey.pairs, "most routes don't (no toggle when there's no real choice)");

  // The best example: toggle shows, Fastest by default
  const { from, to } = survey.example;
  await t.eval(`window.__tunnel.setFrom(${JSON.stringify(from)}); window.__tunnel.setTo({ type: "building", name: ${JSON.stringify(to)}, label: ${JSON.stringify(to)} }); window.__tunnel.plan();`);
  t.ok(await t.visible("#routeModes"), `${from} → ${to}: Fastest | Simplest shown`);
  const modes = () => t.eval(`[...document.querySelectorAll("#routeModes [data-mode]")].map((b) => ({ mode: b.dataset.mode, pressed: b.getAttribute("aria-pressed"), text: b.textContent }))`);
  let m = await modes();
  t.log(m.map((x) => `${x.mode}${x.pressed === "true" ? "*" : ""}: ${x.text}`).join(" | "));
  t.ok(m[0].pressed === "true" && m[1].pressed === "false", "Fastest is the default");
  const fastPath = await t.eval(`window.__tunnel.state.route.path.join()`);
  await t.click('#routeModes [data-mode="simplest"]');
  m = await modes();
  const simplePath = await t.eval(`window.__tunnel.state.route.path.join()`);
  t.ok(m[1].pressed === "true" && simplePath !== fastPath, "tapping Simplest switches the route");
  const turnsNow = await t.eval(`window.__tunnel.state.route.steps.filter((x) => x.turn && x.turn !== "straight").length`);
  t.ok(turnsNow === survey.example.simple[1] && turnsNow < survey.example.fast[1], `fewer turns: ${survey.example.fast[1]} → ${turnsNow}`);
  t.ok(await t.eval(`localStorage.getItem("routeMode") === "simplest"`), "the choice is remembered");
  await t.shot("desktop-simplest");
  await t.goto();
  t.ok((await t.eval(`window.__tunnel.state.route?.path.join()`)) === simplePath, "a reload keeps the simplest route");
  await t.click('#routeModes [data-mode="fastest"]');
  t.ok((await t.eval(`window.__tunnel.state.route.path.join()`)) === fastPath, "back to Fastest");

  // a route with no real choice shows no toggle
  const plain = await t.eval(`(() => { const T = window.__tunnel, s = T.state, main = s.tunnelBuildings.filter((b) => b.main).map((b) => b.name);
    for (const a of main) for (const b of main) { if (a === b) continue; T.setFrom(a); T.setTo({ type: "building", name: b, label: b }); T.plan(); if (s.route?.steps.length > 2 && !s.routeOpts) return [a, b]; } })()`);
  t.ok(plain && !(await t.visible("#routeModes")), `${plain?.join(" → ")}: no toggle`);

  await t.size(375, 812, true);
  await t.eval(`window.__tunnel.setFrom(${JSON.stringify(from)}); window.__tunnel.setTo({ type: "building", name: ${JSON.stringify(to)}, label: ${JSON.stringify(to)} }); window.__tunnel.plan();`);
  t.ok(await t.eval(`document.getElementById("routeModes").getBoundingClientRect().right <= innerWidth`), "toggle fits at 375 px");
  await t.shot("mobile-modes");
  await t.click("#clearRoute");
}
