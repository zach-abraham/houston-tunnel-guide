// A small stand-in for the Supabase project: just enough of its Auth and REST API for the browser tests.
// It copies the answers the real one gives (status codes included), not the rules themselves: those live
// in the database and are checked by supabase/tests.sql.
import { createServer } from "node:http";

export const TOTP = "654321"; // the authenticator code it accepts

export function fakeSupabase() {
  const people = {
    "member@example.test": { id: "u1", role: "user", factors: [] },
    "mod@example.test": { id: "m1", role: "moderator", factors: [] },
    "admin@example.test": { id: "a1", role: "admin", factors: [] },
    "owner@example.test": { id: "o1", role: "business", factors: [] },
  };
  const db = {
    people, calls: [], down: false, refuse: false, limit: false, n: 0, live: new Map(),
    reports: [
      { id: 7, author: "u1", kind: "Wrong hours", details: "Closes at 2, not 3 <img src=x onerror=window.__xss=1>", context: "No route open", lat: 29.7575, lng: -95.3655, status: "new", created_at: "2026-12-16T18:00:00Z", who: { display_name: "Sam" } },
      { id: 8, author: "m1", kind: "Other", details: "", context: "No route open", lat: null, lng: null, status: "new", created_at: "2026-12-16T19:00:00Z", who: null }],
    updates: [], closures: [], place_live: [], owners: [], log: [], checks: [], // checks: { place_id, author, gone, seen }
    trusted: {}, markDelay: 0, badPlace: null,
  };
  // What everyone sees: the newest check of each listing, as the database works it out.
  const publish = (place) => {
    const top = db.checks.filter((c) => c.place_id === place).sort((a, b) => b.seen.localeCompare(a.seen) || b.n - a.n)[0];
    const was = db.place_live.find((p) => p.place_id === place) || { place_id: place, hours: null, hours_on: null };
    db.place_live = [...db.place_live.filter((p) => p !== was), { ...was, gone: !!top?.gone, checked: top?.seen ?? null }];
  };
  const personOf = (id) => Object.entries(people).find(([, p]) => p.id === id);
  // A readable token, like the real one: the app looks inside for the second step, so it has to be there.
  const session = (email, amr = [{ method: "otp", timestamp: 1 }], factor = null) => {
    const aal = amr.some((a) => a.method === "totp") ? "aal2" : "aal1";
    const access = `h.${Buffer.from(JSON.stringify({ sub: people[email].id, aal, amr })).toString("base64url")}.${++db.n}`;
    db.live.set(access, { email, amr, aal, factor });
    return { access_token: access, refresh_token: `ref:${email}`, expires_in: 3600, user: { id: people[email].id, email, factors: people[email].factors } };
  };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const send = (code, body) => { res.writeHead(code, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*, authorization", "Access-Control-Allow-Methods": "*", "Content-Type": "application/json" }); res.end(body === undefined ? "" : JSON.stringify(body)); };
      if (req.method === "OPTIONS") return send(204);
      if (db.down) return send(503, {});
      const u = new URL(req.url, "http://x"), body = raw ? JSON.parse(raw) : null, path = u.pathname, q = u.searchParams, method = req.method;
      const who = db.live.get((req.headers.authorization || "").replace("Bearer ", "")), email = who?.email;
      db.calls.push({ method, path, query: u.search, body, email, apikey: req.headers.apikey });
      const eq = (col) => q.get(col)?.replace(/^eq\./, "");

      // ---- auth
      if (path === "/auth/v1/otp") return send(200, {});
      if (path === "/auth/v1/verify") return body.token === "123456" && people[body.email] ? send(200, session(body.email)) : send(403, { msg: "Token has expired or is invalid" });
      if (path === "/auth/v1/token") { const e = body.refresh_token.slice(4), was = [...db.live.values()].filter((x) => x.email === e).at(-1); return send(200, session(e, was?.amr, was?.factor)); }
      if (path === "/auth/v1/logout") return send(204);

      // ---- what everyone can read, signed in or not
      if (method === "GET" && path === "/rest/v1/closures") return send(200, db.closures.filter((c) => !c.lifted).map(({ id, links, note, created_at, expires_at }) => ({ id, links, note, created_at, expires_at })));
      if (method === "GET" && path === "/rest/v1/place_live") return send(200, db.place_live);
      if (!who) return send(401, {});

      const me = people[email], role = me.role, staff = role === "moderator" || role === "admin";
      const used = who.amr.find((a) => a.method === "totp"), fresh = used && used.timestamp > Date.now() / 1000 - 12 * 3600 && db.trusted[me.id] && db.trusted[me.id] === who.factor;
      const admin = role === "admin" && fresh;
      if (path === "/auth/v1/user") return send(200, { id: me.id, email, factors: me.factors });
      if (path === "/auth/v1/factors" && method === "POST") {
        if (me.factors.length) return send(422, { error_code: "mfa_factor_name_conflict" });
        const f = { id: `f${++db.n}`, factor_type: "totp", status: "unverified" };
        me.factors.push(f);
        return send(200, { id: f.id, type: "totp", totp: { qr_code: "<svg/>", secret: "JBSWY3DPEHPK3PXP", uri: `otpauth://totp/Tunnel%20Guide:${encodeURIComponent(email)}?algorithm=SHA1&digits=6&issuer=Tunnel%20Guide&period=30&secret=JBSWY3DPEHPK3PXP` } });
      }
      const fm = path.match(/^\/auth\/v1\/factors\/(\w+)(?:\/(\w+))?$/), factor = fm && me.factors.find((f) => f.id === fm[1]);
      if (fm && !factor) return send(404, {});
      if (fm && method === "DELETE") { me.factors = me.factors.filter((f) => f !== factor); return send(200, { id: factor.id }); }
      if (fm?.[2] === "challenge") return send(200, { id: `c-${factor.id}`, type: "totp", expires_at: 0 });
      if (fm?.[2] === "verify") {
        if (body.challenge_id !== `c-${factor.id}` || body.code !== TOTP) return send(422, { error_code: "mfa_verification_failed" });
        factor.status = "verified";
        return send(200, session(email, [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }, { method: "otp", timestamp: 1 }], factor.id));
      }
      if (path === "/rest/v1/rpc/trust_second_step") { if (used) db.trusted[me.id] ??= who.factor; return send(200, !!used && db.trusted[me.id] === who.factor); }
      if (path === "/rest/v1/rpc/is_verified_admin") return send(200, !!admin);

      // ---- tables
      if (path === "/rest/v1/profiles") return send(200, [{ role }]);
      if (path === "/rest/v1/reports" && method === "POST") return db.limit ? send(429, {}) : send(201);
      if (path === "/rest/v1/reports" && method === "GET") return send(200, staff ? db.reports.filter((r) => r.status === "new") : []);
      if (path === "/rest/v1/place_updates" && method === "GET") return send(200, staff ? db.updates.filter((r) => r.status === "new") : db.updates.filter((r) => r.author === me.id));
      if (path === "/rest/v1/place_updates" && method === "POST") {
        if (role !== "business" || !db.owners.some((o) => o.user_id === me.id && o.place_id === body.place_id)) return send(403, {});
        db.updates.push({ id: 100 + db.updates.length, author: me.id, status: "new", created_at: new Date().toISOString(), who: null, ...body });
        return send(201);
      }
      if ((path === "/rest/v1/reports" || path === "/rest/v1/place_updates") && method === "PATCH") {
        const list = path.endsWith("reports") ? db.reports : db.updates, r = !db.refuse && staff && list.find((x) => `?id=eq.${x.id}&select=id` === u.search);
        if (!r) return send(200, []);
        Object.assign(r, body);
        if (list === db.updates && r.status === "accepted" && r.hours) db.place_live = [...db.place_live.filter((p) => p.place_id !== r.place_id), { place_id: r.place_id, hours: r.hours, hours_on: "2026-12-17", checked: null, gone: false }];
        return send(200, [{ id: r.id }]);
      }
      if (path === "/rest/v1/closures" && method === "PATCH") {
        const c = staff && db.closures.find((x) => String(x.id) === eq("id"));
        if (!c) return send(200, []);
        Object.assign(c, body);
        return send(200, [{ id: c.id }]);
      }
      if (path === "/rest/v1/place_owners") {
        if (method === "GET") return send(200, db.owners.filter((o) => o.user_id === me.id).map((o) => ({ place_id: o.place_id })));
        if (method === "POST") { if (!admin) return send(403, {}); db.owners.push(body); return send(201); }
        const gone = admin ? db.owners.filter((o) => o.user_id === eq("user_id") && o.place_id === eq("place_id")) : []; // no right to it: no rows, no error
        db.owners = db.owners.filter((o) => !gone.includes(o));
        return send(200, gone.map((o) => ({ place_id: o.place_id })));
      }
      if (path === "/rest/v1/audit_log" && eq("action")) return send(200, admin ? db.log.filter((r) => r.action === eq("action")).slice(0, +q.get("limit")) : []);
      if (path === "/rest/v1/audit_log") return send(200, admin ? db.log.slice(+q.get("offset"), +q.get("offset") + +q.get("limit")) : []);

      // ---- functions
      if (path === "/rest/v1/rpc/delete_my_account") return send(204);
      if (path === "/rest/v1/rpc/close_passage") {
        if (!staff) return send(403, {});
        const r = db.reports.find((x) => x.id === body.report && x.status === "new");
        if (!r) return send(409, {});
        r.status = "accepted";
        const id = 1 + db.closures.length;
        db.closures.push({ id, links: body.links, note: body.note, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + body.days * 864e5).toISOString() });
        return send(200, id);
      }
      if (path === "/rest/v1/rpc/mark_place") {
        if (!staff) return send(403, {});
        if (body.place === db.badPlace) return send(400, {});
        const mine = db.checks.find((c) => c.place_id === body.place && c.author === me.id);
        if (!body.seen || !mine || body.seen >= mine.seen) db.checks = db.checks.filter((c) => c !== mine);
        if (body.seen && (!mine || body.seen >= mine.seen)) db.checks.push({ place_id: body.place, author: me.id, gone: body.is_gone, seen: body.seen, n: ++db.n });
        publish(body.place);
        return void setTimeout(() => send(204), db.markDelay);
      }
      if (path === "/rest/v1/rpc/list_people") {
        if (!admin) return send(403, {});
        return send(200, Object.entries(people).filter(([mail]) => mail.includes((body.search || "").toLowerCase())).map(([mail, p]) => ({ id: p.id, email: mail, display_name: null, role: p.role, joined: "2026-12-16T18:00:00Z", last_seen: "2026-12-17T18:00:00Z",
          two_step: !!db.trusted[p.id], places: db.owners.filter((o) => o.user_id === p.id).map((o) => o.place_id) })));
      }
      if (path === "/rest/v1/rpc/export_backup") {
        if (!admin) return send(403, {});
        db.log.unshift({ id: 1000 + ++db.n, at: new Date().toISOString(), actor: me.id, action: "backup.export", target: "backup:2026-12-17", details: {} });
        return send(200, { app: "tunnel-guide", format: 1, made: new Date().toISOString(), people: Object.values(people).map((p) => ({ id: p.id, mark: "…", role: p.role })), reports: db.reports, audit_log: db.log });
      }
      if (path === "/rest/v1/rpc/set_user_role") {
        const [, target] = personOf(body.target) || [];
        if (!admin || target === me) return send(403, {});
        if (body.new_role === "admin" && !db.trusted[body.target]) return send(409, {});
        target.role = body.new_role;
        return send(204);
      }
      send(404, {});
    });
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ db, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

// Point the app at the fake project, and shortcuts for the sign-in form.
export function signInTools(t, fake) {
  const type = (sel, v) => t.eval(`document.querySelector(${JSON.stringify(sel)}).value = ${JSON.stringify(v)}`);
  return {
    type,
    config: (url = fake.url, key = "public-key") => t.override("/config.js", t.read("config.js").replace(/supabaseUrl: "[^"]*"/, `supabaseUrl: "${url}"`).replace(/supabaseAnonKey: "[^"]*"/, `supabaseAnonKey: "${key}"`)),
    last: (path, method) => fake.db.calls.filter((c) => c.path === path && (!method || c.method === method)).at(-1),
    closeAll: () => t.eval(`document.querySelectorAll("dialog[open]").forEach((d) => d.close())`),
    async signIn(email, code = "123456") {
      await type("#acctEmail", email); await t.click("#acctSend"); await t.sleep(300);
      await type("#acctCode", code); await t.click("#acctVerify"); await t.sleep(500);
    },
    // the browser logs the failed requests a test makes on purpose
    forgiveNetworkErrors: () => t.logs.splice(0, t.logs.length, ...t.logs.filter((l) => !(l.type === "log:error" && l.text.includes(fake.url)))),
  };
}
