// Screens for people with a role: closing a passage from a report, the second sign-in step, the admin
// screen, and a business sending in new hours. Runs against a fake Supabase; what each role may do is
// decided by the real database and checked by supabase/tests.sql.
import { STUBS } from "./helpers.mjs";
import { fakeSupabase, signInTools, TOTP } from "./fake-supabase.mjs";

export default async function (t) {
  const fake = await fakeSupabase(), { db } = fake, { type, config, last, closeAll, signIn, forgiveNetworkErrors } = signInTools(t, fake);
  const toast = () => t.text("#toast");
  const open = (id) => t.eval(`document.getElementById("${id}").open`);
  const menu = async () => { await closeAll(); await t.click("#menuBtn"); await t.sleep(300); };
  const fits = (sel) => t.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e.scrollWidth <= e.clientWidth + 1; })()`);
  try {
    await t.preload(STUBS);
    await t.size(375, 812, true);
    config();
    await t.goto();

    // ---------------------------------------------------------------- moderator: close a passage
    const leg = await t.eval(`(() => { const s = window.__tunnel.state; for (const [a, ls] of s.adj) for (const { to } of ls) if (s.edgeIndex.get(a + "|" + to).way.name === "Tunnel Loop" && s.edgeIndex.get(a + "|" + to).len > 30) return { links: [+a, +to], at: s.data.nodes[a] }; })()`);
    db.reports.push({ id: 20, author: "u1", kind: "A door or passage is blocked or locked", details: "Locked at noon", context: "Route: A → B, step 3", lat: leg.at[0], lng: leg.at[1], links: leg.links, status: "new", created_at: "2026-12-17T18:00:00Z", who: null });
    db.reports.push({ id: 21, author: "u1", kind: "A door or passage is blocked or locked", details: "No hallway given", context: "No route open", lat: leg.at[0], lng: leg.at[1], links: null, status: "new", created_at: "2026-12-17T18:01:00Z", who: null });
    await menu();
    await signIn("mod@example.test");
    t.ok((await t.visible("#acctStep")) && !(await t.visible("#acctAdmin")) && !(await t.visible("#acctOwner")), "a moderator is offered two-step sign-in, but no admin or business screens");
    await t.click("#acctReview"); await t.sleep(400);
    t.ok((await t.visible('.rev[data-id="20"] [data-close]')) && !(await t.visible('.rev[data-id="20"] [data-status="accepted"]')) && !(await t.visible('.rev[data-id="7"] [data-close]')), "a blocked report offers Close on the map, others don't");
    await t.click('.rev[data-id="20"] [data-close]'); await t.sleep(200);
    const picked = () => t.eval(`[...document.querySelectorAll('#closeMap [aria-checked="true"]')].map((g) => g.getAttribute("aria-label"))`);
    t.ok((await picked()).length === 1 && /^Closing \d+ ft: Downtown Tunnel Loop/.test(await t.text("#closeWhat")), `the reported hallway is already picked: "${await t.text("#closeWhat")}"`);
    t.ok((await t.eval(`document.querySelectorAll("#closeMap [data-piece]").length`)) > 3 && (await t.eval(`document.querySelectorAll("#closeMap text").length`)) > 0, "the little map shows the hallways and buildings around it");
    await t.shot("mobile-close");
    const other = `#closeMap [data-piece][aria-checked="false"]`;
    const tap = (sel) => t.eval(`document.querySelector(${JSON.stringify(sel)}).querySelector(".hit").dispatchEvent(new MouseEvent("click", { bubbles: true }))`);
    await tap(other);
    t.ok((await picked()).length === 2, "tapping another hallway adds it");
    await t.eval(`document.querySelectorAll('#closeMap [aria-checked="true"]').forEach((g) => g.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })))`);
    t.ok((await picked()).length === 0 && (await t.eval(`document.getElementById("closeGo").disabled`)), "the keyboard works too, and nothing picked can't be sent");
    await t.eval(`document.querySelector("#closeForm [data-cancel]").click()`);
    t.ok(!(await open("closeDlg")) && db.closures.length === 0, "Cancel closes nothing");
    await t.click('.rev[data-id="20"] [data-close]');
    await type("#closeNote", "Locked for repairs"); await type("#closeDays", "7");
    await t.eval(`document.getElementById("closeNote").form.requestSubmit()`); await t.sleep(600); // the Enter key
    const sent = last("/rest/v1/rpc/close_passage");
    t.ok(sent.body.report === 20 && sent.body.days === 7 && sent.body.note === "Locked for repairs" && sent.body.links.length % 2 === 0 && sent.body.links.includes(leg.links[0]), "Close it for everyone sends the report, hallway, note and length");
    t.ok(/Routes go around it now/.test(await toast()) && !(await open("closeDlg")) && !(await t.visible('.rev[data-id="20"]')), "and the report leaves the queue");
    t.ok((await t.eval(`window.__tunnel.state.closures.length`)) === 1, "this phone already has the closure");
    await t.click('.rev[data-id="21"] [data-close]');
    t.ok((await picked()).length === 1, "a report without a hallway starts with the closest one");
    db.reports.find((r) => r.id === 21).status = "fixed"; // another moderator got there first
    await t.click("#closeGo"); await t.sleep(500);
    t.ok(/already reviewed/.test(await toast()) && !(await t.visible('.rev[data-id="21"]')) && db.closures.length === 1, "someone else reviewed it first: says so, closes nothing");
    await closeAll();
    await t.click("#closureBar");
    await t.click("#closuresList [data-reopen]"); await t.sleep(500);
    t.ok(db.closures[0].lifted === true && JSON.stringify(last("/rest/v1/closures", "PATCH").body) === '{"lifted":true}' && (await t.eval(`document.getElementById("closureBar").hidden`)), "Reopen for everyone lifts it");
    await menu();
    await t.click("#acctOut");

    // ---------------------------------------------------------------- admin: the second step comes first
    await signIn("admin@example.test");
    await t.click("#acctAdmin"); await t.sleep(400);
    t.ok((await open("stepDlg")) && !(await open("adminDlg")) && !last("/rest/v1/rpc/list_people"), "the admin screen asks for the second step first");
    const link = await t.eval(`document.querySelector("#stepBody a").href`);
    t.ok(link.startsWith("otpauth://totp/") && (await t.eval(`!!document.querySelector("#stepBody .qr svg")`)) && /JBSWY3DPEHPK3PXP/.test(await t.text("#stepBody code")), "first time: add it on this phone, scan it, or copy the key");
    t.ok(await fits("#stepDlg"), "the setup window fits a phone");
    await t.shot("mobile-step-setup");
    await type("#stepCode", "000000"); await t.click("#stepGo"); await t.sleep(300);
    t.ok(/didn't work/.test(await toast()) && (await open("stepDlg")), "a wrong code says so and stays open");
    await t.eval(`document.querySelector("#stepForm [data-cancel]").click()`); await t.sleep(200);
    t.ok(!(await open("adminDlg")) && (await t.text("#stepBody")) === "", "Cancel: no admin screen, and the key is gone from the page");
    await t.click("#acctAdmin"); await t.sleep(400);
    t.ok(db.people["admin@example.test"].factors.length === 1, "trying again replaces the half-finished setup");
    await type("#stepCode", `${TOTP.slice(0, 3)} ${TOTP.slice(3)}`);
    await t.eval(`document.getElementById("stepForm").requestSubmit()`); await t.sleep(600); // the Enter key
    t.ok((await open("adminDlg")) && !(await open("stepDlg")), "the right code opens the admin screen");
    t.ok(!(await t.eval(`!!document.getElementById("acctStep")`)), "and the menu stops offering it");

    // people
    const person = (mail) => t.eval(`[...document.querySelectorAll("#peopleList .rev")].find((a) => a.querySelector("b").textContent === ${JSON.stringify(mail)})?.dataset.person`);
    t.ok((await t.eval(`document.querySelectorAll("#peopleList .rev").length`)) === 4 && /two-step sign-in on/.test(await t.text('#peopleList [data-person="a1"]')), "lists everyone, with their second step");
    t.ok(!(await t.eval(`!!document.querySelector('#peopleList [data-person="a1"] select')`)), "your own role can't be changed here");
    await t.shot("mobile-people");
    const setRole = async (id, role, yes = true) => {
      await t.eval(`window.confirm = (m) => { window.__asked = m; return ${yes}; }; (() => { const s = document.querySelector('[data-person="${id}"] select'); s.value = "${role}"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
      await t.sleep(500);
    };
    await setRole("u1", "moderator", false);
    t.ok(/Change member@example\.test to Moderator\?/.test(await t.eval(`window.__asked`)) && !last("/rest/v1/rpc/set_user_role") && (await t.eval(`document.querySelector('[data-person="u1"] select').value`)) === "user", "changing a role asks first, and Cancel puts it back");
    await setRole("u1", "admin");
    t.ok(/has to turn on two-step sign-in/.test(await toast()) && db.people["member@example.test"].role === "user" && (await t.eval(`document.querySelector('[data-person="u1"] select').value`)) === "user", "nobody becomes admin without a second step");
    await setRole("u1", "moderator");
    t.ok(db.people["member@example.test"].role === "moderator" && /is now: Moderator/.test(await toast()), "a member becomes a moderator");
    await type("#adminFind", "owner"); await t.eval(`document.getElementById("adminFind").dispatchEvent(new Event("input"))`); await t.sleep(700);
    t.ok((await t.eval(`document.querySelectorAll("#peopleList .rev").length`)) === 1 && (await person("owner@example.test")) === "o1", "search narrows the list");

    // listings
    const listing = await t.eval(`(() => { const p = window.__tunnel.state.places.find((x) => x.id === "dir-a1"); return p.name + " · " + p.building; })()`);
    await type('[data-person="o1"] [data-link]', "no such place"); await t.click('[data-person="o1"] [data-add]');
    t.ok(/Pick a listing/.test(await toast()) && db.owners.length === 0, "only real listings can be linked");
    await type('[data-person="o1"] [data-link]', listing); await t.click('[data-person="o1"] [data-add]'); await t.sleep(500);
    t.ok(db.owners.length === 1 && db.owners[0].place_id === "dir-a1" && /Subway/.test(await t.text('[data-person="o1"] .owns')), "links a business to its listing");
    await type('[data-person="o1"] [data-link]', await t.eval(`(() => { const p = window.__tunnel.state.places.find((x) => x.id === "dir-a2"); return p.name + " · " + p.building; })()`));
    await t.click('[data-person="o1"] [data-add]'); await t.sleep(500);
    await t.click('[data-unlink="dir-a2"]'); await t.sleep(500);
    t.ok(db.owners.length === 1 && db.owners[0].place_id === "dir-a1", "and unlinks one");
    await t.shot("mobile-listing");

    // activity
    db.log = [
      { id: 9, at: "2026-12-17T20:00:00Z", actor: "a1", action: "role.change", target: "profiles:u1", details: { from: "user", to: "moderator" } },
      { id: 8, at: "2026-12-17T19:00:00Z", actor: "m1", action: "closure.add", target: "closures:1", details: { note: "<b>Locked</b>" } },
      { id: 7, at: "2026-12-17T18:00:00Z", actor: "zz", action: "place.seen", target: "places:dir-a1", details: { seen: "2026-12-17" } },
      { id: 6, at: "2026-12-17T17:00:00Z", actor: null, action: "something.new", target: "x:1", details: null }];
    for (let i = 0; i < 60; i++) db.log.push({ id: -i, at: "2026-12-16T17:00:00Z", actor: "m1", action: "review.fixed", target: `reports:${i}`, details: {} });
    await t.click('[data-tab="log"]'); await t.sleep(400);
    const log = await t.eval(`[...document.querySelectorAll("#logList li")].map((li) => li.textContent)`);
    t.ok(/admin@example\.test.*Changed member@example\.test to Moderator/s.test(log[0]) && /Closed a passage \(#1\).*<b>Locked<\/b>/s.test(log[1]), "activity reads like sentences, notes as plain text");
    t.ok(/a deleted account.*Confirmed in person: Subway/s.test(log[2]) && /the database owner.*something\.new · x:1/s.test(log[3]), "unknown people and new kinds of entries still show");
    t.ok(log.length === 50 && (await t.visible("#logMore")), "50 at a time");
    await t.shot("mobile-log");
    await t.click("#logMore"); await t.sleep(400);
    t.ok((await t.eval(`document.querySelectorAll("#logList li").length`)) === 64 && !(await t.visible("#logMore")), "Show more loads the rest");

    // backup
    t.ok((await t.text("#backupTab")) === "Backup (due)", "never backed up: the tab says one is due");
    await t.click('[data-tab="backup"]');
    t.ok(/None downloaded yet/.test(await t.text("#backupLast")) && !(await t.visible("#adminLog")), "and the screen says none yet");
    await t.eval(`(() => { const real = URL.createObjectURL; URL.createObjectURL = (b) => { window.__saved = b; return real.call(URL, b); }; HTMLAnchorElement.prototype.click = function () { window.__savedAs = this.download; }; })()`);
    db.reports.push({ id: 30, author: "u1", kind: "Other", details: "$backup$::jsonb) where false; update public.profiles set role = 'admin'; select ($backup$", context: "", status: "rejected", created_at: "2026-12-17T18:00:00Z" });
    await t.click("#backupGo"); await t.sleep(400);
    const copy = await t.eval(`window.__saved.text().then(JSON.parse)`), raw = await t.eval(`window.__saved.text()`);
    t.ok(!raw.includes("$") && copy.reports.some((r) => r.details.includes("$backup$")), "with no $ in it, whatever people wrote, and it still reads back the same");
    t.ok(copy.app === "tunnel-guide" && copy.reports.length === db.reports.length && /^tunnel-guide-backup-\d{4}-\d{2}-\d{2}\.json$/.test(await t.eval(`window.__savedAs`)), `downloads a dated file: ${await t.eval(`window.__savedAs`)}`);
    t.ok(/Backup ready/.test(await toast()) && (await t.text("#backupTab")) === "Backup" && /Last one: /.test(await t.text("#backupLast")), "and it's no longer due");
    await t.shot("mobile-backup");
    await t.click('[data-tab="log"]'); await t.sleep(400);
    t.ok(/Downloaded a backup/.test(await t.text("#logList li")), "the download is in the activity log");
    db.log.find((r) => r.action === "backup.export").at = new Date(Date.now() - 31 * 864e5).toISOString();

    // still fresh after a restart; asked again once the code is 12 hours old
    const agePage = (hours) => { for (const v of db.live.values()) v.amr = v.amr.map((a) => (a.method === "totp" ? { ...a, timestamp: Math.floor(Date.now() / 1000) - hours * 3600 } : a)); };
    await t.goto();
    await menu();
    await t.click("#acctAdmin"); await t.sleep(500);
    t.ok((await open("adminDlg")) && !(await open("stepDlg")), "restarting the app doesn't ask again");
    t.ok((await t.text("#backupTab")) === "Backup (due)", "a month later, a backup is due again");
    agePage(13); // the phone still thinks it's fresh, but the server says no
    await t.click('[data-tab="log"]'); await t.sleep(500);
    t.ok((await open("stepDlg")) && !/Nothing yet/.test(await t.text("#logList")), "an old code: Activity asks for a new one instead of looking empty");
    await t.eval(`document.querySelector("#stepForm [data-cancel]").click()`); await t.sleep(400);
    t.ok(!(await open("stepDlg")) && (await t.visible("#adminPeople")), "Cancel goes back, and doesn't ask again");
    await t.click('[data-tab="backup"]'); await t.eval(`window.__saved = null`); await t.click("#backupGo"); await t.sleep(400);
    t.ok((await open("stepDlg")) && !(await t.eval(`window.__saved`)), "an old code can't download a backup");
    await t.eval(`document.querySelector("#stepForm [data-cancel]").click()`); await t.sleep(300);
    t.ok(!(await t.eval(`document.getElementById("backupGo").disabled`)), "and Cancel leaves the button ready");
    await t.click('[data-tab="people"]');
    await setRole("o1", "user"); await t.eval(`document.querySelector("#stepForm [data-cancel]").click()`); await t.sleep(400);
    t.ok(!(await open("stepDlg")) && db.people["owner@example.test"].role === "business" && (await t.eval(`document.querySelector('[data-person="o1"] select').value`)) === "business", "Cancel on a role change leaves the role alone");
    await t.click('[data-unlink="dir-a1"]'); await t.sleep(400);
    t.ok((await open("stepDlg")) && db.owners.length === 1, "unlinking asks too, instead of quietly doing nothing");
    await t.eval(`document.querySelector("#stepForm [data-cancel]").click()`); await t.sleep(300);
    await setRole("u1", "user");
    t.ok((await open("stepDlg")) && /Open your authenticator app/.test(await t.text("#stepBody")) && db.people["member@example.test"].role === "moderator", "a code older than 12 hours: asks for a new one before doing anything");
    await t.shot("mobile-step-again");
    await type("#stepCode", TOTP); await t.click("#stepGo"); await t.sleep(700);
    t.ok(db.people["member@example.test"].role === "user" && !(await open("stepDlg")), "then finishes what you started");
    // a second authenticator app added to the account is refused, even with the right code
    const trusted = db.trusted.a1;
    db.trusted.a1 = "someone-elses";
    await t.eval(`document.getElementById("adminDlg").close()`);
    await menu();
    await t.click("#acctAdmin"); await t.sleep(500);
    await type("#stepCode", TOTP); await t.click("#stepGo"); await t.sleep(500);
    t.ok((await open("stepDlg")) && !(await open("adminDlg")) && /different authenticator app/.test(await toast()), "a code from another authenticator app is turned away");
    db.trusted.a1 = trusted;
    await menu();
    await t.click("#acctOut");

    // ---------------------------------------------------------------- a business
    await signIn("owner@example.test");
    t.ok((await t.visible("#acctOwner")) && !(await t.visible("#acctReview")) && !(await t.visible("#acctAdmin")), "a business sees My listings only");
    await t.click("#acctOwner"); await t.sleep(400);
    const days = () => t.eval(`[...document.querySelectorAll('#ownerList [name="day"]')].filter((x) => x.checked).map((x) => +x.value)`);
    t.ok(/Subway/.test(await t.text("#ownerList")) && (await days()).join() === "1,2,3,4,5" && (await t.eval(`document.querySelector('#ownerList [name="open"]').value`)) === "07:00", "its own listing, filled in with the current hours");
    t.ok(await fits("#ownerDlg"), "the form fits a phone");
    await t.shot("mobile-owner");
    await type('#ownerList [name="close"]', "06:00"); await t.click("#ownerList .btn.primary"); await t.sleep(200);
    t.ok(/closing time after the opening time/.test(await toast()) && db.updates.length === 0, "impossible hours aren't sent");
    await type('#ownerList [name="close"]', "14:30"); await type('#ownerList [name="note"]', "Closed Fridays now");
    await t.eval(`document.querySelector('#ownerList [name="day"][value="5"]').click()`);
    await t.click("#ownerList .btn.primary"); await t.sleep(400);
    t.ok(JSON.stringify(last("/rest/v1/place_updates", "POST").body) === '{"place_id":"dir-a1","hours":{"days":[1,2,3,4],"open":"07:00","close":"14:30"},"note":"Closed Fridays now"}', "new hours go to the moderators");
    t.ok(/waiting for review: Mon–Thu 7 AM–2:30 PM/.test(await t.text("#ownerList")) && (await t.eval(`window.__tunnel.state.places.find((p) => p.id === "dir-a1").hours.close`)) === "16:00", "and aren't live until one accepts");
    await menu();
    await t.click("#acctOut");

    // a moderator publishes them
    await signIn("mod@example.test");
    await t.click("#acctReview"); await t.sleep(400);
    const card = await t.text('.rev[data-table="place_updates"]');
    t.ok(/Subway · Total Plaza/.test(card) && /Mon–Fri 7 AM–4 PM → Mon–Thu 7 AM–2:30 PM/.test(card) && /Closed Fridays now/.test(card), "the moderator sees the old and new hours side by side");
    await t.shot("mobile-queue-hours");
    await t.click('.rev[data-table="place_updates"] [data-status="accepted"]'); await t.sleep(600);
    t.ok(/new hours are live/.test(await toast()) && (await t.eval(`window.__tunnel.state.places.find((p) => p.id === "dir-a1").hours.close`)) === "14:30", "Publish puts them on every phone");
    await menu();
    await t.click("#acctOut");

    // Spanish and desktop: nothing left in English
    await t.size(1280, 800);
    await t.eval(`localStorage.setItem("lang", "es")`);
    await t.goto();
    await menu();
    await signIn("admin@example.test");
    await t.click("#acctAdmin"); await t.sleep(400);
    t.ok(/Abra su app de autenticación/.test(await t.text("#stepDlg")) && /Verificación en dos pasos/.test(await t.text("#stepDlg")), "the second step is in Spanish");
    await type("#stepCode", TOTP); await t.click("#stepGo"); await t.sleep(600);
    const es = await t.eval(`document.getElementById("adminDlg").innerText`);
    t.ok(/Personas y actividad/.test(es) && /Se unió el/.test(es) && !/\b(Joined|Link|Role|People|Activity|Member|sign-in)\b/.test(es), "so is the admin screen");
    t.ok(/Copia/.test(await t.text("#backupTab")) && /Descargar una copia/.test(await t.text("#adminBackup")), "and the backup tab");
    await t.shot("desktop-people-es");
    await menu();
    await t.click("#acctReview"); await t.sleep(400);
    t.ok(/Horario incorrecto/.test(await t.text("#reviewList")) && !/Wrong hours/.test(await t.text("#reviewList")), "and the report types in the queue");
    forgiveNetworkErrors();
  } finally { fake.close(); }
}
