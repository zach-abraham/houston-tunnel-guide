/* Tunnel Guide (pilot) — offline walking directions for Houston's downtown tunnels.
 * No GPS needed: the user picks the building they're in, then follows step cards and taps
 * "I'm here" at each turn. Map data: © OpenStreetMap contributors (ODbL).
 */
(() => {
  "use strict";

  const CFG = window.TUNNEL_CONFIG;

  // ---------------------------------------------------------------- language (ROADMAP 18: English / Spanish)
  // Text lives in i18n.js. The choice is saved; with none, a Spanish phone gets Spanish.
  const I18N = window.TUNNEL_I18N || { en: {} };
  const LANG = (() => {
    const saved = localStorage.getItem("lang");
    if (saved === "en" || saved === "es") return saved;
    return /^es\b/i.test(navigator.language || "") ? "es" : "en";
  })();
  const tr = (key, ...args) => { const v = I18N[LANG]?.[key] ?? I18N.en[key] ?? key; return typeof v === "function" ? v(...args) : v; };
  function applyStaticText() {
    document.documentElement.lang = LANG;
    for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = tr(el.dataset.i18n);
    for (const el of document.querySelectorAll("[data-i18n-html]")) el.innerHTML = tr(el.dataset.i18nHtml); // trusted text from i18n.js
    for (const el of document.querySelectorAll("[data-i18n-ph]")) el.placeholder = tr(el.dataset.i18nPh);
    for (const el of document.querySelectorAll("[data-i18n-title]")) el.title = tr(el.dataset.i18nTitle);
    for (const el of document.querySelectorAll("[data-i18n-aria]")) el.setAttribute("aria-label", tr(el.dataset.i18nAria));
  }
  const $ = (id) => document.getElementById(id);
  const state = {
    data: null, places: [], photos: {}, surveyPhotos: new Map(), surveyPlaces: [],
    adj: null, edgeIndex: null, buildingName: new Map(), tunnelBuildings: [],
    from: null, to: null, route: null, step: 0, survey: false, layers: {},
    signs: {}, landmarks: [],
    basePlaces: [], closures: [], closed: new Set(), rail: [],
  };
  const stored = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };

  // ---------------------------------------------------------------- small helpers
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  function meters(a, b) {
    const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function bearing(a, b) {
    const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
    const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }
  const turnOf = (from, to) => ((to - from + 540) % 360) - 180; // + = right, - = left
  const COMPASS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
  const SHORT = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const dirIndex = (b) => Math.round(b / 45) % 8;
  function fmtFeet(m) {
    const f = m * 3.281;
    const r = f < 100 ? Math.max(10, Math.round(f / 10) * 10) : Math.round(f / 50) * 50;
    return tr("ft", r.toLocaleString());
  }
  const minutes = (m) => Math.max(1, Math.round(m / CFG.walkMetersPerMinute));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  // ---------------------------------------------------------------- icons
  // Drawn icons instead of emoji, which look different on every phone (design review 12/18). Markup puts
  // <span data-icon="name"></span> where one goes and applyIcons() fills it in.
  const svg = (inner, filled) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" ${filled ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"'}>${inner}</svg>`;
  const ICON = {
    arrow: svg(`<path d="M12 3l7 8h-4.5v10h-5V11H5z"/>`, true), // points up; turned by a t-left / t-right class
    menu: svg(`<path d="M4 7h16M4 12h16M4 17h10"/>`),
    back: svg(`<path d="M15 5l-7 7 7 7"/>`),
    locate: svg(`<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3.3M12 18.2v3.3M2.5 12h3.3M18.2 12h3.3"/>`),
    swap: svg(`<path d="M8 4v15M8 4L4.5 7.5M8 4l3.5 3.5M16 20V5M16 20l-3.5-3.5M16 20l3.5-3.5"/>`),
    food: svg(`<path d="M6 3v7a2.2 2.2 0 0 0 4.4 0V3M8.2 3v18M17.5 21V3c-2.4 1.2-3.6 4-3.6 7.5 0 1.7 1.4 2.5 3.6 2.5"/>`),
    coffee: svg(`<path d="M4.5 9h11v5.5a4.5 4.5 0 0 1-4.5 4.5h-2a4.5 4.5 0 0 1-4.5-4.5zM15.5 10.5h1.7a2.3 2.3 0 0 1 0 4.6h-1.7M8 3.2v2.6M11.5 3.2v2.6"/>`),
    bag: svg(`<path d="M5 8h14l-1 12.5H6zM9 8V6.5a3 3 0 0 1 6 0V8"/>`),
    scissors: svg(`<circle cx="6" cy="6.5" r="2.6"/><circle cx="6" cy="17.5" r="2.6"/><path d="M8.2 8.2L20 19M8.2 15.8L20 5"/>`),
    parking: svg(`<rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M9.8 16.5v-9h3a2.7 2.7 0 0 1 0 5.4h-3"/>`),
    bed: svg(`<path d="M3.5 19V6M3.5 16h17M20.5 19v-5a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="12" r="1.8"/>`),
    share: svg(`<path d="M12 15V3.5M12 3.5L8 7.5M12 3.5l4 4M5.5 12v7.5h13V12"/>`),
    tram: svg(`<rect x="6" y="4" width="12" height="13" rx="3"/><path d="M6 11.5h12M9 20.5l1.5-3.5M15 20.5L13.5 17M9.3 14.3h.01M14.7 14.3h.01"/>`),
    speaker: svg(`<path d="M4 9.5v5h3.5l4.5 4V5.5l-4.5 4zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/>`),
    stairs: svg(`<path d="M4 19h4v-4h4v-4h4V7h4"/>`),
    signpost: svg(`<path d="M12 3v18M12 5.5h6l2.5 2.5-2.5 2.5h-6M12 13H6l-2.5 2.5L6 18h6"/>`),
    exit: svg(`<path d="M13 4H5v16h8M10 12h10M20 12l-3.5-3.5M20 12l-3.5 3.5"/>`),
    camera: svg(`<path d="M4 8.5h3l1.5-2.5h7L17 8.5h3v10H4z"/><circle cx="12" cy="13.2" r="3"/>`),
  };
  function applyIcons(root = document) { for (const el of root.querySelectorAll("[data-icon]")) el.innerHTML = ICON[el.dataset.icon] || ""; }

  let toastTimer;
  function toast(msg, ms = 3200) {
    const t = $("toast");
    // An open dialog dims everything outside it and hides it from screen readers, so show the message
    // inside the top one (later in the page = opened on top).
    ([...document.querySelectorAll("dialog[open]")].pop() || document.body).append(t);
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), ms);
  }

  // ---------------------------------------------------------------- hours (Central time)
  const DAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const clockFmt = new Intl.DateTimeFormat("en-US", { timeZone: CFG.timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  function nowParts() {
    const p = Object.fromEntries(clockFmt.formatToParts(new Date()).map((x) => [x.type, x.value]));
    return { day: DAY[p.weekday], min: (+p.hour % 24) * 60 + +p.minute };
  }
  const toMin = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
  function fmtClock(hhmm) {
    const [h, m] = hhmm.split(":").map(Number);
    const hh = ((h + 11) % 12) + 1;
    return `${hh}${m ? ":" + String(m).padStart(2, "0") : ""} ${h >= 12 ? tr("pm") : tr("am")}`;
  }
  function isOpen(h) {
    if (!h) return null;
    const n = nowParts();
    return h.days.includes(n.day) && n.min >= toMin(h.open) && n.min < toMin(h.close);
  }
  function nextOpen(h) {
    const n = nowParts();
    for (let i = 0; i < 8; i++) {
      const d = (n.day + i) % 7;
      if (!h.days.includes(d) || (i === 0 && n.min >= toMin(h.open))) continue;
      return `${i === 0 ? tr("today") : i === 1 ? tr("tomorrow") : tr("days")[d]} ${fmtClock(h.open)}`;
    }
    return "";
  }
  // "Mon–Fri 7 AM–3 PM" from { days, open, close }
  function hoursText(h) {
    if (!h) return tr("hoursUnknown");
    const days = [...h.days].sort(), names = tr("days"), runs = [];
    for (const d of days) { const run = runs.at(-1); if (run && run[1] === d - 1) run[1] = d; else runs.push([d, d]); }
    return `${runs.map(([a, b]) => (a === b ? names[a] : `${names[a]}–${names[b]}`)).join(", ")} ${fmtClock(h.open)}–${fmtClock(h.close)}`;
  }
  function renderHours() {
    const h = CFG.hours, el = $("hours");
    if (isOpen(h)) {
      const left = toMin(h.close) - nowParts().min;
      el.textContent = left <= 45 ? tr("tunnelsCloseIn", left) : tr("tunnelsOpen", fmtClock(h.close));
      el.className = `pill ${left <= 45 ? "closed" : "open"}`;
    } else {
      el.textContent = tr("tunnelsClosed", nextOpen(h));
      el.className = "pill closed";
    }
  }

  // ---------------------------------------------------------------- local storage (IndexedDB) for survey + reports
  const db = (() => {
    let p;
    const open = () => (p ??= new Promise((res, rej) => {
      const r = indexedDB.open("tunnel-guide", 1);
      r.onupgradeneeded = () => {
        for (const s of ["photos", "places", "reports"]) r.result.createObjectStore(s, { keyPath: "id" });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
    const tx = async (store, mode, fn) => {
      const d = await open();
      return new Promise((res, rej) => {
        const t = d.transaction(store, mode);
        const out = fn(t.objectStore(store));
        t.oncomplete = () => res(out && "result" in out ? out.result : undefined);
        t.onerror = () => rej(t.error);
      });
    };
    return {
      put: (store, value) => tx(store, "readwrite", (s) => s.put(value)),
      all: (store) => tx(store, "readonly", (s) => s.getAll()),
    };
  })();

  // ---------------------------------------------------------------- data + graph
  async function loadJSON(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    return r.json();
  }

  function buildGraph(d) {
    const adj = new Map(), edgeIndex = new Map();
    const add = (a, b, w, info) => {
      if (!adj.has(a)) adj.set(a, []);
      adj.get(a).push({ to: b, w });
      edgeIndex.set(`${a}|${b}`, info);
    };
    for (const [a0, b0, len, wi, verified] of d.edges) {
      const a = String(a0), b = String(b0), way = d.ways[wi];
      let w = len + (way.kind === "stairs" ? CFG.stairsPenaltyMeters : 0);
      if (!verified) w += len * 0.5 + 10; // prefer mapped connections over guessed ones
      const info = { len, way, verified: !!verified };
      add(a, b, w, info);
      add(b, a, w, info);
    }
    return { adj, edgeIndex };
  }

  // Dijkstra from every tunnel point under the start building to the nearest point under the destination.
  // Closed stretches are skipped unless evenClosed is set (to tell "closed" from "never connected").
  function shortestPath(startNodes, endNodes, evenClosed = false) {
    const dist = new Map(), prev = new Map(), done = new Set(), goal = new Set(endNodes);
    const queue = [];
    for (const n of startNodes) { dist.set(n, 0); queue.push([0, n]); }
    while (queue.length) {
      queue.sort((x, y) => x[0] - y[0]);
      const [du, u] = queue.shift();
      if (done.has(u)) continue;
      done.add(u);
      if (goal.has(u)) {
        const path = [u];
        while (prev.has(path[0])) path.unshift(prev.get(path[0]));
        return { path, cost: du };
      }
      for (const { to, w } of state.adj.get(u) || []) {
        if (!evenClosed && state.closed.has(`${u}|${to}`)) continue;
        const nd = du + w;
        if (nd < (dist.get(to) ?? Infinity)) { dist.set(to, nd); prev.set(to, u); queue.push([nd, to]); }
      }
    }
    return null;
  }

  // "Simplest route" (rival-app scan 12/16; Toronto's PATH map highlights main routes): the fewest turns
  // and tunnel changes, even if it's a bit longer. Dijkstra over (point, where you came from), so each
  // real turn (40°+, like directions() counts them) or switch to a differently named tunnel costs extra.
  const TURN_COST = 45, RENAME_COST = 45; // meters, about half a minute each
  function simplestPath(startNodes, endNodes) {
    const goal = new Set(endNodes), dist = new Map(), prev = new Map(), done = new Set(), queue = [];
    const key = (n, p) => `${n}<${p ?? ""}`;
    for (const n of startNodes) { dist.set(key(n, null), 0); queue.push([0, n, null]); }
    while (queue.length) {
      queue.sort((x, y) => x[0] - y[0]);
      const [du, u, p] = queue.shift();
      const ku = key(u, p);
      if (done.has(ku)) continue;
      done.add(ku);
      if (goal.has(u)) {
        const path = [u];
        for (let k = ku; prev.has(k); k = prev.get(k)[1]) path.unshift(prev.get(k)[0]);
        return { path, cost: du };
      }
      for (const { to, w } of state.adj.get(u) || []) {
        if (to === p || state.closed.has(`${u}|${to}`)) continue; // no doubling back, nothing closed
        let extra = 0;
        if (p != null) {
          if (Math.abs(turnOf(bearing(P(p), P(u)), bearing(P(u), P(to)))) >= 40) extra += TURN_COST;
          const was = state.edgeIndex.get(`${p}|${u}`).way.name, now = state.edgeIndex.get(`${u}|${to}`).way.name;
          if (now && was && now !== was) extra += RENAME_COST;
        }
        const kv = key(to, u), nd = du + w + extra;
        if (nd < (dist.get(kv) ?? Infinity)) { dist.set(kv, nd); prev.set(kv, [u, ku]); queue.push([nd, to, u]); }
      }
    }
    return null;
  }
  const turnsIn = (steps) => steps.filter((x) => x.turn && x.turn !== "straight").length;

  const P = (n) => state.data.nodes[n];
  const underOf = (n) => state.buildingName.get(state.data.nodeBuilding[n]) || "";

  // Distance in meters from a point to a building outline (flat-earth approximation, fine downtown).
  function metersToPolygon(p, poly) {
    const k = Math.cos(rad(p[0])) * 111320, ky = 110540;
    let best = Infinity;
    for (let i = 0; i < poly.length - 1; i++) {
      const ax = (poly[i][1] - p[1]) * k, ay = (poly[i][0] - p[0]) * ky;
      const bx = (poly[i + 1][1] - p[1]) * k, by = (poly[i + 1][0] - p[0]) * ky;
      const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
    return best;
  }

  function insidePolygon(p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [yi, xi] = poly[i], [yj, xj] = poly[j];
      if ((yi > p[0]) !== (yj > p[0]) && p[1] < ((xj - xi) * (p[0] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  // Tunnel buildings ranked for a street/indoor position: the one you're inside first, then by distance to the outline.
  function buildingsNear(p) {
    const usable = new Set(state.tunnelBuildings.map((b) => b.name));
    return [...(state.tunnelShapes || new Map())]
      .filter(([name]) => usable.has(name))
      .map(([name, polys]) => ({ name, inside: polys.some((poly) => insidePolygon(p, poly)), d: Math.min(...polys.map((poly) => metersToPolygon(p, poly))) }))
      .sort((a, b) => b.inside - a.inside || a.d - b.d);
  }

  // ---------------------------------------------------------------- METRORail stops (ROADMAP 23)
  // Positions and lines come from OpenStreetMap (data/houston.json "rail"). Street walk = straight line × 1.25.
  const railWalk = (d) => minutes(d * 1.25);
  const railLines = (stop) => tr("railLines", stop.lines.map((l) => tr(`line_${l}`)));
  const metersToBuilding = (pt, name) => Math.min(...(state.tunnelShapes.get(name) || []).map((poly) => (insidePolygon(pt, poly) ? 0 : metersToPolygon(pt, poly))));
  // The closest stop to a building: { stop, d (m) }.
  function railNear(name) {
    let best = null;
    for (const stop of state.rail) for (const at of stop.at) { const d = metersToBuilding(at, name); if (d < (best?.d ?? Infinity)) best = { stop, d }; }
    return best;
  }
  // Where to come up for a stop: the connected tunnel building closest to one of its platforms.
  const exitCache = new Map();
  function railExit(stop) {
    if (!exitCache.has(stop.name)) {
      let best = null;
      for (const b of state.tunnelBuildings) if (b.main) for (const at of stop.at) { const d = metersToBuilding(at, b.name); if (d < (best?.d ?? Infinity)) best = { b, d }; }
      exitCache.set(stop.name, best);
    }
    return exitCache.get(stop.name);
  }
  const stopLabel = (stop) => `${stop.name} (METRORail)`;
  const stopByLabel = (label) => state.rail.find((x) => stopLabel(x) === label);

  // What you'll see around a tunnel point: the building above you, a known landmark you pass
  // (signs.json), or the closest building we have tunnel points under.
  const placeCache = new Map();
  function whereIs(n) {
    if (placeCache.has(n)) return placeCache.get(n);
    let out = null;
    const under = underOf(n);
    if (under) out = { kind: "under", name: under };
    if (!out) {
      // A landmark confirmed on a walk lists the exact tunnel points where you see it.
      for (const lm of state.landmarks) {
        const hit = lm.nodes ? lm.nodes.includes(String(n)) : metersToPolygon(P(n), lm.poly) < 35;
        if (hit) { out = { kind: "next", name: lm.name }; break; }
      }
    }
    if (!out) {
      let best = "", bd = 40;
      for (const [m, bid] of Object.entries(state.data.nodeBuilding)) {
        const d = meters(P(n), P(m));
        if (d < bd && state.buildingName.get(bid)) { bd = d; best = state.buildingName.get(bid); }
      }
      if (best) out = { kind: "near", name: best };
    }
    placeCache.set(n, out);
    return out;
  }
  function landmarkOf(n) {
    const w = whereIs(n);
    return !w ? "" : w.kind === "under" ? tr("under", w.name) : w.kind === "next" ? tr("nextTo", w.name) : tr("near", w.name);
  }
  // ---------------------------------------------------------------- street overhead
  // Rival-app scan 12/16: people who know downtown think in street corners (Calgary's +15 consultation;
  // SkyMap shows road names). Name the corner above each step and the live dot: "nearest corner: Main & McKinney".
  const STREET_SHORT = [[/ Street$/, ""], [/ Avenue$/, " Ave"], [/ Parkway$/, " Pkwy"], [/ Drive$/, " Dr"], [/ Road$/, " Rd"], [/^Saint /, "St. "]];
  const shortStreet = (n) => STREET_SHORT.reduce((s, [re, to]) => s.replace(re, to), n);
  function prepStreets(d) {
    state.streets = (d.streets || []).filter((s) => s.name && s.line?.length > 1).map((s) => {
      const lats = s.line.map((c) => c[0]), lngs = s.line.map((c) => c[1]);
      return { name: shortStreet(s.name), line: s.line, box: [Math.min(...lats), Math.min(...lngs), Math.max(...lats), Math.max(...lngs)] };
    });
  }
  // Nearest stretch of each street to p: [{ name, d (m), brg }], closest first.
  function streetsAt(p) {
    const kx = Math.cos(rad(p[0])) * 111320, ky = 110540, pad = 0.0012, best = new Map();
    for (const s of state.streets || []) {
      const [la0, ln0, la1, ln1] = s.box;
      if (p[0] < la0 - pad || p[0] > la1 + pad || p[1] < ln0 - pad || p[1] > ln1 + pad) continue;
      for (let i = 0; i < s.line.length - 1; i++) {
        const a = s.line[i], b = s.line[i + 1];
        const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, dx = (b[1] - a[1]) * kx, dy = (b[0] - a[0]) * ky, len2 = dx * dx + dy * dy;
        const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
        const d = Math.hypot(ax + t * dx, ay + t * dy);
        if (d < (best.get(s.name)?.d ?? Infinity)) best.set(s.name, { name: s.name, d, brg: bearing(a, b) });
      }
    }
    return [...best.values()].sort((x, y) => x.d - y.d);
  }
  // "nearest corner: Main & McKinney" (the nearest street plus the nearest one crossing it), or "nearest street: Main".
  // Worded apart from the building landmark ("near McKinney Place") so the two never read alike.
  function streetPhrase(p) {
    const [s1, ...rest] = streetsAt(p);
    if (!s1 || s1.d > 60) return "";
    const crossing = rest.find((s) => s.d <= 80 && Math.abs(Math.abs(turnOf(s1.brg, s.brg)) - 90) <= 40);
    // Alphabetical, so the same corner always reads the same ("McKinney & Travis", never "Travis & McKinney").
    return crossing ? tr("corner", [s1.name, crossing.name].sort().join(" & ")) : tr("street", s1.name);
  }
  const streetCache = new Map();
  function streetOf(n) {
    if (!streetCache.has(n)) streetCache.set(n, streetPhrase(P(n)));
    return streetCache.get(n);
  }

  const signOf = (name) => (name && state.signs.segments?.[name]) || null;
  // "the red arrow signs for Downtown Tunnel Loop" / "the signs for North Travis Tunnel"
  function followPhrase(name, sign) {
    const s = signOf(name);
    if (s) return s.color ? tr("signsColor", s.color, sign || s.sign) : tr("signsFor", sign || s.sign);
    return tr("signsFor", name);
  }
  // Some signs name the place at the end of a tunnel ("McKinney Place Garage"). They only help on the way
  // there: walking away from it, go by the tunnel's own name instead (signs.json "leadsTo" and "away").
  function signOnLeg(name, leg) {
    const s = signOf(name);
    if (!s) return name || "";
    if (s.at?.[leg.start]) return s.at[leg.start]; // what the sign at this very junction says (seen on a walk)
    const away = s.leadsTo && s.away && state.tunnelShapes.has(s.leadsTo) && metersToBuilding(P(leg.end), s.leadsTo) > metersToBuilding(P(leg.start), s.leadsTo);
    return away ? s.away : s.sign;
  }
  // Field test 12/16: every tunnel has its own arrow color on the signs (blue Lamar, red Loop, yellow
  // S. Louisiana, teal W. Dallas). Each step gets a chip in that color with the turn drawn as an arrow,
  // so you can match the step to the sign at a glance. Colors we haven't recorded yet show gray.
  const ARROW_SVG = ICON.arrow;
  const signColor = (sign) => (/^[a-z]+$/.test(sign?.color || "") ? sign.color : ""); // a color we have a class for
  function chipFor(s) {
    if (s.seg == null) return ""; // the "go down" and "arrive" steps
    const special = s.kind === "stairs" ? tr("stairs") : s.kind === "elevator" ? tr("elevator") : "";
    const sign = special ? null : signOf(s.seg);
    const color = signColor(sign);
    const label = special || s.sign || sign?.sign || s.seg;
    if (!label && !s.turn) return "";
    const mark = s.turn ? ARROW_SVG : "";
    return `<span class="sign-chip${color ? ` c-${color}` : ""}${s.turn ? ` t-${s.turn}` : ""}"><span class="mark">${mark}</span>${label ? `<span class="label">${esc(label)}</span>` : ""}</span>`;
  }

  // "Go up to the street": the last step of a way out.
  const exitStep = (b) => ({ text: tr("arriveOut", b.name), meta: [isStreetDoor(b.name) ? tr("outDirect") : tr("outLobby"), outWhere(b), tr("notConfirmedInPerson")].filter(Boolean).join(" · ") });
  // Turn a list of tunnel points into human steps: one per real turn, name change or stairs.
  function directions(path, fromB, toB, dest) {
    const segs = [];
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1], e = state.edgeIndex.get(`${a}|${b}`);
      segs.push({ a, b, len: e.len, name: e.way.name, kind: e.way.kind, verified: e.verified, brg: bearing(P(a), P(b)) });
    }
    let legs = [];
    for (const s of segs) {
      const cur = legs[legs.length - 1];
      if (cur) {
        const t = turnOf(cur.lastBrg, s.brg);
        const sameName = !s.name || s.name === cur.name;
        if (Math.abs(t) < 40 && sameName && s.kind === cur.kind) {
          cur.len += s.len; cur.lastBrg = s.brg; cur.end = s.b; cur.verified &&= s.verified;
          continue;
        }
      }
      legs.push({ start: s.a, end: s.b, len: s.len, name: s.name || cur?.name || "", kind: s.kind, firstBrg: s.brg, lastBrg: s.brg, verified: s.verified });
    }
    // fold tiny jogs (a few meters) into the next leg so we don't say "turn left, turn right" for a doorway
    legs = legs.filter((leg, i) => {
      if (leg.len >= 8 || i === legs.length - 1 || i === 0) return true;
      legs[i + 1].len += leg.len; legs[i + 1].start = leg.start;
      return false;
    });
    // Folding a jog can leave two legs that run straight on in the same tunnel ("Keep straight. Walk 150 ft"
    // with nothing new to look for, 12/21 route check): make them one.
    legs = legs.reduce((out, leg) => {
      const cur = out[out.length - 1];
      // The first step already names the tunnel you're about to reach when it starts with a short stretch (below).
      const same = cur && (cur.name === leg.name || (out.length === 1 && cur.len < 60 && leg.name));
      if (same && cur.kind === leg.kind && Math.abs(turnOf(cur.lastBrg, leg.firstBrg)) < 40) {
        cur.name = leg.name; cur.len += leg.len; cur.end = leg.end; cur.lastBrg = leg.lastBrg; cur.verified &&= leg.verified;
      } else out.push(leg);
      return out;
    }, []);

    const steps = [fromB.here ? {
      node: path[0], brg: legs[0]?.firstBrg ?? 0, kind: "start",
      text: fromB.text || tr("newRouteHere", fromB.name),
      meta: fromB.meta || tr("newRouteMeta"),
    } : {
      node: path[0], brg: legs[0]?.firstBrg ?? 0, kind: "start",
      text: tr("goDown", fromB.name),
      // Some buildings share one tunnel point, so there is no walk to describe: say that, not just "go down, arrive".
      meta: legs.length ? tr("goDownMeta") : `${tr("goDownMeta")} ${tr("sameSpot", toB.name)}`,
    }];
    // Underground, compass directions don't help (field test 12/16). Name what the person will
    // see instead: the tunnel signs (with their arrow color) and the building they're heading to.
    const passed = new Set(fromB.name ? [fromB.name] : []); // never say "toward" a building you've already walked past
    let lastStreet = "";
    legs.forEach((leg, i) => {
      const prevLeg = legs[i - 1], nextLeg = legs[i + 1];
      const t = prevLeg ? turnOf(prevLeg.lastBrg, leg.firstBrg) : 0;
      const turnKey = !prevLeg ? "" : Math.abs(t) < 40 ? "straight" : Math.abs(t) < 125 ? (t > 0 ? "right" : "left") : (t > 0 ? "sharp-right" : "sharp-left");
      const turn = tr(`turn_${turnKey || "straight"}`);
      // The last stretch always leads to the destination, even where its tunnel point is shared with a neighbor.
      const here = whereIs(leg.start)?.name, ahead = nextLeg ? whereIs(leg.end)?.name : toB.name;
      if (here) passed.add(here);
      const toward = ahead && !passed.has(ahead) ? tr("toward", ahead) : "";
      let text, sign = signOnLeg(leg.name, leg), seg = leg.name; // seg: the tunnel whose signs this step follows (for the colored chip)
      if (!prevLeg) {
        // At the bottom of the escalator the signs list where each hallway goes. If the first
        // stretch is short, point to the tunnel you're about to switch onto.
        const onto = nextLeg && nextLeg.name && nextLeg.name !== leg.name && leg.len < 60 ? nextLeg : leg;
        seg = onto.name;
        sign = signOnLeg(onto.name, onto);
        text = seg ? tr("follow", followPhrase(seg, sign), toward) : tr("walkAway", toward);
      } else if (leg.kind === "stairs") text = tr("takeStairs", turn, toward);
      else if (leg.kind === "elevator") text = tr("takeElevator", turn);
      else if (leg.name && leg.name !== prevLeg.name) text = tr("turnFollow", turn, followPhrase(leg.name, sign), toward);
      else text = tr("turnOnly", turn, toward);
      const where = landmarkOf(leg.start);
      const metaBits = [tr("walkFt", fmtFeet(leg.len))];
      if (where) metaBits.push(where);
      const street = streetOf(leg.start);
      if (street && street !== lastStreet) metaBits.push(street); // only when the corner changes
      lastStreet = street;
      steps.push({ node: leg.start, brg: leg.firstBrg, kind: leg.kind, text, meta: metaBits.join(" · "), verified: leg.verified, len: leg.len, seg: seg || "", sign, turn: turnKey });
    });
    const place = dest && dest.type === "place" ? allPlaces().find((p) => p.name === dest.label && p.building === toB.name) : null;
    const stop = dest?.type === "stop" ? stopByLabel(dest.label) : null;
    if (stop) {
      steps.push({ node: path[path.length - 1], brg: legs[legs.length - 1]?.lastBrg ?? 0, kind: "arrive",
        text: tr("arriveStop", toB.name, stop.name, railWalk(railExit(stop).d)), meta: `${tr("arriveStopMeta")} · ${railLines(stop)}` });
      return steps;
    }
    steps.push({
      node: path[path.length - 1], brg: legs[legs.length - 1]?.lastBrg ?? 0, kind: "arrive",
      text: place ? (place.spot ? tr("arriveSpot", toB.name, place.name, place.spot) : tr("arriveHere", toB.name, place.name)) : tr("arrive", toB.name),
      meta: place ? [place.level === "tunnel" ? tr("levelTunnel") : place.level === "street" ? tr("levelStreet") : "", place.suite ? tr("suite", place.suite) : "", (LANG === "es" && place.noteEs) || place.note, place.checked ? tr("checkedInPerson", fmtDate(place.checked)) : tr("notConfirmedInPerson")].filter(Boolean).join(" · ")
        : tr("arriveMeta"),
      ...(dest?.type === "exit" && exitStep(toB)),
    });
    return steps;
  }

  // ---------------------------------------------------------------- map
  let map, routeSvg, refreshLabels = () => {};
  // A tunnel is drawn in the arrow color of its own signs (data/signs.json), the same colors the step chips
  // use (--sign-* in style.css), so the map, the steps and the signs overhead agree. Until 12/18 the map had
  // a palette of its own: the Loop was drawn blue while its signs, and our steps, say red. A tunnel whose
  // sign color hasn't been recorded on a walk yet is gray.
  const NO_SIGN_COLOR = "#8d98a8";
  function tunnelColor(name) {
    const c = signOf(name)?.color;
    return (/^[a-z]+$/.test(c || "") && getComputedStyle(document.documentElement).getPropertyValue(`--sign-${c}`).trim()) || NO_SIGN_COLOR;
  }
  const tunnelShort = (name) => name.replace(/\bTunnel\b/g, "").replace(/\s+/g, " ").trim(); // "Tunnel Loop" → "Loop"
  function drawMap(d) {
    map = L.map("map", { zoomSnap: 0.5, minZoom: 14, maxZoom: 20, preferCanvas: true }).setView([29.7585, -95.3655], 16);
    map.attributionControl.setPrefix(false);
    map.attributionControl.addAttribution('<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>');

    const streets = L.layerGroup().addTo(map), labels = L.layerGroup();
    const seen = new Map();
    for (const s of d.streets) {
      L.polyline(s.line, { color: "#19202a", weight: 5, interactive: false }).addTo(streets);
      const len = s.line.length > 1 ? meters(s.line[0], s.line[s.line.length - 1]) : 0;
      if (s.name && len > (seen.get(s.name)?.len ?? 60)) seen.set(s.name, { len, s });
    }
    for (const [name, { s }] of seen) {
      const mid = s.line[Math.floor(s.line.length / 2)];
      L.tooltip({ permanent: true, direction: "center", className: "street-label", interactive: false }).setLatLng(mid).setContent(esc(name)).addTo(labels);
    }

    const buildings = L.layerGroup().addTo(map);
    for (const b of d.buildings) {
      const tunnel = !!b.tunnel;
      const poly = L.polygon(b.poly, {
        stroke: true, weight: 0.7, color: tunnel ? "#3f4c5e" : "#1b212a",
        fillColor: tunnel ? "#1f2733" : "#12171e", fillOpacity: 1, interactive: !!(tunnel && b.name),
      }).addTo(buildings);
      if (tunnel && b.name) {
        poly.bindTooltip(esc(b.name), { className: "bldg-label", sticky: true });
        poly.on("click", () => buildingPopup(b.name, poly.getBounds().getCenter()));
      }
    }

    const tunnels = (state.layers.tunnels = L.layerGroup().addTo(map));
    const color = new Map(), parts = new Map(); // tunnel name -> its color, its pieces
    for (const [a, b, , wi, verified] of d.edges) {
      const w = d.ways[wi];
      if (!color.has(w.name)) color.set(w.name, tunnelColor(w.name));
      if (w.name) parts.set(w.name, [...(parts.get(w.name) || []), [d.nodes[a], d.nodes[b]]]);
      L.polyline([d.nodes[a], d.nodes[b]], {
        color: verified ? color.get(w.name) : "#d0d6df", weight: 5, opacity: 0.95,
        dashArray: verified ? null : "4 6", lineCap: "round", interactive: false, tunnel: w.name,
      }).addTo(tunnels);
    }
    // Name each tunnel on the map, near its middle. A name takes the piece of its tunnel closest to the middle
    // that keeps clear of the names already placed (sized as at zoom 16, where names first show) and of the
    // other tunnels, so names don't pile up where tunnels meet.
    const tunnelNames = (state.layers.tunnelNames = L.layerGroup());
    const lengthOf = (list) => list.reduce((s, [p, q]) => s + meters(p, q), 0), placed = [];
    const mpp = (156543.03392 * Math.cos(rad(29.76))) / 2 ** 16;
    const clash = (a, b) => meters(a.at, [a.at[0], b.at[1]]) < a.w + b.w && meters(a.at, [b.at[0], a.at[1]]) < a.h + b.h;
    for (const [name, list] of [...parts].sort((a, b) => lengthOf(b[1]) - lengthOf(a[1]))) { // the long tunnels pick first
      if (!/\bTunnel\b/.test(name)) continue; // a passage named after a building is not one of the signed tunnels
      const text = tunnelShort(name), others = [...parts].filter(([n]) => n !== name).flatMap(([, l]) => l.flat());
      const mids = list.map(([p, q]) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
      const middle = [mids.reduce((s, m) => s + m[0], 0) / mids.length, mids.reduce((s, m) => s + m[1], 0) / mids.length];
      const tries = mids.map((at) => ({ at, w: ((text.length * 7.6 + 34) * mpp) / 2, h: (26 * mpp) / 2 })).sort((a, b) => meters(a.at, middle) - meters(b.at, middle));
      const free = tries.filter((c) => !placed.some((o) => clash(c, o)));
      const spot = free.find((c) => Math.min(...others.map((o) => meters(c.at, o))) > 25) || free[0] || tries[0];
      placed.push(spot);
      L.tooltip({ permanent: true, direction: "center", className: "tunnel-label", interactive: false }).setLatLng(spot.at)
        .setContent(`<i style="background:${color.get(name)}"></i>${esc(text)}`).addTo(tunnelNames);
    }

    const zoomLabels = () => {
      if (map.getZoom() >= 17) labels.addTo(map); else labels.remove();
      if (map.getZoom() >= 16 && !state.route) tunnelNames.addTo(map); else tunnelNames.remove(); // a route names its own two ends
      map.getContainer().classList.toggle("far", map.getZoom() < 16); // small signs on the overview
      const wide = map.getZoom() >= 18 ? 8 : map.getZoom() >= 16 ? 5 : 3; // streets thin out as you zoom out, so they stay a backdrop
      if (wide !== streets.wide) { streets.wide = wide; streets.eachLayer((l) => l.setStyle({ weight: wide })); }
    };
    map.on("zoomend", zoomLabels);
    refreshLabels = zoomLabels;
    zoomLabels();
    for (const stop of state.rail) for (const at of stop.at) {
      L.marker(at, { icon: L.divIcon({ className: "", html: `<div class="rail" aria-hidden="true">${ICON.tram}</div>`, iconSize: [20, 20] }), title: `${stopLabel(stop)} · ${railLines(stop)}` })
        .on("click", () => stopPopup(stop, at)).addTo(map);
    }
    state.layers.route = L.layerGroup().addTo(map);
    routeSvg = L.svg({ padding: 0.5 }); // the route is drawn as SVG (the rest is canvas) so it can fade in
    state.layers.closures = L.layerGroup().addTo(map);
    // "Locate me" on the map itself, while you're planning (syncView hides it on a route).
    const Locate = L.Control.extend({ options: { position: "bottomright" }, onAdd() {
      const b = L.DomUtil.create("button", "fab locate-ctl");
      b.id = "locateFab"; b.type = "button"; b.innerHTML = ICON.locate; b.title = tr("locateTitle");
      b.setAttribute("aria-label", tr("locateMe"));
      L.DomEvent.disableClickPropagation(b);
      b.addEventListener("click", locate);
      return b;
    } });
    map.addControl(new Locate());
    // The bottom sheet grows and shrinks; tell the map so centering stays right.
    if ("ResizeObserver" in window) new ResizeObserver(() => map.invalidateSize()).observe($("map"));
    // Show every tunnel if the names stay readable (zoom 16 and up). A phone can't, so it opens on the middle of
    // the connected network instead.
    const all = L.latLngBounds(Object.values(d.nodes)).pad(0.05), main = state.tunnelBuildings.filter((b) => b.main).map((b) => P(String(b.entry)));
    if (map.getBoundsZoom(all) >= 16 || !main.length) map.fitBounds(all, { animate: false });
    else map.setView([main.reduce((t, q) => t + q[0], 0) / main.length, main.reduce((t, q) => t + q[1], 0) / main.length], 16, { animate: false });
  }

  function buildingPopup(name, latlng) {
    const tb = state.tunnelBuildings.find((b) => b.name === name);
    if (!tb) return;
    const html = `<b>${esc(name)}</b><br><div class="row" style="margin-top:6px">
      <button class="btn small" data-act="from">${esc(tr("popFrom"))}</button>
      <button class="btn small" data-act="to">${esc(tr("popTo"))}</button></div>`;
    const pop = L.popup().setLatLng(latlng).setContent(html).openOn(map);
    pop.getElement().addEventListener("click", (ev) => {
      const act = ev.target?.dataset?.act;
      if (!act) return;
      if (act === "from") setFrom(tb.name); else setTo({ type: "building", name: tb.name, label: tb.name });
      map.closePopup();
      if (state.from && state.to) plan();
    });
  }

  function stopPopup(stop, at) {
    const pop = L.popup().setLatLng(at).setContent(`<b>${esc(stopLabel(stop))}</b><br>${esc(railLines(stop))}<div class="row" style="margin-top:6px"><button class="btn small" data-act="to">${esc(tr("popTo"))}</button></div>`).openOn(map);
    pop.getElement().addEventListener("click", (ev) => {
      if (ev.target?.dataset?.act !== "to") return;
      setTo(stopItem(stop));
      map.closePopup();
      if (state.from) plan(); else toast(tr("pickFirst"));
    });
  }

  // ---------------------------------------------------------------- live updates: closed passages and listing fixes
  // ROADMAP 21. A moderator closes a passage or fixes a listing, and every phone picks it up here, signed in
  // or not (supabase/updates has the rules). The last copy is kept for underground, and everything is
  // checked again before use. Your own "it's blocked" report counts at once, but only on this phone.
  const BLOCKED = "A door or passage is blocked or locked";
  const MINE_HOURS = 3, LIVE_EVERY = 5 * 60e3;
  let liveAt = 0, liveSeen = "", shutSeen = "[]";
  async function loadLive() {
    if (!CFG.supabaseUrl || !CFG.supabaseAnonKey) return;
    liveAt = Date.now();
    const get = async (query) => {
      const r = await fetch(`${CFG.supabaseUrl.replace(/\/$/, "")}/rest/v1/${query}`, { headers: { apikey: CFG.supabaseAnonKey }, cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    };
    try {
      const [closures, places] = await Promise.all([get("closures?select=id,links,note,created_at,expires_at&limit=200"), get("place_live?select=place_id,hours,hours_on,checked,gone&limit=2000")]);
      localStorage.setItem("live", JSON.stringify({ closures, places }));
    } catch { return; } // no signal: the last copy stays in use
    applyLive();
  }
  const isDay = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
  const goodHours = (h) => Array.isArray(h?.days) && h.days.length > 0 && h.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    && [h.open, h.close].every((x) => /^([01]\d|2[0-3]):[0-5]\d$/.test(x)) && h.open < h.close;
  function withLive(p, live, mine) {
    const out = { ...p };
    if (live && goodHours(live.hours)) { out.hours = live.hours; out.ownerHours = isDay(live.hours_on) ? live.hours_on : null; }
    const seen = isDay(live?.checked) ? live.checked : "";
    // Your own tap counts until it's on the server (or, if it never goes there, until someone checks later).
    const own = mine && !mine.undo && isDay(mine.on) && (mine.sent ? !live : mine.on >= seen) ? mine : null;
    const theirs = mine?.undo ? null : live; // you just took yours back and that hasn't been sent yet
    out.checked = [p.checked, theirs && seen, own?.on].filter(isDay).sort().at(-1) || null;
    out.gone = own ? !!own.gone : theirs?.gone === true || !!p.gone;
    // Which button shows as pressed: your tap, as long as it's what everyone sees.
    const stands = own || (mine?.sent && mine.on === seen && !!mine.gone === (live.gone === true) ? mine : null);
    out.myCheck = stands ? (stands.gone ? "gone" : "here") : "";
    return out;
  }
  function applyLive() {
    if (!state.adj) return;
    const copy = stored("live", {}), mine = stored("placeChecks", {}), now = Date.now(), closures = [];
    for (const c of [...stored("myClosures", []), ...(Array.isArray(copy.closures) ? copy.closures : [])]) {
      const ends = Date.parse(c?.expires_at), links = [];
      if (!(ends > now) || !Array.isArray(c.links)) continue;
      for (let i = 0; i + 1 < c.links.length; i += 2) {
        const a = String(c.links[i]), b = String(c.links[i + 1]);
        if (state.edgeIndex.has(`${a}|${b}`)) links.push([a, b]); // skip tunnel points this map doesn't have
      }
      if (links.length) closures.push({ id: c.id, mine: !!c.mine, note: String(c.note || ""), since: Date.parse(c.created_at), ends, links });
    }
    const seen = JSON.stringify([closures, copy.places, mine]), shut = JSON.stringify(closures.map((c) => [c.id, c.links]));
    if (seen === liveSeen) return; // nothing new: don't redraw under someone's finger
    const closuresChanged = shut !== shutSeen;
    liveSeen = seen;
    shutSeen = shut;
    state.closures = closures;
    state.closed = new Set(closures.flatMap((c) => c.links.flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`])));
    walkCache.clear();
    const live = new Map((Array.isArray(copy.places) ? copy.places : []).map((x) => [x?.place_id, x]));
    state.places = state.basePlaces.map((p) => withLive(p, live.get(p.id), mine[p.id]));
    drawClosures();
    if (state.nearCat && !$("nearby").hidden) nearbyList(state.nearCat);
    // The plan on screen went around a closure (or found no way): it may have reopened.
    if (closuresChanged && state.planShut) {
      const planning = !$("result").hidden && (!state.route || (state.step === 0 && !state.route.fromNode));
      if (planning && state.from && state.to) { plan(); return; }
      if (!closures.some((c) => c.id === state.planShut)) { state.planShut = null; $("closedNote").hidden = true; }
    }
    checkAhead();
  }
  // "Lamar Tunnel, near 811 Main"
  function closureName(c) {
    const way = c.links.map(([a, b]) => state.edgeIndex.get(`${a}|${b}`)?.way.name).find(Boolean);
    const name = signOf(way)?.sign || way || tr("passage"), at = c.links.flat().map((n) => whereIs(n)?.name).find(Boolean);
    return at ? tr("passageNear", name, at) : name;
  }
  const dayFmt = new Intl.DateTimeFormat(LANG === "es" ? "es-US" : "en-US", { timeZone: CFG.timeZone, month: "short", day: "numeric" });
  const closureWhen = (c) => (c.mine ? tr("closedMine", timeFmt.format(c.ends)) : tr("closedWhen", dayFmt.format(c.since), dayFmt.format(c.ends)));
  function drawClosures() {
    const layer = state.layers.closures, list = state.closures;
    layer.clearLayers();
    for (const c of list) {
      for (const [a, b] of c.links) {
        L.polyline([P(a), P(b)], { color: "#14181f", weight: 9, interactive: false }).addTo(layer);
        L.polyline([P(a), P(b)], { color: "#ff5a4f", weight: 5, dashArray: "2 8", lineCap: "round", interactive: false }).addTo(layer);
      }
      L.marker(closureSpot(c), { icon: L.divIcon({ className: "", html: '<div class="no-entry" aria-hidden="true"></div>', iconSize: [22, 22] }), title: tr("closedTitle", closureName(c)) })
        .bindPopup(`<b>${esc(tr("closedTitle", closureName(c)))}</b>${c.note ? `<br>${esc(c.note)}` : ""}<br><small>${esc(closureWhen(c))}</small>`).addTo(layer);
    }
    $("closureBar").hidden = !list.length;
    $("closureBar").textContent = list.length ? tr("closureBar", list.length, closureName(list[0])) : "";
    if ($("closuresDlg").open) renderClosures();
  }
  function closureSpot(c) {
    const [a, b] = c.links[Math.floor(c.links.length / 2)].map(P);
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  }
  function renderClosures() {
    const staff = window.TunnelAccount?.isStaff();
    $("closuresList").innerHTML = state.closures.length ? state.closures.map((c, i) => `<article class="rev" data-i="${i}">
      <p><b>${esc(closureName(c))}</b><br><small class="muted">${esc(closureWhen(c))}</small></p>${c.note ? `<p>${esc(c.note)}</p>` : ""}
      <div class="row"><button class="btn ghost small" data-show>${esc(tr("showOnMap"))}</button>${c.mine || staff ? `<button class="btn ghost small" data-reopen>${esc(tr(c.mine ? "reopenMine" : "reopen"))}</button>` : ""}</div>
    </article>`).join("") : `<p class="muted">${esc(tr("noClosures"))}</p>`;
  }
  const closuresOn = (path) => {
    const used = new Set(path.slice(1).map((n, i) => `${path[i]}|${n}`));
    return state.closures.filter((c) => c.links.some(([a, b]) => used.has(`${a}|${b}`) || used.has(`${b}|${a}`)));
  };
  // Something on the open route just closed (an update arrived, or you reported it yourself).
  const stepAt = (i) => Math.max(0, state.route.cum.findIndex((c) => c >= state.route.stepPos[i] - 0.5)); // index into route.path
  function checkAhead() {
    const r = state.route, box = $("closedAhead");
    box.hidden = true;
    if (!r || r.path.length < 2 || !state.closures.length) return;
    const hit = closuresOn(r.path.slice(stepAt(state.step)))[0];
    if (!hit) return;
    if ($("walk").hidden && state.step === 0 && !r.fromNode) { plan(); return; } // not walking yet: just plan again
    $("closedAheadText").textContent = tr("closedAhead", closureName(hit));
    $("goAround").hidden = false;
    box.hidden = false;
  }
  function goAround() {
    const r = state.route;
    if (!r) return;
    const node = String(r.steps[state.step].node), hit = closuresOn(r.path.slice(stepAt(state.step)))[0];
    const from = { text: tr("goBackTo", whereIs(node)?.name || ""), meta: tr("goBackMeta") };
    if (rerouteFrom(node, from)) { toast(tr("newRouteAround")); return; }
    $("closedAheadText").textContent = tr("closedNoWay", hit ? closureName(hit) : tr("passage"), minutes(meters(P(node), P(String(r.toB.entry))) * 1.25));
    $("goAround").hidden = true;
  }
  // The hallway walked in step i, as tunnel point pairs. The first step (going down) counts as the one after it.
  function legLinks(i) {
    const r = state.route, last = r.steps.length - 1;
    let a = stepAt(i), b = i < last ? stepAt(i + 1) : a;
    if (a === b && i + 2 <= last) { a = b; b = stepAt(i + 2); }
    const out = [];
    for (let k = a; k < b; k++) out.push(+r.path[k], +r.path[k + 1]);
    return out.slice(0, 120);
  }

  // ---------------------------------------------------------------- places + photos
  const allPlaces = () => [...state.places, ...state.surveyPlaces].filter((p) => !p.gone);
  function placesIn(buildingName) {
    return allPlaces().filter((p) => p.building === buildingName);
  }
  // Posted hours (data/places.json, from each business's page or Downtown Houston+), Central time.
  function placeStatus(p) {
    if (p.category === "Hotel") return { cls: "muted", text: "", open: true }; // a front desk doesn't close
    if (!p.hours) return { cls: "muted", text: tr("hoursUnknown"), open: null };
    if (!isOpen(p.hours)) return { cls: "closed", text: tr("closedOpens", nextOpen(p.hours)), open: false };
    const left = toMin(p.hours.close) - nowParts().min;
    return left <= 30 ? { cls: "soon", text: tr("closesIn", left), open: true } : { cls: "open", text: tr("openCloses", fmtClock(p.hours.close)), open: true };
  }
  // Rival-app scan 12/16: stale listings sank the old Houston Tunnels app (its reviews are mostly
  // "this place closed"). Say plainly what someone has checked in person, and when.
  function fmtDate(iso) {
    const [y, m, d] = String(iso).split("-").map(Number);
    return `${m}/${d}${y !== new Date().getFullYear() ? `/${String(y).slice(2)}` : ""}`;
  }
  const checkedText = (p) => (p.checked ? tr("checked", fmtDate(p.checked)) : p.ownerHours ? tr("ownerHours", fmtDate(p.ownerHours)) : tr("notConfirmed"));
  const checkedSpan = (p) => `<span class="tag ${p.checked || p.ownerHours ? "ok" : "muted"}">${esc(checkedText(p))}</span>`;
  function photoFor(step) {
    const key = `${step.node}:${SHORT[dirIndex(step.brg)]}`;
    return state.surveyPhotos.get(key) || (state.photos[key] ? `photos/${state.photos[key]}` : null);
  }

  // ---------------------------------------------------------------- planner UI
  // The trip box shows both ends; tapping one opens the search screen for it.
  function renderTrip() {
    const f = $("fromText"), t = $("toText");
    f.textContent = state.from ? state.from.name : tr("pickStart");
    f.classList.toggle("ph", !state.from);
    t.textContent = state.to ? state.to.label : tr("whereTo");
    t.classList.toggle("ph", !state.to);
    $("swap").disabled = !state.from && !state.to;
  }
  function fillFrom() {
    const last = localStorage.getItem("from");
    if (last && state.tunnelBuildings.some((b) => b.name === last)) setFrom(last); else renderTrip();
  }
  function setFrom(name) {
    state.from = state.tunnelBuildings.find((b) => b.name === name) || null;
    if (state.from) localStorage.setItem("from", state.from.name);
    renderTrip();
    if (state.nearCat && !$("nearby").hidden) { if (state.from) nearbyList(state.nearCat); else closeNearby(); } // walk times from the new start
    renderCheckHere();
  }
  function setTo(item) {
    state.to = item;
    $("to").value = item ? item.label : "";
    $("suggest").hidden = true;
    renderTrip();
  }

  // ---------------------------------------------------------------- picking the start and the destination
  // One screen for both, with the box at the top, so the phone's keyboard never covers the results
  // (design review 12/18: the old list dropped down from a box at the bottom of the screen).
  const fingers = matchMedia("(pointer: coarse)").matches;
  // While search is open the screens behind it are out of reach (for a keyboard or screen reader too). On a wide
  // screen the map stays usable beside it: "Start here" on a building is another way to pick.
  function behindSearch(off) {
    const phone = getComputedStyle($("search")).position === "fixed";
    for (const el of [document.querySelector(".topbar"), $("sheet")]) el.inert = off;
    $("map").inert = off && phone;
  }
  function openSearch(mode) {
    const from = mode === "from";
    if (!state.searching) history.pushState({ search: true }, ""); // so the phone's Back button closes search, not the app
    state.searching = mode;
    $("fromPane").hidden = $("nearMe").hidden = $("signRow").hidden = $("fromList").hidden = !from;
    $("toPane").hidden = mode !== "to";
    $("signTitle").hidden = $("signPick").hidden = mode !== "sign";
    $("outTitle").hidden = $("outPick").hidden = mode !== "out";
    $("suggest").hidden = true;
    $("search").hidden = false;
    behindSearch(true);
    if (mode === "sign") {
      renderSignPick();
      $("signTitle").focus();
    } else if (mode === "out") {
      renderOut();
      $("outTitle").focus();
    } else if (from) {
      $("fromQ").value = "";
      renderFromList();
      // On a phone the whole list and Locate me stay in view (typing is optional), so no keyboard yet.
      $(fingers ? "searchBack" : "fromQ").focus();
    } else {
      $("to").value = state.to?.label || "";
      renderSuggest();
      $("to").focus();
      $("to").select();
    }
  }
  let backing = false; // our own history.back() is on its way: its popstate isn't the person pressing Back
  function closeSearch(byBack = false) {
    const mode = state.searching;
    state.wantCat = null;
    state.wantOut = false;
    if (!mode) return;
    if (mode !== "to") signs.spot = null; // given up before saying where to: the next trip starts as usual
    state.searching = null;
    $("search").hidden = true;
    behindSearch(false);
    if (!byBack && history.state?.search) { backing = true; history.back(); } // drop the entry openSearch added
    if (mode === "sign" || mode === "out") [...document.querySelectorAll(`#sheet [data-${mode === "sign" ? "lost" : "outside"}]`)].find((b) => b.offsetParent)?.focus();
    else if (!$("planner").hidden) $(mode === "from" ? "fromBtn" : "toBtn").focus();
  }
  // Both ends known: show the way at once (there's no "Get directions" button to find). One missing: ask for it.
  function afterPick() {
    const cat = state.wantCat; // a category chip was tapped before there was a start building
    $("toast").hidden = true; // "pick your building first" has been answered
    if (state.wantOut && state.from) { state.wantOut = false; openSearch("out"); return; } // asked for the way out before saying where they are
    if (state.to && !state.from) { openSearch("from"); toast(tr("pickFirst")); return; } // the open screen switches over
    if (state.to && signs.spot) { openSearch("sign"); return; } // told us their sign first, and now where to
    closeSearch();
    if (state.from && state.to) plan();
    else if (state.from && cat) nearbyList(cat);
  }
  // ---------------------------------------------------------------- "Which sign do you see?"
  // Walk 12/22: standing under 919 Milam, a person who knew the right steps still went the wrong way, because
  // "turn right" means nothing until you know which way you're facing. The signs do know: tap the tunnel names
  // on the sign in front of you, and this works out where that sign hangs and whose arrow to follow.
  const signs = { seen: new Set(), q: "", spot: null, dist: null };
  const signNames = (way) => { const s = signOf(way); return [...new Set([...Object.values(s?.at || {}), s?.sign || way])]; };
  const signChip = (way) => { const c = signColor(signOf(way)); return `<span class="sg${c ? ` c-${c}` : ""}"><i></i>${esc(signNames(way)[0])}</span>`; };
  // How far every tunnel point is from each named tunnel, along the tunnels.
  function signDistances() {
    if (signs.dist) return signs.dist;
    signs.dist = new Map();
    for (const way of new Set([...state.edgeIndex.values()].map((e) => e.way.name).filter(Boolean))) {
      const d = new Map(), queue = [];
      for (const [k, e] of state.edgeIndex) if (e.way.name === way) d.set(k.split("|")[0], 0);
      for (const n of d.keys()) queue.push(n);
      while (queue.length) {
        queue.sort((a, b) => d.get(a) - d.get(b));
        const u = queue.shift();
        for (const { to } of state.adj.get(u) || []) {
          const nd = d.get(u) + state.edgeIndex.get(`${u}|${to}`).len;
          if (nd < (d.get(to) ?? Infinity)) { d.set(to, nd); if (!queue.includes(to)) queue.push(to); }
        }
      }
      signs.dist.set(way, d);
    }
    return signs.dist;
  }
  // The buildings where a sign with these tunnels most likely hangs, best first: { b, node, far }. One name tapped
  // by mistake only costs a building some places in the list (at most 1000 m), so there is always something to pick.
  function signSpots() {
    const dist = signDistances(), seen = [...signs.seen];
    return state.tunnelBuildings.map((b) => {
      let node = null, far = Infinity;
      for (const n of b.nodes.map(String)) {
        const f = seen.reduce((s, w) => s + Math.min(dist.get(w)?.get(n) ?? 1000, 1000), 0);
        if (f < far) { far = f; node = n; }
      }
      return { b, node, far };
    }).filter((x) => x.node).sort((x, y) => x.far - y.far || x.b.name.localeCompare(y.b.name));
  }
  function renderSignPick() {
    if (signs.spot && state.to) { renderSignAnswer(); return; }
    const ways = [...signDistances().keys()].sort((a, b) => !!signColor(signOf(b)) - !!signColor(signOf(a)) || a.localeCompare(b));
    $("signPick").innerHTML = `<p class="muted pick-hint">${esc(tr("signTapAll"))}</p>
      <div class="sign-grid" role="group" aria-label="${esc(tr("whichSign"))}">${ways.map((w) => { const [name, also] = signNames(w), c = signColor(signOf(w));
        return `<button class="sign-opt${c ? ` c-${c}` : ""}" data-way="${esc(w)}" aria-pressed="${signs.seen.has(w)}"><i></i><span>${esc(name)}${also ? `<small>${esc(tr("signAlso", also))}</small>` : ""}</span></button>`; }).join("")}</div>
      <div id="signWhere" hidden><h3 class="eyebrow" id="signWhereHead">${esc(tr("signWhere"))}</h3><p class="muted pick-hint">${esc(tr("signWhereHint"))}</p>
      <input id="signQ" type="search" autocomplete="off" placeholder="${esc(tr("signPh"))}" aria-label="${esc(tr("signPh"))}" aria-controls="signList" value="${esc(signs.q)}">
      <ul id="signList" class="suggest" role="listbox" aria-labelledby="signWhereHead"></ul></div>`;
    renderSignList();
  }
  function renderSignList() {
    $("signWhere").hidden = !signs.seen.size;
    const words = norm(signs.q).split(" ").filter(Boolean), all = signSpots();
    const shops = (b) => placesIn(b.name).map((p) => p.name);
    const hit = ({ b }) => matchScore(words, "", `${b.name} ${b.address || ""}`, b.name) != null || shops(b).some((s) => matchScore(words, "", s, s) != null);
    const list = words.length ? all.filter(hit) : all.slice(0, 5);
    // Name the shop that was typed, so it's clear why the building is there.
    const some = (b) => { const s = shops(b), found = words.length ? s.filter((x) => matchScore(words, "", x, x) != null) : []; return [...new Set([...found, ...s])].slice(0, 3).join(", "); };
    $("signList").innerHTML = list.map(({ b, node }) => `<li role="option" aria-selected="false" data-node="${node}" data-name="${esc(b.name)}">${esc(b.name)}<small>${esc(some(b) || b.address || "")}</small></li>`).join("")
      || `<li class="suggest-note" role="presentation">${esc(tr("noBuilding"))}</li>`;
  }
  // Which of the signs to follow from a point toward the destination. An arrow is only trusted when it must
  // point our way: the shortest way to that tunnel starts out like our route does.
  function signAdvice(node, toB, home = underOf(node)) {
    const res = shortestPath([node], toB.nodes.map(String));
    if (!res) return null;
    const { path } = res, wayAt = (k) => state.edgeIndex.get(`${path[k - 1]}|${path[k]}`).way.name;
    const order = [];
    let metres = 0;
    for (let k = 1; k < path.length; k++) { const w = wayAt(k); metres += state.edgeIndex.get(`${path[k - 1]}|${path[k]}`).len; if (w && !order.includes(w)) order.push(w); }
    const dist = signDistances(), seen = order.filter((w) => signs.seen.has(w));
    const agrees = (w) => {
      if (!dist.get(w).get(node)) return wayAt(1) === w;
      const ends = [...dist.get(w)].filter(([, d]) => d === 0).map(([n]) => n);
      return shortestPath([node], ends)?.path[1] === path[1];
    };
    const good = seen.filter(agrees);
    const oneWay = (w) => (state.adj.get(node) || []).filter(({ to }) => state.edgeIndex.get(`${node}|${to}`).way.name === w).length < 2;
    // A tunnel you're standing in runs both ways, so an arrow for one further on says more.
    const follow = good.filter(oneWay).at(-1) || good[0] || null;
    const names = new Set(path.map(underOf).filter(Boolean));
    const next = path.map(underOf).find((n) => n && n !== home) || toB.name;
    // The first buildings the other ways lead to: reaching one means turn around.
    const wrong = [];
    for (const { to } of state.adj.get(node) || []) {
      if (to === path[1]) continue;
      const been = new Set([node]), queue = [[to, state.edgeIndex.get(`${node}|${to}`).len]];
      while (queue.length) {
        queue.sort((a, b) => a[1] - b[1]);
        const [u, d] = queue.shift();
        if (been.has(u) || d > 250) continue;
        been.add(u);
        const n = underOf(u);
        if (n && n !== home) { if (!names.has(n) && n !== toB.name && !wrong.includes(n)) wrong.push(n); break; }
        for (const l of state.adj.get(u)) queue.push([l.to, d + state.edgeIndex.get(`${u}|${l.to}`).len]);
      }
    }
    return { follow, both: follow && !oneWay(follow), first: order[0] || "", then: order[order.indexOf(follow || order[0]) + 1] || "", next, wrong: wrong.slice(0, 2), not: [...signs.seen].filter((w) => !order.includes(w)), total: metres };
  }
  function renderSignAnswer() {
    const { node, name } = signs.spot, toB = state.tunnelBuildings.find((b) => b.name === state.to.name);
    const a = toB && signAdvice(node, toB, name);
    if (!a || toB.name === name) { signs.spot = null; setFrom(name); closeSearch(); plan(); return; } // already there, or no tunnel goes there: the route screen says so
    const way = a.follow || a.first, color = signColor(signOf(way)), label = way ? signNames(way)[0] : tr("signTunnel");
    signs.spot.way = way;
    const eyebrow = !a.follow ? tr("signLookFor") : a.both ? tr("signBoth") : tr("signThisWay");
    $("signPick").innerHTML = `<p class="pick-at">${esc(tr("signYoureAt"))} <b>${esc(name)}</b></p>
      <div class="sign look${color ? ` c-${color}` : ""}"><div class="arrow" aria-hidden="true">${ICON.signpost}</div><div class="txt"><small>${esc(eyebrow)}</small><b>${esc(label)}</b></div></div>
      <p class="big pick-do">${esc(!a.follow || a.both ? tr("signGoToward", a.next, state.to.label) : a.then ? tr("signGoUntil", label, signNames(a.then)[0]) : tr("signGo", label, state.to.label))}</p>
      <ul class="pick-checks"><li class="yes">${esc(tr("signNext", a.next))}</li>${a.wrong.length ? `<li class="no">${esc(tr("signWrong", a.wrong))}</li>` : ""}</ul>
      ${a.not.length ? `<div class="pick-not"><span>${esc(tr("signNot"))}</span>${a.not.map(signChip).join("")}</div>` : ""}
      <p class="muted pick-hint">${esc(tr("signTotal", minutes(a.total), fmtFeet(a.total)))}</p>
      <button class="btn primary" data-sign="go">${esc(tr("signSteps"))}</button>
      <button class="btn ghost" data-sign="again">${esc(tr("signAgain"))}</button>`;
    $("signPick").closest(".search-body").scrollTop = 0;
  }
  function signSteps() {
    const { node, name, way } = signs.spot, toB = state.tunnelBuildings.find((b) => b.name === state.to.name), walking = !$("walk").hidden;
    setFrom(name);
    signs.spot = null;
    closeSearch();
    $("reroute").hidden = $("altFrom").hidden = $("routeNote").hidden = true;
    state.routeOpts = null;
    live.off = 0;
    rememberDest(state.to);
    if (!routeFromNode(node, toB, { name, text: tr("signStart", name), meta: way ? tr("signStartMeta", signNames(way)[0]) : tr("goOnMeta") })) { plan(); return; }
    if (walking) { $("result").hidden = true; $("walk").hidden = false; renderWalk(); } else fitRoute();
  }
  function wireSigns() {
    document.addEventListener("click", (e) => {
      if (!e.target.closest("[data-lost]")) return;
      signs.seen.clear(); signs.q = ""; signs.spot = null; // a new sign each time: you've moved
      openSearch("sign");
    });
    $("signPick").addEventListener("click", (e) => {
      const opt = e.target.closest("[data-way]"), li = e.target.closest("li[data-node]"), act = e.target.closest("[data-sign]")?.dataset.sign;
      if (opt) {
        const w = opt.dataset.way, on = !signs.seen.has(w);
        on ? signs.seen.add(w) : signs.seen.delete(w);
        opt.setAttribute("aria-pressed", on);
        renderSignList();
      } else if (li) {
        signs.spot = { node: li.dataset.node, name: li.dataset.name };
        if (state.to) { renderSignAnswer(); $("signTitle").focus(); } else { setFrom(li.dataset.name); openSearch("to"); }
      } else if (act === "go") signSteps();
      else if (act === "again") { signs.seen.clear(); signs.q = ""; signs.spot = null; renderSignPick(); $("signTitle").focus(); }
    });
    $("signPick").addEventListener("input", (e) => { if (e.target.id === "signQ") { signs.q = e.target.value; renderSignList(); } });
  }
  // ---------------------------------------------------------------- "Get me outside" (ROADMAP 20)
  // The closest ways up to the street. Every connected building is one, but only two open straight onto the
  // street (signs.json "streetDoors"); the rest go through a lobby, so those two are always in the list.
  const isStreetDoor = (name) => (state.signs.streetDoors?.buildings || []).includes(name);
  // Where the person is: a good live position, else the step they're on, else the building they picked.
  function outStart() {
    if (state.route && $("planner").hidden) {
      const near = live.watch !== null && live.fix?.acc <= GOOD_ACC ? nearestNode(live.fix.p, true) : null;
      const node = near && near.d <= 60 ? near.node : String(state.route.steps[state.step]?.node ?? state.route.path[0]);
      return { node, nodes: [node], name: whereIs(node)?.name || "", under: underOf(node) };
    }
    return state.from ? { node: null, nodes: state.from.nodes, name: state.from.name, under: state.from.name } : null;
  }
  // Where you come out: the street address. The corner over the tunnel point can be on the other side of the block.
  const outWhere = (b) => b.address || streetOf(String(b.entry));
  function exitsFrom(start, n = 4) {
    const all = state.tunnelBuildings.map((b) => ({ b, cost: b.name === start.under ? 0 : shortestPath(start.nodes, b.nodes)?.cost ?? null }))
      .filter((x) => x.cost != null)
      .sort((x, y) => x.cost - y.cost || (y.b.name === start.under) - (x.b.name === start.under) || x.b.name.localeCompare(y.b.name));
    return all.filter((x, i) => i < n || isStreetDoor(x.b.name));
  }
  function renderOut() {
    const start = outStart(), list = start ? exitsFrom(start) : [];
    $("outPick").innerHTML = `<p class="pick-at">${esc(tr("outFrom"))} <b>${esc(start?.name || tr("signTunnel"))}</b></p>` +
      (list.length ? list.map(({ b, cost }) => `<button class="locate-row out-row" data-exit="${esc(b.name)}"><span data-icon="exit">${ICON.exit}</span><span><b>${esc(b.name)}</b><small>${esc([cost < 1 ? tr("outHere") : tr("outWalk", minutes(cost)), outWhere(b)].filter(Boolean).join(" · "))}</small>${isStreetDoor(b.name) ? `<small class="open">${esc(tr("outDirect"))}</small>` : ""}</span></button>`).join("")
        : `<p class="big">${esc(tr("outNone"))}</p>`) +
      `<p class="muted pick-hint">${esc(isOpen(CFG.hours) ? tr("outNote") : `${tr("outLate")} ${tr("outNote")}`)}</p>`;
  }
  function goOutside(name) {
    const start = outStart(), b = state.tunnelBuildings.find((x) => x.name === name), walking = !$("walk").hidden;
    if (!start || !b) return;
    const here = b.name === start.under || b.nodes.includes(start.node);
    if (start.node && here) setFrom(b.name); // right above: just "go up", no walk to describe
    closeSearch();
    setTo({ type: "exit", name: b.name, label: b.name });
    $("reroute").hidden = $("altFrom").hidden = $("routeNote").hidden = true;
    if (!start.node || here) { plan(); return; }
    state.routeOpts = null;
    live.off = 0;
    if (!routeFromNode(start.node, b, { name: start.name, text: tr("outStart", start.name), meta: tr("goOnMeta") })) { plan(); return; }
    if (walking) { $("result").hidden = true; $("walk").hidden = false; renderWalk(); } else fitRoute();
  }
  function wireOut() {
    document.addEventListener("click", (e) => {
      if (!e.target.closest("[data-outside]")) return;
      if (outStart()) { openSearch("out"); return; }
      openSearch("from");
      state.wantOut = true; // afterPick goes on to the list
      toast(tr("pickFirst"));
    });
    $("outPick").addEventListener("click", (e) => { const n = e.target.closest("[data-exit]")?.dataset.exit; if (n) goOutside(n); });
  }
  function renderFromList() {
    const words = norm($("fromQ").value).split(" ").filter(Boolean);
    const hit = (b) => !words.length || matchScore(words, "", `${b.name} ${b.address || ""}`, b.name) != null;
    const row = (b) => `<li role="option" data-name="${esc(b.name)}" aria-selected="${b.name === state.from?.name}">${esc(b.name)}${b.address ? `<small>${esc(b.address)}</small>` : ""}</li>`;
    const group = (key, list) => (list.length ? `<li class="suggest-head" role="presentation">${esc(tr(key))}</li>${list.map(row).join("")}` : "");
    const main = state.tunnelBuildings.filter((b) => b.main && hit(b)), other = state.tunnelBuildings.filter((b) => !b.main && hit(b));
    $("fromList").innerHTML = group("groupMain", main) + group("groupOther", other) || `<li class="suggest-note" role="presentation">${esc(tr("noBuilding"))}</li>`;
  }
  // Turn the trip around: the way back, or the trip box's swap button. A business or a rail stop starts from its building.
  function turnAround() {
    const f = state.from, toB = state.to && state.tunnelBuildings.find((b) => b.name === state.to.name);
    setFrom(toB ? toB.name : "");
    setTo(f ? { type: "building", name: f.name, label: f.name } : null);
    if (state.from && state.to) plan();
  }

  // Walking cost from the chosen start to a building, so search can rank chains (two Chick-fil-As,
  // three Starbucks...) by which one is actually closest. Field test 12/16: we walked to the far one.
  const walkCache = new Map();
  function walkCost(toName) {
    if (!state.from) return null;
    const key = `${state.from.name}→${toName}`;
    if (!walkCache.has(key)) {
      const toB = state.tunnelBuildings.find((b) => b.name === toName);
      let v = null;
      if (toB) v = toB.name === state.from.name ? 0 : shortestPath(state.from.nodes, toB.nodes)?.cost ?? null;
      if (v == null && toB && state.closed.size && shortestPath(state.from.nodes, toB.nodes, true)) v = Infinity; // only a closure is in the way
      walkCache.set(key, v);
    }
    return walkCache.get(key);
  }
  const walkLabel = (c) => (c == null ? "" : c === 0 ? tr("inThisBuilding") : c === Infinity ? tr("wayClosed") : tr("minWalk", minutes(c)));

  // ---------------------------------------------------------------- search: typos, everyday words, recents
  // Search used to need exact spelling. Now "chikfila", "starbuks" and "cafe basil" work, everyday words
  // find the right kind of place ("atm" → the bank and the credit union, "haircut" → barbers and salons),
  // and tapping the empty box shows where you went recently (Google Maps does the same).
  const norm = (str) => String(str ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/&/g, " and ").replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  // Everyday word → words that show up in place names or categories.
  const WORDS = {
    lunch: ["food"], eat: ["food"], restaurant: ["food"], hungry: ["food"], dinner: ["food"],
    breakfast: ["bagel", "kolache", "donut", "taco", "coffee"], cafe: ["coffee", "cafe"], drink: ["coffee", "smoothie", "tea", "boba"],
    tea: ["tea", "boba"], atm: ["bank", "credit union"], bank: ["bank", "credit union"], cash: ["bank", "credit union"],
    haircut: ["hair", "barber", "salon"], barber: ["barber"], salon: ["salon", "hair", "beauty"],
    shoes: ["shoe"], shine: ["shoeshine"], print: ["print", "copy"], printing: ["print", "copy"], copies: ["copy", "print"],
    dentist: ["dental", "dentistry"], doctor: ["clinic", "chiropractor", "airrosti"], eye: ["eye", "vision"], glasses: ["eye", "vision"],
    garage: ["parking"], park: ["parking"], valet: ["parking"], stay: ["hotel"], motel: ["hotel"],
    gym: ["fitness"], workout: ["fitness"], laundry: ["cleaners"], gifts: ["gift"], card: ["cards"], jewelry: ["jewel"],
    newspaper: ["news"], magazine: ["news"], snacks: ["sundries", "newsstand", "newstand"],
    bbq: ["bbq", "barbeque"], barbecue: ["bbq", "barbeque"], burger: ["burger", "patties"], burgers: ["burger", "patties"],
    sushi: ["sushi", "poke"], mexican: ["mexican", "taco", "tex mex", "bullritos", "taquiza"], tacos: ["taco", "taquiza"],
    chinese: ["china", "wok", "asian", "dumpling"], asian: ["asian", "china", "wok", "sushi", "dumpling", "poke"],
    sandwich: ["deli", "subs", "wich", "potbelly", "jimmy john", "schlotzsky", "subway"], sub: ["subs", "subway", "potbelly", "wich"],
    salad: ["salata", "salad", "farro", "snap kitchen"], healthy: ["salata", "snap kitchen", "farro", "smoothie", "poke"],
    dessert: ["cookie", "cupcake"], sweets: ["cookie", "cupcake", "donut"], chicken: ["chicken", "chick fil a"],
    // Spanish everyday words (accents are stripped before matching: "cajero", "almuerzo", "peluqueria")
    comida: ["food"], comer: ["food"], almuerzo: ["food"], desayuno: ["bagel", "kolache", "donut", "taco", "coffee"], cafeteria: ["coffee", "cafe"],
    cajero: ["bank", "credit union"], banco: ["bank", "credit union"], dinero: ["bank", "credit union"], efectivo: ["bank", "credit union"],
    corte: ["hair", "barber", "salon"], barberia: ["barber"], peluqueria: ["hair", "salon", "beauty"], zapatos: ["shoe"],
    imprenta: ["print", "copy"], copias: ["copy", "print"], dentista: ["dental", "dentistry"], medico: ["clinic", "chiropractor"], clinica: ["clinic"],
    lentes: ["eye", "vision"], gimnasio: ["fitness"], tintoreria: ["cleaners"], lavanderia: ["cleaners"], regalos: ["gift"], tarjetas: ["cards"],
    joyeria: ["jewel"], periodico: ["news"], revistas: ["news"], estacionamiento: ["parking"], garaje: ["parking"], estacionar: ["parking"], hospedaje: ["hotel"], hamburguesa: ["burger", "patties"],
    mexicana: ["mexican", "taco", "tex mex", "bullritos", "taquiza"], china: ["china", "wok", "asian"], ensalada: ["salata", "salad", "farro"],
    postre: ["cookie", "cupcake"], pollo: ["chicken", "chick fil a"],
  };
  const RESTROOM_WORDS = new Set(["restroom", "restrooms", "bathroom", "bathrooms", "toilet", "toilets", "washroom", "washrooms", "bano", "banos", "sanitario", "sanitarios"]);
  // Optimal-string-alignment distance (Levenshtein plus swapped letters), stopping early past `max`.
  function editDistance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev2 = null, prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let rowMin = i;
      for (let j = 1; j <= b.length; j++) {
        let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur.push(v);
        rowMin = Math.min(rowMin, v);
      }
      if (rowMin > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }
  // How well one typed word fits: 0 = appears as typed, 0.5 = an everyday word for what the place is
  // (checked against its own name and category only, so "atm" doesn't match shops in "Bank of America
  // Center"), 1+ = a typo away, null = no match.
  function wordScore(w, hay, what, tokens) {
    if (hay.includes(w)) return 0;
    if (WORDS[w]?.some((x) => what.includes(x))) return 0.5;
    if (w.length < 4) return null;
    const max = w.length >= 7 ? 2 : 1;
    let best = null;
    for (const tok of tokens) {
      const d = Math.min(editDistance(w, tok, max), tok.length > w.length ? editDistance(w, tok.slice(0, w.length), max) : max + 1);
      if (d <= max && (best == null || d < best)) best = d;
    }
    return best == null ? null : 1 + best;
  }
  function matchScore(words, what, where, name) {
    const w0 = norm(what), hay = `${w0} ${norm(where)}`, squeezed = norm(name).replace(/ /g, "");
    const tokens = [...new Set([...hay.split(" "), squeezed])].filter((x) => x.length >= 3);
    let total = 0;
    for (const w of words) {
      const sc = wordScore(w, `${hay} ${squeezed}`, w0, tokens);
      if (sc == null) return null;
      total += sc;
    }
    return total;
  }
  function placeItem(p) {
    const onMap = state.tunnelBuildings.some((b) => b.name === p.building);
    const cost = onMap ? walkCost(p.building) : null;
    const st = p.hours ? placeStatus(p) : null, head = `${walkLabel(cost)}${tr(`cat_${p.category}`)}${p.name === p.building ? "" : ` · ${p.building}`}${p.spot ? " " + p.spot : ""}${onMap ? "" : tr("notOnMapYet")}`;
    // A garage or hotel can be the building itself, so go to the building.
    return { type: p.name === p.building ? "building" : "place", name: p.building, label: p.name, cost, ok: onMap,
      sub: `${head}${st ? ` · ${st.text}` : ""} · ${checkedText(p)}`,
      subHtml: `${esc(head)}${st ? ` · <span class="${st.cls}">${esc(st.text)}</span>` : ""} · ${esc(checkedText(p))}` };
  }
  function buildingItem(b) {
    const cost = walkCost(b.name);
    return { type: "building", name: b.name, label: b.name, cost, ok: true, sub: `${walkLabel(cost)}${b.address || tr("buildingWord")}` };
  }
  function stopItem(stop) {
    const up = railExit(stop);
    const cost = walkCost(up.b.name);
    return { type: "stop", name: up.b.name, label: stopLabel(stop), cost, ok: true, sub: `${walkLabel(cost)}${railLines(stop)} · ${tr("railVia", up.b.name, railWalk(up.d))}` };
  }
  const RAIL_WORDS = "metrorail metro rail light rail lightrail train tram station tren tranvia estacion";
  function searchItems(q) {
    const words = norm(q).split(" ").filter(Boolean);
    if (!words.length) return [];
    const rank = (x) => [x.score, x.cost == null ? Infinity : x.cost];
    const byRank = (a, b) => { const [s1, c1] = rank(a), [s2, c2] = rank(b); return s1 - s2 || c1 - c2; };
    const found = allPlaces().map((p) => ({ p, score: matchScore(words, `${p.name} ${p.category}`, `${p.building} ${p.spot || ""}`, p.name) }))
      .filter((x) => x.score != null).map((x) => ({ ...placeItem(x.p), score: x.score })).sort(byRank);
    // A garage or hotel that is a whole building is listed once, in the building's place in the order.
    const own = new Map(found.filter((x) => x.type === "building").map((x) => [x.name, x]));
    const blds = state.tunnelBuildings.map((b) => ({ b, score: matchScore(words, "", `${b.name} ${b.address || ""}`, b.name) }))
      .filter((x) => x.score != null).map((x) => ({ ...(own.get(x.b.name) || buildingItem(x.b)), score: x.score })).sort(byRank);
    const places = found.filter((x) => x.type !== "building" || !blds.some((b) => b.name === x.name));
    const stops = state.rail.map((st) => ({ st, score: matchScore(words, `${st.name} ${RAIL_WORDS}`, st.lines.map((l) => `${l} line linea`).join(" "), st.name) }))
      .filter((x) => x.score === 0).map((x) => ({ ...stopItem(x.st), score: 0 })).sort(byRank);
    // A building you're naming ("1000 main") comes first, then exact matches (places, then buildings),
    // then the typo and everyday-word matches.
    const typed = words.join(" ").replace(/^the (?=.)/, ""), named = (x) => { const n = norm(x.label).replace(/^the /, ""); return n.startsWith(typed) || (words.length > 1 && n.includes(typed)); };
    const exact = (x) => x.score === 0;
    // Buildings full of shops must not push the building itself off the list (12/22: the Shops at Houston Center).
    const inIt = places.filter(exact), also = blds.filter((x) => exact(x) && !named(x)), first = also.length ? 8 : 12;
    const whole = (x) => norm(x.label).replace(/^the /, "") === typed; // "Bank of America Tower", not its garage
    return [...blds.filter(named).sort((a, b) => whole(b) - whole(a)), ...inIt.slice(0, first), ...also.slice(0, 3), ...inIt.slice(first), ...also.slice(3),
      ...stops, ...places.filter((x) => !exact(x)), ...blds.filter((x) => !exact(x) && !named(x))].slice(0, 12);
  }
  // Recent destinations, newest first (shown when the To box is empty).
  const recents = () => { try { return JSON.parse(localStorage.getItem("recent") || "[]"); } catch { return []; } };
  function rememberDest(to) {
    if (!to || to.type === "exit") return; // a way out isn't somewhere you go back to
    const same = (r) => r.type === to.type && r.name === to.name && r.label === to.label;
    localStorage.setItem("recent", JSON.stringify([{ type: to.type, name: to.name, label: to.label }, ...recents().filter((r) => !same(r))].slice(0, 5)));
  }
  function recentItems() {
    return recents().map((r) => {
      if (r.type === "place") { const p = allPlaces().find((x) => x.name === r.label && x.building === r.name); return p && placeItem(p); }
      if (r.type === "stop") { const st = stopByLabel(r.label); return st && stopItem(st); }
      const b = state.tunnelBuildings.find((x) => x.name === r.name);
      return b && buildingItem(b);
    }).filter(Boolean);
  }
  function renderSuggest() {
    const list = $("suggest"), q = $("to").value, words = norm(q).split(" ").filter(Boolean);
    const items = words.length ? searchItems(q) : recentItems();
    state.suggest = items;
    const notes = [];
    if (words.some((w) => RESTROOM_WORDS.has(w))) notes.push(tr("restroomNote"));
    else if (words.length && !items.length) notes.push(tr("noMatch"));
    const head = !words.length && items.length ? `<li class="suggest-head" role="presentation">${esc(tr("recent"))}</li>` : "";
    list.innerHTML = head + notes.map((n) => `<li class="suggest-note" role="presentation">${esc(n)}</li>`).join("") +
      items.map((it, i) => `<li role="option" data-i="${i}" aria-disabled="${!it.ok}">${esc(it.label)}<small>${it.subHtml || esc(it.sub)}</small></li>`).join("");
    list.hidden = !items.length && !notes.length;
  }

  function plan() {
    if (!state.from || !state.to) return;
    closeSearch();
    rememberDest(state.to);
    const toB = state.tunnelBuildings.find((b) => b.name === state.to.name);
    if (!toB) { toast(tr("placeNotOnMap")); return; }
    state.layers.route.clearLayers();
    $("routeNote").hidden = $("closedNote").hidden = true;
    const startNodes = state.from.nodes.map(String), endNodes = toB.nodes.map(String);
    let steps, path, total;
    if (state.from.name === toB.name) {
      state.routeOpts = null;
      steps = [{ node: startNodes[0], brg: 0, kind: "arrive", text: tr("alreadyIn", toB.name), meta: tr("alreadyInMeta"), ...(state.to.type === "exit" && exitStep(toB)) }];
      path = [startNodes[0]];
      total = 0;
    } else {
      const res = shortestPath(startNodes, endNodes);
      // The way this route would normally go, to say what's closed on it.
      const usual = state.closed.size ? shortestPath(startNodes, endNodes, true) : null, shut = usual ? closuresOn(usual.path)[0] : null;
      state.planShut = shut?.id ?? null;
      if (res && shut) { $("closedNote").textContent = tr("closedAround", closureName(shut)); $("closedNote").hidden = false; }
      if (!res) {
        const m = meters(P(startNodes[0]), P(endNodes[0]));
        $("routeNote").textContent = shut ? tr("closedNoWay", closureName(shut), minutes(m * 1.3)) : tr("noConnection", minutes(m * 1.3));
        $("routeNote").hidden = false;
        L.polyline([P(startNodes[0]), P(endNodes[0])], { color: "#ffb547", weight: 4, dashArray: "2 8" }).addTo(state.layers.route);
        stopLive();
        state.route = null; // nothing to follow (and no stale times from the previous route)
        refreshLabels();
        state.routeOpts = null;
        clearTrip();
        showResult([], 0);
        return;
      }
      const fast = optionFrom(res.path, toB);
      // Offer the simplest route only when it's really simpler and not much longer.
      const sp = simplestPath(startNodes, endNodes);
      const simple = sp && sp.path.join() !== res.path.join() ? optionFrom(sp.path, toB) : null;
      const worth = simple && turnsIn(simple.steps) < turnsIn(fast.steps) && simple.total <= fast.total * 1.4 && minutes(simple.total) - minutes(fast.total) <= 4;
      state.routeOpts = worth ? { fastest: fast, simplest: simple } : null;
      ({ path, steps, total } = state.routeOpts?.[routeMode()] || fast);
    }
    setRoute(path, steps, toB, total, state.from.name);
    showResult(steps, total);
    fitRoute(); // after the sheet has taken its size, so the map is fitted to what's left of the screen
  }
  // Show the whole route with room for the names at both ends: clear of the bar that floats over the top of the
  // map on a phone, and of the sheet's rounded top at the bottom.
  function fitRoute() {
    const floating = getComputedStyle(document.querySelector(".topbar")).position === "absolute";
    map.invalidateSize();
    map.fitBounds(L.latLngBounds(state.route.coords), { maxZoom: 18, paddingTopLeft: [60, floating ? 112 : 60], paddingBottomRight: [60, floating ? 80 : 60] });
  }
  function optionFrom(path, toB) {
    const steps = directions(path, state.from, toB, state.to);
    return { path, steps, total: steps.reduce((s, x) => s + (x.len || 0), 0) };
  }
  const routeMode = () => (localStorage.getItem("routeMode") === "simplest" ? "simplest" : "fastest");
  function renderModes() {
    const box = $("routeModes"), o = state.routeOpts;
    if (!o || !state.route || state.route.fromNode) { box.hidden = true; return; }
    const label = (k) => `<button class="mode" data-mode="${k}" aria-pressed="${routeMode() === k}"><b>${esc(tr(k))}</b><small>${esc(tr("modeMeta", minutes(o[k].total), turnsIn(o[k].steps)))}</small></button>`;
    box.innerHTML = label("fastest") + label("simplest");
    box.hidden = false;
  }

  // Draw a route and remember where along it each step starts (for the live dot).
  function setRoute(path, steps, toB, total, fromName = "") {
    state.layers.route.clearLayers();
    const coords = path.map(P), end = coords[coords.length - 1];
    state.layers.tunnels.eachLayer((l) => l.setStyle({ opacity: 0.25 }));
    const line = (pts, color, weight) => L.polyline(pts, { color, weight, opacity: 1, lineCap: "round", lineJoin: "round", interactive: false, renderer: routeSvg, className: "route-line" }).addTo(state.layers.route);
    line(coords, "#0b0e13", 14);
    line(coords, "#ffffff", 9.5);
    // Inside its white edge the route wears each tunnel's sign color, so the map matches the arrows you're following.
    let run = [coords[0]], cur = "";
    for (let k = 1; k < path.length; k++) {
      const name = state.edgeIndex.get(`${path[k - 1]}|${path[k]}`)?.way.name || "";
      if (k > 1 && name !== cur) { line(run, tunnelColor(cur), 5); run = [coords[k - 1]]; }
      cur = name;
      run.push(coords[k]);
    }
    if (run.length > 1) line(run, tunnelColor(cur), 5);
    const pin = (cls, ll) => L.marker(ll, { icon: L.divIcon({ className: "", html: `<div class="pin ${cls}"></div>`, iconSize: [16, 16] }), interactive: false }).addTo(state.layers.route);
    // Name both ends, each on the side away from the other so the names don't cover the line.
    const up = coords[0][0] > end[0], named = (ll, text, above) => text && L.tooltip({ permanent: true, direction: above ? "top" : "bottom", offset: [0, above ? -12 : 12], className: "pin-label", interactive: false })
      .setLatLng(ll).setContent(esc(text)).addTo(state.layers.route);
    if (path.length > 1) { pin("start", coords[0]); named(coords[0], fromName, up); }
    pin("", end);
    named(end, toB.name, !up || path.length < 2);
    state.hereMarker = pin("here", coords[0]);
    const cum = [0];
    for (let k = 1; k < path.length; k++) cum.push(cum[k - 1] + meters(coords[k - 1], coords[k]));
    let from = 0;
    const stepPos = steps.map((s) => { const k = path.indexOf(String(s.node), from); if (k >= 0) from = k; return cum[Math.max(k, 0)]; });
    state.route = { steps, toB, total, path, coords, cum, cumTotal: cum[cum.length - 1], stepPos };
    state.step = 0;
    speech.last = -1; // a new route reads from its first step
    $("closedAhead").hidden = true;
    refreshLabels();
  }

  function showResult(steps, total) {
    $("planner").hidden = true;
    $("result").hidden = false;
    $("walk").hidden = true;
    const mins = tr("min", minutes(total)).split(" "); // "3 min": the number big, the unit small
    $("sumTime").classList.toggle("none", !steps.length);
    if (steps.length) $("sumTime").innerHTML = `${esc(mins[0])}<small> ${esc(mins.slice(1).join(" "))}</small>`;
    else $("sumTime").textContent = tr("noTunnelRoute");
    $("sumDist").textContent = steps.length ? fmtFeet(total) : "";
    $("startWalk").hidden = !steps.length;
    const unverified = steps.some((s) => s.verified === false);
    if (unverified) {
      $("routeNote").textContent = tr("unverified");
      $("routeNote").hidden = false;
    }
    const toB = state.route?.toB;
    const destLabel = state.to?.type === "place" ? state.to.label : null;
    const here = toB ? placesIn(toB.name).sort((a, b) => (b.name === destLabel) - (a.name === destLabel) || !!b.checked - !!a.checked) : [];
    const SHOW = 3; // keep the directions near the top; the rest of the building's shops fold away
    const rail = toB && steps.length && state.to?.type !== "stop" ? railNear(toB.name) : null;
    $("railNote").hidden = !rail || railWalk(rail.d) > 10;
    if (rail) $("railNote").innerHTML = `<span data-icon="tram">${ICON.tram}</span><span>${esc(tr("railNear", toB.name, rail.stop.name, railLines(rail.stop), railWalk(rail.d)))}</span>`;
    $("placesHere").innerHTML = state.survey && toB ? surveyBox(toB.name, true) : here.length ? `<div class="places"><h3>${esc(tr("inBuilding", toB.name))}</h3>${here.map((p, i) => {
      const st = placeStatus(p);
      const tags = `${p.spot ? ` <small class="muted">${esc(p.spot)}</small>` : ""} <small>· ${checkedSpan(p)}</small>`;
      return `<div class="place${p.name === destLabel ? " dest" : ""}"${i >= SHOW ? " hidden" : ""}><span>${esc(p.name)}${tags}</span><span class="${st.cls}">${esc(st.text)}</span></div>`;
    }).join("")}${here.length > SHOW ? `<button class="link more" data-more>${esc(tr("showAllPlaces", here.length))}</button>` : ""}</div>` : "";
    // A step shows its tunnel's name only where the tunnel changes, so the list isn't the same name over and over.
    $("steps").innerHTML = steps.map((s, i) => `<li data-i="${i}"${s.seg && steps[i - 1]?.seg === s.seg ? ' class="same-sign"' : ""}>
      <div>${chipFor(s) || stepIcon(s)}<p class="step-text">${esc(s.text)}</p><p class="step-meta">${esc(s.meta)}${s.verified === false ? ` · <span class="unverified">${esc(tr("notCheckedYet"))}</span>` : ""}</p></div></li>`).join("");
    $("sheet").classList.add("tall");
    renderDest();
    renderStrip(steps);
    renderOutside();
    renderTimes();
    renderModes();
    $("shareRoute").hidden = !steps.length;
    $("wayBack").hidden = !steps.length || !state.from || state.from.name === toB?.name;
    if (steps.length) { startLive(); saveTrip(); } // show "you are here" as soon as there's a route to follow
  }

  // The mark beside a step that has no sign chip: stairs down at the start (or "from here" on a re-route),
  // a square where you arrive, a plain arrow otherwise.
  function stepIcon(s) {
    if (s.kind === "arrive") return `<span class="step-ico end" aria-hidden="true"></span>`;
    return `<span class="step-ico" aria-hidden="true">${s.kind === "start" ? (state.route?.fromNode ? ICON.locate : ICON.stairs) : ICON.arrow}</span>`;
  }
  // Where you're going, and whether it's open: "Chick-fil-A · Pennzoil Place   ● open · closes 4 PM"
  function renderDest() {
    const el = $("destLine"), r = state.route, to = state.to;
    if (!r?.steps.length || !to) { el.hidden = true; return; }
    const p = to.type === "place" ? allPlaces().find((x) => x.name === to.label && x.building === to.name) : null;
    const st = p?.hours ? placeStatus(p) : null;
    el.innerHTML = `<span class="where"><b>${esc(to.label)}</b>${to.label !== r.toB.name ? `<span> · ${esc(r.toB.name)}</span>` : ""}</span>${st ? `<span class="st ${st.cls}">${esc(st.text)}</span>` : ""}`;
    el.hidden = false;
  }
  // The route at a glance: the tunnels whose signs you'll follow, in order, each in its sign color
  // (the way transit apps list which lines to ride), and how many turns.
  function renderStrip(steps) {
    const box = $("signStrip"), names = [];
    for (const s of steps) if (s.seg && s.kind !== "stairs" && s.kind !== "elevator" && names[names.length - 1]?.seg !== s.seg) names.push(s);
    if (!names.length) { box.hidden = true; return; }
    box.innerHTML = `<div class="cap"><small>${esc(tr("followLabel"))}</small><span>${esc(tr("turnsCount", turnsIn(steps)))}</span></div>` + names.map((s, k) => {
      const color = signColor(signOf(s.seg));
      return `<span class="hop"><span class="sg${color ? ` c-${color}` : ""}"><i></i>${esc(tunnelShort(s.sign || s.seg))}</span>${k < names.length - 1 ? `<span class="sep" aria-hidden="true">›</span>` : ""}</span>`;
    }).join("");
    box.hidden = false;
  }

  function focusStep(i) {
    const s = state.route.steps[i];
    state.step = i;
    state.hereMarker?.setLatLng(P(s.node));
    map.invalidateSize();
    map.setView(P(s.node), Math.max(map.getZoom(), 18), { animate: true });
    [...$("steps").children].forEach((li, j) => li.classList.toggle("active", j === i));
    saveTrip();
    checkAhead();
  }

  // The building a step is in, for survey mode. The first and last steps go by the route's own start and end:
  // a building's tunnel point can lie outside its outline, or even under the neighbor's.
  function stepBuilding(i) {
    const r = state.route;
    if (i === r.steps.length - 1) return r.toB.name;
    if (i === 0 && !r.fromNode) return state.from.name;
    return underOf(r.steps[i].node);
  }
  // What the big sign on a walking step shows: the arrow in the tunnel's sign color and the name to look for overhead.
  function signFor(s) {
    const r = state.route;
    if (s.kind === "start") return r.fromNode
      ? { cls: "plain", icon: ICON.locate, eyebrow: tr("signFromHere"), title: whereIs(s.node)?.name || tr("signTunnel") }
      : { cls: "plain", icon: ICON.stairs, eyebrow: tr("signGoDown"), title: tr("signTunnelLevel") };
    if (s.kind === "arrive") return { cls: "plain end", icon: "", eyebrow: tr("signArrive"), title: r.toB.name };
    const special = s.kind === "stairs" ? tr("stairs") : s.kind === "elevator" ? tr("elevator") : "";
    const sign = special ? null : signOf(s.seg), color = signColor(sign);
    // The first stretch has no turn yet: you're looking for the signs, so no arrow that could be read as "straight on".
    return { cls: `${color ? `c-${color}` : ""}${s.turn ? ` t-${s.turn}` : " look"}`, icon: s.turn ? ICON.arrow : ICON.signpost,
      eyebrow: special ? tr(`turn_${s.turn || "straight"}`) : color ? tr("signArrows", color) : tr("signFollow"), title: special || s.sign || s.seg || tr("signTunnel") };
  }
  // The small mark in the "Then" line.
  function miniFor(s) {
    if (s.kind === "arrive") return `<span class="mini plain end" aria-hidden="true"></span>`;
    if (s.seg == null) return `<span class="mini plain" aria-hidden="true">${ICON.stairs}</span>`;
    const color = s.kind === "stairs" || s.kind === "elevator" ? "" : signColor(signOf(s.seg));
    return `<span class="mini${color ? ` c-${color}` : ""}${s.turn ? ` t-${s.turn}` : ""}" aria-hidden="true">${s.turn ? ICON.arrow : ""}</span>`;
  }
  function renderWalk() {
    const steps = state.route.steps, i = state.step, s = steps[i], next = steps[i + 1];
    focusStep(i);
    const photo = photoFor(s), sign = signFor(s);
    const surveyBtns = state.survey ? `<div class="survey-row">
        <button class="btn ghost small" data-survey="photo">${ICON.camera}${esc(tr(photo ? "replacePhoto" : "addPhoto"))}</button>
        <button class="btn ghost small" data-survey="place">${esc(tr("placeHere"))}</button></div>
        <p class="step-meta">${esc(tr("photoKey", `${s.node}:${SHORT[dirIndex(s.brg)]}`))}</p>${surveyBox(stepBuilding(i))}` : "";
    $("walkCount").textContent = tr("stepOf", i + 1, steps.length);
    const left = Math.max(0, state.route.cumTotal - state.route.stepPos[i]);
    $("walkLeft").textContent = next && left >= 1 ? tr("leftToGo", minutes(left), fmtFeet(left)) : "";
    $("walkProg").innerHTML = steps.map((_, j) => `<i${j <= i ? ' class="d"' : ""}></i>`).join("");
    // Design review 12/18: the biggest thing here used to be an empty "No photo of this turn yet" box, on nearly
    // every step. Now it's the sign to match overhead; a photo shows only when there is one.
    $("walkCard").innerHTML = `<div class="card">
      <div class="sign ${sign.cls}"><div class="arrow" aria-hidden="true">${sign.icon}</div><div class="txt"><small>${esc(sign.eyebrow)}</small><b>${esc(sign.title)}</b></div></div>
      <div class="body"><p class="big${s.text.length > 34 ? " long" : ""}">${esc(s.text)}</p><p class="step-meta">${esc(s.meta)}${s.verified === false ? ` · <span class="unverified">${esc(tr("notCheckedYet"))}</span>` : ""}</p>
      ${photo ? `<div class="photo" role="img" aria-label="${esc(tr("photoAlt"))}" style="background-image:url('${photo}')"></div>` : ""}
      ${next ? `<div class="then"><small>${esc(tr("thenLabel"))}</small>${miniFor(next)}<span>${esc(next.text)}</span></div>` : ""}${surveyBtns}</div></div>`;
    $("prevStep").disabled = i === 0;
    $("nextStep").textContent = i === steps.length - 1 ? tr("done") : tr("imHere");
    if (i !== speech.last) speakStep(i);
  }

  // ---------------------------------------------------------------- spoken steps
  // W3C wayfinding guidance: give each instruction as text and audio, so you can keep your eyes on
  // the signs. Off until you turn it on; the choice is remembered.
  const speech = { on: localStorage.getItem("speak") === "1", last: -1, ok: "speechSynthesis" in window && "SpeechSynthesisUtterance" in window };
  const DIRS = { N: "North", S: "South", E: "East", W: "West" };
  const forSpeech = (text) => text
    .replace(/\b([NSEW])\. (?=[A-Z])/g, (_, d) => `${DIRS[d]} `) // "S. Louisiana" → "South Louisiana"
    .replace(/(\d) ft\b/g, "$1 feet");
  function speakStep(i) {
    speech.last = i;
    const s = state.route?.steps[i];
    if (!speech.on || !speech.ok || !s) return;
    const u = new SpeechSynthesisUtterance(forSpeech(`${s.text}${s.len ? tr("speakWalk", fmtFeet(s.len)) : ""}`));
    u.lang = LANG === "es" ? "es-US" : "en-US";
    speech.utt = u; // keep a reference: Safari can drop an utterance that gets garbage-collected
    const synth = window.speechSynthesis;
    // Cut off the previous step instead of queueing behind it. Chrome can drop a speak() made in
    // the same tick as cancel(), hence the short wait.
    if (synth.speaking || synth.pending) { synth.cancel(); setTimeout(() => synth.speak(u), 60); }
    else synth.speak(u);
  }
  function stopSpeech() { if (speech.ok) window.speechSynthesis.cancel(); }
  function renderSpeakToggle() {
    const b = $("speakToggle");
    b.hidden = !speech.ok;
    b.setAttribute("aria-pressed", String(speech.on));
    b.setAttribute("aria-label", tr("readAloud"));
    b.title = tr(speech.on ? "readAloudOn" : "readAloud");
  }

  // ---------------------------------------------------------------- live "you are here" (walk mode)
  // Field test 12/16: seated in the One Allen Center food court, the phone placed itself within
  // about ±15 m (probably Wi-Fi; GPS doesn't reach). We only trust a position that good. When it's
  // fuzzy, the signs, photos and "I'm here" taps lead, as before.
  const GOOD_ACC = 30; // meters, ~100 ft
  const NEAR_TUNNELS = 400; // meters, about a 5-minute walk. Farther out you're planning, not lost.
  const live = { watch: null, layer: null, off: 0, fix: null };

  function liveStatus(text, cls) {
    const el = $("liveStatus");
    el.textContent = text;
    el.className = `live ${cls}`;
    el.hidden = false;
  }
  // Closest point on the current route: how far along it (m) and how far off it (m).
  function onRoute(p) {
    const { path, cum } = state.route;
    const kx = Math.cos(rad(p[0])) * 111320, ky = 110540;
    let best = { off: Infinity, along: 0 };
    for (let i = 0; i < path.length - 1; i++) {
      const a = P(path[i]), b = P(path[i + 1]);
      const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      const off = Math.hypot(ax + t * dx, ay + t * dy);
      if (off < best.off) best = { off, along: cum[i] + t * (cum[i + 1] - cum[i]) };
    }
    return best;
  }
  function startLive() {
    if (!navigator.geolocation || live.watch !== null) return;
    state.layers.me?.remove(); // the one-time "Locate me" dot gives way to the live one
    live.off = 0;
    liveStatus(tr("liveFinding"), "fuzzy");
    live.watch = navigator.geolocation.watchPosition(onFix,
      () => liveStatus(tr("liveOff"), "fuzzy"),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  }
  function stopLive() {
    if (live.watch !== null) navigator.geolocation.clearWatch(live.watch);
    live.watch = null;
    live.layer?.remove();
    live.layer = null;
    $("liveStatus").hidden = true;
    $("reroute").hidden = true;
    stopSpeech();
  }
  function onFix(pos) {
    if (!state.route || ($("walk").hidden && $("result").hidden)) return;
    const p = [pos.coords.latitude, pos.coords.longitude], acc = pos.coords.accuracy, ft = tr("ft", Math.round(acc * 3.281));
    live.fix = { p, acc };
    if (!live.layer) live.layer = L.layerGroup().addTo(map);
    live.layer.clearLayers();
    L.circle(p, { radius: acc, color: "#6cc3ff", weight: 1, fillOpacity: 0.12, interactive: false }).addTo(live.layer);
    L.circleMarker(p, { radius: 7, color: "#fff", weight: 2, fillColor: "#2f8cff", fillOpacity: 1, interactive: false }).addTo(live.layer);
    if (acc > GOOD_ACC || state.route.path.length < 2) {
      live.off = 0;
      $("reroute").hidden = true;
      liveStatus(tr("liveFuzzy", ft), "fuzzy");
      return;
    }
    const r = onRoute(p);
    if (r.off > Math.max(35, acc + 10)) {
      if (nearestNode(p).d > NEAR_TUNNELS) {
        live.off = 0;
        $("reroute").hidden = true;
        liveStatus(tr("liveFar"), "fuzzy");
        return;
      }
      // two fixes in a row, so one bad reading doesn't cry wolf
      if (++live.off >= 2) { const st = streetPhrase(p); liveStatus(tr("liveOffRoute", ft, st), "warn"); $("reroute").hidden = false; }
      return;
    }
    live.off = 0;
    $("reroute").hidden = true;
    const st = streetPhrase(p);
    liveStatus(tr("liveOnRoute", ft, st), "good");
    // Move forward to the step you've reached; never backward on its own (your taps still win).
    const { steps, stepPos, cumTotal } = state.route;
    let reached = state.step;
    for (let i = state.step + 1; i < steps.length; i++) {
      if (stepPos[i] <= r.along + 10 && (i > 1 || r.along > 5)) reached = i;
    }
    if (r.along >= cumTotal - 15) reached = steps.length - 1;
    if (reached !== state.step) {
      state.step = reached;
      if (!$("walk").hidden) renderWalk();
      else { focusStep(reached); $("steps").children[reached]?.scrollIntoView({ block: "nearest", behavior: "smooth" }); speakStep(reached); }
      toast(tr("stepToast", reached + 1, steps[reached].text), 2500);
    }
    map.panTo(p, { animate: true }); // keep the dot in view while it's trustworthy
  }
  // A route that starts from a tunnel point instead of a building (re-route, or resuming one).
  function routeFromNode(node, toB, from = {}) {
    const res = shortestPath([node], toB.nodes);
    if (!res) return false;
    $("closedNote").hidden = true;
    const steps = directions(res.path, { name: whereIs(node)?.name || "", here: true, ...from }, toB, state.to);
    setRoute(res.path, steps, toB, steps.reduce((s, x) => s + (x.len || 0), 0)); // no name at the start: it's a point in a tunnel
    state.route.fromNode = node;
    state.route.fromText = from.text ? { text: from.text, meta: from.meta } : null; // so a reload says the same
    showResult(steps, state.route.total);
    return true;
  }
  // The tunnel point closest to p, and how far away it is (m). "open" leaves out points in the middle of a
  // closed stretch, where no route can start.
  function nearestNode(p, open = false) {
    let node = null, d = Infinity;
    for (const [n, links] of state.adj) {
      if (open && links.every((l) => state.closed.has(`${n}|${l.to}`))) continue;
      const x = meters(p, P(n));
      if (x < d) { d = x; node = n; }
    }
    return { node, d };
  }
  function rerouteFrom(node, from) {
    const walking = !$("walk").hidden;
    if (!node || !routeFromNode(node, state.route.toB, from)) return false;
    state.step = 0;
    live.off = 0;
    $("reroute").hidden = true;
    if (walking) { $("result").hidden = true; $("walk").hidden = false; renderWalk(); } else focusStep(0);
    return true;
  }
  function rerouteFromHere() {
    if (!live.fix || !state.route) return;
    toast(tr(rerouteFrom(nearestNode(live.fix.p, true).node) ? "newRouteToast" : "noRouteHere"));
  }

  // ---------------------------------------------------------------- survey: photos + places captured on the walk
  async function shrinkPhoto(file, longest = 1280) {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, longest / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); // re-encoding drops the photo's location metadata
    return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("no photo"))), "image/jpeg", 0.8));
  }
  async function savePhoto(file) {
    const s = state.route.steps[state.step];
    const key = `${s.node}:${SHORT[dirIndex(s.brg)]}`;
    const blob = await shrinkPhoto(file);
    await db.put("photos", { id: key, node: s.node, facing: SHORT[dirIndex(s.brg)], blob, taken: new Date().toISOString() });
    state.surveyPhotos.set(key, URL.createObjectURL(blob));
    renderWalk();
    toast(tr("photoSaved"));
  }
  async function savePlace() {
    const s = state.route.steps[state.step];
    const building = stepBuilding(state.step) || state.route.toB.name;
    const p = {
      id: `survey-${Date.now()}`, name: $("placeName").value.trim(), category: $("placeCat").value,
      building, node: s.node, hours: null, hoursText: $("placeHours").value.trim() || null,
      checked: new Date().toISOString().slice(0, 10), source: "survey",
    };
    if (!p.name) return;
    await db.put("places", p);
    state.surveyPlaces.push(p);
    toast(tr("placeSaved", p.name, building));
  }
  // One tap per listing while you walk past: "Still here" or "Gone". Stale listings are what sank the old
  // Houston Tunnels app. Saved on this phone; a moderator's checks also go live for everyone (staff.js).
  const todayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: CFG.timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  function checkButtons(p) {
    const done = p.myCheck;
    return `<button class="btn ghost small" data-check="here" aria-pressed="${done === "here"}">${esc(tr("stillHere"))}</button>
      <button class="btn ghost small" data-check="gone" aria-pressed="${done === "gone"}">${esc(tr("goneBtn"))}</button>`;
  }
  const checkHead = (list) => esc(tr("checkHead", list.length, list.filter((p) => p.myCheck).length));
  function checkList(building, open = false) {
    const list = state.places.filter((p) => p.building === building);
    if (!list.length) return "";
    return `<details class="checks"${open ? " open" : ""} data-building="${esc(building)}"><summary>${checkHead(list)}</summary>${list.map((p) => `<div class="check" data-id="${esc(p.id)}">
      <span>${esc(p.name)}${p.spot ? ` <small class="muted">${esc(p.spot)}</small>` : ""}<br><small>${checkedSpan(p)}${p.gone ? ` · ${esc(tr("markedGone"))}` : ""}</small></span>
      <span class="row">${checkButtons(p)}</span></div>`).join("")}</details>`;
  }
  // Everything to check in one building: its tunnel-door hours (survey.js) and its listings.
  const surveyBox = (building, open = false) => (building ? `${window.TunnelSurvey?.doorRow(building) || ""}${checkList(building, open)}` : "");
  function renderCheckHere() {
    $("checkHere").innerHTML = state.survey && state.from ? surveyBox(state.from.name) : "";
    window.TunnelSurvey?.renderPlan();
  }
  async function markPlace(id, gone) {
    const checks = stored("placeChecks", {}), was = checks[id];
    const undo = state.places.find((x) => x.id === id)?.myCheck === (gone ? "gone" : "here"); // the same button again takes it back
    // n tells one tap from the next while a request is on its way. If the server may already have it
    // (tried), taking it back has to be sent too.
    const n = Math.max(Date.now(), (was?.n || 0) + 1);
    if (undo && !was?.tried) delete checks[id];
    else checks[id] = undo ? { undo: true, tried: true, n } : { gone, on: todayFmt.format(new Date()), n, ...(was?.tried ? { tried: true } : {}) };
    localStorage.setItem("placeChecks", JSON.stringify(checks));
    applyLive();
    const p = state.places.find((x) => x.id === id);
    showCheck(p);
    const sent = await window.TunnelStaff?.syncChecks();
    toast(tr(undo ? "checkUndone" : sent ? "checkLive" : "checkSaved", p.name), 1800);
  }
  // Update every copy of this row in place, so the list doesn't fold up or jump.
  function showCheck(p) {
    const id = p.id;
    for (const row of document.querySelectorAll(`.check[data-id="${CSS.escape(id)}"]`)) {
      row.querySelector(".row").innerHTML = checkButtons(p);
      row.querySelector("small:last-of-type").innerHTML = `${checkedSpan(p)}${p.gone ? ` · ${esc(tr("markedGone"))}` : ""}`;
      const box = row.closest("details");
      box.querySelector("summary").textContent = tr("checkHead", box.querySelectorAll(".check").length, box.querySelectorAll('[aria-pressed="true"]').length);
    }
    window.TunnelSurvey?.updatePlan();
  }
  function saveFile(name, data) {
    const a = document.createElement("a");
    // "$" is written as \u0024, which reads back the same: people's own words can't then end a $quoted$ block
    // if a backup is ever pasted into a query (the safe way is tools/restore_backup.py).
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data).replaceAll("$", "\\u0024")], { type: "application/json" }));
    a.download = name;
    a.click();
  }
  async function exportAll() {
    const [allPhotos, places, reports] = await Promise.all([db.all("photos"), db.all("places"), db.all("reports")]);
    const isDoor = (p) => !!window.TunnelSurvey?.isDoorPhoto(p), photos = allPhotos.filter((p) => !isDoor(p));
    const checks = Object.entries(stored("placeChecks", {})).filter(([, c]) => !c.undo).map(([id, c]) => ({ id, gone: !!c.gone, on: c.on }));
    const toDataURL = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
    const doors = (await window.TunnelSurvey?.exportDoors(allPhotos.filter(isDoor), toDataURL)) || [];
    const out = { exported: new Date().toISOString(), places, reports, checks, doors, photos: [] };
    for (const p of photos) out.photos.push({ id: p.id, node: p.node, facing: p.facing, taken: p.taken, dataURL: await toDataURL(p.blob) });
    saveFile(`tunnel-survey-${new Date().toISOString().slice(0, 10)}.json`, out);
    toast(tr("exported", places.length, photos.length, reports.length, checks.length, doors.length), 5000);
  }

  // ---------------------------------------------------------------- tunnel vs. outside
  // Field test 12/16: One Allen Center → 1000 Main was ~10 min in the tunnel but ~7–8 outside.
  // Street estimate = straight line × 1.25 for the street grid (no street routing yet).
  function renderOutside() {
    const el = $("outside"), r = state.route;
    el.className = "outside";
    if (!r || !state.from || state.from.name === r.toB.name || state.to?.type === "exit") { el.textContent = ""; return; }
    const outMin = minutes(meters(P(String(state.from.entry)), P(String(r.toB.entry))) * 1.25);
    if (!isOpen(CFG.hours)) {
      el.innerHTML = tr("outsideClosed", outMin);
      el.className = "outside warn";
      return;
    }
    const tunMin = r.steps.length ? minutes(r.total) : null;
    if (tunMin != null && tunMin - outMin >= 2) {
      el.innerHTML = tr("outsideFaster", outMin);
      el.className = "outside faster";
    } else {
      el.textContent = tr("outside", outMin);
    }
  }

  // ---------------------------------------------------------------- arrival and "back by" times
  // Rival-app scan 12/16: SkyMap shows arrival times. At lunch the real question is "when am I back?",
  // so show the round trip with a stop you can change (15–60 min), and warn if the tunnels close first.
  const STAYS = [15, 30, 45, 60];
  const timeFmt = new Intl.DateTimeFormat(LANG === "es" ? "es-US" : "en-US", { timeZone: CFG.timeZone, hour: "numeric", minute: "2-digit" });
  const clockIn = (min) => timeFmt.format(new Date(Date.now() + min * 60000));
  const stayMin = () => { const v = +localStorage.getItem("stay"); return STAYS.includes(v) ? v : 30; };
  function renderTimes() {
    const r = state.route, box = $("backBy");
    if (!r || !r.steps.length || r.total <= 0) { box.hidden = true; $("destHours").hidden = true; return; }
    const walk = minutes(r.total), stay = stayMin(), h = CFG.hours, n = nowParts();
    const shut = (extra) => isOpen(h) && n.min + extra > toMin(h.close);
    $("sumDist").textContent = `${fmtFeet(r.total)} · ${tr("arriveAt", clockIn(walk))}`;
    renderDestHours(walk);
    // A re-route starts from where you stood, not from your building, so a round trip doesn't apply.
    if (r.fromNode || !state.from || state.to?.type === "exit") { box.hidden = true; return; }
    const back = walk * 2 + stay;
    const chip = `<button class="chip stay" data-stay aria-label="${esc(tr("stayAria", stay))}">${esc(tr("min", stay))}</button>`;
    box.classList.toggle("urgent", shut(walk) || shut(back)); // a closing-time warning goes above the steps
    box.innerHTML = tr("backBy", esc(state.from.name), esc(clockIn(back)), chip) +
      (shut(walk) ? ` · <span class="warn-text">${esc(tr("closeBeforeArrive", fmtClock(h.close)))}</span>`
        : shut(back) ? ` · <span class="warn-text">${esc(tr("closeAt", fmtClock(h.close)))}</span>` : "");
    box.hidden = false;
  }

  // Will the place still be open when you get there? (posted hours)
  function renderDestHours(walk) {
    const el = $("destHours"), p = state.to?.type === "place" ? allPlaces().find((x) => x.name === state.to.label && x.building === state.to.name) : null;
    el.hidden = true;
    if (!p?.hours) return;
    const h = p.hours, n = nowParts(), arrive = n.min + walk, today = h.days.includes(n.day);
    let msg = "";
    if (!isOpen(h) && !(today && n.min < toMin(h.open) && arrive >= toMin(h.open))) msg = tr("destClosedNow", p.name, nextOpen(h));
    else if (today && arrive >= toMin(h.close)) msg = tr("destClosesBefore", p.name, fmtClock(h.close));
    else if (today && toMin(h.close) - arrive <= 20) msg = tr("destClosesAfter", p.name, fmtClock(h.close), toMin(h.close) - arrive);
    if (msg) { el.textContent = msg; el.hidden = false; }
  }

  // ---------------------------------------------------------------- share a route (link + QR)
  // Field test 12/16: two strangers asked for directions to Chick-fil-A. Now you can show them a QR code.
  function shareURL() {
    const u = new URL(location.pathname, location.origin);
    u.searchParams.set("from", state.from.name);
    if (state.to.type !== "building") { u.searchParams.set("to", state.to.label); u.searchParams.set("in", state.to.name); }
    else u.searchParams.set("to", state.to.name);
    return u.toString();
  }
  function openShare() {
    if (!state.route || !state.from || !state.to) return;
    state.shareUrl = shareURL();
    $("shareWhat").textContent = `${state.from.name} → ${state.to.label}`;
    if (window.qrcode) {
      const q = window.qrcode(0, "M");
      q.addData(state.shareUrl);
      q.make();
      $("qr").innerHTML = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true, alt: tr("qrAlt") });
    }
    $("shareNative").hidden = !navigator.share;
    $("shareDlg").showModal();
  }
  // Open a shared link: ?from=1000 Main&to=Chick-fil-A (Express)&in=One Allen Center
  function applyShareLink() {
    const q = new URLSearchParams(location.search);
    const from = q.get("from"), to = q.get("to"), inB = q.get("in");
    if (!from || !to) return false;
    history.replaceState(null, "", location.pathname);
    const fromB = state.tunnelBuildings.find((b) => b.name === from);
    const toB = state.tunnelBuildings.find((b) => b.name === (inB || to));
    const place = inB ? allPlaces().find((p) => p.name === to && p.building === inB) : null, stop = inB ? stopByLabel(to) : null;
    if (!fromB || !toB) { toast(tr("sharedMissing")); return true; }
    setFrom(fromB.name);
    setTo(stop ? stopItem(stop) : place ? { type: "place", name: toB.name, label: place.name } : { type: "building", name: toB.name, label: toB.name });
    plan();
    return true;
  }

  // ---------------------------------------------------------------- pick a trip back up after a reload
  // Rival-app scan 12/16: wayfinding apps lose people when a trip vanishes midway. iOS drops pages in
  // the background, and the "update ready" banner reloads the app, so keep the open route for a while.
  const TRIP_TTL = 3 * 3600e3;
  function saveTrip() {
    if (!state.route || !state.from || !state.to) return;
    localStorage.setItem("trip", JSON.stringify({ from: state.from.name, to: state.to, step: state.step,
      node: String(state.route.steps[state.step]?.node ?? ""), walk: !$("walk").hidden, fromNode: state.route.fromNode || null, fromText: state.route.fromText || null, at: Date.now() }));
  }
  function clearTrip() { localStorage.removeItem("trip"); }
  function restoreTrip() {
    let t = null;
    try { t = JSON.parse(localStorage.getItem("trip") || "null"); } catch {}
    if (!t || !(Date.now() - t.at < TRIP_TTL)) { clearTrip(); return false; }
    const fromB = state.tunnelBuildings.find((b) => b.name === t.from), toB = state.tunnelBuildings.find((b) => b.name === t.to?.name);
    if (!fromB || !toB) { clearTrip(); return false; }
    setFrom(fromB.name);
    setTo(t.to);
    if (t.fromNode && state.adj.has(String(t.fromNode))) {
      if (routeFromNode(String(t.fromNode), toB, t.fromText || {})) fitRoute();
    } else plan();
    // The route isn't the one you were walking anymore (a passage closed or reopened, or the map changed):
    // go on from the point you'd reached, not from the same step number of another route.
    if (t.step > 0 && state.adj.has(t.node) && String(state.route?.steps[t.step]?.node) !== t.node) {
      t.step = 0;
      if (routeFromNode(t.node, toB, { text: tr("goBackTo", whereIs(t.node)?.name || ""), meta: tr("goOnMeta") })) fitRoute();
      else t.walk = false;
    }
    if (!state.route) return false;
    state.step = Math.max(0, Math.min(t.step || 0, state.route.steps.length - 1));
    speech.last = state.step; // don't talk on reload; the next step you reach is read as usual
    if (t.walk) { $("result").hidden = true; $("walk").hidden = false; renderWalk(); }
    else focusStep(state.step);
    toast(tr("tripResumed"));
    return true;
  }

  // ---------------------------------------------------------------- browse by category, closest first
  // Routes get learned in a few weeks; "what's open and close" is why office workers come back.
  // Category chips under the search box (the Google Maps pattern) replace the single food button.
  const SHOW_NEARBY = 12;
  function renderCats() {
    document.querySelectorAll("#cats [data-cat]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.cat === state.nearCat)));
    $("openNow").setAttribute("aria-pressed", String(!!state.openNow));
  }
  function nearbyList(cat, all = false) {
    const box = $("nearby");
    if (!state.from) { openSearch("from"); state.wantCat = cat; toast(tr("pickFirst")); return; } // afterPick opens the list
    state.nearCat = cat;
    renderCats();
    const onMap = new Set(state.tunnelBuildings.map((b) => b.name));
    const inCat = allPlaces()
      .filter((p) => p.category === cat && onMap.has(p.building))
      .map((p) => ({ p, cost: walkCost(p.building), st: placeStatus(p) }))
      .filter((x) => x.cost != null);
    // Closest first, but places closed right now go to the bottom (dimmed). "Open now" keeps only
    // places whose posted hours say they're open (the Google Maps filter).
    const found = inCat.filter((x) => !state.openNow || x.st.open === true)
      .sort((a, b) => (a.st.open === false) - (b.st.open === false) || a.cost - b.cost || a.p.name.localeCompare(b.p.name));
    const items = all ? found : found.slice(0, SHOW_NEARBY);
    state.nearby = items;
    const hidden = inCat.length - found.length;
    const head = `<h3>${esc(tr("nearbyHead", tr(`plural_${cat}`), state.from.name, state.openNow, !isOpen(CFG.hours)))}</h3>` +
      (state.openNow && hidden ? `<p class="muted small">${esc(tr("hiddenCount", hidden))}</p>` : "");
    box.innerHTML = head + (items.length
      ? `<ul class="list">${items.map((x, i) => `<li data-i="${i}"${x.st.open === false ? ' class="is-closed"' : ""}><span>${esc(x.p.name)}<small>${esc(walkLabel(x.cost))}${esc(x.p.name === x.p.building ? tr("wholeBuilding") : x.p.building)}${x.p.spot ? " " + esc(x.p.spot) : ""} · ${checkedSpan(x.p)}</small></span><span class="status ${x.st.cls}">${esc(x.st.text)}</span></li>`).join("")}</ul>` +
        (found.length > items.length ? `<button class="link more" data-all>${esc(tr("showAll", found.length))}</button>` : "")
      : `<p class="muted small">${esc(state.openNow ? tr("nothingOpen") : tr("nothingListed"))}</p>`);
    box.hidden = false;
  }
  function closeNearby() { state.nearCat = null; renderCats(); $("nearby").hidden = true; }

  // ---------------------------------------------------------------- reports
  // The spot someone means when they report something: the current step, or the middle of the map.
  function lookingAt() {
    return state.route ? P(state.route.steps[state.step]?.node ?? state.route.path[0]) : [map.getCenter().lat, map.getCenter().lng];
  }
  async function sendReport() {
    const ctx = state.route ? `Route: ${state.from?.name} → ${state.route.toB.name}, step ${state.step + 1} (point ${state.route.steps[state.step]?.node})` : "No route open";
    // Which hallway? Only known when you're on a step, not when you're just looking at a plan.
    const walking = !$("walk").hidden, onStep = state.route?.path.length > 1 && (walking || state.step > 0);
    const blocked = onStep && $("reportType").value === BLOCKED ? legLinks(state.step) : [];
    const r = { id: `r-${Date.now()}`, type: $("reportType").value, text: $("reportText").value.trim(), context: ctx, at: new Date().toISOString() };
    await db.put("reports", r); // always keep a copy here: there may be no signal
    $("reportText").value = "";
    // You're standing at it: stop routing this phone through there, and offer the way around.
    if (blocked.length && walking) {
      const at = Date.now(), still = stored("myClosures", []).filter((c) => Date.parse(c.expires_at) > at);
      localStorage.setItem("myClosures", JSON.stringify([{ id: `mine-${at}`, mine: true, links: blocked, created_at: new Date(at), expires_at: new Date(at + MINE_HOURS * 3600e3) }, ...still]));
      applyLive();
    }
    // Signed in (and Supabase set up): share it with the moderators too.
    const [lat, lng] = lookingAt(), downtown = lat > 29.7 && lat < 29.8 && lng > -95.42 && lng < -95.32;
    const shared = await window.TunnelAccount?.share({ kind: r.type, details: r.text.slice(0, 2000), context: ctx.slice(0, 500), ...(downtown ? { lat, lng } : {}), ...(blocked.length ? { links: blocked } : {}) });
    if (shared) { toast(tr(shared === "sent" ? "reportSent" : "reportLimit"), 5000); return; }
    if (CFG.reportEmail) {
      location.href = `mailto:${CFG.reportEmail}?subject=${encodeURIComponent("Tunnel Guide: " + r.type)}&body=${encodeURIComponent(`${r.text}\n\n${r.context}`)}`;
    } else {
      toast(tr("reportThanks"));
    }
  }

  // ---------------------------------------------------------------- iPhone keyboard gap
  // iOS bug in Home Screen apps: after the keyboard closes, the page can stay too short (innerHeight and
  // 100dvh both shrink), leaving a blank strip along the bottom. Hiding and showing the full-height
  // element within one frame makes iOS measure again. Same trick as
  // dev.to/cederhook/fixing-the-ios-standalone-pwa-keyboard-bug-that-shrinks-your-viewport-for-good-63d
  function watchKeyboardGap() {
    if (!navigator.standalone) return; // only exists on iOS, and only true from the Home Screen
    const tallest = new Map(); // screen width -> full height, so turning or unfolding the phone isn't a "gap"
    const measure = () => tallest.set(innerWidth, Math.max(tallest.get(innerWidth) || 0, innerHeight));
    const heal = () => {
      const typing = document.activeElement?.matches("input:not([type=checkbox]), textarea, select");
      if (typing || (tallest.get(innerWidth) || 0) - innerHeight <= 4) return;
      const scrolled = [...document.body.querySelectorAll("*")].filter((e) => e.scrollTop || e.scrollLeft).map((e) => [e, e.scrollTop, e.scrollLeft]);
      document.body.style.display = "none";
      void document.body.offsetHeight; // lay out now, before anything is painted
      document.body.style.display = "";
      for (const [e, top, left] of scrolled) { e.scrollTop = top; e.scrollLeft = left; }
    };
    // Once as the keyboard goes, and again after its animation has surely finished.
    const soon = () => { setTimeout(heal, 150); setTimeout(heal, 700); };
    measure();
    addEventListener("resize", measure);
    document.addEventListener("focusout", soon);
    document.addEventListener("close", soon, true); // a dialog closing can take the keyboard with it
  }

  // "Locate me": which tunnel building is this phone in? (From the search screen and from the map's button.)
  function locate() {
    if (!navigator.geolocation) { toast(tr("noGeo")); return; }
    toast(tr("findingClosest"));
    const asked = state.from?.name || "";
    navigator.geolocation.getCurrentPosition((pos) => {
      // The answer can take ten seconds. If a route is up by then, or the start was picked by hand, leave things alone.
      if (state.route || (state.from?.name || "") !== asked) return;
      const me = [pos.coords.latitude, pos.coords.longitude], acc = Math.round(pos.coords.accuracy);
      // Show where the phone thinks it is and how sure it is (the blue circle), so we can see how
      // good location is underground (cell + Wi-Fi, little or no GPS).
      state.layers.me?.remove();
      state.layers.me = L.layerGroup([
        L.circle(me, { radius: acc, color: "#6cc3ff", weight: 1, fillOpacity: 0.12 }),
        L.circleMarker(me, { radius: 7, color: "#fff", weight: 2, fillColor: "#2f8cff", fillOpacity: 1 }),
      ]).addTo(map);
      map.setView(me, Math.max(map.getZoom(), 17));
      // Field test 12/16: sitting in 1000 Main, this picked McKinney Place, because it compared you to
      // each building's tunnel entrance point. Now it checks which building outline you're inside,
      // then the nearest outline, and offers the runner-up when the two are within the GPS margin.
      const cands = buildingsNear(me);
      const best = cands[0];
      if (!best || (!best.inside && best.d > 300)) { toast(tr("notDowntown", acc)); return; }
      setFrom(best.name);
      const bestD = best.inside ? 0 : best.d, alt = cands[1];
      // Indoors the phone's own margin is often too optimistic, so be generous: if the dot isn't
      // inside any building, or the next building is within ~2× the margin, offer it.
      const close = alt && (!best.inside || alt.d - bestD <= Math.max(acc * 2, 25));
      $("altFrom").innerHTML = close ? `${esc(tr("notRight"))} <button class="chip" data-alt="${esc(alt.name)}">${esc(alt.name)}</button>` : "";
      $("altFrom").hidden = !close;
      const ft = tr("ft", Math.round(acc * 3.281));
      if (state.searching !== "to") afterPick(); // not while they're typing a destination: picking it draws the route
      toast(best.inside ? tr("youreIn", best.name, ft) : tr("closestB", best.name, ft), 5000);
      console.info("location test", { acc, building: best.name, inside: best.inside, runnerUp: alt?.name });
    }, () => toast(tr("noLocation")), { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
  }

  // ---------------------------------------------------------------- wiring
  function wire() {
    watchKeyboardGap();
    // Which screen the sheet shows (plan, route or walk) decides the corner's back button and the map's Locate button.
    // The menu stays put: survey mode, language and sign-in are needed mid-route too.
    const syncView = () => {
      const v = !$("walk").hidden ? "walk" : !$("result").hidden ? "route" : "plan";
      document.body.dataset.view = v;
      $("clearRoute").hidden = v !== "route";
      $("exitWalk").hidden = v !== "walk";
      if ($("locateFab")) $("locateFab").hidden = v !== "plan";
    };
    new MutationObserver(syncView).observe($("sheet"), { attributes: true, attributeFilter: ["hidden"], subtree: true });
    state.syncView = syncView;
    syncView();
    // Keep the search screen as tall as what's visible, so the keyboard never covers the results.
    const vv = window.visualViewport;
    if (vv) { const fit = () => document.documentElement.style.setProperty("--vvh", `${Math.round(vv.height)}px`); vv.addEventListener("resize", fit); fit(); }
    if (history.state?.search) history.replaceState(null, ""); // a reload with search open: start clean
    addEventListener("popstate", () => { if (backing) backing = false; else closeSearch(true); });
    $("fromBtn").addEventListener("click", () => openSearch("from"));
    $("toBtn").addEventListener("click", () => openSearch("to"));
    $("searchBack").addEventListener("click", () => closeSearch());
    document.addEventListener("keydown", (e) => {
      if (!state.searching) return;
      if (e.key === "Escape") { closeSearch(); return; }
      if (!e.target.closest?.("#search input")) return;
      const rows = [...$({ from: "fromList", to: "suggest", sign: "signList" }[state.searching]).querySelectorAll('li[data-name], li[data-i]:not([aria-disabled="true"])')];
      const lit = rows.findIndex((li) => li.classList.contains("lit"));
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { // the arrow keys walk the results; the lit one is what Enter takes
        e.preventDefault();
        if (!rows.length) return;
        const to = e.key === "ArrowDown" ? Math.min(lit + 1, rows.length - 1) : Math.max(lit - 1, 0);
        rows[lit]?.classList.remove("lit");
        rows[to].classList.add("lit");
        rows[to].scrollIntoView({ block: "nearest" });
        e.target.setAttribute("aria-activedescendant", (rows[to].id ||= `row-${to}`));
      } else if (e.key === "Enter") {
        e.preventDefault();
        (rows[lit] || rows[0])?.click(); // with nothing lit, Enter takes the first result
      }
    });
    wireSigns();
    wireOut();
    $("fromQ").addEventListener("input", renderFromList);
    $("fromList").addEventListener("click", (e) => {
      const name = e.target.closest("li[data-name]")?.dataset.name;
      if (!name) return;
      setFrom(name);
      $("altFrom").hidden = true;
      afterPick();
    });
    $("swap").addEventListener("click", turnAround);
    $("wayBack").addEventListener("click", turnAround);
    $("altFrom").addEventListener("click", (e) => {
      const name = e.target.closest("[data-alt]")?.dataset.alt;
      if (!name) return;
      setFrom(name);
      $("altFrom").hidden = true;
      toast(tr("startingFrom", name));
      if (state.route && state.to) plan(); // Locate me had already drawn a route from the other building
    });
    $("to").addEventListener("input", () => { state.to = null; renderTrip(); renderSuggest(); });
    $("to").addEventListener("focus", () => { if (!state.to) renderSuggest(); });
    $("suggest").addEventListener("click", (e) => {
      const li = e.target.closest("li[data-i]");
      if (!li) return;
      const it = state.suggest[+li.dataset.i];
      if (!it.ok) { toast(tr("buildingNotOnMap")); return; }
      setTo(it);
      afterPick();
    });
    $("nearMe").addEventListener("click", locate);
    $("clearRoute").addEventListener("click", () => {
      stopLive();
      clearTrip();
      state.route = null; state.layers.route.clearLayers();
      state.layers.tunnels.eachLayer((l) => l.setStyle({ opacity: 0.95 }));
      setTo(null); // back to "Where to?"; the start stays
      $("altFrom").hidden = true;
      $("result").hidden = true; $("walk").hidden = true; $("planner").hidden = false;
      $("sheet").classList.remove("tall");
      $("closedAhead").hidden = true;
      refreshLabels();
      renderCheckHere();
    });
    $("steps").addEventListener("click", (e) => { const li = e.target.closest("li"); if (li) focusStep(+li.dataset.i); });
    $("startWalk").addEventListener("click", () => { $("result").hidden = true; $("walk").hidden = false; renderWalk(); startLive(); });
    $("exitWalk").addEventListener("click", () => { $("walk").hidden = true; $("result").hidden = false; focusStep(state.step); });
    $("langSel").value = LANG;
    $("langSel").addEventListener("change", (e) => {
      localStorage.setItem("lang", e.target.value);
      saveTrip(); // the trip comes back after the reload, in the new language
      location.reload();
    });
    renderSpeakToggle();
    $("speakToggle").addEventListener("click", () => {
      speech.on = !speech.on;
      localStorage.setItem("speak", speech.on ? "1" : "0");
      renderSpeakToggle();
      // Speaking right away, inside the tap, also unlocks speech on iPhone for the steps that follow.
      if (speech.on) speakStep(state.step);
      else stopSpeech();
    });
    $("rerouteBtn").addEventListener("click", rerouteFromHere);
    $("goAround").addEventListener("click", goAround);
    $("closureBar").addEventListener("click", () => { renderClosures(); $("closuresDlg").showModal(); });
    $("closuresList").addEventListener("click", async (e) => {
      const c = state.closures[+e.target.closest("[data-i]")?.dataset.i];
      if (!c) return;
      if (e.target.closest("[data-show]")) { $("closuresDlg").close(); map.invalidateSize(); map.setView(closureSpot(c), 18.5); }
      if (!e.target.closest("[data-reopen]")) return;
      if (c.mine) { localStorage.setItem("myClosures", JSON.stringify(stored("myClosures", []).filter((x) => x.id !== c.id))); applyLive(); }
      else if (await window.TunnelStaff?.reopen(c.id)) await loadLive();
      renderClosures();
    });
    document.addEventListener("click", (e) => {
      // Cancel isn't a submit button, so Enter (or "Go" on a phone) can't land on it.
      e.target.closest("[data-cancel]")?.closest("dialog").close();
      const btn = e.target.closest("[data-check]"), id = btn?.closest("[data-id]")?.dataset.id;
      if (id) markPlace(id, btn.dataset.check === "gone");
    });
    $("updateBtn").addEventListener("click", () => { saveTrip(); location.reload(); });
    $("shareRoute").addEventListener("click", openShare);
    $("routeModes").addEventListener("click", (e) => {
      const mode = e.target.closest("[data-mode]")?.dataset.mode;
      if (!mode || mode === routeMode()) return;
      localStorage.setItem("routeMode", mode);
      plan();
      toast(mode === "simplest" ? tr("toastSimplest") : tr("toastFastest"));
    });
    $("backBy").addEventListener("click", (e) => {
      if (!e.target.closest("[data-stay]")) return;
      localStorage.setItem("stay", String(STAYS[(STAYS.indexOf(stayMin()) + 1) % STAYS.length]));
      renderTimes();
      $("backBy").querySelector("[data-stay]")?.focus();
    });
    $("shareNative").addEventListener("click", () => {
      navigator.share?.({ title: tr("shareTitleText"), text: tr("shareText", $("shareWhat").textContent), url: state.shareUrl }).catch(() => {});
    });
    $("copyLink").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(state.shareUrl); toast(tr("linkCopied")); }
      catch { prompt(tr("copyPrompt"), state.shareUrl); }
    });
    $("cats").addEventListener("click", (e) => {
      if (e.target.closest("#openNow")) {
        state.openNow = !state.openNow;
        renderCats();
        if (state.nearCat && !$("nearby").hidden) nearbyList(state.nearCat);
        else if (state.openNow) nearbyList("Food"); // the usual reason to ask
        return;
      }
      const cat = e.target.closest("[data-cat]")?.dataset.cat;
      if (!cat) return;
      if (cat === state.nearCat && !$("nearby").hidden) closeNearby(); // tap the active chip again to close
      else nearbyList(cat);
    });
    $("placesHere").addEventListener("click", (e) => {
      if (!e.target.closest("[data-more]")) return;
      $("placesHere").querySelectorAll(".place[hidden]").forEach((el) => (el.hidden = false));
      e.target.remove();
    });
    $("nearby").addEventListener("click", (e) => {
      if (e.target.closest("[data-all]")) { nearbyList(state.nearCat, true); return; }
      const li = e.target.closest("li");
      if (!li) return;
      const x = state.nearby[+li.dataset.i];
      setTo({ type: x.p.name === x.p.building ? "building" : "place", name: x.p.building, label: x.p.name });
      closeNearby();
      plan();
    });
    // Save battery: stop tracking while the app is in the background, resume when it's back.
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { if (live.watch !== null) { stopLive(); live.resume = true; } }
      else {
        if (live.resume && state.route) { live.resume = false; startLive(); }
        state.swReg?.update().catch(() => {}); // look for a new version whenever the app comes back
        loadLive();
        window.TunnelStaff?.syncChecks();
      }
    });
    $("prevStep").addEventListener("click", () => { if (state.step > 0) { state.step--; renderWalk(); } });
    $("nextStep").addEventListener("click", () => {
      if (state.step < state.route.steps.length - 1) { state.step++; renderWalk(); }
      else { stopLive(); clearTrip(); toast(tr("madeIt", state.route.toB.name)); $("walk").hidden = true; $("result").hidden = false; }
    });
    $("walkCard").addEventListener("click", (e) => {
      const act = e.target.closest("[data-survey]")?.dataset.survey;
      if (act === "photo") $("photoInput").click();
      if (act === "place") {
        $("placeWhere").textContent = tr("savedAtStep", state.step + 1, stepBuilding(state.step) || state.route.toB.name);
        $("addPlace").showModal();
      }
    });
    $("photoInput").addEventListener("change", (e) => { const f = e.target.files?.[0]; if (f) savePhoto(f); e.target.value = ""; });
    $("placeForm").addEventListener("submit", (e) => { if (e.submitter?.value === "save") savePlace(); });
    $("grip").addEventListener("click", () => $("sheet").classList.toggle("tall"));
    $("menuBtn").addEventListener("click", () => { $("menu").showModal(); window.TunnelAccount?.refresh(); });
    $("reportBtn").addEventListener("click", () => {
      // ROADMAP 11: map mistakes get fixed upstream in OpenStreetMap. Open a note right where the
      // person is looking.
      const at = lookingAt();
      $("osmNote").href = `https://www.openstreetmap.org/note/new#map=19/${at[0].toFixed(5)}/${at[1].toFixed(5)}`;
      $("report").showModal();
    });
    $("reportForm").addEventListener("submit", (e) => { if (e.submitter?.value === "send") sendReport(); });
    $("surveyMode").checked = state.survey = localStorage.getItem("survey") === "1";
    $("surveyMode").addEventListener("change", (e) => {
      state.survey = e.target.checked;
      localStorage.setItem("survey", state.survey ? "1" : "0");
      if (!$("walk").hidden) renderWalk();
      else if (!$("result").hidden && state.route) showResult(state.route.steps, state.route.total);
      renderCheckHere();
    });
    $("exportData").addEventListener("click", exportAll);
    let installEvt;
    window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; });
    $("installHelp").addEventListener("click", () => {
      if (installEvt) { installEvt.prompt(); return; }
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
      toast(ios ? tr("installIos") : tr("installOther"), 6000);
    });
  }

  // ---------------------------------------------------------------- usage stats (live site only)
  // ROADMAP 5: Cloudflare Web Analytics counts visits without cookies or personal data. It's how the
  // 3-month "is anyone using it?" checkpoint gets measured. Turn it on with analyticsToken in config.js.
  function startAnalytics() {
    const token = CFG.analyticsToken;
    if (!token || !/^[\w-]{8,64}$/.test(token) || location.hostname !== CFG.analyticsHost) return;
    const s = document.createElement("script");
    s.type = "module"; // as in Cloudflare's own snippet; also keeps it from blocking the page
    s.src = "https://static.cloudflareinsights.com/beacon.min.js";
    s.dataset.cfBeacon = JSON.stringify({ token });
    document.head.appendChild(s);
    $("statsNote").hidden = false;
  }

  // ---------------------------------------------------------------- start
  async function main() {
    applyStaticText();
    applyIcons();
    startAnalytics();
    // What account.js and staff.js need from here.
    const app = { state, P, underOf, closureName, fmtFeet, fmtClock, fmtDate, hoursText, loadLive, stored, saveFile, places: () => state.places,
      db, shrinkPhoto, checkList, renderCheckHere, setFrom, setTo, plan, pickFrom: () => openSearch("from"), icon: ICON, today: () => todayFmt.format(new Date()) };
    window.TunnelStaff?.setup({ tr, toast, esc, $, app });
    window.TunnelSurvey?.setup({ tr, toast, esc, $, app });
    window.TunnelAccount?.setup({ cfg: CFG, tr, toast, esc, $ });
    renderHours();
    setInterval(() => {
      renderHours();
      if (state.route && !$("result").hidden) { renderTimes(); renderDest(); }
      if (!document.hidden && Date.now() - liveAt > LIVE_EVERY) loadLive();
      else applyLive(); // closures run out on their own
    }, 60000);
    wire();
    try {
      const [d, places, photos, signs] = await Promise.all([
        loadJSON("data/houston.json"), loadJSON("data/places.json"), loadJSON("data/photos.json"),
        loadJSON("data/signs.json").catch(() => ({})),
      ]);
      state.data = d;
      state.places = state.basePlaces = places.places || [];
      state.rail = d.rail || [];
      state.photos = photos.photos || {};
      state.signs = signs || {};
      // Use the names on the signs, not OpenStreetMap's (e.g. "McKinney Garage" is signed "McKinney Place").
      const rename = state.signs.buildingNames || {};
      for (const b of d.buildings) if (b.name && rename[b.name]) b.name = rename[b.name];
      for (const b of d.tunnelBuildings) if (rename[b.name]) b.name = rename[b.name];
      // Outlines of the tunnel buildings, by name (a tower can have several outlines in OSM).
      state.tunnelShapes = new Map();
      const tbNames = new Set(d.tunnelBuildings.map((b) => b.name));
      for (const b of d.buildings) {
        if (!b.tunnel || !b.name || !tbNames.has(b.name)) continue;
        if (!state.tunnelShapes.has(b.name)) state.tunnelShapes.set(b.name, []);
        state.tunnelShapes.get(b.name).push(b.poly);
      }
      state.landmarks = (state.signs.landmarks || [])
        .map((l) => ({ name: l.name, nodes: l.nodes?.map(String), poly: d.buildings.find((b) => b.id === l.id)?.poly }))
        .filter((l) => l.poly || l.nodes);
      ({ adj: state.adj, edgeIndex: state.edgeIndex } = buildGraph(d));
      for (const b of d.buildings) if (b.name) state.buildingName.set(b.id, b.name);
      prepStreets(d);
      state.tunnelBuildings = d.tunnelBuildings.map((b) => ({ ...b, nodes: b.nodes.map(String).filter((n) => state.adj.has(n)) })).filter((b) => b.nodes.length);
      $("buildInfo").textContent = tr("buildInfo", d.built, state.tunnelBuildings.length, state.places.length);
      drawMap(d);
      applyLive(); // the last copy first, so a closure still counts with no signal
      fillFrom();
      renderCheckHere();
      state.shared = applyShareLink();
    } catch (err) {
      console.error(err);
      toast(tr("loadFail"), 8000);
    }
    try {
      const [photos, places] = await Promise.all([db.all("photos"), db.all("places")]);
      for (const p of photos) if (p.node) state.surveyPhotos.set(p.id, URL.createObjectURL(p.blob)); // not the door signs
      state.surveyPlaces = places;
    } catch (err) {
      console.warn("Survey storage unavailable", err);
    }
    if (!state.shared && state.adj) restoreTrip();
    if (state.adj) loadLive();
    window.TunnelStaff?.syncChecks(); // checks made with no signal
    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      // Rival-app scan 12/16: say when a new version arrives instead of swapping silently (which needed
      // a close-and-reopen). The new worker takes over at once; one tap reloads and the trip comes back.
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController) $("updateBar").hidden = false; });
      navigator.serviceWorker.register("sw.js").then((reg) => { state.swReg = reg; }).catch((e) => console.warn("SW", e));
    }
  }

  // expose a tiny hook for automated checks
  window.__tunnel = { state, exits: exitsFrom, plan, setFrom, setTo, live, loadLive, applyLive, get map() { return map; }, signs: { seen: signs.seen, distances: signDistances, advice: signAdvice } };
  main();
})();
