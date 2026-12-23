// Browser tests for Tunnel Guide. No packages needed: Node 22+ and Chrome (or Edge/Chromium).
//
//   node tests/run.mjs              run every tests/*.test.mjs
//   node tests/run.mjs search       run only files whose name contains "search"
//
// Each test file gets its own static server and its own headless browser with a fresh profile.
// The browser picks a free debugging port (port 0), so the runner can never attach to some
// other Chrome that's already open. Screenshots go to tests/out/ (gitignored).
import { createServer } from "node:http";
import { spawn, execSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync, mkdirSync, rmSync, writeFileSync, statSync } from "node:fs";
import { join, resolve, extname, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "tests", "out");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- static server (+ per-file overrides)
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".md": "text/markdown" };
function serve() {
  const overrides = new Map();
  const server = createServer((req, res) => {
    let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (path.endsWith("/")) path += "index.html";
    const file = join(ROOT, path);
    if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    const body = overrides.has(path) ? overrides.get(path) : existsSync(file) && statSync(file).isFile() ? readFileSync(file) : null;
    if (body == null) { res.writeHead(404).end("not found"); return; }
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(body);
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, base: `http://127.0.0.1:${server.address().port}/`, overrides })));
}

// ---------------------------------------------------------------- browser
function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const win = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"];
  const mac = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
  for (const p of process.platform === "win32" ? win : mac) if (existsSync(p)) return p;
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    try { return execSync(`command -v ${name}`, { encoding: "utf8" }).trim(); } catch {}
  }
  throw new Error("No Chrome found. Set CHROME_PATH.");
}
async function launch() {
  const profile = join(tmpdir(), `tunnel-tests-${process.pid}-${Date.now()}`);
  const args = ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run",
    "--no-default-browser-check", "--disable-extensions", "--disable-gpu", "about:blank"];
  if (process.env.CI) args.push("--no-sandbox");
  const proc = spawn(findChrome(), args, { stdio: "ignore" });
  let port, targets;
  for (let i = 0; i < 100 && !targets; i++) {
    const f = join(profile, "DevToolsActivePort");
    if (existsSync(f)) {
      port = readFileSync(f, "utf8").split("\n")[0].trim();
      try { const t = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (t.some((x) => x.type === "page")) targets = t; } catch {}
    }
    if (!targets) await sleep(200);
  }
  if (!targets) { proc.kill(); throw new Error("headless browser did not start"); }
  const close = async () => {
    if (process.platform === "win32") spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
    else proc.kill("SIGKILL");
    await sleep(800);
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
  };
  return { ws: targets.find((t) => t.type === "page").webSocketDebuggerUrl, close };
}

// ---------------------------------------------------------------- one test file
async function runFile(file) {
  const { server, base, overrides } = await serve();
  // Tests never talk to the live Supabase project. The ones about it point this at a fake one.
  overrides.set("/config.js", readFileSync(join(ROOT, "config.js"), "utf8").replace(/supabaseUrl: "[^"]*"/, 'supabaseUrl: ""'));
  const browser = await launch();
  const ws = new WebSocket(browser.ws);
  await new Promise((r, j) => { ws.addEventListener("open", r, { once: true }); ws.addEventListener("error", j, { once: true }); });
  let id = 0;
  const pending = new Map(), logs = [], listeners = [];
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); }
    if (m.method === "Runtime.consoleAPICalled") logs.push({ type: m.params.type, text: m.params.args.map((a) => a.value ?? a.description ?? "").join(" ") });
    if (m.method === "Runtime.exceptionThrown") logs.push({ type: "exception", text: m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text });
    for (const l of listeners) if (l.method === m.method) l.fn(m.params);
    if (m.method === "Log.entryAdded") logs.push({ type: `log:${m.params.entry.level}`, text: `${m.params.entry.text} ${m.params.entry.url || ""}` });
  });
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send("Runtime.enable"); await send("Log.enable"); await send("Page.enable");

  const name = file.replace(/\.test\.mjs$/, "");
  let passed = 0;
  const t = {
    base, logs, sleep, send,
    ok(cond, msg) { if (!cond) throw new Error(`ASSERT: ${msg}`); passed++; console.log(`  ok - ${msg}`); },
    log: (...a) => console.log("   ", ...a),
    async eval(expr) {
      const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    // the pause lets Chrome store what the page just saved: on a busy PC a reload could read the old copy (12/22)
    async goto(path = "") { await sleep(400); await send("Page.navigate", { url: base + path }); await sleep(1500); await t.ready(); },
    // wait until the map data is loaded and main() has finished (trip restore, etc.)
    ready: () => t.eval(`new Promise((res) => { const w = () => window.__tunnel?.state.tunnelBuildings.length && document.readyState === "complete" ? setTimeout(res, 300) : setTimeout(w, 100); w(); })`),
    async size(width, height, mobile = false) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
      await send("Emulation.setTouchEmulationEnabled", { enabled: mobile });
    },
    async shot(label) {
      mkdirSync(OUT, { recursive: true });
      const r = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(OUT, `${name}-${label}.png`), Buffer.from(r.data, "base64"));
    },
    preload: (source) => send("Page.addScriptToEvaluateOnNewDocument", { source }),
    on: (method, fn) => listeners.push({ method, fn }), // DevTools protocol events, e.g. "Fetch.requestPaused"
    click: (sel) => t.eval(`document.querySelector(${JSON.stringify(sel)}).click()`),
    text: (sel) => t.eval(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? null`),
    visible: (sel) => t.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && !e.hidden && !e.closest("[hidden]"); })()`),
    // serve different content for one path (e.g. a new sw.js) without touching the repo
    override: (path, content) => overrides.set(path, content),
    read: (path) => readFileSync(join(ROOT, path), "utf8"),
  };
  console.log(`\n${file}`);
  let error = null;
  try {
    const test = (await import(pathToFileURL(join(ROOT, "tests", file)).href)).default;
    await test(t);
    const bad = logs.filter((l) => l.type === "exception" || l.type === "error" || l.type === "log:error");
    if (bad.length) throw new Error(`console errors:\n${bad.map((b) => `    [${b.type}] ${b.text}`).join("\n")}`);
  } catch (e) { error = e; }
  ws.close();
  await browser.close();
  server.close();
  if (error) console.log(`  FAIL - ${error.message}`);
  return { file, passed, error };
}

// ---------------------------------------------------------------- main
const filter = process.argv[2] || "";
const files = readdirSync(join(ROOT, "tests")).filter((f) => f.endsWith(".test.mjs") && f.includes(filter)).sort();
rmSync(OUT, { recursive: true, force: true });
const results = [];
for (const f of files) results.push(await runFile(f));
const failed = results.filter((r) => r.error);
console.log(`\n${results.reduce((s, r) => s + r.passed, 0)} checks passed in ${results.length} files; ${failed.length} file(s) failed.`);
process.exit(failed.length ? 1 : 0);
