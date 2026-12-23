// Parking and hotels connected to the tunnels (ROADMAP 23), for people who don't work downtown.
const rows = (t) => t.eval(`[...document.querySelectorAll("#nearby li")].map((li) => li.innerText.replace(/\\s+/g, " "))`);
const search = async (t, q) => {
  await t.eval(`(() => { window.__tunnel.setTo(null); document.getElementById("toBtn").click(); const i = document.getElementById("to"); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await t.sleep(250);
  const out = await t.eval(`[...document.querySelectorAll("#suggest li[role=option]")].map((li) => [li.firstChild.textContent, li.querySelector("small").textContent])`);
  await t.click("#searchBack"); await t.sleep(250);
  return out;
};

export default async function (t) {
  await t.size(390, 844, true);
  await t.goto();
  await t.eval(`window.__tunnel.setFrom("1000 Main")`);

  await t.click('#cats [data-cat="Parking"]');
  let L = await rows(t);
  t.log(L.join(" | "));
  t.ok(L.length >= 8 && L.some((r) => /McKinney Place Garage/.test(r)) && L.every((r) => /min walk|in this building/.test(r)), `Parking lists ${L.length} garages with walking times`);
  t.ok(L.some((r) => /Bank of America Tower Garage.*the whole building/.test(r)), "a garage that is its own building doesn't repeat its name");
  await t.shot("phone-parking");
  await t.click('#cats [data-cat="Hotel"]');
  L = await rows(t);
  t.ok(L.length >= 3 && L.every((r) => !/hours|closed/i.test(r)), `Hotels lists ${L.length}, with no opening hours to worry about`);
  await t.click("#openNow");
  t.ok((await rows(t)).length === L.length, "Open now keeps the hotels");
  await t.click("#openNow");

  // Picking one that is a building goes to the building; one inside a building says how to get to it.
  await t.eval(`[...document.querySelectorAll("#nearby li")].find((li) => /JW Marriott/.test(li.innerText)).click()`); await t.sleep(400);
  t.ok(await t.eval(`(() => { const s = window.__tunnel.state, l = s.route.steps.at(-1); return s.to.type === "building" && l.kind === "arrive" && l.text.includes("JW Marriott Houston Downtown"); })()`), "tapping the JW Marriott draws a route to it");
  await t.click("#clearRoute"); await t.sleep(300);
  const last = await t.eval(`(() => { const T = window.__tunnel; T.setFrom("1000 Main"); T.setTo({ type: "place", name: "One Allen Center", label: "C. Baldwin Hotel (by skybridge)" }); T.plan(); const l = T.state.route.steps.at(-1); return l.text + " / " + l.meta; })()`);
  t.ok(/C\. Baldwin Hotel/.test(last) && /[Ss]kybridges/.test(last), `the C. Baldwin explains its skybridge: "${last}"`);
  await t.click("#clearRoute"); await t.sleep(300);
  await t.eval(`window.__tunnel.setFrom("1000 Main")`);

  for (const q of ["parking", "garage", "estacionamiento"]) {
    const found = (await search(t, q)).filter(([, sub]) => /Parking/.test(sub));
    t.ok(found.length >= 6, `searching "${q}" finds the garages (${found.length})`);
  }
  const hyatt = (await search(t, "hyatt regency houston")).filter(([n]) => n === "Hyatt Regency Houston");
  t.ok(hyatt.length === 1 && /Hotel/.test(hyatt[0][1]), "the Hyatt is listed once, as a hotel");
  const boa = await search(t, "bank of america tower");
  t.ok(boa[0][0] === "Bank of America Tower" && boa.filter(([n]) => n === "Bank of America Tower Garage").length === 1, "Bank of America Tower comes before its garage, which is listed once");
  const jw = await search(t, "jw marriott");
  t.ok(jw[0][0] === "JW Marriott Houston Downtown", `"jw marriott" puts the hotel first: ${jw.map((x) => x[0]).join(", ")}`);
}
