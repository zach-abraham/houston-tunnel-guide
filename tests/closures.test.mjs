// Closed passages: everyone's phone routes around them, says so, and keeps doing it with no signal.
// A blocked report closes the hallway on your own phone at once. (Who may close one: supabase/tests.sql.)
import { STUBS, planCFA, clockTo } from "./helpers.mjs";
import { fakeSupabase, signInTools } from "./fake-supabase.mjs";

export default async function (t) {
  const fake = await fakeSupabase(), { db } = fake, { type, config, last, forgiveNetworkErrors } = signInTools(t, fake);
  const route = () => t.eval(`window.__tunnel.state.route?.path || null`);
  const uses = (path, links) => path.some((n, i) => i && links.some(([a, b]) => (a === path[i - 1] && b === n) || (b === path[i - 1] && a === n)));
  const pairs = (flat) => flat.flatMap((x, i) => (i % 2 ? [] : [[String(x), String(flat[i + 1])]]));
  // Far-off dates: the page's clock is shifted to a weekday, up to a week ahead.
  const close = (id, flat, more = {}) => db.closures.push({ id, links: flat, note: "", created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 20 * 864e5).toISOString(), ...more });
  const refresh = () => t.eval(`window.__tunnel.loadLive()`);
  // every way into a building, so nothing can get there
  const allInto = (name) => t.eval(`(() => { const s = window.__tunnel.state, b = new Set(s.tunnelBuildings.find((x) => x.name === ${JSON.stringify(name)}).nodes), out = [];
    for (const n of b) for (const { to } of s.adj.get(n)) if (!b.has(to)) out.push(+n, +to); return out; })()`);
  try {
    await t.preload(STUBS);
    await t.size(375, 812, true);
    config();
    await clockTo(t, 3, "11:30");
    t.ok(!(await t.visible("#closureBar")), "nothing closed: no banner");
    await planCFA(t);
    const before = await route();
    // the route's longest stretch of the Tunnel Loop: it's a loop, so there's another way around
    const leg = await t.eval(`(() => { const R = window.__tunnel.state.route, loop = R.steps.map((s, k) => [s.seg === "Tunnel Loop" ? s.len : 0, k]).sort((a, b) => b[0] - a[0]), i = loop[0][1];
      const at = (k) => R.cum.findIndex((c) => c >= R.stepPos[k] - 0.5), out = []; for (let k = at(i); k < at(i + 1); k++) out.push(+R.path[k], +R.path[k + 1]); return out; })()`);
    const shut = pairs(leg);

    // a moderator closes it while the plan is open
    close(1, leg, { note: "Door <b>locked</b>" });
    await refresh();
    t.ok(last("/rest/v1/closures", "GET").email === undefined && last("/rest/v1/closures", "GET").apikey === "public-key", "closures load without signing in");
    const after = await route();
    t.ok(after && !uses(after, shut) && uses(before, shut), "the open plan now goes around the closed hallway");
    t.ok(/is closed, so this route goes around it/.test(await t.text("#closedNote")) && (await t.visible("#closedNote")), `and says why: "${await t.text("#closedNote")}"`);
    await t.shot("mobile-around");
    const all = await t.eval(`(() => { const T = window.__tunnel, s = T.state; T.setFrom("1000 Main"); let bad = 0, n = 0;
      for (const b of s.tunnelBuildings) { T.setTo({ type: "building", name: b.name, label: b.name }); T.plan();
        for (const r of [s.route, s.routeOpts?.fastest, s.routeOpts?.simplest]) { if (!r) continue; n++; r.path.forEach((x, i) => { if (i && s.closed.has(r.path[i - 1] + "|" + x)) bad++; }); } }
      return { bad, n }; })()`);
    t.ok(all.bad === 0 && all.n > 40, `no route from 1000 Main uses it, fastest or simplest (${all.n} checked)`);
    await t.click("#clearRoute");

    // the banner and the list
    t.ok(/^Closed: .+ near /.test(await t.text("#closureBar")), `planner banner: "${await t.text("#closureBar")}"`);
    await t.shot("mobile-banner");
    await t.click("#closureBar");
    const list = await t.text("#closuresList");
    t.ok(/Door <b>locked<\/b>/.test(list), "the moderator's note shows as plain text, never as markup");
    t.ok(/Closed since \w+ \d+ · until \w+ \d+ or earlier/.test(list) && !(await t.visible("#closuresList [data-reopen]")), "with the dates, and no Reopen button for visitors");
    await t.shot("mobile-list");
    await t.click("#closuresList [data-show]"); await t.sleep(600);
    t.ok(await t.eval(`!document.getElementById("closuresDlg").open && document.querySelectorAll(".no-entry").length === 1`), "Show on map goes to the no-entry sign");

    // no signal: the last copy still counts after a restart
    db.down = true;
    await t.goto();
    t.ok(await t.visible("#closureBar"), "restarted with no signal: the closure is still known");
    await planCFA(t);
    t.ok(!uses(await route(), shut), "and routes still go around it");
    db.down = false;
    await t.click("#clearRoute");

    // reopened: back to the usual way
    db.closures = [];
    await refresh();
    t.ok(!(await t.visible("#closureBar")), "reopened: the banner goes away");
    await planCFA(t);
    t.ok((await route()).join() === before.join() && !(await t.visible("#closedNote")), "and the route is the usual one again");

    await t.click("#clearRoute");
    close(11, leg); await refresh();
    await planCFA(t);
    t.ok(await t.visible("#closedNote"), "planned around a closure");
    db.closures = []; await refresh();
    t.ok((await route()).join() === before.join() && !(await t.visible("#closedNote")), "it reopens while the plan is open: back to the usual way, note gone");

    // the app restarts mid-walk after a closure changed the route
    await t.click("#startWalk");
    for (let i = 0; i < 5; i++) await t.click("#nextStep");
    const node = await t.eval(`String(window.__tunnel.state.route.steps[5].node)`);
    close(12, leg); db.down = false;
    await t.eval(`localStorage.setItem("live", JSON.stringify({ closures: ${JSON.stringify(db.closures)}, places: [] }))`);
    await t.goto();
    const back = await t.eval(`(() => { const s = window.__tunnel.state; return { node: String(s.route.steps[s.step].node), step: s.step, text: s.route.steps[s.step].text }; })()`);
    t.ok(back.node === node && back.step === 0 && /^Go back to where this step started/.test(back.text) && !uses(await route(), shut) && (await t.visible("#walk")), "restarted mid-walk: goes on from the point you'd reached, around the closure");
    await t.click("#exitWalk"); await t.click("#clearRoute");
    db.closures = []; await refresh();
    await planCFA(t);

    // closed while you're walking toward it
    await t.click("#startWalk"); await t.click("#nextStep");
    t.ok(!(await t.visible("#closedAhead")), "walking, nothing closed: no warning");
    close(2, leg);
    await refresh();
    t.ok((await t.visible("#closedAhead")) && /^Closed ahead: /.test(await t.text("#closedAheadText")), `walking: "${await t.text("#closedAheadText")}"`);
    t.ok((await route()).join() === before.join(), "the steps don't change until you ask");
    await t.shot("mobile-ahead");
    await t.click("#goAround");
    t.ok(!uses(await route(), shut) && (await t.visible("#walk")) && !(await t.visible("#closedAhead")), "Go around it: new steps, still in walk view");
    t.ok(/^Go back to where this step started/.test(await t.text("#walkCard .big")), `first: "${await t.text("#walkCard .big")}"`);
    await t.click("#exitWalk"); await t.click("#clearRoute");

    // already past it: no warning
    db.closures = [];
    await refresh();
    await planCFA(t);
    const steps = await t.eval(`window.__tunnel.state.route.steps.length`);
    await t.click("#startWalk");
    for (let i = 0; i < steps - 2; i++) await t.click("#nextStep");
    close(3, leg);
    await refresh();
    t.ok(!(await t.visible("#closedAhead")), "a hallway you've already walked doesn't warn");
    await t.click("#exitWalk"); await t.click("#clearRoute");

    // no way left
    db.closures = [];
    close(4, await allInto("One Allen Center"));
    await refresh();
    await t.eval(`(() => { const T = window.__tunnel; T.setFrom("1000 Main"); T.setTo({ type: "building", name: "One Allen Center", label: "One Allen Center" }); T.plan(); })()`);
    t.ok(/is closed and there's no other tunnel to get there\. Walking outside is about \d+ min/.test(await t.text("#routeNote")) && (await t.text("#sumTime")) === "No tunnel route", "no way around: says so, with the walk outside");
    const all4 = db.closures;
    db.closures = []; await refresh();
    t.ok((await route())?.length > 2 && !(await t.visible("#routeNote")), "it reopens: the route shows up by itself");
    db.closures = all4; await refresh();
    await t.click("#clearRoute");
    await t.click('#cats [data-cat="Food"]');
    await t.eval(`document.querySelector("#nearby [data-all]")?.click()`);
    const far = await t.eval(`[...document.querySelectorAll("#nearby li")].filter((li) => /One Allen Center/.test(li.textContent)).map((li) => li.textContent)`);
    t.ok(far.length && far.every((x) => /tunnel there is closed/.test(x)), "nearby lists say the tunnel there is closed");
    await t.click('#cats [data-cat="Food"]');

    // bad or old data is ignored
    db.closures = [{ id: 9 }];
    close(5, leg, { expires_at: new Date(Date.now() - 2 * 864e5).toISOString() }); // two days: the page clock can be hours behind
    close(6, [1, 2]); close(7, "x"); close(8, [leg[0], null]);
    db.place_live = [{ place_id: "dir-a1", hours: { days: "all", open: 7 }, checked: "<img>", gone: "yes" }];
    await refresh();
    t.ok((await t.eval(`window.__tunnel.state.closures.length`)) === 0, "expired, unknown and broken closures are ignored");
    t.ok(await t.eval(`(() => { const p = window.__tunnel.state.places.find((x) => x.id === "dir-a1"); return p.hours?.open === "07:00" && !p.checked && !p.gone; })()`), "and so are broken listing details");
    db.closures = [];
    db.place_live = [{ place_id: "dir-a1", hours: { days: [1, 2, 3], open: "10:00", close: "14:00" }, hours_on: "2026-12-17", checked: null, gone: false }, { place_id: "cfa-houston-center", hours: null, hours_on: null, checked: "2026-12-17", gone: true }];
    await refresh();
    t.ok(await t.eval(`(() => { const p = window.__tunnel.state.places.find((x) => x.id === "dir-a1"); return p.hours.close === "14:00" && p.ownerHours === "2026-12-17"; })()`), "hours a business sent in replace the posted ones");
    await type("#to", "chick-fil-a");
    await t.eval(`document.getElementById("to").dispatchEvent(new Event("input"))`);
    const hits = await t.eval(`[...document.querySelectorAll("#suggest li[data-i]")].map((li) => li.textContent).filter((x) => /^Chick-fil-A/.test(x))`);
    t.ok(hits.length === 2 && !hits.some((x) => /Houston Center/.test(x)), `a business marked gone is off the lists (${hits.length} left)`);
    await type("#to", "");

    // your own report closes it on this phone, signal or not
    db.down = true;
    await planCFA(t);
    const own = await route();
    await t.click("#startWalk");
    for (let i = 0; i < 7; i++) await t.click("#nextStep");
    await t.click("#reportBtn");
    await type("#reportType", "A door or passage is blocked or locked");
    await t.click("#sendReport"); await t.sleep(500);
    t.ok((await t.visible("#closedAhead")) && (await t.visible("#goAround")), "reporting a locked door offers the way around, even with no signal");
    await t.shot("mobile-own-report");
    const mine = pairs(await t.eval(`JSON.parse(localStorage.getItem("myClosures"))[0].links`));
    await t.click("#goAround");
    t.ok(mine.length && uses(own, mine) && !uses(await route(), mine) && /^Go back/.test(await t.text("#walkCard .big")), "and the new steps avoid it");
    await t.click("#exitWalk"); await t.click("#clearRoute");
    await t.click("#closureBar");
    t.ok(/You reported this\. Only this phone avoids it, until \d+:\d+ (AM|PM)/.test(await t.text("#closuresList")), "it's marked as yours, on this phone only");
    await t.click("#closuresList [data-reopen]"); await t.sleep(200);
    t.ok(await t.eval(`JSON.parse(localStorage.getItem("myClosures")).length === 0 && document.getElementById("closureBar").hidden`), "\"It's open again\" takes it back");
    await t.eval(`document.getElementById("closuresDlg").close()`);

    // a dead end: nothing to go around with, so it gives the walk outside
    await planCFA(t);
    const last2 = await t.eval(`window.__tunnel.state.route.steps.length - 2`);
    await t.click("#startWalk");
    for (let i = 0; i < last2; i++) await t.click("#nextStep");
    await t.click("#reportBtn");
    await type("#reportType", "A door or passage is blocked or locked");
    await t.click("#sendReport"); await t.sleep(400);
    await t.click("#goAround");
    t.ok(/no other tunnel to get there\. Walking outside is about \d+ min/.test(await t.text("#closedAheadText")) && !(await t.visible("#goAround")), `dead end: "${await t.text("#closedAheadText")}"`);
    await t.eval(`localStorage.removeItem("myClosures"); window.__tunnel.applyLive()`);
    await t.click("#exitWalk"); await t.click("#clearRoute");

    // Spanish, desktop
    db.down = false;
    db.closures = [];
    db.place_live = [];
    close(10, leg);
    await t.size(1280, 800);
    await t.eval(`localStorage.setItem("lang", "es")`);
    await t.goto(); await t.sleep(400);
    t.ok(/^Cerrado: .+ cerca de /.test(await t.text("#closureBar")), `Spanish banner: "${await t.text("#closureBar")}"`);
    await planCFA(t);
    t.ok(/está cerrado, así que esta ruta lo rodea/.test(await t.text("#closedNote")), "Spanish note on the route");
    await t.shot("desktop-es");
    forgiveNetworkErrors();
  } finally { fake.close(); }
}
