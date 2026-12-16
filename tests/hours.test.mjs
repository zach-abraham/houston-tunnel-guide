// Posted hours: status labels, the Open now filter, closed places last, and "closes before you arrive".
import { STUBS, planCFA, clockTo } from "./helpers.mjs";

const rows = (t) => t.eval(`[...document.querySelectorAll("#nearby li")].map((li) => ({ name: li.firstChild.firstChild.textContent, status: li.querySelector(".status")?.textContent, closed: li.classList.contains("is-closed") }))`);
const food = async (t) => { await t.eval(`window.__tunnel.setFrom("1000 Main")`); await t.click('#cats [data-cat="Food"]'); return rows(t); };

export default async function (t) {
  await t.preload(STUBS);
  await t.size(1280, 800);
  t.ok(await t.eval(`true`), "start");
  const counts = JSON.parse(t.read("data/places.json")).places.reduce((a, p) => (a[p.hours ? "with" : "without"]++, a), { with: 0, without: 0 });
  t.log(`places with posted hours: ${counts.with}, without: ${counts.without}`);
  t.ok(counts.with >= 80, "most places have posted hours");
  t.ok(JSON.parse(t.read("data/places.json")).places.filter((p) => p.hours).every((p) => p.hoursSource || p.checked), "every posted-hours entry says where it came from");

  // ---------- Wednesday 11:00 AM: lunch
  await clockTo(t, 3, "11:00");
  let r = await food(t);
  t.log(r.slice(0, 5).map((x) => `${x.name}: ${x.status}`).join(" | "));
  t.ok(r.every((x) => /^(open · closes|closes in|closed · opens|hours unknown)/.test(x.status)), "every row shows open, closing, closed or unknown");
  t.ok(r.filter((x) => /^open/.test(x.status)).length >= 6, "at 11 AM most lunch places are open");
  await t.click("#openNow");
  r = await rows(t);
  t.ok(r.length && r.every((x) => /^(open|closes in)/.test(x.status)), `Open now keeps only open places (${r.length})`);
  t.ok(/open now, closest first/.test(await t.text("#nearby h3")) && /hidden/.test(await t.text("#nearby h3 + .small")), "header and hidden-count note say so");
  t.ok(await t.eval(`document.getElementById("openNow").getAttribute("aria-pressed") === "true"`), "Open now chip shows pressed");
  await t.shot("wed-11am-open-now");
  await t.click("#openNow");

  // a place whose posted hours were judged wrong shows "hours unknown"
  await t.eval(`(() => { const i = document.getElementById("to"); i.value = "einstein"; i.dispatchEvent(new Event("input")); })()`);
  t.ok(!/open|closed/.test(await t.text("#suggest li[data-i] small")), "Einstein (posted as 24 hours) isn't shown as open");

  // ---------- Wednesday 8:00 PM: everything's closed
  await clockTo(t, 3, "20:00");
  r = await food(t);
  t.ok(r[0].closed === false || r.every((x) => x.closed), "closed places sink below the rest");
  const firstClosed = r.findIndex((x) => x.closed);
  t.ok(firstClosed === -1 || r.slice(firstClosed).every((x) => x.closed), "and stay at the bottom, dimmed");
  await t.click("#openNow");
  t.ok(/Nothing open right now/.test(await t.text("#nearby")) || (await rows(t)).every((x) => /^(open|closes in)/.test(x.status)), "Open now at 8 PM: nothing (or only late places)");
  await t.click("#openNow");

  // ---------- route warnings for the Chick-fil-A in One Allen Center (closes 4 PM, ~10 min walk)
  await clockTo(t, 3, "15:55");
  await planCFA(t);
  t.ok(/closes at 4 PM, before you'd get there/.test(await t.text("#destHours")), `3:55 PM: "${await t.text("#destHours")}"`);
  await clockTo(t, 3, "15:40");
  await planCFA(t);
  t.ok(/closes at 4 PM, \d+ min after you'd arrive/.test(await t.text("#destHours")), `3:40 PM: "${await t.text("#destHours")}"`);
  t.ok(/open · closes 4 PM|closes in \d+ min/.test(await t.text("#placesHere")), "building panel shows its hours");
  await clockTo(t, 3, "12:00");
  await planCFA(t);
  t.ok(await t.eval(`document.getElementById("destHours").hidden`), "noon: no warning");
  await clockTo(t, 3, "19:00");
  await planCFA(t);
  t.ok(/closed now · opens tomorrow 6:30 AM/.test(await t.text("#destHours")), `7 PM: "${await t.text("#destHours")}"`);
  await t.size(375, 812, true);
  await t.shot("mobile-7pm-closed");
  await t.click("#clearRoute");
  await t.eval(`sessionStorage.removeItem("__shift")`);
}
