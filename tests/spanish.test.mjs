// Spanish: static text, directions, times, hours, search, voice, and switching back to English.
import { STUBS, planCFA } from "./helpers.mjs";

// English words that must not show up on screen in Spanish (sign, building and business names aside).
const ENGLISH = /\b(Get directions|Locate me|Turn (left|right)|Keep straight|Follow the|Walk \d|nearest (corner|street)|Back at|arrive \d|Step \d+ of|Read aloud|List view|closest first|hours unknown|not confirmed|Open now)\b/;

export default async function (t) {
  await t.preload(STUBS);
  await t.size(375, 812, true);
  await t.goto();
  await t.eval(`localStorage.setItem("lang", "es")`);
  await t.goto();

  t.ok((await t.eval(`document.documentElement.lang`)) === "es", "page language is es");
  t.ok((await t.text("#nearMe b")) === "Ubicarme" && (await t.text("#toText")) === "¿A dónde va?" && (await t.text("#fromText")) === "Elija su edificio", "the trip box and Locate me are in Spanish");
  t.ok((await t.eval(`document.getElementById("to").placeholder`)).startsWith("Edificio o negocio"), "search placeholder is in Spanish");
  t.ok((await t.text('#cats [data-cat="Food"]')) === "Comida", "category chips are in Spanish");
  t.ok(/Túneles|túneles/.test(await t.text("#hours")), `hours pill: "${await t.text("#hours")}"`);

  const r = await planCFA(t);
  r.steps.forEach((s, i) => t.log(`${i + 1}. ${s.text} — ${s.meta}`));
  t.ok(r.steps[0].text === "Baje al nivel del túnel en 1000 Main.", "first step in Spanish");
  t.ok(r.steps.some((s) => /señales con flecha verde de McKinney Place Garage/.test(s.text)), "sign colors translated, sign names kept");
  t.ok(r.steps.some((s) => /^Gire a la (izquierda|derecha)/.test(s.text)), "turns in Spanish");
  t.ok(r.steps.some((s) => /Camine \d+ pies/.test(s.meta)) && r.steps.some((s) => /esquina más cercana: /.test(s.meta)), "distance in pies, corners in Spanish");
  t.ok(/^Llegada bajo One Allen Center: Chick-fil-A \(Express\) está en el local D-18\.$/.test(r.steps.at(-1).text), `arrival: "${r.steps.at(-1).text}"`);
  const dist = await t.text("#sumDist"), back = await t.text("#backBy");
  t.log(dist, "|", back);
  t.ok(/pies · llegada \d{1,2}:\d{2}/.test(dist) && /^De vuelta en 1000 Main a las \d{1,2}:\d{2}/.test(back), "arrival and back-by in Spanish");
  let screen = await t.eval(`document.getElementById("sheet").innerText`);
  t.ok(!ENGLISH.test(screen), `no English left in the route view${(screen.match(ENGLISH) || [""])[0] ? `: "${screen.match(ENGLISH)[0]}"` : ""}`);
  await t.shot("route");

  // walk view and voice
  await t.click("#startWalk");
  t.ok((await t.text("#walkCount")) === `Paso 1 de ${r.steps.length}` && (await t.text("#nextStep")) === "Estoy aquí" && (await t.text("#walkCard .sign small")) === "Baje al" && (await t.text("#walkCard .then small")) === "Luego", "walk view in Spanish");
  await t.click("#speakToggle");
  t.ok((await t.eval(`window.__lang`)) === "es-US" && /^Baje al nivel/.test(await t.eval(`window.__spoken[0]`)), "speaks in Spanish (es-US)");
  await t.click("#nextStep");
  t.ok(/Camine unos \d+ pies\.$/.test(await t.eval(`window.__spoken[1]`)), `spoken distance: "${await t.eval(`window.__spoken[1]`)}"`);
  const fit = await t.eval(`(() => { const h = document.querySelector(".walk-head"); const tops = [...h.children].filter((e) => !e.hidden).map((e) => e.getBoundingClientRect().top); return h.scrollWidth <= h.clientWidth && Math.max(...tops) - Math.min(...tops) < 20; })()`);
  t.ok(fit, "walk header fits on one line at 375 px in Spanish");
  await t.shot("walk");
  await t.click("#speakToggle");
  await t.click("#exitWalk");
  await t.click("#clearRoute");

  // lists, hours and search
  await t.click('#cats [data-cat="Food"]');
  const head = await t.text("#nearby h3");
  t.ok(/^Comida desde 1000 Main · los más cercanos primero/.test(head), `list header: "${head}"`);
  const statuses = await t.eval(`[...document.querySelectorAll("#nearby .status")].map((s) => s.textContent)`);
  t.ok(statuses.every((x) => /^(abierto · cierra|cierra en|cerrado · abre|horario desconocido)/.test(x)), `statuses in Spanish: ${statuses[0]}`);
  const search = async (q) => t.eval(`(() => { const i = document.getElementById("to"); i.focus(); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event("input"));
    return { labels: [...document.querySelectorAll("#suggest li[data-i]")].map((li) => li.firstChild.textContent), note: document.querySelector("#suggest .suggest-note")?.textContent || "" }; })()`);
  let s = await search("cajero");
  t.ok(s.labels.length && s.labels.every((l) => /Bank|Credit Union/.test(l)), `"cajero" finds banks: ${s.labels.join(", ")}`);
  s = await search("baño");
  t.ok(/^Los baños aún no están en el mapa/.test(s.note), "restroom note in Spanish");
  screen = await t.eval(`document.getElementById("sheet").innerText`);
  t.ok(!ENGLISH.test(screen), "no English left in the planner");

  // switch back to English from the menu: reloads, trip comes back in English
  await planCFA(t);
  await t.eval(`(() => { const s = document.getElementById("langSel"); s.value = "en"; s.dispatchEvent(new Event("change")); })()`);
  await t.sleep(1500); await t.ready();
  t.ok((await t.eval(`document.documentElement.lang`)) === "en" && (await t.text("#nearMe b")) === "Locate me", "menu switch back to English works");
  t.ok((await t.eval(`window.__tunnel.state.route?.steps[0].text`)) === "Go down to the tunnel level in 1000 Main.", "the open trip comes back, in English");
  await t.click("#clearRoute");
}
