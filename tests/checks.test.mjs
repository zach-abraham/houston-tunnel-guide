// Survey mode: one tap per listing, "Still here" or "Gone". Kept on the phone and exported; a
// moderator's checks also go live for everyone, right away or once there's signal again.
import { STUBS, planCFA } from "./helpers.mjs";
import { fakeSupabase, signInTools } from "./fake-supabase.mjs";

export default async function (t) {
  const fake = await fakeSupabase(), { db } = fake, { config, last, closeAll, signIn, forgiveNetworkErrors } = signInTools(t, fake);
  const toast = () => t.text("#toast");
  const row = (id, where = "") => `${where} .check[data-id="${id}"]`.trim();
  const tap = async (id, what, where) => { await t.click(`${row(id, where)} [data-check="${what}"]`); await t.sleep(350); };
  const on = (id, what, where) => t.eval(`document.querySelector(${JSON.stringify(`${row(id, where)} [data-check="${what}"]`)}).getAttribute("aria-pressed") === "true"`);
  const place = (id) => t.eval(`window.__tunnel.state.places.find((p) => p.id === ${JSON.stringify(id)})`);
  const saved = () => t.eval(`JSON.parse(localStorage.getItem("placeChecks") || "{}")`);
  try {
    await t.preload(STUBS);
    await t.size(375, 812, true);
    config();
    await t.goto();
    await t.eval(`window.__tunnel.setFrom("Total Plaza")`);
    t.ok((await t.text("#checkHere")) === "", "survey mode off: no check buttons");
    await t.click("#menuBtn"); await t.click("#surveyMode"); await closeAll();
    const here = await t.eval(`[...document.querySelectorAll("#checkHere .check")].map((x) => x.dataset.id)`);
    t.ok(here.includes("dir-a1") && new RegExp(`\\(0 of ${here.length} done\\)`).test(await t.text("#checkHere summary")), `survey mode: ${await t.text("#checkHere summary")}`);
    await t.click("#checkHere summary");

    // one tap
    const today = await t.eval(`new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())`);
    await tap("dir-a1", "here");
    t.ok((await on("dir-a1", "here")) && (await place("dir-a1")).checked === today && /✓ checked/.test(await t.text(row("dir-a1"))), "Still here marks it checked today");
    t.ok(/1 of/.test(await t.text("#checkHere summary")) && (await t.eval(`document.querySelector("#checkHere details").open`)), "the count goes up and the list stays open");
    t.ok(/saved on this phone/.test(await toast()) && !last("/rest/v1/rpc/mark_place"), "signed out: saved on this phone only");
    await t.shot("mobile-checks");
    await tap("dir-a1", "here");
    t.ok(!(await on("dir-a1", "here")) && !(await place("dir-a1")).checked && Object.keys(await saved()).length === 0, "the same tap again takes it back");
    await tap("dir-a1", "gone");
    t.ok((await place("dir-a1")).gone && /marked gone/.test(await t.text(row("dir-a1"))), "Gone marks it");
    const hits = await t.eval(`(() => { const i = document.getElementById("to"); i.value = "subway"; i.dispatchEvent(new Event("input")); const out = [...document.querySelectorAll("#suggest li[data-i]")].map((li) => li.textContent); i.value = ""; return out; })()`);
    t.ok(!hits.some((x) => /Total Plaza/.test(x)), "and takes it off search");
    await tap("dir-a1", "here");
    t.ok((await on("dir-a1", "here")) && !(await on("dir-a1", "gone")) && !(await place("dir-a1")).gone, "switching from Gone to Still here is one tap");
    await t.goto();
    t.ok((await place("dir-a1")).checked === today, "it's still there after a restart");

    // on a route: at the destination, and under each building in walk view
    await planCFA(t);
    t.ok(await t.visible(row("cfa-one-allen-center", "#placesHere")), "the destination's places can be checked too");
    await t.shot("mobile-route-checks");
    await t.click("#startWalk");
    const steps = await t.eval(`window.__tunnel.state.route.steps.length`);
    for (let i = 0; i < steps - 1; i++) await t.click("#nextStep");
    t.ok(await t.visible(row("cfa-one-allen-center", "#walkCard")), "and on the step card where you are");
    await t.eval(`document.querySelector("#walkCard details").open = true`);
    await tap("cfa-one-allen-center", "here", "#walkCard");
    t.ok((await on("cfa-one-allen-center", "here", "#walkCard")) && (await on("cfa-one-allen-center", "here", "#placesHere")), "every copy of the row updates");
    await t.shot("mobile-walk-checks");
    await t.click("#exitWalk"); await t.click("#clearRoute");

    // export
    const file = await t.eval(`(async () => { const real = URL.createObjectURL; let blob; URL.createObjectURL = (b) => { blob = b; return real.call(URL, b); }; HTMLAnchorElement.prototype.click = () => {};
      document.getElementById("exportData").click(); for (let i = 0; i < 40 && !blob; i++) await new Promise((r) => setTimeout(r, 50)); URL.createObjectURL = real; return JSON.parse(await blob.text()); })()`);
    t.ok(JSON.stringify(file.checks.find((c) => c.id === "dir-a1")) === JSON.stringify({ id: "dir-a1", gone: false, on: today }) && file.checks.length === 2, "checks are in the export");

    // signing in as a moderator sends what's waiting
    await t.click("#menuBtn"); await t.sleep(200);
    await signIn("mod@example.test"); await t.sleep(400); await closeAll();
    const live = (id) => db.place_live.find((p) => p.place_id === id);
    t.ok(live("dir-a1")?.checked === today && live("cfa-one-allen-center")?.checked === today && (await saved())["dir-a1"].sent, "a moderator's earlier checks go live after signing in");
    await t.eval(`window.__tunnel.setFrom("Total Plaza")`);
    await t.eval(`document.querySelector("#checkHere details").open = true`);
    await tap("dir-a1", "gone"); await t.sleep(300);
    t.ok(live("dir-a1").gone === true && /updated for everyone/.test(await toast()), "a moderator's tap is live right away");
    await tap("dir-a1", "gone"); await t.sleep(300);
    t.ok(live("dir-a1").gone === false && live("dir-a1").checked === null && !("dir-a1" in (await saved())), "undoing it undoes it for everyone");
    const n = db.calls.filter((c) => c.path === "/rest/v1/rpc/mark_place").length;
    db.down = true;
    await tap("dir-a1", "here"); await t.sleep(300);
    t.ok(/saved on this phone/.test(await toast()) && (await on("dir-a1", "here")), "no signal: keeps it on the phone");
    db.down = false;
    await t.eval(`dispatchEvent(new Event("online"))`); await t.sleep(600);
    t.ok(live("dir-a1").checked === today && db.calls.filter((c) => c.path === "/rest/v1/rpc/mark_place").length === n + 1, "and sends it, once, when the signal is back");

    // undone before the first request came back: the server has to hear about that too
    db.checks = []; db.place_live = [];
    await t.eval(`localStorage.removeItem("placeChecks"); window.__tunnel.loadLive()`); await t.sleep(300);
    await t.eval(`(() => { const d = document.querySelector("#checkHere details"); d.open = true; })()`);
    db.markDelay = 900;
    await t.click(`${row("dir-a1")} [data-check="gone"]`); await t.sleep(200);
    await t.click(`${row("dir-a1")} [data-check="gone"]`);
    db.markDelay = 0;
    await t.sleep(1800);
    t.ok(live("dir-a1").gone === false && db.checks.length === 0 && !(await place("dir-a1")).gone && Object.keys(await saved()).length === 0, "a quick undo of Gone undoes it for everyone");

    // someone else's newer check wins over yours, and taking yours back keeps theirs
    const other = (gone, seen) => { db.checks.push({ place_id: "dir-a1", author: "a1", gone, seen, n: ++db.n }); };
    await tap("dir-a1", "here"); await t.sleep(300);
    db.checks = []; other(true, "2099-01-01"); db.place_live = [{ place_id: "dir-a1", hours: null, hours_on: null, gone: true, checked: "2099-01-01" }];
    await t.eval(`window.__tunnel.loadLive()`);
    t.ok((await place("dir-a1")).gone === true && !(await place("dir-a1")).myCheck, "a later check by someone else replaces yours on your phone");
    db.checks = []; db.place_live = [];
    await t.eval(`localStorage.removeItem("placeChecks"); window.__tunnel.loadLive()`); await t.sleep(300);
    other(false, "2026-12-01");
    await tap("dir-a1", "gone"); await t.sleep(300);
    await tap("dir-a1", "gone"); await t.sleep(300);
    t.ok(live("dir-a1").gone === false && live("dir-a1").checked === "2026-12-01" && (await place("dir-a1")).checked === "2026-12-01", "taking yours back brings the earlier check back");

    // one listing the server won't take doesn't hold up the rest
    db.down = true;
    await tap("dir-a1", "here"); await tap("dir-a2", "here");
    db.down = false; db.badPlace = "dir-a1";
    await t.eval(`dispatchEvent(new Event("online"))`); await t.sleep(700);
    t.ok(live("dir-a2")?.checked === today && (await saved())["dir-a1"].refused, "a check the server refuses doesn't block the others");
    db.badPlace = null;

    // opened with no signal, so the role couldn't load: checks still go out when the signal comes back
    db.down = true;
    await t.goto();
    await t.eval(`window.__tunnel.setFrom("Total Plaza"); document.querySelector("#checkHere details").open = true`);
    await tap("dir-a1", "gone");
    db.down = false;
    await t.eval(`dispatchEvent(new Event("online"))`); await t.sleep(900);
    t.ok(live("dir-a1")?.gone === true && db.checks.some((c) => c.place_id === "dir-a1" && c.author === "m1"), "started with no signal: checks go out once it's back");

    // Enter in the Add a place form saves it (it used to land on Cancel), and Cancel works with no name
    await planCFA(t);
    await t.click("#startWalk"); await t.click("#nextStep");
    await t.click('[data-survey="place"]');
    await t.eval(`document.querySelector("#placeForm [data-cancel]").click()`);
    t.ok(!(await t.eval(`document.getElementById("addPlace").open`)), "Cancel closes the form even with an empty name");
    await t.click('[data-survey="place"]');
    await t.eval(`document.getElementById("placeName").value = "Test Cart"; document.getElementById("placeName").focus()`);
    await t.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await t.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await t.sleep(500);
    t.ok(await t.eval(`!document.getElementById("addPlace").open && window.__tunnel.state.surveyPlaces.some((p) => p.name === "Test Cart")`), "Enter saves the place");
    await t.click("#exitWalk"); await t.click("#clearRoute");
    forgiveNetworkErrors();
  } finally { fake.close(); }
}
