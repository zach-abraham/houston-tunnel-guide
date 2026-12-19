// The 12/18 redesign ("follow the signs"): trip box and search screen, a route that shows at once, the route
// overview's order, the walking sign, drawn icons, the bundled typeface.
import { STUBS, clockTo } from "./helpers.mjs";

const box = (sel) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: r.width, h: r.height }; })()`;

export default async function (t) {
  await t.preload(STUBS);
  await t.size(375, 812, true);
  await clockTo(t, 3, "11:30"); // Wednesday, late morning: tunnels open
  await t.eval(`localStorage.clear()`);
  await t.goto();

  // ---- home: one trip box, no "Get directions" button, icons drawn
  t.ok((await t.text("#fromText")) === "Pick your building" && (await t.text("#toText")) === "Where to?" && !(await t.eval(`!!document.getElementById("go")`)), "home asks two things: your building and where to");
  t.ok((await t.visible("#menuBtn")) && !(await t.visible("#clearRoute")) && !(await t.visible("#exitWalk")) && (await t.visible("#locateFab")), "the corner holds the menu; Locate me is on the map");
  const emoji = await t.eval(`(() => { const re = /[\\u{1F000}-\\u{1FFFF}\\u2600-\\u27BF]/u; return [...document.querySelectorAll("button, .rail, #railNote")].filter((e) => re.test(e.textContent.replace(/[✓✕]/g, ""))).map((e) => e.id || e.textContent.trim().slice(0, 20)); })()`);
  t.ok(emoji.length === 0, `no emoji stand in for icons${emoji.length ? ": " + emoji.join(", ") : ""}`);
  t.ok(await t.eval(`[...document.querySelectorAll("[data-icon]")].every((e) => e.querySelector("svg")) && !!document.querySelector(".rail svg")`), "every icon slot has a drawn icon, and rail stops too");
  t.ok(await t.eval(`document.fonts.ready.then(() => document.fonts.check('800 16px "Overpass"') && [...document.fonts].some((f) => f.family.replace(/"/g, "") === "Overpass" && f.status === "loaded"))`), "the sign typeface is bundled and loads (no outside font host)");
  const labels = await t.eval(`document.querySelectorAll(".tunnel-label").length`);
  t.ok(labels > 0, `a phone opens zoomed in enough to read the tunnel names (${labels} named)`);
  await t.shot("home");

  // ---- destination first: the search screen has its box on top, and asks for the start when it's missing
  await t.click("#toBtn");
  let s = await t.eval(box("#to")), list = await t.eval(box(".search-body"));
  t.ok((await t.visible("#search")) && s.top < 120 && list.top >= s.bottom && (await t.eval(`document.activeElement.id`)) === "to", "To opens a search screen with the box at the top, ready to type");
  await t.eval(`(() => { const i = document.getElementById("to"); i.value = "chick"; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await t.sleep(300); await t.shot("search-to");
  const colored = await t.eval(`(() => { const e = document.querySelector("#suggest small .open, #suggest small .closed, #suggest small .soon"); return e ? getComputedStyle(e).color !== getComputedStyle(e.parentElement).color : false; })()`);
  t.ok(colored, "open or closed stands out in the results");
  await t.eval(`document.querySelector('#suggest li[data-i]:not([aria-disabled="true"])').click()`);
  t.ok((await t.visible("#search")) && (await t.visible("#fromList")) && (await t.visible("#nearMe")) && !(await t.visible("#result")), "no start yet: it asks for your building next (Locate me first in the list)");
  await t.sleep(300); await t.shot("search-from");
  await t.eval(`(() => { const i = document.getElementById("fromQ"); i.value = "shell"; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  const found = await t.eval(`[...document.querySelectorAll("#fromList li[data-name]")].map((li) => li.dataset.name)`);
  t.ok(found.includes("One Shell Plaza") && found.length < 6, `typing narrows the buildings (${found.join(", ")})`);
  await t.eval(`document.querySelector('#fromList li[data-name="One Shell Plaza"]').click()`); await t.sleep(400);
  t.ok(!(await t.visible("#search")) && (await t.visible("#result")) && (await t.eval(`!!window.__tunnel.state.route`)), "both ends known: the route shows at once");
  // the rest uses one known trip: One Shell Plaza to the Chick-fil-A in Pennzoil Place
  await t.eval(`(() => { const T = window.__tunnel; T.setTo({ type: "place", name: "Pennzoil Place", label: "Chick-fil-A" }); T.plan(); })()`); await t.sleep(400);

  // ---- route overview
  const r = await t.eval(`({ time: document.getElementById("sumTime").textContent, dest: document.getElementById("destLine").textContent, strip: [...document.querySelectorAll("#signStrip .sg")].map((e) => e.textContent), turns: document.querySelector("#signStrip .cap")?.textContent,
    first: document.querySelector("#steps li").getBoundingClientRect().top, vh: innerHeight, order: ["summary", "destLine", "signStrip", "steps", "backBy", "placesHere"].map((id) => (document.getElementById(id) || document.querySelector("." + id)).getBoundingClientRect().top) })`);
  t.ok(/^\d+ min$/.test(r.time) && /^Chick-fil-A · Pennzoil Place/.test(r.dest) && /open|closed/.test(r.dest), `headline "${r.time}", then "${r.dest}"`);
  t.ok(r.strip.length >= 1 && /turn/.test(r.turns), `the signs to follow, in order: ${r.strip.join(" › ")} (${r.turns})`);
  t.ok(r.first < r.vh - 60, `the first step is on screen without scrolling (at ${Math.round(r.first)} of ${r.vh})`);
  t.ok(r.order.every((y, i) => i === 0 || y > r.order[i - 1]), "summary, destination, signs, steps; the back-by time and the shop list come after the steps");
  t.ok((await t.visible("#clearRoute")) && (await t.visible("#menuBtn")) && !(await t.visible("#locateFab")) && (await t.eval(`document.getElementById("hours").getBoundingClientRect().right <= innerWidth && document.getElementById("menuBtn").getBoundingClientRect().right < document.getElementById("hours").getBoundingClientRect().left`)), "on a route a back button joins the menu, and the hours still fit beside them");
  const line = await t.eval(`(() => { const out = []; window.__tunnel.state.layers.route.eachLayer((l) => { if (l.options?.weight === 5) out.push(l.options.color); }); const tips = [...document.querySelectorAll(".pin-label")].map((e) => e.textContent); return { out, tips }; })()`);
  t.ok(line.out.length >= 1 && line.tips.includes("One Shell Plaza") && line.tips.length === 2, `the line wears sign colors (${line.out.join(", ")}) and both ends are named (${line.tips.join(" / ")})`);
  t.ok((await t.eval(`document.querySelectorAll(".tunnel-label").length`)) === 0, "tunnel names step aside for the route's own labels");
  await t.sleep(400);
  const ends = await t.eval(`(() => { const m = document.getElementById("map").getBoundingClientRect(), sheet = document.getElementById("sheet").getBoundingClientRect(), bar = document.getElementById("hours").getBoundingClientRect();
    return [...document.querySelectorAll(".pin-label")].map((e) => { const r = e.getBoundingClientRect(); return { text: e.textContent, ok: r.left >= 0 && r.right <= innerWidth && r.bottom <= sheet.top && r.top >= bar.bottom }; }); })()`);
  t.ok(ends.length === 2 && ends.every((e) => e.ok), `both end names are in view, clear of the top bar and the sheet (${ends.map((e) => e.text + (e.ok ? "" : " CLIPPED")).join(", ")})`);
  await t.shot("route");

  // ---- walking: the sign is the screen
  await t.click("#startWalk"); await t.sleep(300);
  await t.shot("walk-1");
  await t.click("#nextStep"); await t.click("#nextStep"); await t.sleep(300);
  const w = await t.eval(`(() => { const sign = document.querySelector("#walkCard .sign"), r = sign.getBoundingClientRect(), nav = document.getElementById("nextStep").getBoundingClientRect(), sheet = document.getElementById("sheet").getBoundingClientRect();
    return { cls: sign.className, title: sign.querySelector("b").textContent, eyebrow: sign.querySelector("small").textContent, h: r.height, arrow: sign.querySelector(".arrow svg").getBoundingClientRect().width, fits: r.right <= sheet.right && r.left >= sheet.left,
      photo: !!document.querySelector("#walkCard .photo"), empty: /No photo/.test(document.getElementById("walkCard").textContent), then: document.querySelector("#walkCard .then")?.textContent, navBottom: nav.bottom, navH: nav.height, vh: innerHeight,
      prog: [...document.querySelectorAll("#walkProg i")].map((i) => +i.classList.contains("d")).join(""), left: document.getElementById("walkLeft").textContent, count: document.getElementById("walkCount").textContent }; })()`);
  t.ok(/\bc-red\b/.test(w.cls) && /\bt-(left|right)\b/.test(w.cls) && w.title === "Downtown Tunnel Loop" && w.eyebrow === "Follow the red arrows" && w.arrow >= 60 && w.h >= 100 && w.fits, `step 3 is a sign: ${w.eyebrow} / ${w.title}, arrow ${Math.round(w.arrow)}px`);
  t.ok(!w.photo && !w.empty, "no empty photo box where there's no photo");
  t.ok(/^Then/.test(w.then || ""), `the next turn is in view: "${w.then}"`);
  t.ok(/^1110+$/.test(w.prog) && /^Step 3 of \d+$/.test(w.count) && /\d+ min · [\d,]+ ft left/.test(w.left), `progress ${w.prog}, "${w.count}", "${w.left}"`);
  t.ok(w.navBottom <= w.vh && w.navH >= 52, "I'm here sits in thumb reach, on screen");
  t.ok((await t.visible("#exitWalk")) && !(await t.visible("#clearRoute")) && (await t.visible("#menuBtn")), "the back button returns to the list; the menu is still there");
  // a message never lands on the thumb row (the auto-advance toast used to cover "I'm here")
  const clear = await t.eval(`(() => { const T = document.getElementById("toast"); T.textContent = "Step 4: Turn left and follow the signs for North Louisiana Tunnel."; T.hidden = false; const a = T.getBoundingClientRect(), b = document.querySelector(".walk-nav").getBoundingClientRect(); T.hidden = true; return a.bottom <= b.top; })()`);
  t.ok(clear, "messages show at the top, clear of I'm here");
  // survey mode can be switched on mid-walk from the menu, and its photo buttons have a camera you can see
  await t.click("#menuBtn"); await t.click("#surveyMode"); await t.eval(`document.getElementById("menu").close()`);
  const cam = await t.eval(`(() => { const b = document.querySelector('#walkCard [data-survey="photo"] svg')?.getBoundingClientRect(); return { step: b?.width, walking: !document.getElementById("walk").hidden }; })()`);
  t.ok(cam.walking && cam.step >= 14, `survey mode turned on mid-walk from the menu; its photo button has a ${cam.step}px camera`);
  await t.click("#menuBtn"); await t.click("#surveyMode"); await t.eval(`document.getElementById("menu").close()`);
  await t.shot("walk-3");
  const last = await t.eval(`(() => { const n = window.__tunnel.state.route.steps.length; for (let i = 3; i < n; i++) document.getElementById("nextStep").click(); const sign = document.querySelector("#walkCard .sign"); return { cls: sign.className, title: sign.querySelector("b").textContent, btn: document.getElementById("nextStep").textContent, then: !!document.querySelector("#walkCard .then") }; })()`);
  t.ok(/\bend\b/.test(last.cls) && last.title === "Pennzoil Place" && last.btn === "Done" && !last.then, `the last sign is the destination (${last.title})`);
  await t.shot("walk-last");
  await t.click("#exitWalk");

  // ---- the way back, and New route
  await t.click("#wayBack"); await t.sleep(300);
  const back = await t.eval(`({ from: window.__tunnel.state.from?.name, to: window.__tunnel.state.to?.label, shown: !document.getElementById("result").hidden })`);
  t.ok(back.from === "Pennzoil Place" && back.to === "One Shell Plaza" && back.shown, `Way back turns the trip around (${back.from} → ${back.to})`);
  await t.click("#clearRoute");
  t.ok((await t.visible("#planner")) && (await t.text("#toText")) === "Where to?" && (await t.text("#fromText")) === "Pennzoil Place" && (await t.eval(`document.querySelectorAll(".tunnel-label").length`)) > 0, "New route keeps your building, asks where to, and the tunnel names return");

  // ---- the phone's Back button closes search instead of leaving the app; a late Locate answer doesn't barge in
  await t.click("#toBtn");
  await t.eval(`history.back()`); await t.sleep(200);
  t.ok(!(await t.visible("#search")) && (await t.eval(`!document.getElementById("sheet").inert && !!window.__tunnel.state.data`)), "Back closes the search screen and the app is still there");
  await t.click("#fromBtn"); await t.click("#searchBack"); await t.click("#toBtn"); await t.sleep(200);
  t.ok((await t.visible("#search")) && (await t.eval(`document.getElementById("sheet").inert`)), "closing and reopening right away leaves search open, with the screen behind it out of reach");
  await t.eval(`(() => { const g = navigator.geolocation, real = g.getCurrentPosition; g.getCurrentPosition = (ok) => setTimeout(() => real.call(g, ok), 400); document.getElementById("searchBack").click(); document.getElementById("locateFab").click(); document.getElementById("toBtn").click(); const i = document.getElementById("to"); i.value = "coff"; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await t.sleep(800);
  const late = await t.eval(`({ open: !document.getElementById("search").hidden, typed: document.getElementById("to").value, from: window.__tunnel.state.from?.name })`);
  t.ok(late.open && late.typed === "coff" && !!late.from, `a Locate answer that arrives while you type a destination sets the start (${late.from}) and leaves your typing alone`);
  await t.click("#searchBack");

  // ---- keys: Escape closes search; the arrow keys walk the results and Enter takes the lit one
  const key = (k, code) => t.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k, windowsVirtualKeyCode: code });
  await t.click("#fromBtn");
  await key("Escape", 27);
  t.ok(!(await t.visible("#search")), "Escape closes the search screen");
  await t.click("#toBtn");
  await t.eval(`(() => { const i = document.getElementById("to"); i.value = "chick"; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await key("ArrowDown", 40); await key("ArrowDown", 40);
  const lit = await t.eval(`document.querySelector("#suggest li.lit")?.firstChild.textContent + " | " + document.querySelectorAll("#suggest li.lit").length`);
  const second = await t.eval(`document.querySelectorAll('#suggest li[data-i]:not([aria-disabled="true"])')[1].firstChild.textContent + "@" + window.__tunnel.state.suggest[1].name`);
  await key("Enter", 13); await t.sleep(300);
  const picked = await t.eval(`window.__tunnel.state.to?.label + "@" + window.__tunnel.state.to?.name`);
  t.ok(lit.endsWith("| 1") && picked === second && (await t.visible("#result")), `arrow down twice then Enter takes the second result (${picked})`);
  await t.click("#clearRoute");

  // ---- a category list, and survey mode's extra rows, in the new look
  await t.click('#cats [data-cat="Coffee"]'); await t.sleep(200);
  const cat = await t.eval(`(() => { const b = document.querySelector('#cats [data-cat="Coffee"]'), s = getComputedStyle(b); return { bg: s.backgroundColor, fg: s.color, rows: document.querySelectorAll("#nearby li").length }; })()`);
  t.ok(cat.rows > 0 && cat.bg === "rgb(244, 245, 247)" && cat.fg === "rgb(13, 16, 21)", "the chosen chip is white on black, not a tunnel color");
  await t.shot("coffee");
  await t.click('#cats [data-cat="Coffee"]');
  await t.eval(`(() => { document.getElementById("surveyMode").click(); window.__tunnel.setFrom("1000 Main"); })()`);
  const door = await t.eval(`document.querySelector('#checkHere [data-door="photo"] svg')?.getBoundingClientRect().width`);
  t.ok(door >= 14, `the door-hours photo button has a ${door}px camera`);
  await t.eval(`(() => { const T = window.__tunnel; T.setTo({ type: "building", name: "McKinney Place", label: "McKinney Place" }); T.plan(); document.getElementById("startWalk").click(); document.getElementById("nextStep").click(); })()`); await t.sleep(400);
  const photo = await t.eval(`(() => { const p = document.querySelector("#walkCard .photo"), s = document.querySelector("#walkCard .sign"); return p ? { below: p.getBoundingClientRect().top >= s.getBoundingClientRect().bottom, h: p.getBoundingClientRect().height, cam: !!document.querySelector('#walkCard [data-survey="photo"] svg') } : null; })()`);
  t.ok(photo && photo.below && photo.h > 80 && photo.cam, "a step that has a photo shows it under the sign; survey mode's photo button has a drawn camera");
  await t.shot("survey-walk");
  await t.eval(`document.getElementById("exitWalk").click(); document.getElementById("clearRoute").click(); document.getElementById("surveyMode").click()`);
  await t.click("#menuBtn"); await t.sleep(250);
  await t.shot("menu");
  await t.eval(`document.getElementById("menu").close()`);

  // ---- wide screen: search takes the side panel, the map stays
  await t.size(1280, 800);
  await t.goto();
  await t.click("#toBtn");
  const wide = await t.eval(`(() => { const s = document.getElementById("search").getBoundingClientRect(), m = document.getElementById("map").getBoundingClientRect(); return { right: s.right, mapLeft: m.left, brand: getComputedStyle(document.querySelector(".brand")).position, h1: document.querySelector("h1").getBoundingClientRect().width }; })()`);
  t.ok(wide.right <= wide.mapLeft + 1 && wide.h1 > 50, "on a wide screen search fills the side panel and the name shows in the header");
  const mouse = await t.eval(`(() => { const z = document.querySelector(".leaflet-control-zoom"), f = document.getElementById("locateFab"); return { zoom: !!z && z.getBoundingClientRect().height > 40, fab: getComputedStyle(f).backgroundColor }; })()`);
  t.ok(mouse.zoom && !/, 0\)$/.test(mouse.fab) && mouse.fab !== "transparent", "a mouse gets zoom buttons, and the map's Locate button keeps its background");
  // a route drawn some other way (a building tapped on the map) while search is open: search steps aside
  await t.eval(`(() => { const T = window.__tunnel; T.setFrom("One Shell Plaza"); T.setTo({ type: "building", name: "Pennzoil Place", label: "Pennzoil Place" }); T.plan(); })()`); await t.sleep(300);
  t.ok(!(await t.visible("#search")) && (await t.visible("#result")), "a route drawn from the map closes the search panel");
  await t.click("#clearRoute"); await t.click("#toBtn");
  await t.shot("wide-search");
  await t.eval(`(() => { const T = window.__tunnel; document.getElementById("searchBack").click(); T.setFrom("One Shell Plaza"); T.setTo({ type: "building", name: "Wells Fargo Plaza", label: "Wells Fargo Plaza" }); T.plan(); })()`); await t.sleep(400);
  await t.shot("wide-route");
  await t.click("#startWalk"); await t.click("#nextStep"); await t.sleep(300);
  await t.shot("wide-walk");
  await t.click("#exitWalk"); await t.click("#clearRoute");
}
