// "Locate me" and the category chips (closest first by tunnel walking time).
import { STUBS } from "./helpers.mjs";

const list = (t) => t.eval(`(() => { const b = document.getElementById("nearby"); return { hidden: b.hidden, head: b.querySelector("h3")?.textContent,
  note: b.querySelector("h3 + .small")?.textContent || "", rows: [...b.querySelectorAll("li small")].map((s) => s.textContent),
  names: [...b.querySelectorAll("li")].map((li) => li.firstChild.firstChild.textContent), more: b.querySelector("[data-all]")?.textContent || "",
  pressed: [...document.querySelectorAll("#cats [aria-pressed=true]")].map((x) => x.dataset.cat),
  toast: document.getElementById("toast").hidden ? "" : document.getElementById("toast").textContent }; })()`);
const chip = (t, cat) => t.click(`#cats [data-cat="${cat}"]`);
const mins = (rows) => rows.map((r) => (/in this building/.test(r) ? 0 : +(r.match(/(\d+) min walk/) || [, NaN])[1]));

export default async function (t) {
  await t.preload(STUBS);
  await t.size(1280, 800);
  await t.goto();

  t.ok((await t.text("#nearMe b")) === "Locate me" && (await t.eval(`!!document.querySelector("#nearMe svg") && !!document.querySelector("#locateFab svg")`)), "Locate me is in the From list and on the map, with a drawn icon");
  const cats = await t.eval(`[...document.querySelectorAll("#cats [data-cat]")].map((b) => b.dataset.cat)`);
  t.ok(["Food", "Coffee", "Shop", "Service"].every((c) => cats.includes(c)), `category chips: ${cats.join(", ")}`);

  await chip(t, "Food");
  let L = await list(t);
  t.ok(L.hidden && /Locate me/.test(L.toast) && (await t.visible("#fromList")), `asks for a start building first, and opens the list of them: "${L.toast}"`);

  // Locate me: a fix in the middle of 1000 Main's outline
  const inside = await t.eval(`(() => { const s = window.__tunnel.state; const polys = s.tunnelShapes.get("1000 Main"); const p = polys[0];
    return { lat: p.reduce((a, c) => a + c[0], 0) / p.length, lng: p.reduce((a, c) => a + c[1], 0) / p.length }; })()`);
  await t.eval(`window.__fix = { lat: ${inside.lat}, lng: ${inside.lng}, acc: 12 }; document.getElementById("nearMe").click();`);
  await t.sleep(300);
  t.ok((await t.eval(`window.__tunnel.state.from?.name`)) === "1000 Main" && (await t.text("#fromText")) === "1000 Main" && !(await t.visible("#search")), "Locate me picked 1000 Main and closed the list");

  L = await list(t); // the Food chip was tapped before there was a start, so its list opens now without a second tap
  t.log(L.head, "|", L.note);
  t.ok(!L.hidden && /^Food from 1000 Main · closest first/.test(L.head) && L.pressed.join() === "Food", "Food list opens, chip pressed");
  t.ok(L.rows.length === 12 && /Show all \d+/.test(L.more), `12 shown plus "${L.more}"`);
  // closest first among places not closed right now (closed ones sink to the bottom)
  const closed = await t.eval(`[...document.querySelectorAll("#nearby li")].map((li) => li.classList.contains("is-closed"))`);
  const m = mins(L.rows).filter((_, i) => !closed[i]);
  t.ok(m.every((x, i) => i === 0 || x >= m[i - 1]) && closed.every((c, i) => !c || closed.slice(i).every(Boolean)), `walk times ascend, closed last: ${m.join(",")}`);
  t.ok(L.rows.every((r) => /✓ checked|not confirmed/.test(r)), "every row says checked or not confirmed");
  await t.click("#nearby [data-all]");
  L = await list(t);
  t.ok(L.rows.length > 12 && !L.more, `Show all lists ${L.rows.length}`);
  await t.shot("desktop-food");

  await chip(t, "Coffee");
  L = await list(t);
  t.ok(/^Coffee from/.test(L.head) && L.pressed.join() === "Coffee" && (await t.eval(`window.__tunnel.state.nearby.every((x) => x.p.category === "Coffee")`)), `Coffee lists only coffee (${L.rows.length})`);
  await chip(t, "Coffee");
  L = await list(t);
  t.ok(L.hidden && !L.pressed.length, "tapping the active chip closes the list");
  for (const [cat, label] of [["Service", "Services"], ["Shop", "Shops"]]) {
    await chip(t, cat);
    L = await list(t);
    t.ok(new RegExp(`^${label} from`).test(L.head), `${label} list (${L.rows.length})`);
  }

  // changing the start building refreshes the open list
  await t.click("#fromBtn");
  await t.eval(`document.querySelector('#fromList li[data-name="One Allen Center"]').click()`);
  L = await list(t);
  t.ok(/^Shops from One Allen Center/.test(L.head), `list follows the new start: "${L.head}"`);

  // picking a place routes there and closes the list
  await chip(t, "Food");
  L = await list(t);
  const pick = L.names[1];
  await t.eval(`document.querySelectorAll("#nearby li")[1].click()`);
  await t.sleep(300);
  t.ok((await t.eval(`window.__tunnel.state.to?.label`)) === pick && (await t.visible("#result")), `tapping "${pick}" opens its route`);
  L = await list(t);
  t.ok(L.hidden && !L.pressed.length, "list closes and chip un-presses");

  // phone size (close the route first, or the reload resumes it)
  await t.click("#clearRoute");
  await t.size(375, 812, true);
  await t.goto();
  await chip(t, "Food");
  const g = await t.eval(`(() => { const r = (id) => document.getElementById(id).getBoundingClientRect(); return { from: r("fromBtn").width, right: r("swap").right, fab: r("locateFab").right, vw: innerWidth }; })()`);
  t.ok(g.from >= 200 && g.right <= g.vw && g.fab <= g.vw, "the trip box and the map's Locate button fit at 375 px");
  await t.shot("mobile-food");
}
