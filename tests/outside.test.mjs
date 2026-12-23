// "Get me outside" (ROADMAP 20): the closest ways up to the street, from a building or in the middle of a walk.
import { STUBS, planCFA, pointAtStep, clockTo } from "./helpers.mjs";

export default async function (t) {
  await t.preload(STUBS);
  await t.size(375, 812, true);
  await clockTo(t, 3, "11:30");
  const open = () => t.eval(`[...document.querySelectorAll("#sheet [data-outside]")].find((b) => b.offsetParent).click()`);
  const rows = () => t.eval(`[...document.querySelectorAll("#outPick [data-exit]")].map((b) => ({ name: b.dataset.exit, text: b.innerText.replace(/\\s+/g, " ") }))`);
  const pick = (name) => t.eval(`[...document.querySelectorAll("#outPick [data-exit]")].find((b) => b.dataset.exit === ${JSON.stringify(name)}).click()`);
  const route = () => t.eval(`(() => { const r = window.__tunnel.state.route; return { node: r.path[0], to: r.toB.name, s: r.steps.map((x) => x.text), last: r.steps.at(-1).meta }; })()`);
  const DOORS = ["Wells Fargo Plaza", "McKinney Place"];

  // ---- no building picked yet: ask where they are, then show the list
  t.ok(await t.visible("#planner [data-outside]"), "the button is on the first screen");
  await t.shot("home");
  await open();
  t.ok((await t.visible("#fromPane")) && !(await t.visible("#outPick")), "with no start, it asks where you are");
  await t.eval(`document.querySelector('#fromList li[data-name="1000 Main"]').click()`);
  t.ok((await t.visible("#outTitle")) && !(await t.visible("#fromPane")), "then shows the ways up");
  let l = await rows();
  t.log(l.map((x) => x.text).join(" | "));
  t.ok(l[0].name === "1000 Main" && /Right above you/.test(l[0].text), "your own building comes first");
  t.ok(l.length >= 4 && l.every((x) => /· (\d+ \w+|nearest (corner|street): )/.test(x.text)), "each says which street it comes out on");
  t.ok(DOORS.every((d) => /straight onto the street/.test(l.find((x) => x.name === d)?.text || "")), "the two doors straight onto the street are always listed");
  t.ok(l.filter((x) => /straight onto/.test(x.text)).length === 2, "and only those two say so");
  t.ok(/930 Main Street/.test(l.find((x) => x.name === "McKinney Place").text), "McKinney Place comes out on Main, not at the corner over its tunnel point");
  t.ok(!/locked/.test(await t.text("#outPick")), "no locked-door warning during tunnel hours");
  t.ok((await t.eval(`document.documentElement.scrollWidth - innerWidth`)) <= 0, "nothing runs off a phone screen");
  await t.sleep(300);
  await t.shot("list");
  await pick("1000 Main");
  let r = await route();
  t.ok(r.s.length === 1 && r.s[0] === "Go up to the street in 1000 Main." && /lobby/.test(r.last) && /not confirmed/i.test(r.last), `right above: "${r.s[0]} ${r.last}"`);
  await t.click("#clearRoute");
  await open();
  await pick("Wells Fargo Plaza");
  r = await route();
  t.ok(r.to === "Wells Fargo Plaza" && r.s.at(-1) === "Go up to the street in Wells Fargo Plaza." && /straight onto the street/.test(r.last), "a street door gets steps and says so");
  t.ok(!(await t.visible("#backBy")) && !(await t.eval(`document.getElementById("outside").textContent`)), "no 'back by' time or street comparison on a way out");
  t.ok(!(await t.eval(`(localStorage.getItem("recent") || "").includes("Wells Fargo")`)), "a way out isn't kept as a recent place");
  await t.goto();
  t.ok((await route()).s.at(-1) === "Go up to the street in Wells Fargo Plaza.", "a reload brings it back");
  await t.click("#clearRoute");

  // ---- in the middle of a walk
  await planCFA(t);
  await t.click("#startWalk");
  await t.click("#nextStep");
  await t.click("#nextStep");
  const [sign, out] = await t.eval(`["lost", "outside"].map((k) => { const r = document.querySelector("#walk [data-" + k + "]").getBoundingClientRect(), n = document.querySelector(".walk-nav").getBoundingClientRect(); return r.top > 0 && r.bottom < n.top && r.height >= 44 && r.right <= document.getElementById("walkCard").getBoundingClientRect().right + 1; })`);
  t.ok(sign && out, "both help buttons are in view and big enough while walking");
  await t.sleep(300);
  await t.shot("walk");
  const before = await t.eval(`window.__tunnel.state.route.path.join()`), at = await t.eval(`String(window.__tunnel.state.route.steps[window.__tunnel.state.step].node)`);
  await open();
  await t.eval("history.back()");
  await t.sleep(300);
  t.ok((await t.visible("#walk")) && (await t.eval(`window.__tunnel.state.route.path.join()`)) === before, "Back keeps the walk");
  await open();
  l = await rows();
  t.log(l.map((x) => x.text).join(" | "));
  const far = l.find((x) => !/Right above/.test(x.text));
  await pick(far.name);
  r = await route();
  t.log(r.s.join(" | "));
  t.ok(r.node === at && r.to === far.name && /^Start where you are/.test(r.s[0]), "the way out starts at the step you'd reached");
  t.ok((await t.visible("#walk")) && (await t.text("#walkCount")).startsWith("Step 1 of"), "and you keep walking");

  // ---- a good live position beats the step
  await t.click("#exitWalk");
  await t.click("#clearRoute");
  await planCFA(t);
  await t.click("#startWalk");
  const p = await pointAtStep(t, 3);
  await t.eval(`window.__geo.push(${p[0]}, ${p[1]}, 10)`);
  await t.eval(`window.__tunnel.state.step = 0`);
  await open();
  await pick((await rows()).find((x) => !/Right above/.test(x.text)).name);
  const d = await t.eval(`(() => { const q = window.__tunnel.state.route.coords[0]; return Math.hypot((q[0] - ${p[0]}) * 110540, (q[1] - ${p[1]}) * 96600); })()`);
  t.ok(d < 60, `with a good location it starts there (${Math.round(d)} m away)`);

  // ---- from every tunnel point, there is a way out, sorted, that a route can follow
  const bad = await t.eval(`(() => { const T = window.__tunnel, bad = []; for (const n of T.state.adj.keys()) {
    const x = T.exits({ nodes: [n], under: "" }); if (!x.length) bad.push(n); if (x.some((e, i) => i && x[i - 1].cost > e.cost)) bad.push("order " + n); } return bad; })()`);
  t.ok(!bad.length, `every tunnel point has a way out${bad.length ? `: ${bad.join()}` : ""}`);

  // ---- after hours, in Spanish, and on a wide screen
  await clockTo(t, 3, "20:30");
  if (await t.visible("#exitWalk")) await t.click("#exitWalk");
  await t.click("#clearRoute");
  await open();
  t.ok(/some doors may be locked/.test(await t.text("#outPick")), "after hours it warns about locked doors");
  await t.click("#searchBack");
  await t.eval(`localStorage.setItem("lang", "es")`);
  await t.goto();
  await open();
  const es = await t.eval(`document.getElementById("search").innerText`);
  t.ok(/salir a la calle/.test(es) && !/\b(street|walk|corner|above|lobby|doors|Opens|Closest)\b/.test(es), "all in Spanish");
  await t.click("#searchBack");
  await t.eval(`window.__tunnel.setFrom("1000 Main")`);
  await planCFA(t);
  await t.click("#startWalk");
  t.ok(await t.eval(`[...document.querySelectorAll(".lost-row button")].every((b) => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().right <= document.getElementById("walkCard").getBoundingClientRect().right + 1)`), "the walking buttons fit in Spanish");
  await t.shot("walk-es");
  await t.click("#exitWalk");
  await t.click("#clearRoute");
  await t.eval(`localStorage.setItem("lang", "en")`);
  await t.size(1280, 800);
  await t.goto();
  await open();
  t.ok((await rows()).length >= 4, "works on a wide screen");
  await t.sleep(300);
  await t.shot("wide");
}
