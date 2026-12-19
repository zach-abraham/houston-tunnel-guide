// Sign-color chips, spoken steps, live dot auto-advance and re-route (walk 1: 1000 Main → One Allen Center).
import { STUBS, planCFA, pointAtStep, pointOffRoute } from "./helpers.mjs";

export default async function (t) {
  await t.preload(STUBS);
  await t.size(1280, 800);
  await t.goto();
  const r = await planCFA(t);
  r.steps.forEach((s, i) => t.log(`${i + 1}. [${r.chips[i]}] ${s.text}`));
  const chips = r.chips.join("\n");
  t.ok(/c-red/.test(chips) && /c-yellow/.test(chips) && /c-teal/.test(chips), "red, yellow and teal chips on the route");
  t.ok(r.chips[0] === "(none)" && r.chips.at(-1) === "(none)", "no chip on the go-down and arrive steps");
  r.steps.forEach((s, i) => {
    const m = s.text.match(/the (\w+) arrow signs/);
    if (m) t.ok(r.chips[i].includes(`c-${m[1]}`), `step ${i + 1} chip matches "${m[1]} arrow" in its text`);
  });
  await t.shot("desktop-list");

  // spoken steps
  t.ok((await t.eval(`window.__spoken.length`)) === 0, "nothing spoken before Read aloud is on");
  await t.click("#startWalk");
  t.ok((await t.eval(`window.__spoken.length`)) === 0, "Start is silent while Read aloud is off");
  await t.click("#speakToggle");
  let sp = await t.eval(`window.__spoken.slice()`);
  t.ok(sp.length === 1 && /tunnel level in 1000 Main/.test(sp[0]), `turning it on reads the current step: "${sp[0]}"`);
  t.ok(await t.eval(`document.getElementById("speakToggle").getAttribute("aria-pressed") === "true" && localStorage.getItem("speak") === "1"`), "toggle shows pressed and is remembered");
  await t.click("#nextStep");
  sp = await t.eval(`window.__spoken.slice()`);
  t.ok(sp.length === 2 && /Walk about \d[\d,]* feet\./.test(sp[1]), `I'm here reads the next step with feet: "${sp[1]}"`);

  // live dot jumps to the S. Louisiana step: auto-advance, read aloud with "South"
  const south = r.steps.findIndex((s) => /S\. Louisiana/.test(s.text));
  const p = await pointAtStep(t, south);
  await t.eval(`__geo.push(${p[0]}, ${p[1]}, 10)`);
  await t.sleep(200);
  t.ok((await t.eval(`window.__tunnel.state.step`)) >= south, "live dot advanced to the S. Louisiana step");
  sp = await t.eval(`window.__spoken.slice()`);
  t.ok(/South Louisiana/.test(sp.at(-1)) && sp.length === 3, `reads it once, with "South": "${sp.at(-1)}"`);
  await t.eval(`__geo.push(${p[0]}, ${p[1]}, 10); __geo.push(29.75, -95.37, 120);`);
  t.ok((await t.eval(`window.__spoken.length`)) === 3, "same spot again, or a fuzzy fix, says nothing");

  // off route → re-route → reads the new first step
  const off = await pointOffRoute(t);
  await t.eval(`__geo.push(${off[0]}, ${off[1]}, 10); __geo.push(${off[0]}, ${off[1]}, 10);`);
  t.ok(await t.visible("#reroute"), "two off-route fixes offer Re-route from here");
  // planning from home: a mile away isn't "off the route"
  await t.eval(`__geo.push(29.7420, -95.3770, 7); __geo.push(29.7420, -95.3770, 7);`);
  t.ok(!(await t.visible("#reroute")) && /not near the tunnels yet/.test(await t.text("#liveStatus")), "far from downtown: no off-route warning, just says you're not there yet");
  await t.eval(`__geo.push(${off[0]}, ${off[1]}, 10);`);
  t.ok(!(await t.visible("#reroute")), "back near the tunnels, one fix isn't enough to warn");
  await t.eval(`__geo.push(${off[0]}, ${off[1]}, 10);`);
  t.ok(await t.visible("#reroute"), "a second one is");
  await t.click("#rerouteBtn");
  sp = await t.eval(`window.__spoken.slice()`);
  t.ok(/New route from where you are/.test(sp.at(-1)), `re-route reads the new first step: "${sp.at(-1)}"`);

  // list view auto-advance also speaks
  await t.click("#exitWalk");
  const before = await t.eval(`window.__spoken.length`);
  const p2 = await pointAtStep(t, 2);
  await t.eval(`__geo.push(${p2[0]}, ${p2[1]}, 10)`);
  await t.sleep(100);
  t.ok((await t.eval(`window.__spoken.length`)) === before + 1, "list view auto-advance reads the step too");

  // off again
  await t.click("#startWalk");
  const c0 = await t.eval(`window.__cancels`);
  await t.click("#speakToggle");
  t.ok(await t.eval(`window.__cancels > ${c0} && localStorage.getItem("speak") === "0"`), "turning it off stops speech and is remembered");
  const n0 = await t.eval(`window.__spoken.length`);
  await t.click("#nextStep");
  t.ok((await t.eval(`window.__spoken.length`)) === n0, "with Read aloud off, I'm here says nothing");
  await t.click("#exitWalk");
  await t.click("#clearRoute");

  // phone size, Read aloud remembered as on
  await t.eval(`localStorage.setItem("speak", "1")`);
  await t.size(375, 812, true);
  await t.goto();
  await planCFA(t);
  await t.shot("mobile-list");
  await t.click("#startWalk");
  t.ok((await t.eval(`window.__spoken.length`)) === 1, "Read aloud remembered: Start reads step 1");
  await t.click("#nextStep"); await t.click("#nextStep");
  await t.shot("mobile-walk");
  const fit = await t.eval(`(() => { const h = document.querySelector(".walk-head"); const els = [...h.children].filter((e) => !e.hidden); const tops = els.map((e) => e.getBoundingClientRect().top); return h.scrollWidth <= h.clientWidth && Math.max(...tops) - Math.min(...tops) < 20; })()`);
  t.ok(fit, "walk header (step count, time left) fits on one line at 375 px");
  t.ok(await t.eval(`(() => { const c = document.querySelector("#walkCard .sign").getBoundingClientRect(), n = document.querySelector(".walk-nav").getBoundingClientRect(), b = document.getElementById("sheet").getBoundingClientRect(); return c.left >= b.left && c.right <= b.right && n.left >= b.left && n.right <= b.right && c.width > 300; })()`), "the walking sign and the thumb row stay inside the sheet");
}
