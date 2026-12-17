/* Screens for people with a role (ROADMAP #10 and #21):
 *   moderators: the review queue, closing a passage on the map, reopening it, live "Still here" checks
 *   admins: who has an account, their roles, which business runs which listing, the activity log, backups
 *   businesses: sending new hours for their own listing
 *
 * Sign-in and the connection to the database are in account.js. Every rule is enforced by the database
 * (supabase/), so anything refused there comes back as an error and is shown as one.
 */
(() => {
  "use strict";
  const ROLES = ["user", "business", "moderator", "admin"];
  const BLOCKED = "A door or passage is blocked or locked";
  // Report types are stored in English; show them in the reader's language.
  const KINDS = { "A business closed or moved": "rClosed", "Wrong hours": "rHours", [BLOCKED]: "rBlocked", "The directions were wrong here": "rDirections", "Something new to add": "rNew", Other: "rOther" };
  let tr, toast, esc, $, app;
  let queue = [], people = [], logShown = 0, closing = null;
  const emails = new Map(); // everyone the admin screen has loaded, for names in the activity log

  const account = () => window.TunnelAccount;
  const status = (e) => (e instanceof account().ApiError ? e.status : 0);
  const rpc = (name, body = {}) => account().rest(`rpc/${name}`, { method: "POST", body });
  const placeOf = (id) => app.places().find((p) => p.id === id);
  const placeName = (id) => { const p = placeOf(id); return p ? `${p.name} · ${p.building}` : id; };
  const when = (iso) => (iso ? new Date(iso).toLocaleString(document.documentElement.lang, { dateStyle: "short", timeStyle: "short" }) : "");
  const day = (iso) => (iso ? new Date(iso).toLocaleDateString(document.documentElement.lang, { dateStyle: "short" }) : "");

  const hoursText = (h) => app.hoursText(h);

  // ---------------------------------------------------------------- moderators: the review queue
  async function loadQueue() {
    const who = "who:profiles!author(display_name)", rest = account().rest;
    const [reports, updates] = await Promise.all([
      rest(`reports?status=eq.new&select=id,author,kind,details,context,lat,lng,links,created_at,${who}&order=created_at.asc&limit=100`),
      rest(`place_updates?status=eq.new&select=id,author,place_id,hours,note,created_at,${who}&order=created_at.asc&limit=100`),
    ]);
    if (!account().me) return; // signed out while this was loading
    queue = [...(reports || []).map((r) => ({ ...r, table: "reports" })), ...(updates || []).map((r) => ({ ...r, table: "place_updates" }))];
  }
  const button = (s, text) => `<button class="btn ghost small" data-status="${s}">${esc(text)}</button>`;
  function renderQueue() {
    $("reviewList").innerHTML = queue.length ? queue.map((r) => {
      const from = `<small class="muted">${esc(new Date(r.created_at).toLocaleString())} · ${esc(r.author === account().me ? tr("you") : r.who?.display_name || tr("someone"))}</small>`;
      if (r.table === "place_updates") {
        return `<article class="rev" data-table="place_updates" data-id="${Number(r.id)}"><p><b>${esc(tr(r.hours ? "revHours" : "revListing"))}</b><br>${from}</p>
          <p>${esc(placeName(r.place_id))}</p>${r.hours ? `<p>${esc(tr("revFromTo", hoursText(placeOf(r.place_id)?.hours), hoursText(r.hours)))}</p>` : ""}${r.note ? `<p>${esc(r.note)}</p>` : ""}
          <div class="row">${button("accepted", tr(r.hours ? "revPublish" : "rev_accepted"))}${button("rejected", tr("rev_rejected"))}</div></article>`;
      }
      const at = r.lat != null && r.lng != null ? ` <a href="https://www.openstreetmap.org/?mlat=${Number(r.lat)}&mlon=${Number(r.lng)}#map=19/${Number(r.lat)}/${Number(r.lng)}" target="_blank" rel="noopener">${esc(tr("revMap"))}</a>` : "";
      return `<article class="rev" data-table="reports" data-id="${Number(r.id)}"><p><b>${esc(KINDS[r.kind] ? tr(KINDS[r.kind]) : r.kind)}</b><br>${from}</p>
        ${r.details ? `<p>${esc(r.details)}</p>` : ""}<p class="muted small">${esc(r.context)}${at}</p>
        <div class="row wrap">${r.kind === BLOCKED ? `<button class="btn small" data-close>${esc(tr("revClose"))}</button>` : ""}${button("fixed", tr("rev_fixed"))}${r.kind === BLOCKED ? "" : button("accepted", tr("rev_accepted"))}${button("rejected", tr("rev_rejected"))}</div></article>`;
    }).join("") : `<p class="muted">${esc(tr("reviewEmpty"))}</p>`;
  }
  const drop = (table, id) => { queue = queue.filter((r) => !(r.table === table && Number(r.id) === id)); renderQueue(); account().render(); };
  async function review(table, id, to) {
    try {
      // Ask for the row back: zero rows means the database refused (say, the role was taken away).
      const rows = await account().rest(`${table}?id=eq.${id}&select=id`, { method: "PATCH", body: { status: to }, headers: { Prefer: "return=representation" } });
      if (!rows?.length) { toast(tr("revRefused"), 5000); return; }
      const published = table === "place_updates" && to === "accepted" && queue.find((r) => r.table === table && Number(r.id) === id)?.hours;
      drop(table, id);
      if (published) { toast(tr("revPublished"), 4000); app.loadLive(); }
    } catch { account().netError(); }
  }

  // ---------------------------------------------------------------- moderators: closing a passage
  // The tunnels cut into short pieces, at every junction and every building entrance, so a closure blocks
  // the locked stretch and nothing else.
  function pieces() {
    const { adj, tunnelBuildings } = app.state, entrance = new Set(tunnelBuildings.flatMap((b) => b.nodes)), seen = new Set(), out = [];
    const isEnd = (n) => adj.get(n).length !== 2 || entrance.has(n);
    for (const start of adj.keys()) {
      if (!isEnd(start)) continue;
      for (const { to } of adj.get(start)) {
        if (seen.has(`${start}|${to}`)) continue;
        const path = [start, to];
        while (!isEnd(path.at(-1))) path.push(adj.get(path.at(-1)).find((x) => x.to !== path.at(-2)).to);
        const links = path.slice(1).map((n, i) => [path[i], n]);
        for (const [a, b] of links) { seen.add(`${a}|${b}`); seen.add(`${b}|${a}`); }
        out.push({ links, path, len: links.reduce((s, [a, b]) => s + app.state.edgeIndex.get(`${a}|${b}`).len, 0) });
      }
    }
    return out;
  }
  function openClose(report) {
    const all = pieces(), said = new Set();
    for (let i = 0; i + 1 < (report.links?.length || 0); i += 2) { said.add(`${report.links[i]}|${report.links[i + 1]}`); said.add(`${report.links[i + 1]}|${report.links[i]}`); }
    let picked = all.filter((p) => p.links.some(([a, b]) => said.has(`${a}|${b}`)));
    // Flat meters around a center point, with north up. Good enough for a few blocks.
    const first = picked[0] ? app.P(picked[0].path[0]) : report.lat != null ? [report.lat, report.lng] : null;
    if (!first) { toast(tr("closeNoSpot"), 5000); return; }
    const xy = ([lat, lng]) => [(lng - first[1]) * Math.cos((first[0] * Math.PI) / 180) * 111320, (first[0] - lat) * 110540];
    for (const p of all) p.xy = p.path.map((n) => xy(app.P(n)));
    const spot = report.lat != null ? xy([report.lat, report.lng]) : null;
    const gap = (p) => Math.min(...p.xy.map(([x, y]) => Math.hypot(x - (spot?.[0] ?? 0), y - (spot?.[1] ?? 0))));
    if (!picked.length) picked = [all.reduce((a, b) => (gap(b) < gap(a) ? b : a))]; // no hallway in the report: the closest one
    const pts = [...picked.flatMap((p) => p.xy), ...(spot ? [spot] : [])], xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const size = Math.max(160, Math.max(...xs) - Math.min(...xs) + 90, Math.max(...ys) - Math.min(...ys) + 90);
    const x0 = (Math.max(...xs) + Math.min(...xs) - size) / 2, y0 = (Math.max(...ys) + Math.min(...ys) - size) / 2;
    const inView = (q) => q.some(([x, y]) => x > x0 && x < x0 + size && y > y0 && y < y0 + size);
    const near = all.filter((p) => inView(p.xy)), u = size / 340; // u = about one pixel on a phone
    const line = (q) => q.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const shapes = app.state.data.buildings.filter((b) => b.tunnel).map((b) => ({ name: b.name, q: b.poly.map(xy) })).filter((b) => inView(b.q));
    const mid = (q) => { const X = q.map((a) => a[0]), Y = q.map((a) => a[1]); return [(Math.max(...X) + Math.min(...X)) / 2, (Math.max(...Y) + Math.min(...Y)) / 2]; };
    const nameOf = (p) => `${app.closureName({ links: p.links })}, ${app.fmtFeet(p.len)}`;
    $("closeMap").innerHTML = `<svg viewBox="${x0.toFixed(1)} ${y0.toFixed(1)} ${size.toFixed(1)} ${size.toFixed(1)}" role="group" aria-label="${esc(tr("closeMapLabel"))}">
      ${shapes.map((b) => `<polygon class="b" points="${line(b.q)}" stroke-width="${u}"/>`).join("")}
      ${shapes.filter((b) => b.name).map((b) => { const [x, y] = mid(b.q); return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${(10 * u).toFixed(1)}">${esc(b.name)}</text>`; }).join("")}
      ${near.map((p, i) => `<g class="piece" data-piece="${i}" tabindex="0" role="checkbox" aria-checked="${picked.includes(p)}" aria-label="${esc(nameOf(p))}">
        <polyline class="hit" points="${line(p.xy)}" stroke-width="${24 * u}"/><polyline class="seen" points="${line(p.xy)}" stroke-width="${6 * u}"/></g>`).join("")}
      ${spot ? `<circle class="spot" cx="${spot[0].toFixed(1)}" cy="${spot[1].toFixed(1)}" r="${5 * u}" stroke-width="${2 * u}"/>` : ""}</svg>`;
    closing = { id: Number(report.id), near, picked: new Set(picked) };
    $("closeNote").value = "";
    $("closeDays").value = "1";
    showPicked();
    $("closeDlg").showModal();
  }
  function showPicked() {
    const { near, picked } = closing;
    $("closeMap").querySelectorAll("[data-piece]").forEach((g) => g.setAttribute("aria-checked", String(picked.has(near[+g.dataset.piece]))));
    const links = [...picked].flatMap((p) => p.links), len = [...picked].reduce((s, p) => s + p.len, 0);
    $("closeWhat").textContent = links.length ? tr("closeWhat", app.fmtFeet(len), app.closureName({ links })) : tr("closeNone");
    $("closeGo").disabled = !links.length;
  }
  function togglePiece(target) {
    const g = target.closest("[data-piece]");
    if (!g) return false;
    const p = closing.near[+g.dataset.piece];
    if (!closing.picked.delete(p)) closing.picked.add(p);
    showPicked();
    return true;
  }
  async function closePassage() {
    const { id, picked } = closing, links = [...picked].flatMap((p) => p.links.flat().map(Number));
    if (links.length > 120) { toast(tr("closeTooMuch"), 5000); return; }
    $("closeGo").disabled = true; // one tap, one closure
    try {
      await rpc("close_passage", { report: id, links, note: $("closeNote").value.trim(), days: +$("closeDays").value });
      $("closeDlg").close();
      drop("reports", id);
      toast(tr("closeDone"), 4000);
      app.loadLive();
    } catch (e) {
      if (status(e) === 409) { $("closeDlg").close(); toast(tr("closeTaken"), 5000); await loadQueue().catch(() => {}); renderQueue(); account().render(); }
      else if (status(e) === 403) toast(tr("revRefused"), 5000);
      else account().netError();
      $("closeGo").disabled = false;
    }
  }

  // ---------------------------------------------------------------- moderators: "Still here" checks go live
  const MAX_AGE = 14 * 864e5;
  let syncing = null;
  async function sendChecks() {
    // Old ones stay on the phone: a check from weeks ago says little about today.
    const recent = (c) => c.undo || Date.parse(c.on) > Date.now() - MAX_AGE;
    const todo = Object.entries(app.stored("placeChecks", {})).filter(([, c]) => !c.sent && !c.refused && recent(c));
    // Change one saved check, unless you've tapped that listing again since.
    const update = (id, n, change) => {
      const now = app.stored("placeChecks", {});
      if (!now[id] || now[id].n !== n) return;
      if (change) Object.assign(now[id], change); else delete now[id];
      localStorage.setItem("placeChecks", JSON.stringify(now));
    };
    let refused = false;
    for (const [id, c] of todo) {
      update(id, c.n, { tried: true }); // from here on the server may have it, even if the answer gets lost
      try {
        await rpc("mark_place", c.undo ? { place: id, is_gone: false, seen: null } : { place: id, is_gone: c.gone, seen: c.on });
        update(id, c.n, c.undo ? null : { sent: true });
      } catch (e) {
        if (status(e) !== 400) throw e; // no signal, or no longer a moderator: try again later
        update(id, c.n, { refused: true }); // this one will never be accepted (say, the phone's date is wrong)
        refused = true;
      }
    }
    if (todo.length) await app.loadLive();
    if (refused) throw new Error("some checks were refused");
  }
  // True once everything tapped so far is on the server. Members' checks stay on their phone.
  async function syncChecks() {
    if (!app || !account()) return false;
    await account().ensureRole();
    if (!account().isStaff()) return false;
    const before = syncing;
    const mine = (syncing = (async () => { await before?.catch(() => {}); await sendChecks(); })());
    try { await mine; return true; } catch { return false; } // no signal: the next start or check tries again
  }

  // ---------------------------------------------------------------- admins: people, listings, activity
  // Run an admin request, asking for the second step first when it's due. The phone's clock may be off, so if
  // the database still says no, ask once more. Answers CANCELED if the person closes that window.
  const CANCELED = Symbol("canceled");
  async function asAdmin(work) {
    if (!(await account().secondStep())) return CANCELED;
    try { return await work(); } catch (e) {
      if (status(e) !== 403) throw e;
      return (await account().secondStep(true)) ? work() : CANCELED;
    }
  }
  // Reading or deleting without the right to gives no rows instead of an error. Tell "none" from "not allowed".
  async function sure(rows) {
    if (!rows?.length && !(await rpc("is_verified_admin"))) throw new (account().ApiError)(403);
    return rows || [];
  }
  const adminError = (e) => (status(e) === 403 ? toast(tr("admRefused"), 5000) : account().netError());
  async function openAdmin() {
    $("adminFind").value = "";
    try { if ((await loadPeople()) === CANCELED) return; } catch (e) { adminError(e); return; }
    showTab("people");
    loadBackupDate();
    $("placeNames").innerHTML = app.places().map((p) => `<option value="${esc(placeName(p.id))}"></option>`).join("");
    $("adminDlg").showModal();
  }
  async function loadPeople() {
    const search = $("adminFind").value.trim(), list = await asAdmin(() => rpc("list_people", { search }));
    if (list === CANCELED || search !== $("adminFind").value.trim()) return list; // canceled, or you kept typing
    people = list || [];
    for (const p of people) emails.set(p.id, p.email);
    renderPeople();
    return list;
  }
  function renderPeople() {
    $("peopleList").innerHTML = people.length ? people.map((p) => {
      const mine = p.id === account().me;
      const listings = p.role === "business" ? `<div class="owns">${p.places.map((id) => `<span class="chip">${esc(placeName(id))} <button data-unlink="${esc(id)}" aria-label="${esc(tr("admUnlink", placeName(id)))}">✕</button></span>`).join("") || `<small class="muted">${esc(tr("admNoListing"))}</small>`}
        <div class="row"><input data-link list="placeNames" placeholder="${esc(tr("admLinkPh"))}" aria-label="${esc(tr("admLinkPh"))}"><button class="btn small" data-add>${esc(tr("admLink"))}</button></div></div>` : "";
      return `<article class="rev" data-person="${esc(p.id)}"><p><b>${esc(p.email)}</b>${mine ? ` · ${esc(tr("you"))}` : ""}<br>
        <small class="muted">${esc(tr("admMeta", day(p.joined), day(p.last_seen)))} · ${esc(tr(p.two_step ? "admStepOn" : "admStepOff"))}</small></p>
        ${mine ? `<p>${esc(tr(`role_${p.role}`))}</p>` : `<select data-role aria-label="${esc(tr("admRoleFor", p.email))}">${ROLES.map((r) => `<option value="${r}"${r === p.role ? " selected" : ""}>${esc(tr(`role_${r}`))}</option>`).join("")}</select>`}${listings}</article>`;
    }).join("") : `<p class="muted">${esc(tr("admNobody"))}</p>`;
  }
  async function changeRole(person, to, select) {
    if (!confirm(tr("admConfirm", person.email, tr(`role_${to}`)))) { select.value = person.role; return; }
    select.value = person.role; // until the database agrees
    try {
      if ((await asAdmin(() => rpc("set_user_role", { target: person.id, new_role: to }))) === CANCELED) return;
      toast(tr("admChanged", person.email, tr(`role_${to}`)));
      await loadPeople();
    } catch (e) { status(e) === 409 ? toast(tr("admNeedsStep", person.email), 7000) : adminError(e); }
  }
  async function link(person, text) {
    const place = app.places().find((p) => placeName(p.id) === text.trim());
    if (!place) { toast(tr("admPickListing")); return; }
    if (person.places.includes(place.id)) return;
    try {
      if ((await asAdmin(() => account().rest("place_owners", { method: "POST", body: { user_id: person.id, place_id: place.id }, headers: { Prefer: "return=minimal" } }))) !== CANCELED) await loadPeople();
    } catch (e) { adminError(e); }
  }
  async function unlink(person, id) {
    const path = `place_owners?user_id=eq.${encodeURIComponent(person.id)}&place_id=eq.${encodeURIComponent(id)}&select=place_id`;
    try {
      if ((await asAdmin(async () => sure(await account().rest(path, { method: "DELETE", headers: { Prefer: "return=representation" } })))) !== CANCELED) await loadPeople();
    } catch (e) { adminError(e); }
  }

  function showTab(tab) {
    for (const b of $("adminTabs").querySelectorAll("[data-tab]")) b.setAttribute("aria-pressed", String(b.dataset.tab === tab));
    $("adminPeople").hidden = tab !== "people";
    $("adminLog").hidden = tab !== "log";
    $("adminBackup").hidden = tab !== "backup";
    if (tab === "log") { $("logList").innerHTML = ""; logShown = 0; moreLog(); }
  }
  const LOG_PAGE = 50;
  const personName = (id) => (!id ? tr("logNobody") : emails.get(id) || tr("logGone"));
  function logLine(r) {
    const [kind, id] = r.target.split(/:(.*)/), d = r.details || {}, known = `log_${r.action}`;
    const what = kind === "profiles" ? personName(id) : kind === "places" ? placeName(id) : `#${id}`;
    const text = tr(known) === known ? `${r.action} · ${r.target}` : tr(known, what, d.to && tr(`role_${d.to}`) !== `role_${d.to}` ? tr(`role_${d.to}`) : d.place ? placeName(d.place) : "");
    return `<li><small class="muted">${esc(when(r.at))} · ${esc(personName(r.actor))}</small><br>${esc(text)}${d.note ? ` <small>“${esc(d.note)}”</small>` : ""}</li>`;
  }
  async function moreLog() {
    let rows;
    try { rows = await asAdmin(async () => sure(await account().rest(`audit_log?select=id,at,actor,action,target,details&order=id.desc&limit=${LOG_PAGE}&offset=${logShown}`))); }
    catch (e) { adminError(e); return; }
    if (rows === CANCELED) { showTab("people"); return; }
    logShown += rows.length;
    $("logList").insertAdjacentHTML("beforeend", rows.map(logLine).join("") || (logShown ? "" : `<li class="muted">${esc(tr("logEmpty"))}</li>`));
    $("logMore").hidden = rows.length < LOG_PAGE;
  }

  // ---------------------------------------------------------------- admins: backups
  // The free database plan keeps none. The file has no email addresses (supabase/updates/…-private-backups.sql),
  // and putting one back is done from Supabase's SQL Editor, never from here.
  const BACKUP_DAYS = 30;
  function showBackup(last) { // when the last one was made (null = never, undefined = couldn't tell)
    const due = last === null || (last && Date.now() - Date.parse(last) > BACKUP_DAYS * 864e5);
    $("backupLast").textContent = last === undefined ? "" : last ? tr("backupLast", day(last)) : tr("backupNever");
    $("backupTab").textContent = tr(due ? "admBackupDue" : "admBackup");
  }
  async function loadBackupDate() {
    showBackup(undefined);
    try {
      const rows = await account().rest("audit_log?select=at&action=eq.backup.export&order=id.desc&limit=1");
      // No rows also means "not allowed" if the code just ran out. Don't call that "never".
      showBackup(rows?.length ? rows[0].at : (await rpc("is_verified_admin")) ? null : undefined);
    } catch { /* leaves the date out */ }
  }
  async function downloadBackup() {
    $("backupGo").disabled = true;
    try {
      const data = await asAdmin(() => rpc("export_backup"));
      if (data === CANCELED) return;
      if (data?.app !== "tunnel-guide" || !Array.isArray(data.reports)) throw new Error("not a backup");
      app.saveFile(`tunnel-guide-backup-${String(data.made).slice(0, 10)}.json`, data);
      showBackup(data.made);
      toast(tr("backupDone", data.reports.length, data.people.length), 6000);
    } catch (e) { adminError(e); } finally { $("backupGo").disabled = false; }
  }

  // ---------------------------------------------------------------- businesses: their own listings
  let sentIn = [];
  async function openOwner() {
    let links;
    try {
      [links, sentIn] = await Promise.all([
        account().rest(`place_owners?user_id=eq.${encodeURIComponent(account().me)}&select=place_id`),
        account().rest("place_updates?select=place_id,hours,note,status,moderator_note,created_at&order=created_at.desc&limit=50"),
      ]);
    } catch { account().netError(); return; }
    renderOwner((links || []).map((l) => l.place_id));
    $("ownerDlg").showModal();
  }
  function renderOwner(ids) {
    $("ownerList").innerHTML = ids.length ? ids.map((id) => {
      const p = placeOf(id), h = p?.hours || { days: [1, 2, 3, 4, 5], open: "07:00", close: "15:00" }, last = (sentIn || []).find((u) => u.place_id === id);
      const state = last ? `<p class="small">${esc(tr(`own_${last.status}`, day(last.created_at), last.hours ? hoursText(last.hours) : last.note))}${last.moderator_note ? ` “${esc(last.moderator_note)}”` : ""}</p>` : "";
      return `<form class="rev" data-place="${esc(id)}"><p><b>${esc(p?.name || id)}</b><br><small class="muted">${esc(p?.building || "")} · ${esc(tr("ownNow", hoursText(p?.hours)))}</small></p>${state}
        <fieldset><legend>${esc(tr("ownDays"))}</legend><div class="days">${tr("days").map((name, d) => `<label><input type="checkbox" name="day" value="${d}"${h.days.includes(d) ? " checked" : ""}><span>${esc(name)}</span></label>`).join("")}</div></fieldset>
        <div class="row"><label class="field"><span>${esc(tr("ownOpens"))}</span><input type="time" name="open" value="${esc(h.open)}" required></label>
        <label class="field"><span>${esc(tr("ownCloses"))}</span><input type="time" name="close" value="${esc(h.close)}" required></label></div>
        <label class="field"><span>${esc(tr("ownNote"))}</span><input name="note" maxlength="1000"></label>
        <button class="btn primary small">${esc(tr("ownSend"))}</button></form>`;
    }).join("") : `<p>${esc(tr("ownNone"))}</p>`;
  }
  async function sendHours(form) {
    const f = new FormData(form), id = form.dataset.place;
    const hours = { days: f.getAll("day").map(Number), open: String(f.get("open")).slice(0, 5), close: String(f.get("close")).slice(0, 5) };
    if (!hours.days.length || !(hours.open < hours.close)) { toast(tr("ownBadHours"), 5000); return; }
    const btn = form.querySelector("button");
    btn.disabled = true;
    try {
      await account().rest("place_updates", { method: "POST", body: { place_id: id, hours, note: String(f.get("note")).trim() }, headers: { Prefer: "return=minimal" } });
      sentIn = [{ place_id: id, hours, status: "new", created_at: new Date().toISOString() }, ...(sentIn || [])];
      renderOwner([...$("ownerList").querySelectorAll("[data-place]")].map((x) => x.dataset.place));
      toast(tr("ownSent"), 5000);
    } catch (e) {
      status(e) === 429 ? toast(tr("ownLimit"), 5000) : status(e) === 403 ? toast(tr("ownRefused"), 5000) : account().netError();
      btn.disabled = false;
    }
  }

  // ---------------------------------------------------------------- what app.js and account.js use
  window.TunnelStaff = {
    setup(deps) {
      ({ tr, toast, esc, $, app } = deps);
      $("reviewList").addEventListener("click", (e) => {
        const item = e.target.closest(".rev"), id = Number(item?.dataset.id), table = item?.dataset.table;
        const to = e.target.closest("[data-status]")?.dataset.status;
        if (to && id) review(table, id, to);
        if (e.target.closest("[data-close]")) openClose(queue.find((r) => r.table === "reports" && Number(r.id) === id));
      });
      $("closeMap").addEventListener("click", (e) => togglePiece(e.target));
      $("closeMap").addEventListener("keydown", (e) => { if ((e.key === " " || e.key === "Enter") && togglePiece(e.target)) e.preventDefault(); });
      $("closeForm").addEventListener("submit", (e) => { e.preventDefault(); closePassage(); }); // stays open until it worked
      $("adminTabs").addEventListener("click", (e) => { const tab = e.target.closest("[data-tab]")?.dataset.tab; if (tab) showTab(tab); });
      let typing;
      $("adminFind").addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(() => loadPeople().catch(adminError), 300); });
      const personAt = (el) => people.find((p) => p.id === el.closest("[data-person]")?.dataset.person);
      $("peopleList").addEventListener("change", (e) => { if (e.target.matches("[data-role]")) changeRole(personAt(e.target), e.target.value, e.target); });
      $("peopleList").addEventListener("click", (e) => {
        const off = e.target.closest("[data-unlink]"), add = e.target.closest("[data-add]");
        if (off) unlink(personAt(off), off.dataset.unlink);
        if (add) link(personAt(add), add.previousElementSibling.value);
      });
      $("logMore").addEventListener("click", moreLog);
      $("backupGo").addEventListener("click", downloadBackup);
      $("ownerList").addEventListener("submit", (e) => { e.preventDefault(); sendHours(e.target); });
      addEventListener("online", () => syncChecks());
    },
    count: () => queue.length,
    clear() { queue = []; people = []; emails.clear(); },
    loadQueue, syncChecks, openAdmin, openOwner,
    async openQueue() { await loadQueue().catch(account().netError); account().render(); renderQueue(); $("reviewDlg").showModal(); },
    // Reopen a closed passage for everyone. False if it didn't happen.
    async reopen(id) {
      try {
        const rows = await account().rest(`closures?id=eq.${Number(id)}&select=id`, { method: "PATCH", body: { lifted: true }, headers: { Prefer: "return=representation" } });
        if (rows?.length) { toast(tr("reopened")); return true; }
        toast(tr("revRefused"), 5000);
      } catch { account().netError(); }
      return false;
    },
  };
})();
