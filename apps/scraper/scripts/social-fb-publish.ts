// Publish the week's Facebook group posts on our own schedule.
//
//   pnpm social:fb-publish -- --arm     output/social/fb-groups/2026-11-02
//   pnpm social:fb-publish -- --status  [output/social/fb-groups/2026-11-02]
//   pnpm social:fb-publish -- --dry-run output/social/fb-groups/2026-11-02 6
//   pnpm social:fb-publish -- --due     # what the launchd job runs every 10 min
//   pnpm social:fb-publish -- --disarm  output/social/fb-groups/2026-11-02
//
// Owner, 2026-11-03: Meta closed group posting to apps, so the posts go up
// through the owner's logged-in Chrome (web-access CDP proxy, localhost:3456),
// as the Sgtoday Page, at each group's slot (src/social/fb-schedule.ts).
//
// --arm is the human gate: it runs the fb-lint checks, refuses a post that
// would go up inside its group's repost gap (counted from when the group's
// last post actually went up, in the earlier weeks' _published.json), and
// writes _schedule.json with each post's publish time and file hash. --due posts at
// most ONE due post per run, MIN_GAP_MINUTES after the last one, skips a post
// whose file changed after arming, records as skipped a post whose group was
// dropped after arming (and moves on), and never retries a post that may have
// gone up. The Mac is not always on (owner, 2026-11-04): a late post catches
// up when it comes back, until catchUpUntil (Saturday 12pm of its weekend;
// for a Monday or Tuesday week list, 12pm the next day), and is missed after
// that. A run with no browser or no network sends nothing
// and records nothing, so the post stays due. Every result lands in
// _published.json and in a macOS notification.
//
// The browser flow only ever opens its own tab and closes it afterwards.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, globSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  lintFbPost,
  parseFbPost,
  postFiles,
  postedOn,
  type FbPost,
} from "../src/social/fb-lint.js";
import { postByError } from "../src/social/fb-groups.js";
import { disarm, pastWeeks } from "../src/social/fb-history.js";
import { validatePhotos, type FbPhoto } from "../src/social/fb-photos.js";
import {
  MIN_GAP_MINUTES,
  catchUpUntil,
  holdAlertDue,
  lastPostAt,
  lateness,
  publishAtAfterGap,
  repostGapError,
  stateOf,
  tooSoon,
  type Armed,
  type Result,
} from "../src/social/fb-schedule.js";
import {
  GROUP_PAGE_SNAPSHOT_JS,
  groupPageVerdict,
  type GroupPageSnapshot,
} from "../src/social/fb-page-state.js";

const PROXY = "http://localhost:3456";
const CHECK_DEPS =
  process.env.WEB_ACCESS_CHECK_DEPS ??
  join(
    process.env.HOME ?? "",
    ".claude/plugins/cache/web-access/web-access/2.5.4/scripts/check-deps.mjs",
  );
const ROOT = resolve(import.meta.dirname, "..", "output/social/fb-groups");
const LOCK = join(ROOT, ".fb-publish.lock");
/** When each held post (and a crashed run) last notified: see holdAlertDue. */
const ALERTS = join(ROOT, ".fb-publish-alerts.json");

const args = process.argv.slice(2).filter((a) => a !== "--");
const mode = args.find((a) => a.startsWith("--"));
const rest = args.filter((a) => !a.startsWith("--"));

const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");
const readJson = <T>(f: string, d: T): T =>
  existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as T) : d;
