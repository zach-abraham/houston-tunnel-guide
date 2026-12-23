// Draw icons/preview.png (1200 × 630): the picture Messages, Slack and others show for a shared link.
// Run: node tools/make_preview.mjs   (needs Node 22+ and Chrome or Edge; set CHROME_PATH if it isn't found)
//
// The map is drawn from data/houston.json with an example route on it, each tunnel in its sign color like in the
// app, so run it again if the map or the recorded colors change a lot.
// Keep the file under 300 KB: WhatsApp skips bigger ones.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "icons", "preview.png");
const [FROM, TO] = ["Wells Fargo Plaza", "The Shops at Houston Center"];
const W = 1200, H = 630;

const map = JSON.parse(readFileSync(join(ROOT, "data", "houston.json"), "utf8"));
const signs = JSON.parse(readFileSync(join(ROOT, "data", "signs.json"), "utf8")).segments;
const css = readFileSync(join(ROOT, "style.css"), "utf8");
const cssVar = (name) => css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]+)`))?.[1] ?? (() => { throw new Error(`no --${name} in style.css`); })();
const colorOf = (way) => { const c = signs[map.ways[way].name]?.color; return cssVar(c ? `sign-${c}` : "no-sign"); };
const building = (name) => map.tunnelBuildings.find((b) => b.name === name) ?? (() => { throw new Error(`no building called ${name}`); })();

// ---- the example route: shortest path between the two entrances
const links = new Map();
const wayOf = new Map(map.edges.flatMap(([a, b, , way]) => [[`${a}-${b}`, way], [`${b}-${a}`, way]]));
for (const [a, b, len] of map.edges) for (const [x, y] of [[a, b], [b, a]]) { if (!links.has(x)) links.set(x, []); links.get(x).push([y, len]); }
const start = building(FROM).entry, end = building(TO).entry, dist = new Map([[start, 0]]), came = new Map(), done = new Set();
while (!done.has(end)) {
  const u = [...dist].filter(([n]) => !done.has(n)).sort((a, b) => a[1] - b[1])[0]?.[0];
  if (u === undefined) throw new Error("no route between them");
  done.add(u);
  for (const [v, len] of links.get(u)) if (dist.get(u) + len < (dist.get(v) ?? Infinity)) { dist.set(v, dist.get(u) + len); came.set(v, u); }
}
const route = [end];
while (came.has(route[0])) route.unshift(came.get(route[0]));

// ---- project it: downtown's street grid is turned about 33°, so turn the map to line it up with the picture
const at = (n) => map.nodes[n], mid = [29.7585, -95.3665], turn = (33 * Math.PI) / 180;
const flat = ([lat, lng]) => { const x = (lng - mid[1]) * Math.cos((mid[0] * Math.PI) / 180) * 111320, y = (mid[0] - lat) * 110540; return [x * Math.cos(turn) + y * Math.sin(turn), y * Math.cos(turn) - x * Math.sin(turn)]; };
const path = route.map((n) => flat(at(n))), xs = path.map((p) => p[0]), ys = path.map((p) => p[1]);
const area = { x: 690, y: 90, w: 450, h: 450 }; // where the route should sit
const k = Math.min(area.w / (Math.max(...xs) - Math.min(...xs)), area.h / (Math.max(...ys) - Math.min(...ys)), 1.1);
const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
const xy = (ll) => { const [x, y] = flat(ll); return `${(area.x + area.w / 2 + (x - cx) * k).toFixed(1)},${(area.y + area.h / 2 + (y - cy) * k).toFixed(1)}`; };
const line = (pts) => pts.map(xy).join(" ");
const dot = (ll, color) => { const [x, y] = xy(ll).split(","); return `<circle cx="${x}" cy="${y}" r="17" fill="${color}" stroke="${BG}" stroke-width="7"/>`; };

const [BG, PANEL, INK, MUTED] = ["bg", "panel-2", "ink", "muted"].map(cssVar);
const stroke = (pts, color, width, more = "") => `<polyline points="${line(pts)}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;
const legs = route.slice(1).map((n, i) => [[at(route[i]), at(n)], colorOf(wayOf.get(`${route[i]}-${n}`))]);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs><linearGradient id="fade" x1="0" x2="1"><stop offset="0.46" stop-color="${BG}"/><stop offset="0.6" stop-color="${BG}" stop-opacity="0"/></linearGradient></defs>
  <rect width="${W}" height="${H}" fill="${BG}"/>
  ${map.streets.map((s) => stroke(s.line, "#1b2029", 7)).join("")}
  ${map.buildings.filter((b) => b.tunnel).map((b) => `<polygon points="${line(b.poly)}" fill="${PANEL}" stroke="#3a4350" stroke-width="1.5"/>`).join("")}
  <g opacity="0.5">${map.edges.map(([a, b, , way]) => stroke([at(a), at(b)], colorOf(way), 6)).join("")}</g>
  <rect width="${W}" height="${H}" fill="url(#fade)"/>
  ${stroke(route.map(at), BG, 28)}${stroke(route.map(at), INK, 20)}
  ${legs.map(([pts, color]) => stroke(pts, color, 13)).join("")}
  ${dot(at(start), INK)}${dot(at(end), INK)}
  <g font-family="Overpass, sans-serif" fill="${INK}">
    <image href="${pathToFileURL(join(ROOT, "icons", "icon-512.png"))}" x="64" y="88" width="112" height="112" clip-path="inset(0 round 24px)"/>
    <text x="64" y="300" font-size="80" font-weight="800" letter-spacing="-1">Tunnel Guide</text>
    <text x="64" y="356" font-size="34" font-weight="700">Downtown Houston, underground</text>
    <text x="64" y="432" font-size="30" fill="${MUTED}">Walking directions that follow</text>
    <text x="64" y="474" font-size="30" fill="${MUTED}">the signs. No signal needed.</text>
    <text x="${W - 24}" y="${H - 20}" font-size="17" fill="${MUTED}" text-anchor="end">Map data © OpenStreetMap contributors</text>
  </g></svg>`;

const chrome = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p));
if (!chrome) throw new Error("No Chrome found. Set CHROME_PATH.");
const dir = mkdtempSync(join(tmpdir(), "tunnel-preview-"));
try {
  writeFileSync(join(dir, "page.html"), `<!doctype html><meta charset="utf-8"><style>@font-face{font-family:Overpass;font-weight:400 900;src:url("${pathToFileURL(join(ROOT, "vendor", "overpass", "overpass-latin.woff2"))}")}body{margin:0}svg{display:block}</style>${svg}`);
  execFileSync(chrome, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--allow-file-access-from-files", `--user-data-dir=${join(dir, "profile")}`,
    `--window-size=${W},${H}`, `--screenshot=${OUT}`, pathToFileURL(join(dir, "page.html")).href], { stdio: "ignore" });
  console.log(`icons/preview.png, ${Math.round(statSync(OUT).size / 1024)} KB, ${FROM} → ${TO}`);
} finally {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* Chrome may still be letting go of it */ }
}
