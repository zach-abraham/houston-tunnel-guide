// Sign-in by emailed code, shared reports, and the moderator queue, against a small fake Supabase.
// This checks the app's half. The database rules themselves are checked by supabase/tests.sql.
import { STUBS, planCFA } from "./helpers.mjs";
import { fakeSupabase, signInTools } from "./fake-supabase.mjs";

export default async function (t) {
  const fake = await fakeSupabase(), { db } = fake, { type, config, last, closeAll, signIn, forgiveNetworkErrors } = signInTools(t, fake);
  const toast = () => t.text("#toast");
  const toastOnTop = () => t.eval(`(() => { const e = document.getElementById("toast"), r = e.getBoundingClientRect(); e.style.pointerEvents = "auto"; // taps normally go through it
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === e; e.style.pointerEvents = ""; return !e.hidden && top; })()`);
  const report = async (text) => { await t.eval(`document.getElementById("report").showModal()`); await type("#reportType", "Wrong hours"); await type("#reportText", text); await t.click("#sendReport"); await t.sleep(400); };
  try {
    await t.preload(STUBS);
    await t.size(375, 812, true);
    // what ships: the address is allowed by the CSP, and the key is the public kind
    const cfg = t.read("config.js"), live = cfg.match(/supabaseUrl: "([^"]*)"/)[1], key = cfg.match(/supabaseAnonKey: "([^"]*)"/)[1];
    t.ok(!live || t.read("_headers").match(/connect-src ([^;]*)/)[1].split(" ").includes(live), "the CSP allows the configured Supabase project");
    t.ok(!key || key.startsWith("sb_publishable_"), "the key in config.js is the publishable one, never a secret");
    config("", "");
    await t.goto();
    t.ok(await t.eval(`document.getElementById("account").hidden`), "not set up: no sign-in section");
    await report("local only");
    t.ok(/saved on this phone/.test(await toast()) && db.calls.length === 0, "not set up: reports stay on the phone");

    config();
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
    forgiveNetworkErrors();
  } finally { fake.close(); }
}