const writeJson = (f: string, v: unknown) => writeFileSync(f, JSON.stringify(v, null, 2) + "\n");
const sgt = (iso: string) =>
  new Date(iso).toLocaleString("en-SG", {
    timeZone: "Asia/Singapore",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (s: string) => console.log(`[fb-publish ${new Date().toISOString()}] ${s}`);

function notify(title: string, msg: string) {
  try {
    execFileSync("osascript", [
      "-e",
      `display notification ${JSON.stringify(msg)} with title ${JSON.stringify(title)}`,
    ]);
  } catch {
    // Not on macOS or no GUI session: the log line is the record.
  }
}

/**
 * Thrown by publish() only before anything was typed into a composer, so
 * nothing can have gone up: the run records nothing and the post stays due.
 */
class NotSent extends Error {}

/** An error's message plus its cause (undici puts the real reason there). */
function errText(e: unknown): string {
  const err = e as Error & { cause?: { message?: string; name?: string } };
  const cause = err?.cause ? `: ${err.cause.message || err.cause.name}` : "";
  return `${String(err?.message ?? e).split("\n")[0]}${cause}`;
}

/** Notify under `key` unless it already did within HOLD_ALERT_EVERY_MINUTES. */
function alert(key: string, title: string, msg: string, now: Date) {
  const alerts = readJson<Record<string, string>>(ALERTS, {});
  if (!holdAlertDue(alerts[key], now)) return;
  alerts[key] = now.toISOString();
  writeJson(ALERTS, alerts);
  notify(title, msg);
}

/**
 * A due post that could not be sent this run. 2026-11-19: #10 hit three
 * `proxy /new` errors in a row, each one crashed the run without a word, and
 * it went up 21h44m late. A hold now says why and how late, hourly.
 */
function hold(dir: string, a: Armed, reason: string, now: Date) {
  const late = lateness(a.at, now);
  const until = sgt(catchUpUntil(a.at));
  log(`hold ${a.file}: ${reason} (${late}; retried every run until ${until})`);
  alert(
    `${basename(dir)}/${a.file}`,
    "FB post held",
    `${a.file}, ${late}: ${reason}. Retrying every 10 min until ${until}.`,
    now,
  );
}

// ---- week files ----------------------------------------------------------

interface WeekPost {
  file: string;
  post: FbPost;
  md: string;
}

function readWeek(dir: string): WeekPost[] {
  return postFiles(dir).map((f) => {
    const md = readFileSync(f, "utf8");
    return { file: f, post: parseFbPost(md), md };
  });
}

/** The Friday of a week folder (named by its Monday). */
const fridayOf = (dir: string) =>
  new Date(Date.parse(`${basename(dir)}T00:00:00Z`) + 4 * 864e5).toISOString().slice(0, 10);

/** The fb-lint checks that matter at publish time, per post and for the week. */
function gate(dir: string, posts: WeekPost[]): string[] {
  const friday = fridayOf(dir);
  const errs: string[] = [];
  for (const { file, post } of posts) {
    for (const e of lintFbPost(post, friday)) errs.push(`${basename(file)}: ${e}`);
    for (const f of [post.image, ...post.photos])
      if (f && !existsSync(join(dir, f))) errs.push(`${basename(file)}: ${f} missing`);
    if (!post.image) errs.push(`${basename(file)}: no '- Image:' card`);
  }
  if (existsSync(join(dir, "photos.json")))
    errs.push(
      ...validatePhotos(
        readJson<FbPhoto[]>(join(dir, "photos.json"), []),
        posts.map((p) => p.post),
      ),
    );
  return errs;
}

// ---- CDP proxy -----------------------------------------------------------

async function proxy(path: string, body?: string): Promise<any> {
  const r = await fetch(PROXY + path, body === undefined ? {} : { method: "POST", body });
  const t = await r.text();
  if (!r.ok) throw new Error(`proxy ${path}: HTTP ${r.status} ${t.slice(0, 200)}`);
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}
const ev = async (t: string, js: string) => (await proxy(`/eval?target=${t}`, js))?.value;

async function ensureProxy() {
  try {
    await proxy("/health");
    return;
  } catch {
    execFileSync(process.execPath, [CHECK_DEPS, "--browser", "chrome"], {
      stdio: "inherit",
      timeout: 60_000,
    });
    await proxy("/health");
  }
}

/** Chrome reachable through the proxy and Facebook reachable: a run may post. */
async function ready(): Promise<string | null> {
  try {
    await ensureProxy();
  } catch (e) {
    return `browser not reachable (${(e as Error).message.split("\n")[0]})`;
  }
  try {
    await fetch("https://www.facebook.com/", {
      method: "HEAD",
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    return `no network (${(e as Error).message})`;
  }
  return null;
}

const RAF = `(()=>{if(!window.__origRAF){window.__origRAF=window.requestAnimationFrame;window.requestAnimationFrame=cb=>setTimeout(()=>cb(performance.now()),16);window.cancelAnimationFrame=id=>clearTimeout(id);}return 1})()`;
// The post editor: a Lexical textbox that is not a comment box.
const EDITOR = `[...document.querySelectorAll("[contenteditable=true][role=textbox][data-lexical-editor]")].filter(x=>!/^(Comment|Reply|Write a comment|Write an answer)/i.test(x.getAttribute("aria-label")||"")).pop()`;
const DIALOG = `[...document.querySelectorAll("[role=dialog]")].find(d=>d.querySelector("input[type=file][multiple]")&&/Create post/.test(d.innerText))`;

async function poll<T>(
  fn: () => Promise<T>,
  ok: (v: T) => boolean,
  tries: number,
  ms: number,
): Promise<T> {
  let v = await fn();
  for (let i = 1; i < tries && !ok(v); i++) {
    await sleep(ms);
    v = await fn();
  }
  return v;
}

/**
 * Fill the group's composer with the post and its images and, unless
 * dryRun, click Post. Returns the result to record.
 */
async function publish(dir: string, w: WeekPost, dryRun: boolean): Promise<Result> {
  const now = () => new Date().toISOString();
  const g = w.post.group!;
  const body = w.post.body!;
  const files = [w.post.image!, ...w.post.photos].map((f) => join(dir, f));
  let tab: string;
  try {
    await ensureProxy();
    tab = (await proxy("/new", g.url)).targetId as string;
  } catch (e) {
    throw new NotSent(`could not open a Chrome tab (${errText(e)})`);
  }
  let clickedPost = false;
  try {
    await sleep(6000);
    await ev(tab, RAF);
    // Right after the Mac wakes the group page can take well over 6s to render
    // (2026-11-05: #13 failed "not a member" on a page that showed Joined later).
    // A login wall stops the wait at once: it will not turn into Joined.
    const page = await poll(
      async (): Promise<GroupPageSnapshot> => ({
        joined: false,
        loginForm: false,
        joinButton: false,
        ...JSON.parse((await ev(tab, GROUP_PAGE_SNAPSHOT_JS)) ?? "{}"),
      }),
      (v) => v.joined || v.loginForm,
      10,
      3000,
    );
    const verdict = groupPageVerdict(page);
    if (verdict.kind === "hold") throw new NotSent(verdict.reason);
    if (verdict.kind === "fail") throw new Error(verdict.reason);

    // Open the composer. A click on a background tab often does not register,
    // and the dialog shows before its editor loads: click again only while no
    // "Create post" dialog is up, and otherwise wait for the editor.
    const ready = () => ev(tab, `!!(${DIALOG})&&!!(${EDITOR})`);
    let opened = false;
    for (let i = 0; i < 12 && !opened; i++) {
      const shown = await ev(
        tab,
        `[...document.querySelectorAll("[role=dialog]")].some(d=>/Create post/.test(d.innerText))`,
      );
      if (!shown) {
        await ev(
          tab,
          `(()=>{document.querySelectorAll("[data-sgt]").forEach(x=>x.removeAttribute("data-sgt"));const b=[...document.querySelectorAll("[role=button]")].filter(x=>/^(Write something|Create a public post)/.test((x.innerText||"").trim())).find(x=>{const r=x.getBoundingClientRect();return r.width>0&&r.top>=0&&r.top<innerHeight});if(b)b.setAttribute("data-sgt","w");return !!b})()`,
        );
        // A JS click opens it at once (verified 2026-11-03); a real mouse
        // click on a background tab mostly does not. Alternate, JS first.
        await proxy(`/${i % 2 ? "clickAt" : "click"}?target=${tab}`, "[data-sgt=w]").catch(
          () => null,
        );
      }
      await sleep(3000);
      opened = (await ready()) === true;
    }
    if (!opened) throw new Error("the composer did not open");
    const asPage = await ev(tab, `(${DIALOG}).innerText.includes("Sgtoday")`);
    if (!asPage) throw new Error("the composer is not posting as Sgtoday");

    // Paste the text: Lexical takes a paste event with real paragraph breaks.
    await ev(
      tab,
      `(()=>{const ed=${EDITOR};ed.focus();const dt=new DataTransfer();dt.setData("text/plain",${JSON.stringify(body)});ed.dispatchEvent(new ClipboardEvent("paste",{clipboardData:dt,bubbles:true,cancelable:true}));return 1})()`,
    );
    await sleep(2500);
    const got = await ev(
      tab,
      `(()=>{const t=(${EDITOR}).innerText;return JSON.stringify({len:t.replace(/\\s+/g,"").length,first:t.trim().split("\\n")[0]})})()`,
    );
    const { len, first } = JSON.parse(got);
    const want = body.replace(/\s+/g, "").length;
    if (len < want * 0.95 || first !== body.split("\n")[0].trim())
      throw new Error(`text did not paste (${len}/${want} chars, first line "${first}")`);

    // Attach card + photos, in order, through the composer's own file input.
    await ev(
      tab,
      `(()=>{document.querySelectorAll("[data-sgf]").forEach(x=>x.removeAttribute("data-sgf"));const i=(${DIALOG}).querySelector("input[type=file][multiple]");i.setAttribute("data-sgf","1");return 1})()`,
    );
    await proxy(`/setFiles?target=${tab}`, JSON.stringify({ selector: "[data-sgf='1']", files }));
    const imgs = await poll(
      () => ev(tab, `(${DIALOG}).querySelectorAll("img[src^=blob]").length`),
      (n) => n >= files.length,
      30,
      3000,
    );
    if (imgs < files.length) throw new Error(`only ${imgs}/${files.length} images attached`);
    const enabled = await poll(
      () =>
        ev(
          tab,
          `(()=>{const p=[...document.querySelectorAll("[aria-label=Post][role=button]")].pop();return !!p&&p.getAttribute("aria-disabled")!=="true"})()`,
        ),
      (v) => v === true,
      20,
      3000,
    );
    if (!enabled) throw new Error("the Post button never enabled");

    if (dryRun) {
      const shot = join(dir, `_dryrun-${g.n}.png`);
      await proxy(`/screenshot?target=${tab}&file=${encodeURIComponent(shot)}`);
      log(
        `dry run ${basename(w.file)}: ${len} chars, ${imgs} images, Post enabled; screenshot ${shot}`,
      );
      return { status: "published", at: now(), error: "dry run — nothing posted" };
    }

    await ev(
      tab,
      `(()=>{document.querySelectorAll("[data-sgt]").forEach(x=>x.removeAttribute("data-sgt"));[...document.querySelectorAll("[aria-label=Post][role=button]")].pop().setAttribute("data-sgt","post");return 1})()`,
    );
    clickedPost = true;
    await proxy(`/clickAt?target=${tab}`, "[data-sgt=post]");
    let gone = await poll(
      () => ev(tab, `!(${DIALOG})`),
      (v) => v === true,
      5,
      2000,
    );
    // A mouse click on a background tab often does not register (2026-11-05:
    // #13's composer stayed open with Post still enabled, and nothing was
    // posted). If Post is still enabled, nothing is submitting: click it in JS.
    if (
      !gone &&
      (await ev(
        tab,
        `(()=>{const p=document.querySelector("[data-sgt=post]");return !!p&&p.isConnected&&p.getAttribute("aria-disabled")!=="true"})()`,
      )) === true
    ) {
      log(`${basename(w.file)}: Post click did not register, clicking it in JS`);
      await proxy(`/click?target=${tab}`, "[data-sgt=post]");
    }
    if (!gone)
      gone = await poll(
        () => ev(tab, `!(${DIALOG})`),
        (v) => v === true,
        40,
        3000,
      );
    if (!gone) throw new Error("the composer is still open after Post");
    await sleep(4000);
    const pending = await ev(
      tab,
      `/pending|admin approval|awaiting approval|submitted for review/i.test(document.body.innerText)`,
    );
    return { status: pending ? "pending-approval" : "published", at: now() };
  } catch (e) {
    if (e instanceof NotSent) throw e;
    const shot = join(dir, `_failed-${g.n}.png`);
    await proxy(`/screenshot?target=${tab}&file=${encodeURIComponent(shot)}`).catch(() => null);
    const msg =
      (e as Error).message +
      (clickedPost ? " (Post was clicked: it MAY be up — check the group)" : "");
    return { status: "failed", at: now(), error: msg };
  } finally {
    if (dryRun || !clickedPost) {
      // Leave no draft behind: close the composer and discard.
      await proxy(`/click?target=${tab}`, '[aria-label="Close composer dialog"]').catch(() => null);
      await sleep(1500);
      await ev(
        tab,
        `(()=>{const b=[...document.querySelectorAll("[role=dialog] [role=button]")].find(x=>/^(Discard|Leave|Leave page)$/i.test((x.innerText||x.getAttribute("aria-label")||"").trim()));if(b)b.click();return !!b})()`,
      ).catch(() => null);
    }
    await proxy(`/close?target=${tab}`).catch(() => null);
  }
}

// ---- modes ---------------------------------------------------------------

function weekDirArg(): string {
  if (!rest[0]) {
    console.error(`usage: social:fb-publish -- ${mode} <fb-groups week dir>`);
    process.exit(2);
  }
  return resolve(rest[0]);
}

function arm(dir: string) {
  const posts = readWeek(dir);
  const errs = gate(dir, posts);
  if (errs.length) {
    for (const e of errs) console.log(`  ✗ ${e}`);
    console.log(`\n[fb-publish] not armed: ${errs.length} problem(s)`);
    process.exit(1);
  }
  const armed: Armed[] = [];
  const weeks = pastWeeks(ROOT);
  for (const { file, post, md } of posts) {
    const g = post.group!;
    if (g.manual) {
      console.log(`  − ${basename(file)}: not armed, post by hand — ${g.manual}`);
      continue;
    }
    const day = postedOn(md, basename(dir));
    if (!day) {
      console.log(`  ✗ ${basename(file)}: no '- Post on:' date`);
      process.exit(1);
    }
    const late = postByError(g, day, fridayOf(dir));
    if (late) {
      console.log(`  ✗ ${basename(file)}: ${late}`);
      console.log(
        `\n[fb-publish] not armed: move its '- Post on:' date, or take it out of the week`,
      );
      process.exit(1);
    }
    // A post whose repost gap ends after its slot goes up just after the gap, same day.
    const at = publishAtAfterGap(g, day, lastPostAt(weeks, g, basename(dir)));
    armed.push({ file: basename(file), at, sha: sha(file) });
  }
  armed.sort((a, b) => a.at.localeCompare(b.at));
  const gapErrs = armed.flatMap((a) => {
    const g = posts.find((p) => basename(p.file) === a.file)!.post.group!;
    const e = repostGapError(g, a.at, lastPostAt(weeks, g, basename(dir)));
    return e ? [`${a.file}: ${e}`] : [];
  });
  if (gapErrs.length) {
    for (const e of gapErrs) console.log(`  ✗ ${e}`);
    console.log(
      `\n[fb-publish] not armed: move the '- Post on:' date of ${gapErrs.length} post(s), or take them out of the week`,
    );
    process.exit(1);
  }
  const past = armed.filter((a) => Date.parse(a.at) < Date.now());
  writeJson(join(dir, "_schedule.json"), armed);
  for (const a of armed)
    console.log(
      `  ${sgt(a.at).padEnd(22)} ${a.file}${past.includes(a) ? "  (already past: --due posts it now)" : ""}`,
    );
  console.log(`\n[fb-publish] armed ${armed.length} post(s) in ${join(dir, "_schedule.json")}`);
}

function status(dirs: string[]) {
  const now = new Date();
  for (const dir of dirs) {
    const armed = readJson<Armed[]>(join(dir, "_schedule.json"), []);
    const done = readJson<Record<string, Result>>(join(dir, "_published.json"), {});
    console.log(`${basename(dir)}${armed.length ? "" : " — not armed"}`);
    for (const a of armed) {
      const s = stateOf(a, done[a.file], now);
      const changed =
        existsSync(join(dir, a.file)) && sha(join(dir, a.file)) !== a.sha
          ? "  ⚠ edited since arming"
          : "";
      console.log(
        `  ${s.padEnd(8)} ${sgt(a.at).padEnd(22)} ${a.file}${done[a.file]?.error ? `  — ${done[a.file].error}` : ""}${s === "due" ? `  (late: goes up until ${sgt(catchUpUntil(a.at))})` : ""}${changed}`,
      );
    }
  }
}

async function due() {
  // One run at a time: a stale lock (> 30 min) is from a crashed run.
  if (existsSync(LOCK) && Date.now() - statSync(LOCK).mtimeMs < 30 * 60e3) {
    log("another run holds the lock; exiting");
    return;
  }
  writeFileSync(LOCK, String(process.pid));
  try {
    const now = new Date();
    const scheds = globSync(`${ROOT}/*/_schedule.json`).sort();
    const recent = scheds.flatMap((f) =>
      Object.values(readJson<Record<string, Result>>(join(dirname(f), "_published.json"), {})),
    );
    for (const sched of scheds) {
      const dir = dirname(sched);
      const pubFile = join(dir, "_published.json");
      const done = readJson<Record<string, Result>>(pubFile, {});
      for (const a of readJson<Armed[]>(sched, [])) {
        const s = stateOf(a, done[a.file], now);
        if (s === "missed" && !done[a.file]) {
          done[a.file] = {
            status: "missed",
            at: now.toISOString(),
            error: `not posted by ${sgt(catchUpUntil(a.at))} (slot ${sgt(a.at)}): the Mac was off or asleep`,
          };
          writeJson(pubFile, done);
          log(`missed ${a.file}`);
          notify("FB post missed", `${a.file} (${sgt(a.at)}) was not posted`);
          continue;
        }
        if (s !== "due") continue;
        const f = join(dir, a.file);
        if (!existsSync(f) || sha(f) !== a.sha) {
          log(`skip ${a.file}: edited since arming — re-run --arm`);
          notify("FB post not sent", `${a.file} changed after arming. Re-arm the week.`);
          continue;
        }
        const w = readWeek(dir).find((x) => basename(x.file) === a.file)!;
        const g = w.post.group;
        if (!g) {
          // Its group left FB_GROUPS after arming (#109): it is never posted
          // to, and the posts after it still go up.
          const [why] = lintFbPost(w.post, fridayOf(dir));
          done[a.file] = { status: "skipped", at: now.toISOString(), error: why };
          writeJson(pubFile, done);
          log(`skipped ${a.file}: ${why}`);
          notify("FB post skipped", `${a.file}: ${why}`);
          continue;
        }
        if (tooSoon(recent, now)) {
          log(`hold ${a.file}: less than ${MIN_GAP_MINUTES} min since the last post`);
          return;
        }
        const notReady = await ready();
        if (notReady) {
          // Nothing was sent and nothing is recorded: the next run tries again.
          hold(dir, a, notReady, now);
          return;
        }
        log(`publishing ${a.file} to ${g.name}`);
        let r: Result;
        try {
          r = await publish(dir, w, false);
        } catch (e) {
          if (!(e instanceof NotSent)) throw e;
          hold(dir, a, e.message, now);
          return;
        }
        done[a.file] = r;
        writeJson(pubFile, done);
        log(`${r.status} ${a.file}${r.error ? ` — ${r.error}` : ""}`);
        notify(
          r.status === "failed" ? "FB post FAILED" : "FB post sent",
          `${g.name}: ${r.status}${r.error ? ` — ${r.error}` : ""}`,
        );
        return; // at most one post per run
      }
    }
  } finally {
    rmSync(LOCK, { force: true });
  }
}

if (mode === "--arm") arm(weekDirArg());
else if (mode === "--disarm") {
  const dir = weekDirArg();
  console.log(
    disarm(dir)
      ? "[fb-publish] disarmed"
      : `[fb-publish] ${dir} was never armed (no _schedule.json); left as it is`,
  );
} else if (mode === "--status")
  status(rest[0] ? [resolve(rest[0])] : globSync(`${ROOT}/*/_schedule.json`).map(dirname).sort());
else if (mode === "--dry-run") {
  const dir = weekDirArg();
  const w = readWeek(dir).find((x) => x.post.group?.n === Number(rest[1]));
  if (!w) {
    console.error(`no post #${rest[1]} in ${dir}`);
    process.exit(2);
  }
  const errs = gate(dir, [w]).filter((e) => e.startsWith(basename(w.file)));
  if (errs.length) {
    for (const e of errs) console.log(`  ✗ ${e}`);
    process.exit(1);
  }
  const r = await publish(dir, w, true);
  console.log(r.status === "failed" ? `  ✗ ${r.error}` : `  ✓ ${r.error}`);
  process.exit(r.status === "failed" ? 1 : 0);
} else if (mode === "--due") {
  try {
    await due();
  } catch (e) {
    const now = new Date();
    log(`run crashed: ${errText(e)}`);
    alert("__crash__", "FB publisher crashed", `${errText(e)} — see the fb-publish log`, now);
    throw e;
  }
} else {
  console.error("usage: social:fb-publish -- --arm|--disarm|--status|--dry-run|--due …");
  process.exit(2);
}
