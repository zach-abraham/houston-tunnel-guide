// Usage stats: off without a token; with one, the Cloudflare beacon loads (answered locally here,
// so the test never reaches the internet) and the menu says what's counted.
import { STUBS } from "./helpers.mjs";

export default async function (t) {
  await t.preload(STUBS);
  const beaconHits = [];
  t.on("Fetch.requestPaused", (p) => {
    beaconHits.push(p.request.url);
    t.send("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "text/javascript" }], body: Buffer.from("/* beacon stub */").toString("base64") });
  });
  await t.send("Fetch.enable", { patterns: [{ urlPattern: "*cloudflareinsights.com*" }] });

  await t.size(1280, 800);
  await t.goto();
  t.ok(!(await t.eval(`!!document.querySelector('script[src*="cloudflareinsights"]')`)), "no token: no analytics script");
  t.ok(await t.eval(`document.getElementById("statsNote").hidden`), "no token: no stats note in the menu");
  t.ok(beaconHits.length === 0, "no token: no requests to Cloudflare");

  t.override("/config.js", t.read("config.js").replace(/analyticsToken: "[^"]*"/, 'analyticsToken: "0123456789abcdef0123456789abcdef"'));
  await t.goto();
  const s = await t.eval(`(() => { const s = document.querySelector('script[src*="cloudflareinsights"]'); return s && { src: s.src, beacon: s.dataset.cfBeacon, defer: s.defer }; })()`);
  t.ok(s && s.src === "https://static.cloudflareinsights.com/beacon.min.js" && s.defer, "token set: beacon script added (deferred)");
  t.ok(JSON.parse(s.beacon).token === "0123456789abcdef0123456789abcdef", "token passed in data-cf-beacon");
  t.ok(beaconHits.some((u) => u.includes("beacon.min.js")), "the beacon was requested");
  t.ok(!(await t.eval(`document.getElementById("statsNote").hidden`)), "menu says visits are counted, no cookies");

  t.override("/config.js", t.read("config.js").replace(/analyticsToken: "[^"]*"/, 'analyticsToken: "x\\"><img src=x onerror=alert(1)>"'));
  await t.goto();
  t.ok(!(await t.eval(`!!document.querySelector('script[src*="cloudflareinsights"]')`)), "a malformed token is ignored");

  // the real CSP (from _headers) must allow exactly these hosts
  const csp = t.read("_headers").match(/Content-Security-Policy: (.*)/)[1];
  t.ok(/script-src 'self' https:\/\/static\.cloudflareinsights\.com;/.test(csp) && /connect-src 'self' https:\/\/cloudflareinsights\.com;/.test(csp), "CSP allows only Cloudflare's beacon and report hosts");
}
