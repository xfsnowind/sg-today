// The whole outside world of one `social:fb-publish -- --due` run in
// tests/scripts/social-fb-publish.test.ts, loaded with `--import` before the
// script. Settings come from FB_WORLD: { root, now, scenario, during, readOnly }.
//
// - fetch answers only the web-access proxy (http://localhost:3456), played
//   here by a fake Facebook composer, and the facebook.com HEAD check. Any
//   other URL is refused.
// - child_process records the osascript notifications and refuses any other
//   command. In the "no-browser" scenario the proxy is down, and the check-deps
//   script that would start it is recorded, with its path, and fails without running.
// - every file write outside `root` throws, and so does one at or below
//   `readOnly`, as it would for a user without the right to write there.
// - `during` writes a file at the first request to a proxy route, or just before
//   the first call of a file function, as the owner or a second run would while
//   this run is busy. With `now` instead of a file it moves the clock, as when
//   the Mac sleeps through it.
// - the clock stands at `now`, and sleeps return at once.
//
// Each request, notification and refusal is appended to {root}/world.jsonl.
import { createRequire, syncBuiltinESMExports } from "node:module";
import { dirname, resolve, sep } from "node:path";

const require = createRequire(import.meta.url);
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const cp = require("node:child_process");

const cfg = JSON.parse(process.env.FB_WORLD ?? "null");
if (!cfg?.root) throw new Error("fb-publish world: FB_WORLD is not set");
const real = { ...fs };
const ROOT = real.realpathSync(cfg.root);
const LOG = `${ROOT}/world.jsonl`;
const record = (entry) => real.appendFileSync(LOG, JSON.stringify(entry) + "\n");

function meanwhile(moment) {
  if (cfg.during?.route !== moment) return;
  if (cfg.during.now) NOW = RealDate.parse(cfg.during.now);
  else real.writeFileSync(cfg.during.path, cfg.during.text);
  cfg.during = undefined;
}

// ---- files: nothing is written outside the run's temp dir ----------------

function inside(p) {
  const abs = resolve(String(p));
  let dir = abs;
  while (!real.existsSync(dir)) dir = dirname(dir);
  const at = real.realpathSync(dir) + abs.slice(dir.length);
  return at === ROOT || at.startsWith(ROOT + sep);
}
const TWO_PATHS = new Set([
  "renameSync",
  "copyFileSync",
  "cpSync",
  "symlinkSync",
  "rename",
  "copyFile",
  "cp",
  "symlink",
]);
function guard(target, names) {
  for (const name of names) {
    const orig = target[name];
    if (typeof orig !== "function") continue;
    target[name] = function (...args) {
      const paths = TWO_PATHS.has(name) ? args.slice(0, 2) : args.slice(0, 1);
      for (const p of paths) {
        if (!inside(p)) {
          record({ kind: "refused-write", name, path: String(p) });
          throw new Error(`fb-publish world: refused ${name} ${p}`);
        }
        if (cfg.readOnly && `${resolve(String(p))}${sep}`.startsWith(`${cfg.readOnly}${sep}`))
          throw new Error(`EACCES: permission denied, ${name} '${p}'`);
      }
      meanwhile(name);
      return orig.apply(this, args);
    };
  }
}
const WRITES = [
  "writeFile",
  "appendFile",
  "rm",
  "rmdir",
  "unlink",
  "mkdir",
  "rename",
  "copyFile",
  "cp",
  "symlink",
  "truncate",
];
guard(fs, [...WRITES.map((n) => `${n}Sync`), ...WRITES, "createWriteStream"]);
guard(fsp, WRITES);

// ---- commands: notifications are recorded, nothing else runs -------------

const isCheckDeps = (file, args) =>
  file === process.execPath && String(args?.[0]).endsWith("/check-deps.mjs");

for (const name of ["execFileSync", "execSync", "spawnSync", "execFile", "exec", "spawn", "fork"]) {
  cp[name] = (file, args) => {
    if (name === "execFileSync" && file === "osascript") {
      record({ kind: "notify", script: args?.[1] ?? "" });
      return Buffer.from("");
    }
    if (cfg.scenario === "no-browser" && name === "execFileSync" && isCheckDeps(file, args)) {
      record({ kind: "check-deps", script: String(args[0]).slice(ROOT.length + 1) });
      throw new Error("Command failed: check-deps.mjs");
    }
    record({ kind: "refused-command", name, file: String(file) });
    throw new Error(`fb-publish world: refused to run ${file}`);
  };
}
syncBuiltinESMExports();

