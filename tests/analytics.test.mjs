// Usage stats: only with a token and only on the live address, so test runs aren't counted as visitors.
// The Cloudflare beacon is answered locally here, so the test never reaches the internet.
import { STUBS } from "./helpers.mjs";

export default async function (t) {
  await t.preload(STUBS);
  const beaconHits = [];
  t.on("Fetch.requestPaused", (p) => {
    beaconHits.push(p.request.url);
    t.send("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "text/javascript" }, { name: "Access-Control-Allow-Origin", value: "*" }], body: Buffer.from("/* beacon stub */").toString("base64") });
  });
  await t.send("Fetch.enable", { patterns: [{ urlPattern: "*cloudflareinsights.com*" }] });

  await t.size(1280, 800);
  const config = (token, host) => t.override("/config.js", t.read("config.js").replace(/analyticsToken: "[^"]*"/, `analyticsToken: "${token}"`).replace(/analyticsHost: "[^"]*"/, `analyticsHost: "${host}"`).replace(/supabaseUrl: "[^"]*"/, 'supabaseUrl: ""'));
  const off = async (why) => {
    await t.goto();
    t.ok(!(await t.eval(`!!document.querySelector('script[src*="cloudflareinsights"]')`)) && (await t.eval(`document.getElementById("statsNote").hidden`)) && beaconHits.length === 0, `${why}: no script, no request, no note`);
  };
  await off("real config on a test address");
  config("", "127.0.0.1");
  await off("no token");

  config("0123456789abcdef0123456789abcdef", "127.0.0.1");
  await t.goto();
  const s = await t.eval(`(() => { const s = document.querySelector('script[src*="cloudflareinsights"]'); return s && { src: s.src, beacon: s.dataset.cfBeacon, type: s.type }; })()`);
  t.ok(s && s.src === "https://static.cloudflareinsights.com/beacon.min.js" && s.type === "module", "token set, right address: beacon script added, as in Cloudflare's snippet");
  t.ok(JSON.parse(s.beacon).token === "0123456789abcdef0123456789abcdef", "token passed in data-cf-beacon");
  t.ok(beaconHits.some((u) => u.includes("beacon.min.js")), "the beacon was requested");
  t.ok(!(await t.eval(`document.getElementById("statsNote").hidden`)), "menu says visits are counted, no cookies");

  config('x\\"><img src=x onerror=alert(1)>', "127.0.0.1");
  await t.goto();
  t.ok(!(await t.eval(`!!document.querySelector('script[src*="cloudflareinsights"]')`)), "a malformed token is ignored");

  // the real CSP (from _headers) must allow exactly these hosts
  const csp = t.read("_headers").match(/Content-Security-Policy: (.*)/)[1];
  t.ok(/script-src 'self' https:\/\/static\.cloudflareinsights\.com;/.test(csp) && /connect-src 'self' https:\/\/cloudflareinsights\.com https:\/\/[a-z]{20}\.supabase\.co;/.test(csp), "CSP allows only the stats hosts and one Supabase project");
}
