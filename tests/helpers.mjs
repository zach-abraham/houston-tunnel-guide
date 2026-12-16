// Shared pieces for the browser tests.

// Runs before the app on every page load:
// - fake geolocation: window.__geo.push(lat, lng, accuracyMeters) feeds every watcher;
//   getCurrentPosition answers with window.__fix
// - fake speech: what would be spoken is collected in window.__spoken
// - a clock you can shift: sessionStorage.__shift (ms) before loading moves Date forward/back
export const STUBS = `(() => {
  const shift = +sessionStorage.getItem("__shift") || 0;
  if (shift) {
    const RD = Date;
    class D extends RD { constructor(...a) { a.length ? super(...a) : super(RD.now() + shift); } static now() { return RD.now() + shift; } }
    window.Date = D;
  }
  const watchers = new Map(); let n = 0;
  window.__fix = { lat: 29.7585, lng: -95.3655, acc: 12 };
  window.__geo = { push(lat, lng, acc = 10) { const pos = { coords: { latitude: lat, longitude: lng, accuracy: acc }, timestamp: Date.now() }; for (const cb of watchers.values()) cb(pos); } };
  const geo = {
    watchPosition(ok) { watchers.set(++n, ok); return n; }, clearWatch(i) { watchers.delete(i); },
    getCurrentPosition(ok) { const f = window.__fix; ok({ coords: { latitude: f.lat, longitude: f.lng, accuracy: f.acc } }); },
  };
  Object.defineProperty(navigator, "geolocation", { get: () => geo, configurable: true });
  window.__spoken = []; window.__cancels = 0;
  const synth = { speaking: false, pending: false, speak(u) { window.__spoken.push(u.text); window.__lang = u.lang; }, cancel() { window.__cancels++; }, getVoices: () => [] };
  Object.defineProperty(window, "speechSynthesis", { get: () => synth, configurable: true });
})();`;

// The walk-1 route: 1000 Main to the Chick-fil-A in One Allen Center. Returns step text/meta/chip info.
export const planCFA = (t) => t.eval(`(() => {
  const T = window.__tunnel, s = T.state;
  const cfa = s.places.find((p) => /Chick-fil-A/.test(p.name) && p.building === "One Allen Center");
  T.setFrom("1000 Main");
  T.setTo({ type: "place", name: cfa.building, label: cfa.name });
  T.plan();
  return { cfa: cfa.name, steps: s.route.steps.map((x) => ({ text: x.text, meta: x.meta, seg: x.seg, turn: x.turn })),
    chips: [...document.querySelectorAll("#steps li")].map((li) => { const c = li.querySelector(".sign-chip"); return c ? c.className + " | " + (c.querySelector(".label")?.textContent || "") : "(none)"; }) };
})()`);

// A point on the current route at the start of step i (a little past it).
export const pointAtStep = (t, i) => t.eval(`(() => { const R = window.__tunnel.state.route; const k = R.cum.findIndex((c) => c >= R.stepPos[${i}] + 2); return R.coords[Math.max(k, 0)]; })()`);

// A tunnel point 90–250 m off the current route (for re-route tests).
export const pointOffRoute = (t) => t.eval(`(() => {
  const s = window.__tunnel.state, R = s.route;
  const m = (a, b) => Math.hypot((a[0] - b[0]) * 110540, (a[1] - b[1]) * 111320 * Math.cos(a[0] * Math.PI / 180));
  for (const n of s.adj.keys()) { const q = s.data.nodes[n]; const d = Math.min(...R.coords.map((c) => m(q, c))); if (d > 90 && d < 250) return q; }
})()`);

// Minutes since midnight from "3:12 PM".
export const clockMin = (s) => { const m = s.match(/(\d{1,2}):(\d{2}) (AM|PM)/); return ((+m[1] % 12) + (m[3] === "PM" ? 12 : 0)) * 60 + +m[2]; };

// Set the fake clock to a weekday (0 = Sun) and Central time ("HH:MM"), then reload.
export async function clockTo(t, weekday, hhmm) {
  const [H, M] = hhmm.split(":").map(Number);
  await t.goto(); // a page must be open before touching sessionStorage
  await t.eval(`sessionStorage.removeItem("__shift")`);
  await t.goto();
  const shift = await t.eval(`(() => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday), now = +p.hour * 60 + +p.minute;
    return (((${weekday} - day + 7) % 7) * 1440 + (${H * 60 + M} - now)) * 60000;
  })()`);
  await t.eval(`sessionStorage.setItem("__shift", "${shift}")`);
  await t.goto();
}