// ---- clock ---------------------------------------------------------------

const RealDate = Date;
let NOW = RealDate.parse(cfg.now);
globalThis.Date = class extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(NOW);
    else super(...args);
  }
  static now() {
    return NOW;
  }
};
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, _ms, ...args) => realSetTimeout(fn, 0, ...args);

// ---- network: the CDP proxy plays a Facebook group page ------------------

const PROXY = "http://localhost:3456";
const page = { pasted: null, files: [], postClicked: false };
// "stuck": Post is clicked but the composer never closes. "killed": the click
// on Post goes through and the process is gone before the answer.
const posts = () => page.postClicked && cfg.scenario !== "stuck";

function evaluate(js) {
  if (js.includes("window.__origRAF")) return 1;
  if (js.includes("joinButton:b.some")) {
    return JSON.stringify({ joined: true, loginForm: false, joinButton: false });
  }
  if (js.includes('ClipboardEvent("paste"')) {
    const from = js.indexOf('setData("text/plain",') + 'setData("text/plain",'.length;
    page.pasted = JSON.parse(js.slice(from, js.indexOf(");ed.dispatchEvent")));
    record({ kind: "pasted", text: page.pasted });
    return 1;
  }
  if (js.includes("JSON.stringify({len:")) {
    const t = page.pasted ?? "";
    return JSON.stringify({ len: t.replace(/\s+/g, "").length, first: t.trim().split("\n")[0] });
  }
  if (js.includes("img[src^=blob]")) return page.files.length;
  if (js.includes('setAttribute("data-sgf","1")')) return 1;
  if (js.includes('setAttribute("data-sgt","post")')) return 1;
  if (js.includes('setAttribute("data-sgt","w")')) return true;
  // Post still enabled after the click, i.e. nothing is submitting.
  if (js.includes('document.querySelector("[data-sgt=post]")')) return !posts();
  if (js.includes("[aria-label=Post][role=button]")) return true;
  if (js.includes("/pending|admin approval")) return cfg.scenario === "pending";
  if (js.includes('.innerText.includes("Sgtoday")')) return true;
  if (js.startsWith("!!(")) return true;
  // The composer dialog is gone.
  if (js.startsWith("!(")) return posts();
  if (js.includes(".some(d=>/Create post/.test(d.innerText))")) return true;
  if (js.includes("Discard|Leave")) return true;
  record({ kind: "unknown-eval", js });
  return undefined;
}

function proxy(path, body) {
  const route = path.split("?")[0];
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
  meanwhile(route);
  switch (route) {
    case "/health":
      if (cfg.scenario === "no-browser") throw new TypeError("fetch failed");
      return json({ status: "ok" });
    case "/new":
      if (cfg.scenario === "no-tab")
        return new Response("chrome is not connected", { status: 500 });
      return json({ targetId: "T1" });
    case "/eval":
      return json({ value: evaluate(body ?? "") });
    case "/setFiles":
      page.files = JSON.parse(body).files;
      return json({ ok: true });
    case "/click":
    case "/clickAt":
      if (body === "[data-sgt=post]") page.postClicked = true;
      if (page.postClicked && cfg.scenario === "killed") process.kill(process.pid, "SIGKILL");
      return json({ ok: true });
    case "/screenshot":
    case "/close":
      return json({ ok: true });
    default:
      return new Response(`no route ${route}`, { status: 404 });
  }
}

globalThis.fetch = async (input, init = {}) => {
  const url = String(input instanceof Request ? input.url : input);
  const method = init.method ?? "GET";
  const body = typeof init.body === "string" ? init.body : undefined;
  if (url.startsWith(`${PROXY}/`)) {
    const path = url.slice(PROXY.length);
    if (!path.startsWith("/eval")) record({ kind: "proxy", method, path, body });
    return proxy(path, body);
  }
  if (url === "https://www.facebook.com/" && method === "HEAD") {
    record({ kind: "fetch", method, url });
    return new Response(null, { status: 200 });
  }
  record({ kind: "refused-fetch", method, url });
  throw new TypeError(`fb-publish world: refused ${method} ${url}`);
};
