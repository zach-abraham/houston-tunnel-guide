// Sign-in by emailed code, shared reports, and the moderator queue, against a small fake Supabase.
// This checks the app's half. The database rules themselves are checked by supabase/tests.sql.
import { createServer } from "node:http";
import { STUBS, planCFA } from "./helpers.mjs";

function fakeSupabase() {
  const people = { "member@example.test": { id: "u1", role: "user" }, "mod@example.test": { id: "m1", role: "moderator" } };
  const db = { calls: [], down: false, refuse: false, n: 0, live: new Map(), reports: [
    { id: 7, author: "u1", kind: "Wrong hours", details: "Closes at 2, not 3 <img src=x onerror=window.__xss=1>", context: "No route open", lat: 29.7575, lng: -95.3655, status: "new", created_at: "2026-12-16T18:00:00Z", who: { display_name: "Sam" } },
    { id: 8, author: "m1", kind: "Other", details: "", context: "No route open", lat: null, lng: null, status: "new", created_at: "2026-12-16T19:00:00Z", who: null }] };
  const session = (email) => { const t = `tok${++db.n}`; db.live.set(t, email); return { access_token: t, refresh_token: `ref:${email}`, expires_in: 3600, user: { id: people[email].id, email } }; };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const send = (code, body) => { res.writeHead(code, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*, authorization", "Access-Control-Allow-Methods": "*", "Content-Type": "application/json" }); res.end(body === undefined ? "" : JSON.stringify(body)); };
      if (req.method === "OPTIONS") return send(204);
      if (db.down) return send(503, {});
      const u = new URL(req.url, "http://x"), body = raw ? JSON.parse(raw) : null, email = db.live.get((req.headers.authorization || "").replace("Bearer ", ""));
      db.calls.push({ method: req.method, path: u.pathname, query: u.search, body, email, apikey: req.headers.apikey });
      if (u.pathname === "/auth/v1/otp") return send(200, {});
      if (u.pathname === "/auth/v1/verify") return body.token === "123456" && people[body.email] ? send(200, session(body.email)) : send(403, { msg: "Token has expired or is invalid" });
      if (u.pathname === "/auth/v1/token") return send(200, session(body.refresh_token.slice(4)));
      if (u.pathname === "/auth/v1/logout") return send(204);
      if (!email) return send(401, {});
      const role = people[email].role;
      if (u.pathname === "/rest/v1/profiles") return send(200, [{ role }]);
      if (u.pathname === "/rest/v1/rpc/delete_my_account") return send(204);
      if (u.pathname === "/rest/v1/reports" && req.method === "POST") return db.limit ? send(429, {}) : send(201);
      if (u.pathname === "/rest/v1/reports" && req.method === "GET") return send(200, role === "moderator" ? db.reports.filter((r) => r.status === "new") : []);
      if (u.pathname === "/rest/v1/reports" && req.method === "PATCH") {
        const r = !db.refuse && role === "moderator" && db.reports.find((x) => `?id=eq.${x.id}&select=id` === u.search);
        if (!r) return send(200, []);
        Object.assign(r, body);
        return send(200, [{ id: r.id }]);
      }
      send(404, {});
    });
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ db, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

export default async function (t) {
  const fake = await fakeSupabase(), { db } = fake;
  const last = (path, method) => db.calls.filter((c) => c.path === path && (!method || c.method === method)).at(-1);
  const toast = () => t.text("#toast");
  const toastOnTop = () => t.eval(`(() => { const e = document.getElementById("toast"), r = e.getBoundingClientRect(); return !e.hidden && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === e; })()`);
  const type = (sel, v) => t.eval(`document.querySelector(${JSON.stringify(sel)}).value = ${JSON.stringify(v)}`);
  const report = async (text) => { await t.eval(`document.getElementById("report").showModal()`); await type("#reportType", "Wrong hours"); await type("#reportText", text); await t.click("#sendReport"); await t.sleep(400); };
  const signIn = async (email, code = "123456") => {
    await type("#acctEmail", email); await t.click("#acctSend"); await t.sleep(300);
    await type("#acctCode", code); await t.click("#acctVerify"); await t.sleep(500);
  };
  try {
    await t.preload(STUBS);
    await t.size(375, 812, true);
    // what ships: the address is allowed by the CSP, and the key is the public kind
    const cfg = t.read("config.js"), live = cfg.match(/supabaseUrl: "([^"]*)"/)[1], key = cfg.match(/supabaseAnonKey: "([^"]*)"/)[1];
    t.ok(!live || t.read("_headers").match(/connect-src ([^;]*)/)[1].split(" ").includes(live), "the CSP allows the configured Supabase project");
    t.ok(!key || key.startsWith("sb_publishable_"), "the key in config.js is the publishable one, never a secret");
    const config = (url, k) => t.override("/config.js", cfg.replace(/supabaseUrl: "[^"]*"/, `supabaseUrl: "${url}"`).replace(/supabaseAnonKey: "[^"]*"/, `supabaseAnonKey: "${k}"`));
    config("", "");
    await t.goto();
    t.ok(await t.eval(`document.getElementById("account").hidden`), "not set up: no sign-in section");
    await report("local only");
    t.ok(/saved on this phone/.test(await toast()) && db.calls.length === 0, "not set up: reports stay on the phone");

    config(fake.url, "public-key");
    await t.goto();
    await t.click("#menuBtn");
    t.ok(await t.visible("#acctEmail"), "set up: the menu offers sign-in");
    t.ok(/We store your email address and the reports you send/.test(await t.text("#account")), "and says what it stores before you sign in");
    await t.shot("mobile-signin");
    await report("signed out");
    t.ok(/saved on this phone/.test(await toast()) && !last("/rest/v1/reports"), "signed out: reports still stay on the phone");

    await type("#acctEmail", "nope"); await t.click("#acctSend");
    t.ok(/valid email/.test(await toast()) && !last("/auth/v1/otp"), "a bad email isn't sent");
    await signIn("member@example.test", "000000");
    t.ok(/didn't work/.test(await toast()) && (await t.visible("#acctCode")), "a wrong code says so and lets you retry");
    t.ok(await toastOnTop(), "messages show on top of the open menu, not behind it");
    await type("#acctCode", "123 456"); await t.click("#acctVerify"); await t.sleep(500);
    t.ok(/Signed in as member@example\.test · Member/.test(await t.text("#account")), "the right code signs in (spaces are fine)");
    t.ok(!(await t.visible("#acctReview")), "a member has no review button");
    await t.eval(`document.getElementById("menu").close()`);

    await planCFA(t);
    await t.click("#startWalk"); await t.click("#nextStep");
    await report("Closed on Fridays");
    const sent = last("/rest/v1/reports", "POST");
    t.ok(/moderator will take a look/.test(await toast()) && sent.email === "member@example.test" && sent.apikey === "public-key", "signed in: the report is shared under your account");
    t.ok(sent.body.kind === "Wrong hours" && sent.body.details === "Closed on Fridays" && /^Route: 1000 Main/.test(sent.body.context) && Math.abs(sent.body.lat - 29.7575) < 0.01, "with the type, text, route and spot");
    t.ok(!("author" in sent.body) && !("status" in sent.body), "author and status are left to the database");
    db.down = true;
    await report("no signal");
    t.ok(/saved on this phone/.test(await toast()), "server down: falls back to the phone");
    db.down = false;
    db.limit = true;
    await report("number 21");
    t.ok(/today's limit/.test(await toast()), "over the daily limit: says so, and keeps it on the phone");
    db.limit = false;
    await t.click("#exitWalk"); await t.click("#clearRoute");

    // an expired token refreshes by itself, once, and you stay signed in
    await t.eval(`(() => { const s = JSON.parse(localStorage.getItem("account")); s.expires = 0; localStorage.setItem("account", JSON.stringify(s)); })()`);
    await t.goto(); await t.sleep(400);
    t.ok(db.calls.filter((c) => c.path === "/auth/v1/token").length === 1 && /Member/.test(await t.text("#account")), "an expired session refreshes once on reload");
    await t.click("#acctOut"); await t.sleep(200);
    t.ok(last("/auth/v1/logout") && (await t.eval(`!localStorage.getItem("account") && !!document.getElementById("acctEmail")`)), "sign out clears the phone and tells the server");

    // deleting your account: asks first, then signs out
    await t.click("#menuBtn");
    await signIn("member@example.test");
    await t.shot("mobile-signed-in");
    await t.eval(`window.confirm = (m) => { window.__asked = m; return false; }`);
    await t.click("#acctDelete"); await t.sleep(200);
    t.ok(/can't be undone/.test(await t.eval(`window.__asked`)) && !last("/rest/v1/rpc/delete_my_account"), "Delete my account asks first, and Cancel keeps it");
    await t.eval(`window.confirm = () => true`);
    await t.click("#acctDelete"); await t.sleep(400);
    t.ok(last("/rest/v1/rpc/delete_my_account").email === "member@example.test" && /are deleted/.test(await toast()) && (await t.eval(`!localStorage.getItem("account") && !!document.getElementById("acctEmail")`)), "confirming deletes the account and signs out");

    // moderator
    await signIn("mod@example.test");
    t.ok(/Moderator/.test(await t.text("#account")) && (await t.text("#acctReview")) === "Review reports (2)", "a moderator sees the queue size");
    await t.click("#acctReview"); await t.sleep(400);
    t.ok((await t.eval(`document.querySelectorAll("#reviewList .rev").length`)) === 2 && /Sam/.test(await t.text("#reviewList")), "the queue lists both reports");
    t.ok(/[?&,=]author,/.test(decodeURIComponent(last("/rest/v1/reports", "GET").query)) && /· you$/m.test(await t.text('.rev[data-id="8"]')) && !/· you$/m.test(await t.text('.rev[data-id="7"]')), "your own report says it's from you");
    t.ok(await t.eval(`!window.__xss && !document.querySelector("#reviewList img")`), "markup inside a report is shown as text, never run");
    await t.shot("mobile-queue");
    await t.click('.rev[data-id="7"] [data-status="fixed"]'); await t.sleep(400);
    const patch = last("/rest/v1/reports", "PATCH");
    t.ok(patch.query === "?id=eq.7&select=id" && JSON.stringify(patch.body) === '{"status":"fixed"}', "Fixed sends only the new status");
    t.ok((await t.eval(`document.querySelectorAll("#reviewList .rev").length`)) === 1 && (await t.text("#acctReview")) === "Review reports (1)", "and it leaves the queue");
    db.refuse = true;
    await t.click('.rev[data-id="8"] [data-status="rejected"]'); await t.sleep(400);
    t.ok((await toastOnTop()) && /can't review/.test(await toast()) && (await t.eval(`document.querySelectorAll("#reviewList .rev").length`)) === 1, "if the database refuses, it says so and keeps the report");
    db.refuse = false;

    // the count in the menu keeps up without restarting the app
    const closeAll = () => t.eval(`document.querySelectorAll("dialog[open]").forEach((d) => d.close())`);
    await closeAll();
    db.reports.push({ ...db.reports[1], id: 9, status: "new" });
    await t.click("#menuBtn"); await t.sleep(400);
    t.ok((await t.text("#acctReview")) === "Review reports (2)", "opening the menu counts a report that just came in");
    await closeAll();
    db.down = true;
    await t.goto();
    await t.click("#menuBtn"); await t.sleep(400);
    t.ok(/Signed in as mod@/.test(await t.text("#account")) && !(await t.visible("#acctReview")), "started with no signal: still signed in, no review button yet");
    await closeAll();
    db.down = false;
    await t.click("#menuBtn"); await t.sleep(400);
    t.ok((await t.text("#acctReview")) === "Review reports (2)", "signal back: opening the menu brings the review button");
    await t.click("#acctOut"); await closeAll(); await t.click("#menuBtn"); await t.sleep(300);
    t.ok((await t.visible("#acctEmail")) && !(await t.visible("#acctReview")), "signed out: opening the menu just offers sign-in");
    // the browser logs the failed requests this test makes on purpose
    t.logs.splice(0, t.logs.length, ...t.logs.filter((l) => !(l.type === "log:error" && l.text.includes(fake.url))));
  } finally { fake.close(); }
}
