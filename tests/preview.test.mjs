// What a shared link shows in Messages, Slack and so on. They read the page without running it, so
// everything has to be in index.html itself.
import { statSync } from "node:fs";

export default async function (t) {
  await t.goto();
  const html = t.read("index.html"), meta = (name) => html.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`))?.[1];
  t.ok(/Tunnel Guide/.test(meta("og:title")) && meta("og:description").length > 30 && meta("og:description").length < 120, `title and text: "${meta("og:title")}" / "${meta("og:description")}"`);
  t.ok(meta("twitter:card") === "summary_large_image", "with a large picture");
  const host = t.read("config.js").match(/analyticsHost: "([^"]+)"/)[1], image = new URL(meta("og:image"));
  t.ok(image.protocol === "https:" && image.host === host, "the picture's address is complete and on the live site");
  t.ok(!/og:url|rel="canonical"/.test(html.replace(/<!--[\s\S]*?-->/g, "")), "nothing points apps at a different address, which would drop the shared route");
  const size = await t.eval(`new Promise((ok) => { const i = new Image(); i.onload = () => ok([i.naturalWidth, i.naturalHeight]); i.onerror = () => ok(null); i.src = ${JSON.stringify(image.pathname.slice(1))}; })`);
  t.ok(JSON.stringify(size) === JSON.stringify([+meta("og:image:width"), +meta("og:image:height")]), `the picture is there, ${size?.join(" × ")}`);
  const kb = statSync(new URL("../icons/preview.png", import.meta.url)).size / 1024;
  t.ok(kb < 300, `and small enough for WhatsApp (${Math.round(kb)} KB)`);
  t.ok(!t.read("sw.js").includes("preview.png"), "phones don't download it for offline use");
}
