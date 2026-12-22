// "Which sign do you see?" (walk 12/22: under 919 Milam, on the way to the Shops at Houston Center, the turns
// didn't help because you can't tell which way you're facing down there).
import { STUBS } from "./helpers.mjs";

export default async function (t) {
  await t.preload(STUBS);
  await t.size(375, 812, true);
  await t.goto();
  const tap = (...ways) => t.eval(`${JSON.stringify(ways)}.forEach((w) => document.querySelector('.sign-opt[data-way="' + w + '"]').click())`);
  const pick = (name) => t.eval(`[...document.querySelectorAll("#signList li")].find((li) => li.dataset.name === ${JSON.stringify(name)}).click()`);
  const list = () => t.eval(`[...document.querySelectorAll("#signList li[data-name]")].map((li) => li.dataset.name)`);
  const type = (id, v) => t.eval(`(() => { const q = document.getElementById("${id}"); q.value = "${v}"; q.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  const answer = async () => (await t.eval(`document.getElementById("signPick").innerText`)).replace(/\s+/g, " ");
  const lost = () => t.eval(`[...document.querySelectorAll("#sheet [data-lost]")].find((b) => b.offsetParent).click()`);
  const SIGN = ["Tunnel Loop", "East McKinney Tunnel", "Lamar Tunnel", "North Travis Tunnel"]; // the real sign under 919 Milam

  // ---- the walk of 12/22, from the first screen, with no start or destination yet
  t.ok(await t.visible("#planner [data-lost]"), "the button is on the first screen");
  await t.shot("home");
  await lost();
  t.ok((await t.visible("#signTitle")) && !(await t.visible("#fromPane")) && !(await t.visible("#toPane")) && !(await t.visible("#nearMe")), "it opens its own screen");
  t.ok(!(await t.visible("#signWhere")), "asks for the signs first");
  await tap(...SIGN);
  await t.sleep(300);
  await t.shot("pick");
  let l = await list();
  t.log(l.join(" | "));
  t.ok(l[0] === "919 Milam" && l.length === 5, "the four names on that sign put 919 Milam first");
  await type("signQ", "bullritos");
  t.ok((await list()).includes("919 Milam") && (await t.text("#signList")).includes("Bullritos"), "a shop you can see finds its building");
  await pick("919 Milam");
  t.ok((await t.visible("#toPane")) && !(await t.visible("#signTitle")), "with no destination yet, it asks where to");
  await type("to", "shops at houston center");
  await t.eval(`[...document.querySelectorAll("#suggest li[data-i]")].find((li) => li.textContent.startsWith("The Shops at Houston Center")).click()`);
  let a = await answer();
  t.log(a);
  t.ok(/under 919 Milam/.test(a) && /Follow Lamar Tunnel at every sign/.test(a), "the answer: follow Lamar Tunnel");
  t.ok(await t.eval(`document.querySelector("#signPick .sign").classList.contains("c-blue")`), "in its sign color");
  t.ok(await t.eval(`(() => { const c = [...document.querySelectorAll(".pick-not .sg i")].map((i) => getComputedStyle(i).backgroundColor); return new Set(c).size === c.length; })()`), "the signs not to follow keep their colors too");
  t.ok(/Wrong way: .*Esperson/.test(a) && /Don't follow .*N\. Travis Tunnel/.test(a), "and says Esperson and N. Travis are the wrong way");
  t.ok(!/\b(left|right)\b/i.test(a.replace(/Right way/g, "")), "no lefts or rights in the answer");
  await t.sleep(300);
  await t.shot("answer");
  await t.click('#signPick [data-sign="go"]');
  let r = await t.eval(`(() => { const r = window.__tunnel.state.route; return { node: r.path[0], to: r.toB.name, s: r.steps.map((x) => x.text), meta: r.steps[0].meta }; })()`);
  t.log(r.s.join(" | "));
  t.ok(r.node === "1409290694" && r.to === "The Shops at Houston Center" && /under 919 Milam/.test(r.s[0]) && /Lamar Tunnel/.test(r.meta), "the steps start at that sign");
  t.ok(!(await t.visible("#search")) && (await t.visible("#result")), "and the route shows");

  // ---- a reload keeps the start, and doesn't blame the phone's location
  await t.goto();
  t.ok(/under 919 Milam/.test(await t.eval(`window.__tunnel.state.route?.steps[0].text || ""`)), "a reload says the same");

  // ---- lost in the middle of a walk
  await t.click("#startWalk");
  t.ok(await t.visible("#walk [data-lost]"), "the button is on the walking screen");
  t.ok(await t.eval(`(() => { const r = document.querySelector("#walk [data-lost]").getBoundingClientRect(), n = document.querySelector(".walk-nav").getBoundingClientRect(); return r.top > 0 && r.bottom < n.top && r.height >= 44; })()`), "in view without scrolling, and big enough to tap");
  await t.sleep(300);
  await t.shot("walk");
  await lost();
  t.ok(!(await t.eval(`document.querySelectorAll('.sign-opt[aria-pressed="true"]').length`)), "a new sign starts empty");
  await tap("Tunnel Loop", "North Travis Tunnel");
  await pick("Niels Esperson Building");
  a = await answer();
  t.log(a);
  t.ok(/Follow Downtown Tunnel Loop until you see signs for E\. McKinney Tunnel/.test(a), "a tunnel that only goes part of the way says when to switch");
  t.ok(!/reach Niels/.test(a), "the building you're in is never the wrong way");
  await t.click('#signPick [data-sign="again"]');
  await tap("Tunnel Loop");
  await type("signQ", "mellie");
  await pick("Mellie Esperson Building");
  a = await answer();
  t.log(a);
  t.ok(/both ways/i.test(a) && /Head toward 919 Milam/.test(a), "an arrow that points both ways isn't enough: name the building to head for");
  await t.click('#signPick [data-sign="go"]');
  t.ok((await t.visible("#walk")) && (await t.text("#walkCount")).startsWith("Step 1 of"), "back to walking, from where you really are");

  // ---- backing out leaves the walk as it was
  const path = () => t.eval(`window.__tunnel.state.route.path.join()`), before = await path();
  await lost();
  await tap("Lamar Tunnel");
  await t.click("#searchBack");
  await t.sleep(300);
  t.ok((await t.visible("#walk")) && (await path()) === before, "Back keeps the walk");
  await lost();
  await t.eval("history.back()");
  await t.sleep(300);
  t.ok(!(await t.visible("#search")) && (await t.visible("#walk")), "the phone's Back button closes it");

  // ---- starting over, and being there already
  await lost();
  await tap("Harris County Tunnel", "North Travis Tunnel");
  t.ok((await list()).length === 5, "two signs that never hang together still get best guesses");
  await pick("801 Travis");
  t.log(await answer());
  await t.click('#signPick [data-sign="again"]');
  t.ok(await t.visible(".sign-grid"), "I see a different sign starts over");
  await tap("Lamar Tunnel");
  await type("signQ", "shops at houston");
  await pick("The Shops at Houston Center");
  t.ok(!(await t.visible("#search")) && /already in/i.test(await t.eval(`window.__tunnel.state.route.steps[0].text`)), "already there: it says so");
  t.ok((await t.eval(`document.documentElement.scrollWidth - innerWidth`)) <= 0, "nothing runs off a phone screen");

  // ---- in Spanish, no English left
  await t.eval(`localStorage.setItem("lang", "es")`);
  await t.goto();
  await lost();
  await tap(...SIGN);
  const es1 = await t.eval(`document.getElementById("search").innerText`);
  await pick("919 Milam");
  if (!(await t.visible("#signPick .sign"))) { await type("to", "one allen center"); await t.eval(`document.querySelector("#suggest li[data-i]").click()`); }
  const es2 = await answer();
  t.log(es2);
  t.ok(/¿Qué señal ve\?/.test(es1) && /Está debajo de/.test(es2) && !/\b(sign|follow|reach|way|under|you)\b/i.test(es1 + es2), "all in Spanish");
  await t.click("#searchBack");

  // ---- on a wide screen
  await t.eval(`localStorage.setItem("lang", "en")`);
  await t.size(1280, 800);
  await t.goto();
  await lost();
  await tap(...SIGN);
  t.ok(await t.visible("#signList li"), "works on a wide screen");
  await t.sleep(300);
  await t.shot("wide");
  await t.click("#searchBack");

  // ---- every connected building to every other, with the tunnels a sign there would name (those within 100 m)
  const all = await t.eval(`(() => { const T = window.__tunnel, B = T.state.tunnelBuildings.filter((b) => b.main); let n = 0, followed = 0; const bad = [];
    for (const a of B) {
      const node = String(a.nodes[0]);
      T.signs.seen.clear();
      for (const [w, d] of T.signs.distances()) if (d.get(node) < 100) T.signs.seen.add(w);
      for (const b of B) {
        if (a === b || b.nodes.map(String).includes(node)) continue;
        const x = T.signs.advice(node, b, a.name), id = a.name + " → " + b.name; n++;
        if (!x) { bad.push("none: " + id); continue; }
        if (x.follow) followed++;
        if (x.not.includes(x.follow)) bad.push("follow and don't follow: " + id);
        if (x.wrong.includes(a.name)) bad.push("you're already there: " + id);
        if (x.wrong.includes(x.next) || x.wrong.includes(b.name)) bad.push("the wrong way is the right way: " + id);
      }
    }
    T.signs.seen.clear();
    return { n, followed, bad }; })()`);
  t.log(`${all.followed} of ${all.n} have a sign to follow right there`);
  t.ok(!all.bad.length, `sound advice for every pair${all.bad.length ? `: ${all.bad.length} bad, e.g. ${all.bad.slice(0, 3).join("; ")}` : ""}`);
}
