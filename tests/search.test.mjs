// Search: typos, accents, everyday words, helpful notes, and recent destinations.
import { STUBS, planCFA } from "./helpers.mjs";

const search = (t, q) => t.eval(`(() => { const i = document.getElementById("to"); i.focus(); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event("input"));
  const L = document.getElementById("suggest"); return { hidden: L.hidden, labels: [...L.querySelectorAll("li[data-i]")].map((li) => li.firstChild.textContent),
  notes: [...L.querySelectorAll(".suggest-note")].map((n) => n.textContent), head: L.querySelector(".suggest-head")?.textContent || "" }; })()`);

export default async function (t) {
  await t.preload(STUBS);
  await t.size(1280, 800);
  await t.goto();
  await t.eval(`window.__tunnel.setFrom("1000 Main")`);

  const cases = [
    ["chikfila", /^Chick-fil-A/, "typo with no spaces"],
    ["starbuks", /^Starbucks$/, "missing letter"],
    ["potbely", /^Potbelly$/, "another typo"],
    ["cafe basil", /^Café Basil$/, "no accent typed"],
    ["subway", /^Subway$/, "exact name comes first"],
    ["1000 main", /^1000 Main$/, "building by name"],
  ];
  for (const [q, re, why] of cases) {
    const r = await search(t, q);
    t.ok(r.labels.length && re.test(r.labels[0]), `"${q}" (${why}) → ${r.labels[0]}`);
  }
  let r = await search(t, "atm");
  t.ok(r.labels.length && r.labels.every((l) => /Bank|Credit Union/.test(l)), `"atm" finds only banks: ${r.labels.join(", ")}`);
  r = await search(t, "haircut");
  t.ok(r.labels.some((l) => /Barber/.test(l)) && r.labels.some((l) => /Hair|Salon/.test(l)), `"haircut" finds barbers and salons: ${r.labels.slice(0, 4).join(", ")}`);
  r = await search(t, "lunch");
  t.ok(r.labels.length >= 10, `"lunch" lists food (${r.labels.length})`);
  r = await search(t, "bathroom");
  t.ok(!r.hidden && /Restrooms aren't on the map yet/.test(r.notes[0] || ""), "restroom words get a helpful note");
  r = await search(t, "zzqqxx");
  t.ok(!r.hidden && /No match/.test(r.notes[0] || ""), "no results says what to try");
  await t.click("#suggest .suggest-note"); // a note row isn't clickable and mustn't throw
  r = await search(t, "ta");
  t.ok(r.labels.length <= 12, "short queries don't fuzzy-match everything");

  // recents: plan a route, start over, tap the empty box
  await planCFA(t);
  await t.click("#clearRoute");
  r = await search(t, "");
  t.ok(r.head === "Recent" && /Chick-fil-A/.test(r.labels[0] || ""), `empty box shows Recent: ${r.labels.join(", ")}`);
  await t.click("#suggest .suggest-head");
  await t.click('#suggest li[data-i="0"]');
  t.ok(/Chick-fil-A/.test(await t.eval(`window.__tunnel.state.to?.label`)), "tapping a recent sets the destination");
  await t.eval(`window.__tunnel.setTo({ type: "building", name: "Total Plaza", label: "Total Plaza" }); window.__tunnel.plan(); document.getElementById("clearRoute").click();`);
  r = await search(t, "");
  t.ok(r.labels[0] === "Total Plaza" && /Chick-fil-A/.test(r.labels[1] || ""), "newest recent first, no duplicates");
  // A building with many shops still comes up by its own name (12/22: 18 more shops pushed the Shops at Houston Center off).
  const lost = await t.eval(`(() => { const s = window.__tunnel.state, i = document.getElementById("to"), out = [];
    const find = (q) => { i.value = q; i.dispatchEvent(new Event("input", { bubbles: true })); return s.suggest; };
    for (const b of s.tunnelBuildings) for (const q of [b.name, b.name.replace(/^The /, "")]) { const top = find(q)[0]; if (top?.type !== "building" || top.label !== b.name) out.push(q); }
    if (!find("chase").some((x) => x.type === "building")) out.push("chase");
    return out; })()`);
  t.ok(!lost.length, `every building comes first when you type its name${lost.length ? `: not ${lost.join(", ")}` : ""}`);
  await t.size(375, 812, true);
  await search(t, "");
  await t.shot("mobile-recent");
}
