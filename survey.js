/* Survey mode extras: tunnel-door hours, and a walk plan that checks the most in the time you have.
 *
 * Every building sets its own hours on its tunnel doors, and the signs on those doors are the only place
 * they're posted (ROADMAP 6). Everything here stays on the phone until it's exported
 * (Menu → Export, then tools/import_survey.py). The photos, places and "Still here" taps are in app.js.
 */
(() => {
  "use strict";
  const BUDGETS = [30, 45, 60, 90, 120, 0]; // minutes; 0 = as long as it takes
  const PLACE_MIN = 0.5, DOOR_MIN = 1; // how long one check takes, standing there
  const DOOR_WORTH = 2; // a building's door hours count as much as two listings
  const STALE_DAYS = 90; // anything checked longer ago than this is worth another look
  const PLAN_TTL = 12 * 3600e3;
  let tr, toast, esc, $, app;
  let photoFor = null; // the building whose door sign is being photographed
  let typingFor = null; // the building open in the door hours window

  // ---------------------------------------------------------------- tunnel-door hours
  // { building: { hours: { days, open, close } | null, none, on, note, photoOn } }. "none" = looked, no sign.
  // "on" is the day the hours (or "none") were read, "photoOn" the day the sign was photographed.
  const doors = () => app.stored("doorHours", {});
  const DOOR = "door:"; // photo ids: "door:1000 Main"
  function saveDoor(building, change) {
    const all = doors();
    all[building] = { hours: null, none: false, on: null, note: "", photoOn: null, ...all[building], ...change };
    localStorage.setItem("doorHours", JSON.stringify(all));
    showDoor(building);
    updatePlan();
  }
  function doorText(d) {
    if (!d) return tr("doorTodo");
    const what = d.hours ? app.hoursText(d.hours) : d.none ? tr("doorNone") : "", newer = d.photoOn && d.photoOn > (d.on || "");
    return `✓ ${[what, what && newer ? tr("doorPhotoNewer") : d.photoOn ? (what ? tr("doorHasPhoto") : tr("doorPhotoOnly")) : "", d.note].filter(Boolean).join(" · ")}`;
  }
  const doorInner = (building) => `<span>${esc(tr("doorHours"))}<br><small class="muted">${esc(building)}:</small> <small class="${doorDue(building) ? "muted" : "ok"}">${esc(doorText(doors()[building]))}</small></span>
    <span class="row"><button class="btn ghost small" data-door="photo" aria-label="${esc(tr("doorPhotoAria", building))}">${app.icon.camera}</button>
    <button class="btn ghost small" data-door="type" aria-label="${esc(tr("doorTypeAria", building))}">${esc(tr("doorType"))}</button></span>`;
  const doorRow = (building) => `<div class="door-row" data-building="${esc(building)}">${doorInner(building)}</div>`;
  function showDoor(building) {
    for (const row of document.querySelectorAll(".door-row")) if (row.dataset.building === building) row.innerHTML = doorInner(building);
  }
  function openDoor(building) {
    const d = doors()[building], h = d?.hours || { days: [1, 2, 3, 4, 5], open: "06:00", close: "18:00" };
    typingFor = building;
    $("doorWhere").textContent = building;
    $("doorDays").innerHTML = tr("days").map((name, i) => `<label><input type="checkbox" name="day" value="${i}"${h.days.includes(i) ? " checked" : ""}><span>${esc(name)}</span></label>`).join("");
    $("doorOpen").value = h.open;
    $("doorClose").value = h.close;
    $("doorNote").value = d?.note || "";
    $("doorNone").checked = !!d?.none;
    dim();
    $("doorDlg").showModal();
  }
  const dim = () => { $("doorTimes").disabled = $("doorNone").checked; };
  function saveTyped() {
    const note = $("doorNote").value.trim();
    if ($("doorNone").checked) saveDoor(typingFor, { hours: null, none: true, note, on: app.today() });
    else {
      const hours = { days: [...$("doorDays").querySelectorAll("input:checked")].map((x) => +x.value), open: $("doorOpen").value.slice(0, 5), close: $("doorClose").value.slice(0, 5) };
      if (!hours.days.length || !hours.open || !(hours.open < hours.close)) { toast(tr("ownBadHours"), 5000); return; }
      saveDoor(typingFor, { hours, none: false, note, on: app.today() });
    }
    $("doorDlg").close();
    toast(tr("doorSaved", typingFor));
  }
  async function savePhoto(building, file) {
    try {
      const blob = await app.shrinkPhoto(file, 1600); // a bit larger than step photos: it's small print
      await app.db.put("photos", { id: DOOR + building, building, blob, taken: new Date().toISOString() });
    } catch { toast(tr("doorPhotoFailed"), 5000); return; }
    // There's a sign after all, if you'd said there wasn't.
    saveDoor(building, { photoOn: app.today(), ...(doors()[building]?.none ? { none: false, on: null } : {}) });
    toast(tr("doorPhotoSaved", building), 4000);
  }

  // ---------------------------------------------------------------- the walk plan
  const today = () => Date.parse(app.today());
  const recent = (day) => !!day && today() - Date.parse(day) < STALE_DAYS * 864e5;
  const due = (p) => !p.gone && !recent(p.checked);
  const doorDue = (name) => { const d = doors()[name]; return !recent(d?.on) && !recent(d?.photoOn); };
  // What's left to check in a building.
  function left(name) {
    return { places: app.places().filter((p) => p.building === name && due(p)).length, door: doorDue(name) };
  }
  // Walking cost (meters) from one tunnel point to every other. Closed passages are left out.
  function costsFrom(start) {
    const { adj, closed } = app.state, dist = new Map([[start, 0]]), done = new Set();
    for (;;) {
      let u = null;
      for (const [n, d] of dist) if (!done.has(n) && (u === null || d < dist.get(u))) u = n;
      if (u === null) return dist;
      done.add(u);
      for (const { to, w } of adj.get(u)) {
        const d = dist.get(u) + w;
        if (!closed.has(`${u}|${to}`) && d < (dist.get(to) ?? Infinity)) dist.set(to, d);
      }
    }
  }
  // The round trip from `home` worth the most within `budget` minutes. Each stop has { name, at (tunnel
  // point), worth, stay (minutes) }. This is the "orienteering problem": there's no quick exact answer, so
  // build a trip by always adding the stop worth the most for the extra time, tidy the order after each one,
  // and try a few ways of weighing worth against time. Returns { stops, walk: [min to each stop..., min back] }.
  function bestTrip(home, stops, budget, metersPerMinute) {
    const costs = new Map();
    const min = (a, b) => {
      if (!costs.has(a.at)) costs.set(a.at, costsFrom(a.at));
      return (costs.get(a.at).get(b.at) ?? Infinity) / metersPerMinute;
    };
    const reachable = stops.filter((s) => min(home, s) < Infinity);
    const legs = (trip) => [...trip, home].map((s, i) => min(i ? trip[i - 1] : home, s));
    const length = (trip) => legs(trip).reduce((a, b) => a + b, 0);
    const stay = (trip) => trip.reduce((s, x) => s + x.stay, 0), worth = (trip) => trip.reduce((s, x) => s + x.worth, 0);
    // Shorten the walk: turn a stretch around, or move one stop elsewhere, while that helps.
    const tidy = (trip) => {
      let best = trip, len = length(trip);
      for (let again = true; again;) {
        again = false;
        for (let i = 0; i < best.length; i++) for (let j = 0; j < best.length; j++) {
          if (i === j) continue;
          const moved = best.filter((_, k) => k !== i);
          moved.splice(j, 0, best[i]);
          const tries = i < j ? [moved, [...best.slice(0, i), ...best.slice(i, j + 1).reverse(), ...best.slice(j + 1)]] : [moved];
          for (const t of tries) { const l = length(t); if (l < len - 1e-6) { best = t; len = l; again = true; } }
        }
      }
      return best;
    };
    let top = [];
    const better = (a, b) => worth(a) - worth(b) || (length(b) + stay(b)) - (length(a) + stay(a));
    for (const power of budget < Infinity ? [0.5, 1, 1.5, 2, 3] : [1]) {
      let trip = [];
      for (;;) {
        const used = length(trip) + stay(trip);
        let pick = null;
        for (const s of reachable) {
          if (trip.includes(s)) continue;
          for (let i = 0; i <= trip.length; i++) {
            const a = i ? trip[i - 1] : home, b = trip[i] || home, extra = min(a, s) + min(s, b) - min(a, b) + s.stay;
            const score = s.worth ** power / Math.max(extra, 0.1);
            if (used + extra <= budget + 1e-9 && (!pick || score > pick.score)) pick = { s, i, score };
          }
        }
        if (!pick) break;
        trip = tidy([...trip.slice(0, pick.i), pick.s, ...trip.slice(pick.i)]);
      }
      if (better(trip, top) > 0) top = trip;
    }
    return { stops: top, walk: legs(top) };
  }

  const building = (name) => app.state.tunnelBuildings.find((b) => b.name === name);
  function makePlan(min) {
    const from = app.state.from, at = (b) => String(b.entry);
    const stops = app.state.tunnelBuildings.map((b) => {
      const { places, door } = left(b.name);
      return { name: b.name, at: at(b), worth: places + (door ? DOOR_WORTH : 0), stay: places * PLACE_MIN + (door ? DOOR_MIN : 0) };
    }).filter((s) => s.worth);
    const trip = bestTrip({ at: at(from) }, stops, min || Infinity, window.TUNNEL_CONFIG.walkMetersPerMinute);
    if (!trip.stops.length) { toast(tr("planNothing"), 5000); return; }
    const total = trip.walk.reduce((a, b) => a + b, 0) + trip.stops.reduce((s, x) => s + x.stay, 0);
    localStorage.setItem("surveyWalk", JSON.stringify({ from: from.name, min, total, walk: trip.walk, stops: trip.stops.map((s) => s.name), at: Date.now() }));
    $("sheet").classList.add("tall");
    renderPlan();
    $("surveyWalk").scrollIntoView({ block: "start" });
  }
  function savedPlan() {
    const p = app.stored("surveyWalk", null);
    const good = p && Date.now() - p.at < PLAN_TTL && Array.isArray(p.stops) && building(p.from) && p.stops.every(building);
    return good ? p : null;
  }
  const doneAt = (name) => { const l = left(name); return !l.places && !l.door; };
  function stopMeta(p, i) {
    const name = p.stops[i], l = left(name), todo = [l.places ? tr("planPlaces", l.places) : "", l.door ? tr("planDoor") : ""].filter(Boolean).join(" + ");
    const walk = Math.round(p.walk[i]);
    return [todo || tr("planStopDone"), walk ? tr("planWalk", walk) : ""].filter(Boolean).join(" · ");
  }
  const progress = (p) => tr("planProgress", p.stops.filter(doneAt).length, p.stops.length);
  function renderPlan() {
    const box = $("surveyWalk"), p = app.state.survey && savedPlan();
    $("checkHere").hidden = !!p && p.stops.includes(app.state.from?.name); // the plan has the same buttons
    if (!app.state.survey || !app.state.adj) { box.innerHTML = ""; return; }
    if (!p) {
      box.innerHTML = `<div class="survey-plan"><h3>${esc(tr("planTitle"))}</h3><p class="muted small">${esc(tr("planHelp"))}</p>
        <div class="row"><select id="planMin" aria-label="${esc(tr("planTime"))}">${BUDGETS.map((m) => `<option value="${m}"${m === 45 ? " selected" : ""}>${esc(m ? tr("min", m) : tr("planAll"))}</option>`).join("")}</select>
        <button id="planGo" class="btn small">${esc(tr("planGo"))}</button></div></div>`;
      return;
    }
    const next = p.stops.findIndex((n) => !doneAt(n));
    box.innerHTML = `<div class="survey-plan"><h3>${esc(tr("planHead", p.from, Math.round(p.total)))}</h3><p class="muted small" id="planProgress">${esc(progress(p))}</p>
      ${p.stops.map((name, i) => `<details class="stop" data-stop="${i}"${i === next ? " open" : ""}><summary><b>${i + 1}. ${esc(name)}</b><br><small class="muted">${esc(stopMeta(p, i))}</small></summary>
        ${directionsButton(p, i)}${doorRow(name)}${app.checkList(name, true)}</details>`).join("")}
      <div class="plan-end"><span>${esc(tr("planBack", p.from, Math.round(p.walk.at(-1))))}</span>${directionsButton(p, p.stops.length)}</div>
      <button id="planNew" class="btn ghost small">${esc(tr("planNew"))}</button></div>`;
  }
  // Leg i goes from stop i-1 (or the start) to stop i (or back to the start).
  const legEnds = (p, i) => [i ? p.stops[i - 1] : p.from, p.stops[i] ?? p.from];
  function directionsButton(p, i) {
    const [a, b] = legEnds(p, i);
    return a === b ? "" : `<button class="btn small" data-leg="${i}" aria-label="${esc(tr("planDirectionsAria", a, b))}">${esc(tr("planDirections"))}</button>`;
  }
  // After a tap: new counts, in place, so nothing folds up or jumps.
  function updatePlan() {
    if (!$("planProgress")) return;
    const p = app.state.survey && savedPlan();
    if (!p) { renderPlan(); return; } // left open since yesterday
    $("planProgress").textContent = progress(p);
    for (const d of $("surveyWalk").querySelectorAll("[data-stop]")) d.querySelector("summary small").textContent = stopMeta(p, +d.dataset.stop);
  }
  function showLeg(i) {
    const p = savedPlan();
    if (!p) { renderPlan(); toast(tr("planOld"), 5000); return; } // left open since yesterday
    const [a, b] = legEnds(p, i);
    app.setFrom(a);
    app.setTo({ type: "building", name: b, label: b });
    app.plan();
  }

  // ---------------------------------------------------------------- what app.js uses
  window.TunnelSurvey = {
    setup(deps) {
      ({ tr, toast, esc, $, app } = deps);
      document.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-door]"), where = btn?.closest("[data-building]")?.dataset.building;
        if (!where) return;
        if (btn.dataset.door === "type") openDoor(where);
        else { photoFor = where; $("doorPhoto").click(); }
      });
      $("doorPhoto").addEventListener("change", (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f && photoFor) savePhoto(photoFor, f); });
      $("doorNone").addEventListener("change", dim);
      $("doorForm").addEventListener("submit", (e) => { e.preventDefault(); saveTyped(); }); // stays open until the hours make sense
      $("surveyWalk").addEventListener("click", (e) => {
        const leg = e.target.closest("[data-leg]");
        if (leg) showLeg(+leg.dataset.leg);
        if (e.target.closest("#planGo")) { if (app.state.from) makePlan(+$("planMin").value); else { toast(tr("pickFirst")); app.pickFrom(); } }
        if (e.target.closest("#planNew")) { localStorage.removeItem("surveyWalk"); renderPlan(); app.renderCheckHere(); }
      });
    },
    doorRow, renderPlan, updatePlan, bestTrip,
    isDoorPhoto: (p) => p.id.startsWith(DOOR),
    // For the export: what was typed and when, plus the sign's photo and when that was taken.
    async exportDoors(photos, toDataURL) {
      const out = [];
      for (const [name, d] of Object.entries(doors())) {
        const pic = photos.find((p) => p.id === DOOR + name);
        out.push({ building: name, hours: d.hours, none: d.none, on: d.on, note: d.note, ...(pic ? { photoOn: d.photoOn, dataURL: await toDataURL(pic.blob) } : {}) });
      }
      return out;
    },
  };
})();
