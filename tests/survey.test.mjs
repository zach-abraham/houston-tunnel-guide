// Survey mode: tunnel-door hours (typed or photographed), the walk plan, and their place in the export.
import { STUBS } from "./helpers.mjs";

export default async function (t) {
  const toast = () => t.text("#toast");
  const type = (sel, v) => t.eval(`document.querySelector(${JSON.stringify(sel)}).value = ${JSON.stringify(v)}`);
  const doors = () => t.eval(`JSON.parse(localStorage.getItem("doorHours") || "{}")`);
  const plan = () => t.eval(`JSON.parse(localStorage.getItem("surveyWalk") || "null")`);
  const fits = (sel) => t.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e.scrollWidth <= e.clientWidth + 1; })()`);
  const START = "Wells Fargo Plaza";
  await t.preload(STUBS);
  await t.size(375, 812, true);
  await t.goto();
  await t.eval(`window.__tunnel.setFrom(${JSON.stringify(START)})`);
  t.ok((await t.text("#surveyWalk")) === "" && !(await t.eval(`!!document.querySelector(".door-row")`)), "survey mode off: no door hours, no walk plan");
  await t.click("#menuBtn"); await t.click("#surveyMode"); await t.eval(`document.getElementById("menu").close()`);

  // ---------------------------------------------------------------- door hours, typed
  t.ok(/not recorded yet/.test(await t.text("#checkHere .door-row")), "the building you're in asks for its door hours");
  await t.click('#checkHere [data-door="type"]');
  t.ok((await t.text("#doorWhere")) === START && (await t.eval(`[...document.querySelectorAll("#doorDays input:checked")].map((x) => x.value).join()`)) === "1,2,3,4,5" && (await t.eval(`document.getElementById("doorOpen").value`)) === "06:00", "the form starts with the usual hours");
  t.ok(await fits("#doorDlg"), "the form fits a phone");
  await t.shot("mobile-door");
  await type("#doorClose", "05:00"); await t.eval(`document.getElementById("doorForm").requestSubmit()`);
  t.ok(/closing time after the opening time/.test(await toast()) && Object.keys(await doors()).length === 0 && (await t.eval(`document.getElementById("doorDlg").open`)), "impossible hours aren't saved, and the form stays open");
  await type("#doorOpen", "06:30"); await type("#doorClose", "18:30"); await type("#doorNote", "Sat 8 <b>to</b> noon");
  await t.eval(`document.getElementById("doorForm").requestSubmit()`); // the Enter key
  const d = (await doors())[START];
  t.ok(JSON.stringify(d.hours) === '{"days":[1,2,3,4,5],"open":"06:30","close":"18:30"}' && /^\d{4}-\d{2}-\d{2}$/.test(d.on) && !(await t.eval(`document.getElementById("doorDlg").open`)), "saves the hours and the day");
  t.ok(/✓ Mon–Fri 6:30 AM–6:30 PM · Sat 8 <b>to<\/b> noon/.test(await t.text("#checkHere .door-row")), `and shows them, the note as plain text: "${(await t.text("#checkHere .door-row small")).trim()}"`);
  await t.click('#checkHere [data-door="type"]');
  t.ok((await t.eval(`document.getElementById("doorClose").value`)) === "18:30", "opening it again shows what you saved");
  await t.click("#doorNone");
  t.ok(await t.eval(`document.getElementById("doorTimes").disabled`), "no hours posted: the times are off");
  await t.eval(`document.getElementById("doorForm").requestSubmit()`);
  t.ok((await doors())[START].none === true && (await doors())[START].hours === null && /no hours posted/.test(await t.text("#checkHere .door-row")), "and that's recorded too");

  // ---------------------------------------------------------------- door hours, photographed
  await t.eval(`window.__tunnel.setFrom("Pennzoil Place")`);
  const photograph = (kind = "image/png") => t.eval(`(async () => {
    document.getElementById("doorPhoto").click = () => {};
    document.querySelector('#checkHere [data-door="photo"]').click();
    const c = document.createElement("canvas"); c.width = 3000; c.height = 2000; c.getContext("2d").fillRect(0, 0, 3000, 2000);
    const blob = ${JSON.stringify(kind)} === "bad" ? new Blob(["not a picture"]) : await new Promise((r) => c.toBlob(r, "image/png"));
    const dt = new DataTransfer(); dt.items.add(new File([blob], "x.png", { type: "image/png" }));
    const i = document.getElementById("doorPhoto"); i.files = dt.files; i.dispatchEvent(new Event("change"));
  })()`);
  const until = async (check) => { for (let i = 0; i < 50 && !(await check()); i++) await t.sleep(100); }; // shrinking a photo takes a moment
  await photograph("bad"); await until(async () => /couldn't/.test(await toast()));
  t.ok(/couldn't be saved/.test(await toast()) && !(await doors())["Pennzoil Place"], "a broken photo says so and records nothing");
  await photograph(); await until(async () => (await doors())["Pennzoil Place"]);
  t.ok((await doors())["Pennzoil Place"].photoOn && !(await doors())["Pennzoil Place"].on && /photo saved, hours not typed in/.test(await t.text("#checkHere .door-row")), "one tap and a photo is enough");
  await t.click('#checkHere [data-door="type"]'); await t.eval(`document.getElementById("doorForm").requestSubmit()`);
  t.ok((await doors())["Pennzoil Place"].photoOn && /6 AM–6 PM · photo/.test(await t.text("#checkHere .door-row")), "typing them later keeps the photo");
  await t.eval(`(() => { const d = JSON.parse(localStorage.getItem("doorHours")); d["Pennzoil Place"] = { hours: null, none: true, on: "2026-12-01", note: "", photoOn: null }; localStorage.setItem("doorHours", JSON.stringify(d)); })()`);
  await photograph(); await until(async () => (await doors())["Pennzoil Place"].photoOn);
  t.ok((await doors())["Pennzoil Place"].none === false && !(await doors())["Pennzoil Place"].on, "photographing a sign takes back \"no hours posted\"");
  await t.click('#checkHere [data-door="type"]'); await t.eval(`document.getElementById("doorForm").requestSubmit()`);
  // hours typed long ago, then a new photo: the old hours keep their own date
  await t.eval(`(() => { const d = JSON.parse(localStorage.getItem("doorHours")); Object.assign(d["Pennzoil Place"], { on: "2026-08-01", photoOn: null }); localStorage.setItem("doorHours", JSON.stringify(d)); })()`);
  await photograph(); await until(async () => (await doors())["Pennzoil Place"].photoOn);
  t.ok((await doors())["Pennzoil Place"].on === "2026-08-01" && /newer photo not typed in/.test(await t.text("#checkHere .door-row")), "a new photo doesn't make old hours look freshly checked");

  // ---------------------------------------------------------------- the walk plan
  await t.eval(`window.__tunnel.setFrom("")`);
  await t.click("#planGo");
  t.ok(/Pick your building/.test(await toast()) && !(await plan()), "a plan needs a starting building");
  await t.eval(`window.__tunnel.setFrom(${JSON.stringify(START)})`);
  const go = async (min) => { await type("#planMin", String(min)); await t.click("#planGo"); return plan(); };
  let p = await go(45);
  t.ok(p.stops.length > 4 && p.total <= 45 && p.walk.length === p.stops.length + 1 && new Set(p.stops).size === p.stops.length, `45 minutes: ${p.stops.length} buildings in ${p.total.toFixed(0)} min`);
  t.ok((await t.eval(`document.querySelectorAll("#surveyWalk .stop").length`)) === p.stops.length && /of \d+ buildings done/.test(await t.text("#planProgress")) && (await t.eval(`document.getElementById("checkHere").hidden`)), "shown as a checklist, in place of the single building");
  t.ok((await t.eval(`document.querySelectorAll("#surveyWalk .stop[open]").length`)) === 1, "with the first stop open");
  const outside = await t.eval(`window.__tunnel.state.tunnelBuildings.find((b) => b.main && !${JSON.stringify(p.stops)}.includes(b.name)).name`);
  await t.eval(`window.__tunnel.setFrom(${JSON.stringify(outside)})`);
  t.ok((await t.visible("#checkHere .door-row")) && (await t.text("#checkHere .door-row")).includes(outside), `a building that isn't on the plan (${outside}) still has its own checks`);
  await t.eval(`window.__tunnel.setFrom(${JSON.stringify(START)})`);
  t.ok(await fits("#surveyWalk"), "and it fits a phone");
  await t.shot("mobile-plan");

  // ticking things off
  const name = p.stops[0], stop = `#surveyWalk .stop[data-stop="0"]`;
  const before = await t.text(`${stop} summary small`);
  for (const id of await t.eval(`[...document.querySelectorAll(${JSON.stringify(`${stop} .check`)})].map((x) => x.dataset.id)`)) await t.click(`${stop} .check[data-id="${id}"] [data-check="here"]`);
  if (await t.eval(`/not recorded/.test(document.querySelector(${JSON.stringify(`${stop} .door-row`)}).textContent)`)) { await t.click(`${stop} [data-door="type"]`); await t.eval(`document.getElementById("doorForm").requestSubmit()`); }
  t.ok(/✓ done/.test(await t.text(`${stop} summary small`)) && !/✓ done/.test(before) && /^1 of/.test(await t.text("#planProgress")), `${name}: "${before}" → done, and the count goes up`);
  t.ok(await t.eval(`document.querySelector(${JSON.stringify(stop)}).open`), "without folding it away under your finger");

  // directions for one leg, then back to the checklist
  const leg = await t.eval(`document.querySelector('#surveyWalk .stop[data-stop="1"] [data-leg]').dataset.leg`);
  await t.eval(`document.querySelector('#surveyWalk [data-leg="${leg}"]').click()`); await t.sleep(300);
  t.ok((await t.eval(`window.__tunnel.state.from.name + " → " + window.__tunnel.state.route.toB.name`)) === `${p.stops[0]} → ${p.stops[1]}`, "Directions opens the route to that stop");
  t.ok(await t.visible("#placesHere .door-row"), "with its door hours at the end");
  await t.click("#startWalk");
  t.ok(await t.visible("#walkCard .door-row"), "and on the step card for the building you're under");
  await t.click("#exitWalk"); await t.click("#clearRoute");
  t.ok((await t.eval(`document.querySelector("#surveyWalk .stop[open]").dataset.stop`)) === "1", "New route brings back the checklist, at the next stop");
  await t.goto();
  t.ok((await plan()).stops.join() === p.stops.join() && /^1 of/.test(await t.text("#planProgress")), "the plan survives a restart");
  await t.eval(`(() => { const x = JSON.parse(localStorage.getItem("surveyWalk")); x.at -= 13 * 3600e3; localStorage.setItem("surveyWalk", JSON.stringify(x)); })()`);
  await t.click("#surveyWalk [data-leg]"); // an app left open overnight
  t.ok(/plan is from earlier/.test(await toast()) && !(await t.visible("#planProgress")) && (await t.visible("#planGo")), "but not into the next day, even if the app stays open");

  // a building whose tunnel point lies under its neighbor: checks go by the route, not the outline
  await t.eval(`window.__tunnel.setFrom("Wells Fargo Plaza"); window.__tunnel.setTo({ type: "building", name: "McKinney Place", label: "McKinney Place" }); window.__tunnel.plan()`);
  await t.click("#startWalk");
  for (let i = await t.eval(`window.__tunnel.state.route.steps.length`); i > 1; i--) await t.click("#nextStep");
  t.ok(/Arrive under McKinney Place/.test(await t.text("#walkCard")) && (await t.eval(`document.querySelector("#walkCard .door-row").dataset.building`)) === "McKinney Place", "arriving at McKinney Place asks about McKinney Place");
  await t.click('[data-survey="place"]');
  t.ok(/McKinney Place/.test(await t.text("#placeWhere")), "and a place added there is saved there");
  await t.eval(`document.getElementById("addPlace").close()`);
  await t.click("#exitWalk"); await t.click("#clearRoute");

  // what's done stays out of the next plan, and so does anything behind a closed passage
  await t.eval(`window.__tunnel.setFrom(${JSON.stringify(START)})`);
  p = await go(0);
  t.ok(!p.stops.includes(name) && p.stops.length > 35, `as long as it takes: ${p.stops.length} buildings, ${p.total.toFixed(0)} min, without the one that's done`);
  const target = "One Allen Center"; // only one way in
  t.ok(p.stops.includes(target), `${target} is in it`);
  await t.eval(`(() => { const s = window.__tunnel.state, b = s.tunnelBuildings.find((x) => x.name === ${JSON.stringify(target)}), ends = Date.now() + 36e5;
    const links = b.nodes.flatMap((n) => s.adj.get(n).flatMap((l) => [+n, +l.to]));
    localStorage.setItem("myClosures", JSON.stringify([{ id: "mine-1", mine: true, links, created_at: new Date(), expires_at: new Date(ends) }])); window.__tunnel.applyLive(); })()`);
  await t.click("#planNew");
  t.ok(!(await plan()) && (await t.visible("#checkHere .door-row")), "Clear this plan goes back to the one building");
  p = await go(0);
  t.ok(!p.stops.includes(target), "a closed passage keeps you from being sent there");
  await t.eval(`localStorage.removeItem("myClosures"); window.__tunnel.applyLive()`);

  // ---------------------------------------------------------------- export
  const file = await t.eval(`(async () => { const real = URL.createObjectURL; let blob; URL.createObjectURL = (b) => { blob = b; return real.call(URL, b); }; HTMLAnchorElement.prototype.click = () => {};
    document.getElementById("exportData").click(); for (let i = 0; i < 60 && !blob; i++) await new Promise((r) => setTimeout(r, 50)); URL.createObjectURL = real; return JSON.parse(await blob.text()); })()`);
  const sign = file.doors.find((x) => x.building === "Pennzoil Place");
  t.ok(sign.hours.close === "18:00" && sign.on === "2026-08-01" && sign.photoOn > sign.on && sign.dataURL.startsWith("data:image/jpeg") && file.doors.find((x) => x.building === START).none === true, "the export has the hours and the photo");
  t.ok(file.photos.length === 0 && /door hours for \d+ buildings/.test(await toast()), "and doesn't count the sign as a step photo");
  const size = await t.eval(`createImageBitmap(new Blob([Uint8Array.from(atob(${JSON.stringify(sign.dataURL.split(",")[1])}), (c) => c.charCodeAt(0))])).then((b) => b.width + "x" + b.height)`);
  t.ok(size === "1600x1067", `photos are shrunk: ${size}`);

  // ---------------------------------------------------------------- Spanish, desktop
  await t.size(1280, 800);
  await t.eval(`localStorage.setItem("lang", "es"); localStorage.removeItem("surveyWalk")`);
  await t.goto();
  await go(30);
  const es = await t.eval(`document.getElementById("surveyWalk").innerText`);
  t.ok(/Recorrido desde/.test(es) && /lugares/.test(es) && !/\b(Directions|places|door hours|walk|done|Type)\b/.test(es), "the plan is in Spanish");
  await t.shot("desktop-plan-es");
  await t.click('#surveyWalk [data-door="type"]');
  t.ok(/La puerta no tiene horario publicado/.test(await t.text("#doorDlg")) && !/\b(Opens|Closes|Note|Save|Cancel)\b/.test(await t.text("#doorDlg")), "so is the form");
}
