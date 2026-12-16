// Street corners, checked badges, arrival/back-by times, trip resume, and the update banner.
import { STUBS, planCFA, pointOffRoute, clockMin } from "./helpers.mjs";

export default async function (t) {
  await t.preload(STUBS);
  await t.size(1280, 800);
  await t.goto();

  // ---------- nearest street corner
  const { steps } = await planCFA(t);
  const metas = steps.map((s) => s.meta);
  metas.forEach((m, i) => t.log(`${i + 1}. ${m}`));
  const corners = metas.slice(1, -1).map((m) => (m.match(/nearest (?:corner|street): ([A-Z][\w. ]+( & [A-Z][\w. ]+)?)$/) || [])[1] || "");
  t.ok(corners[0] && corners.filter(Boolean).length >= 5, `${corners.filter(Boolean).length} steps name the street (only when it changes)`);
  t.ok(corners.every((s, i) => !s || s !== corners.slice(0, i).filter(Boolean).pop()), "never the same corner twice in a row");
  t.ok(corners.filter((s) => s.includes(" & ")).every((s) => { const [a, b] = s.split(" & "); return a < b; }), "corners read alphabetically");
  t.ok(!metas.join(" ").includes(" Street"), 'short names ("Main", not "Main Street")');
  const mid = await t.eval(`(() => { const R = window.__tunnel.state.route; return R.coords[Math.floor(R.coords.length / 2)]; })()`);
  await t.eval(`__geo.push(${mid[0]}, ${mid[1]}, 10)`);
  const live = await t.text("#liveStatus");
  t.ok(/on route · nearest (corner|street): /.test(live), `live dot names the street: "${live}"`);

  // ---------- checked badges
  const panel = await t.text("#placesHere");
  t.ok(/✓ checked 12\/16/.test(panel) && /not confirmed/.test(panel), "building panel shows ✓ checked and not confirmed");
  t.ok(/Checked in person 12\/16/.test(metas.at(-1)), `arrive step: "${metas.at(-1)}"`);
  await t.eval(`(() => { const i = document.getElementById("to"); i.value = "chick"; i.dispatchEvent(new Event("input")); })()`);
  const sugg = await t.eval(`[...document.querySelectorAll("#suggest li small")].map((s) => s.textContent)`);
  t.ok(sugg.length && sugg.every((s) => /✓ checked|not confirmed/.test(s)), `search shows badges: ${sugg[0]}`);

  // ---------- arrival and back-by
  await planCFA(t);
  const dist = await t.text("#sumDist"), back = await t.text("#backBy");
  t.log(dist, "|", back);
  t.ok(/^[\d,]+ ft · arrive \d{1,2}:\d{2} [AP]M$/.test(dist), "summary shows the arrival time");
  t.ok(/^Back at 1000 Main by \d{1,2}:\d{2} [AP]M with a 30 min stop/.test(back), "back-by line with a 30 min stop");
  await t.click("#backBy [data-stay]");
  const back45 = await t.text("#backBy");
  t.ok(/45 min stop/.test(back45) && (clockMin(back45) - clockMin(back) + 1440) % 1440 === 15, `stop chip → 45 min, back-by moves 15 min`);
  t.ok(await t.eval(`localStorage.getItem("stay") === "45"`), "stop length is remembered");
  for (let i = 0; i < 3; i++) await t.click("#backBy [data-stay]");
  t.ok(/30 min stop/.test(await t.text("#backBy")), "chip wraps 60 → 15 → 30");

  // ---------- trip resume
  await t.click("#startWalk");
  for (let i = 0; i < 3; i++) await t.click("#nextStep");
  await t.goto();
  let st = await t.eval(`({ step: window.__tunnel.state.step, walk: !document.getElementById("walk").hidden, toast: document.getElementById("toast").textContent, spoken: window.__spoken.length })`);
  t.ok(st.walk && st.step === 3, `reload resumes walk view at step ${st.step + 1}`);
  t.ok(/Picked up your trip/.test(st.toast) && st.spoken === 0, "says so, and doesn't talk on reload");
  await t.click("#exitWalk");
  await t.goto();
  st = await t.eval(`({ step: window.__tunnel.state.step, result: !document.getElementById("result").hidden, active: document.querySelector("#steps li.active")?.dataset.i })`);
  t.ok(st.result && st.step === 3 && st.active === "3", "list view comes back with the same step highlighted");
  const off = await pointOffRoute(t);
  await t.eval(`__geo.push(${off[0]}, ${off[1]}, 10); __geo.push(${off[0]}, ${off[1]}, 10);`);
  await t.click("#rerouteBtn");
  const first = await t.eval(`window.__tunnel.state.route.steps[0].text`);
  t.ok(await t.eval(`document.getElementById("backBy").hidden`), "no back-by line on a re-route");
  await t.goto();
  t.ok((await t.eval(`window.__tunnel.state.route?.steps[0].text`)) === first, `re-routed trip resumes: "${first}"`);
  await t.click("#clearRoute");
  await t.goto();
  t.ok(await t.eval(`!document.getElementById("planner").hidden && !window.__tunnel.state.route && !localStorage.getItem("trip")`), "after New route, a reload starts fresh");
  await planCFA(t);
  await t.eval(`(() => { const x = JSON.parse(localStorage.getItem("trip")); x.at -= 4 * 3600e3; localStorage.setItem("trip", JSON.stringify(x)); })()`);
  await t.goto();
  t.ok(await t.eval(`!window.__tunnel.state.route`), "a trip older than 3 hours isn't resumed");
  await planCFA(t);
  await t.goto("?from=One%20Allen%20Center&to=1000%20Main");
  t.ok((await t.eval(`window.__tunnel.state.route?.toB.name`)) === "1000 Main", "a shared link wins over a saved trip");
  await t.click("#clearRoute");

  // ---------- closing-time warning: clock set to 5:45 PM Central (weekdays only)
  const now = await t.eval(`(() => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    return { day: p.weekday, shift: ((17 * 60 + 45) - (+p.hour * 60 + +p.minute)) * 60000 }; })()`);
  if (["Sat", "Sun"].includes(now.day)) t.log("(weekend: closing-time check skipped)");
  else {
    await t.eval(`sessionStorage.setItem("__shift", "${now.shift}")`);
    await t.goto();
    await planCFA(t);
    const late = await t.text("#backBy");
    t.ok(/tunnels close at 6 PM/.test(late), `warns the tunnels close first: "${late}"`);
    await t.eval(`sessionStorage.removeItem("__shift")`);
    await t.click("#clearRoute");
  }

  // ---------- update banner, with a real new service-worker version
  await t.goto();
  await t.eval(`navigator.serviceWorker.ready.then(() => true)`);
  await t.goto();
  t.ok(await t.eval(`!!navigator.serviceWorker.controller`), "page is controlled by the service worker");
  await planCFA(t);
  await t.click("#startWalk"); await t.click("#nextStep");
  t.ok(!(await t.visible("#updateBar")), "no banner before there's an update");
  t.override("/sw.js", t.read("sw.js").replace(/const VERSION = "([^"]+)";/, 'const VERSION = "$1-next";'));
  await t.eval(`navigator.serviceWorker.getRegistration().then((r) => r.update())`);
  await t.eval(`new Promise((res, rej) => { const t0 = Date.now(); const w = () => !document.getElementById("updateBar").hidden ? res() : Date.now() - t0 > 20000 ? rej(new Error("no banner")) : setTimeout(w, 200); w(); })`);
  t.ok(true, "a new version shows 'A new version is ready'");
  await t.size(375, 812, true);
  await t.sleep(200);
  t.ok(await t.eval(`(() => { const r = document.getElementById("updateBar").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })()`), "banner fits at 375 px");
  await t.shot("mobile-update-banner");
  await t.eval(`document.getElementById("updateBtn").click()`);
  await t.sleep(1500); await t.ready();
  st = await t.eval(`({ walk: !document.getElementById("walk").hidden, step: window.__tunnel.state.step, bar: !document.getElementById("updateBar").hidden })`);
  t.ok(st.walk && st.step === 1 && !st.bar, "Update reloads and the trip comes back at the same step");
  await t.click("#exitWalk");
  t.ok(await t.eval(`document.getElementById("backBy").getBoundingClientRect().right <= innerWidth`), "back-by line fits at 375 px");
  await t.shot("mobile-result");
}
