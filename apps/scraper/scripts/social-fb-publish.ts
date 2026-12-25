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
// dropped after arming (and moves on; a re-arm clears the skip), and never
// retries a post that may have gone up: just before each click on Post it adds
// a line to .fb-publish-clicks.txt, so a run killed after the click, or a
// result lost from _published.json, counts too. At that moment it reads the
// week again, and does not click a post that was disarmed, moved, edited or
// recorded since, or whose catch-up is over. The Mac is not always on
// (owner, 2026-11-04): a late post catches up when it comes back, until
// catchUpUntil (Saturday 12pm of its weekend; for a Monday or Tuesday week
// list, 12pm the next day), and is missed after that. A run with no browser or
// no network sends nothing and records nothing, so the post stays due. A week
// whose files cannot be read, or whose folder is not named by a Monday, sends
// nothing and notifies; the other weeks go on. Every result lands in
// _published.json and in a macOS notification. What --arm schedules and what
// one --due run does are decided in src/social/fb-publish.ts and carried out
// here.
//
// The browser flow only ever opens its own tab and closes it afterwards.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  globSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  checkWeek,
  findingLine,
  parseFbPost,
  postFiles,
  readyPost,
  type ReadyPost,
} from "../src/social/fb-lint.js";
import { fridayOfWeek } from "../src/social/fb-groups.js";
import {
  CLICKS,
  armSchedule,
  disarm,
  pastWeeks,
  readClicks,
  readJson,
  readRecord,
  readWeekState,
  recordClick,
  recordOutcome,
  shaOfFile as sha,
  writeJson,
} from "../src/social/fb-history.js";
import type { FbPhoto } from "../src/social/fb-photos.js";
import { planArm, planDue, sgt, type ArmedWeek } from "../src/social/fb-publish.js";
import {
  MIN_GAP_MINUTES,
  catchUpUntil,
  holdAlertDue,
  lateness,
  stateOf,
  type Armed,
  type Outcome,
  type PostState,
} from "../src/social/fb-schedule.js";
import {
  GROUP_PAGE_SNAPSHOT_JS,
  groupPageVerdict,
  type GroupPageSnapshot,
} from "../src/social/fb-page-state.js";

const PROXY = "http://localhost:3456";
/** One folder per installed version. */
const WEB_ACCESS = join(process.env.HOME ?? "", ".claude/plugins/cache/web-access/web-access");
const ROOT = resolve(import.meta.dirname, "..", "output/social/fb-groups");
const LOCK = join(ROOT, ".fb-publish.lock");
/** When each held post (and a crashed run) last notified: see holdAlertDue. */
const ALERTS = join(ROOT, ".fb-publish-alerts.json");

const args = process.argv.slice(2).filter((a) => a !== "--");
const mode = args.find((a) => a.startsWith("--"));
const rest = args.filter((a) => !a.startsWith("--"));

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
 * Thrown by publish() only before Post was clicked, so nothing can have gone
 * up: the run records nothing and the post stays due.
 */
class NotSent extends Error {}

/** An error's message plus its cause (undici puts the real reason there). */
function errText(e: unknown): string {
  const err = e as Error & { cause?: { message?: string; name?: string } };
  const cause = err?.cause ? `: ${err.cause.message || err.cause.name}` : "";
  return `${String(err?.message ?? e).split("\n")[0]}${cause}`;
}

/**
 * Notify under `key` unless it already did within HOLD_ALERT_EVERY_MINUTES, or
 * ever, with `once`. ALERTS only spaces the notices out, so it never stops a
 * run: one that cannot be read counts as empty, and the next notice writes it
 * anew.
 */
function alert(key: string, title: string, msg: string, now: Date, once = false) {
  let alerts: Record<string, string> = {};
  try {
    alerts = readRecord<string>(ALERTS);
  } catch (e) {
    log(`the notice record cannot be read, starting a new one: ${errText(e)}`);
  }
  if (once ? alerts[key] : !holdAlertDue(alerts[key], now)) return;
  notify(title, msg);
  try {
    writeJson(ALERTS, { ...alerts, [key]: now.toISOString() });
  } catch (e) {
    log(`the notice record cannot be written, so this notice may repeat: ${errText(e)}`);
  }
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

/** A due post that does not go up as it stands. Trying again does not help, so it is no `hold`. */
function notSent(dir: string, file: string, why: string, now: Date) {
  log(`skip ${file}: ${why}`);
  alert(`${basename(dir)}/${file} not sent`, "FB post not sent", `${file}: ${why}.`, now);
}

// ---- week files ----------------------------------------------------------

interface WeekPost {
  file: string;
  md: string;
}

const readPost = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const readWeek = (dir: string): WeekPost[] =>
  postFiles(dir).map((f) => ({ file: basename(f), md: readPost(dir, basename(f)) }));

/** What a week, or one post of it, must pass before it is armed or tried in the composer. */
const check = (dir: string, posts: WeekPost[]) =>
  checkWeek({
    posts,
    photos: readJson<FbPhoto[] | null>(join(dir, "photos.json"), null),
    exists: (file) => existsSync(join(dir, file)),
    friday: fridayOfWeek(basename(dir)),
  });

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

/**
 * The script that starts the proxy, of the newest web-access that has it: a
 * release first, then any other folder (a pre-release, a commit).
 */
function checkDeps(): string {
  if (process.env.WEB_ACCESS_CHECK_DEPS) return process.env.WEB_ACCESS_CHECK_DEPS;
  const isRelease = (version: string) => Number(/^\d+\.\d+\.\d+$/.test(version));
  const versions = existsSync(WEB_ACCESS) ? readdirSync(WEB_ACCESS) : [];
  const script = versions
    .sort((a, b) => isRelease(b) - isRelease(a) || b.localeCompare(a, "en", { numeric: true }))
    .map((version) => join(WEB_ACCESS, version, "scripts/check-deps.mjs"))
    .find((path) => existsSync(path));
  if (!script) throw new Error(`web-access is not installed in ${WEB_ACCESS}`);
  return script;
}

async function ensureProxy() {
  try {
    await proxy("/health");
    return;
  } catch {
    execFileSync(process.execPath, [checkDeps(), "--browser", "chrome"], {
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

/** What a dry run found. Nothing was posted, so it is no Outcome. */
type DryRun = { chars: number; images: number; screenshot: string } | { error: string };
/** Why recordClick stopped the click on Post. Nothing was posted, so it is no Outcome. */
type NotClicked = { notClicked: string };

/**
 * Fill the group's composer with the post and its images and click Post.
 * Returns the outcome to record, or why Post was not clicked. A post without
 * its schedule entry is a dry run, which stops before the click.
 */
async function publish(dir: string, post: ReadyPost, armed: Armed): Promise<Outcome | NotClicked>;
async function publish(dir: string, post: ReadyPost, armed: null): Promise<DryRun>;
async function publish(
  dir: string,
  post: ReadyPost,
  armed: Armed | null,
): Promise<Outcome | NotClicked | DryRun> {
  const now = () => new Date().toISOString();
  const { group: g, body } = post;
  const files = [post.image, ...post.photos].map((f) => join(dir, f));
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

    if (!armed) {
      const shot = join(dir, `_dryrun-${g.n}.png`);
      await proxy(`/screenshot?target=${tab}&file=${encodeURIComponent(shot)}`);
      return { chars: len, images: imgs, screenshot: shot };
    }

    await ev(
      tab,
      `(()=>{document.querySelectorAll("[data-sgt]").forEach(x=>x.removeAttribute("data-sgt"));[...document.querySelectorAll("[aria-label=Post][role=button]")].pop().setAttribute("data-sgt","post");return 1})()`,
    );
    let notClicked: string | null;
    try {
      notClicked = recordClick(dir, armed, new Date());
    } catch (e) {
      throw new NotSent(errText(e));
    }
    if (notClicked) return { notClicked };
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
      log(`${post.file}: Post click did not register, clicking it in JS`);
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
    return armed ? { status: "failed", at: now(), error: msg } : { error: msg };
  } finally {
    if (!clickedPost) {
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
  const { ready: posts, findings } = check(dir, readWeek(dir));
  if (findings.length) {
    for (const f of findings) console.log(`  ✗ ${findingLine(f)}`);
    console.log(`\n[fb-publish] not armed: ${findings.length} problem(s)`);
    process.exit(1);
  }
  const plan = planArm(posts, basename(dir), pastWeeks(ROOT), (f) => sha(join(dir, f)));
  for (const { file, why } of plan.byHand)
    console.log(`  − ${file}: not armed, post by hand — ${why}`);
  if (!plan.ok) {
    for (const f of plan.findings) console.log(`  ✗ ${findingLine(f)}`);
    const [{ rule }] = plan.findings;
    if (rule === "post-by")
      console.log(
        `\n[fb-publish] not armed: move its '- Post on:' date, or take it out of the week`,
      );
    if (rule === "repost-gap")
      console.log(
        `\n[fb-publish] not armed: move the '- Post on:' date of ${plan.findings.length} post(s), or take them out of the week`,
      );
    process.exit(1);
  }
  const { armed } = plan;
  const past = armed.filter((a) => Date.parse(a.at) < Date.now());
  const unskipped = armSchedule(dir, armed);
  for (const a of armed)
    console.log(
      `  ${sgt(a.at).padEnd(22)} ${a.file}${past.includes(a) ? "  (already past: --due posts it now)" : ""}${unskipped.includes(a.file) ? "  (was skipped: armed again)" : ""}`,
    );
  console.log(`\n[fb-publish] armed ${armed.length} post(s) in ${join(dir, "_schedule.json")}`);
}

/** An outcome's error text, if it has one. An entry written by hand may be a bare word. */
const errorOf = (o: Outcome | undefined) =>
  o && typeof o === "object" && "error" in o ? o.error : "";

/** A state as `--status` prints it. A miss reads `missed` before `--due` has recorded it too. */
function stateLabel(s: PostState): string {
  if (s.kind === "expired") return "missed";
  if (s.kind !== "settled") return s.kind;
  const { status } = s.outcome;
  return status === "failed" || status === "missed" || status === "skipped" ? status : "done";
}

function status(dirs: string[]) {
  const now = new Date();
  for (const dir of dirs) {
    const { armed, outcomes: done } = readWeekState(dir);
    console.log(`${basename(dir)}${armed?.length ? "" : " — not armed"}`);
    for (const a of armed ?? []) {
      const s = stateOf(a, done[a.file], now);
      const why = errorOf(done[a.file]);
      const changed =
        existsSync(join(dir, a.file)) && sha(join(dir, a.file)) !== a.sha
          ? "  ⚠ edited since arming"
          : "";
      console.log(
        `  ${stateLabel(s).padEnd(8)} ${sgt(a.at).padEnd(22)} ${a.file}${why ? `  — ${why}` : ""}${s.kind === "due" ? `  (late: goes up until ${sgt(s.until)})` : ""}${changed}`,
      );
    }
  }
}

const armedWeek = (dir: string): ArmedWeek => ({
  dir,
  read: () => readWeekState(dir),
  shaOf: (file) => (existsSync(join(dir, file)) ? sha(join(dir, file)) : null),
  postOf: (file) => parseFbPost(readPost(dir, file)),
});

/** A week's results, each with its `{week}/{file}`. A week that cannot be read is reported by planDue. */
function resultsOf(dir: string): Array<[string, Outcome]> {
  try {
    return Object.entries(readWeekState(dir).outcomes)
      .filter(([, o]) => o)
      .map(([file, o]) => [`${basename(dir)}/${file}`, o]);
  } catch {
    return [];
  }
}

/**
 * Record what became of a post. Returns whether it is on record now for the
 * first time. A result that cannot be saved is reported and the run goes on:
 * the click is on record, so nothing goes up twice.
 */
function record(dir: string, file: string, o: Outcome, now: Date): boolean {
  try {
    return recordOutcome(dir, file, o);
  } catch (e) {
    const what = `${basename(dir)}/${file}: ${o.status}, but its result cannot be saved: ${errText(e)}`;
    log(what);
    alert(`${basename(dir)}/_published.json`, "FB result not saved", `${what}.`, now);
    return false;
  }
}

/** Publish a due post and record what became of it, or hold it when nothing can be sent. */
async function send(dir: string, a: Armed, now: Date) {
  // Read before the wait for the browser: the text sent is the text whose hash was just checked.
  const md = readPost(dir, a.file);
  const notReady = await ready();
  if (notReady) {
    // Nothing was sent and nothing is recorded: the next run tries again.
    hold(dir, a, notReady, now);
    return;
  }
  const post = readyPost(a.file, md);
  let r: Outcome | NotClicked;
  if (post) {
    log(`publishing ${a.file} to ${post.group.name}`);
    try {
      r = await publish(dir, post, a);
    } catch (e) {
      if (!(e instanceof NotSent)) throw e;
      hold(dir, a, e.message, now);
      return;
    }
  } else {
    // --arm schedules only complete posts, so only a schedule edited by hand gets here.
    const { group, body, image } = parseFbPost(md);
    const lacks = [!group && "group", body === null && "text", !image && "card"].filter(Boolean);
    r = { status: "failed", at: now.toISOString(), error: `the post has no ${lacks.join(", ")}` };
  }
  if ("notClicked" in r) {
    notSent(dir, a.file, r.notClicked, now);
    return;
  }
  // Whether or not it can be recorded: the post may be up.
  record(dir, a.file, r, now);
  const why = errorOf(r) ? ` — ${errorOf(r)}` : "";
  log(`${r.status} ${a.file}${why}`);
  notify(
    r.status === "failed" ? "FB post FAILED" : "FB post sent",
    `${post?.group.name ?? a.file}: ${r.status}${why}`,
  );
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
    try {
      readClicks(ROOT);
    } catch (e) {
      // No week can be read without it: one notice here, not one for each week.
      const why = `${CLICKS} cannot be read: ${errText(e)}`;
      log(`${why}; nothing goes up`);
      alert(
        CLICKS,
        "FB publisher stopped",
        `${why}. No post goes up until it can. Never delete or empty it: it keeps posts from going up twice.`,
        now,
      );
      return;
    }
    const dirs = globSync(`${ROOT}/*/_schedule.json`).sort().map(dirname);
    const results = dirs.flatMap(resultsOf);
    for (const [post, { at }] of results.filter(([, o]) => Date.parse(o.at) > now.getTime())) {
      const what = `${post}: its "at", ${at}, is ${sgt(at)} in Singapore, in the future`;
      log(what);
      alert(
        `${post} at ${at}`,
        "FB result in the future",
        `${what}. Write it in UTC: Singapore time minus 8 hours.`,
        now,
        true,
      );
    }
    const recent = results.map(([, o]) => o);
    for (const step of planDue(dirs.map(armedWeek), recent, now)) {
      if (step.kind === "broken-week") {
        const week = basename(step.dir);
        const why = errText(step.error);
        log(`broken week ${week}: ${why}; nothing of it goes up`);
        alert(
          week,
          "FB week broken",
          `${week}: ${why}. Nothing of it goes up until this is fixed. Keep every result in _published.json.`,
          now,
        );
        continue;
      }
      if (step.kind === "record-cut-off") {
        if (!record(step.dir, step.file, step.outcome, now)) continue;
        log(`failed ${step.file} — ${step.outcome.error}`);
        notify("FB post FAILED", `${step.file}: ${step.outcome.error}`);
        continue;
      }
      const { dir, armed: a } = step;
      switch (step.kind) {
        case "record-missed":
          if (!record(dir, a.file, step.outcome, now)) break;
          log(`missed ${a.file}`);
          notify("FB post missed", `${a.file} (${sgt(a.at)}) was not posted`);
          break;
        case "skip-changed":
          notSent(dir, a.file, "it changed after arming. Re-arm the week", now);
          break;
        case "record-skipped":
          if (!record(dir, a.file, step.outcome, now)) break;
          log(`skipped ${a.file}: ${step.outcome.error}`);
          notify("FB post skipped", `${a.file}: ${step.outcome.error}`);
          break;
        case "wait-gap":
          log(`hold ${a.file}: less than ${MIN_GAP_MINUTES} min since the last post`);
          break;
        case "send":
          await send(dir, a, now);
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
  const w = readWeek(dir).find((x) => parseFbPost(x.md).group?.n === Number(rest[1]));
  if (!w) {
    console.error(`no post #${rest[1]} in ${dir}`);
    process.exit(2);
  }
  const {
    ready: [post],
    findings,
  } = check(dir, [w]);
  // Only this post's own: photos.json is about the whole week's posts.
  if (!post) {
    for (const f of findings.filter((x) => x.file === w.file)) console.log(`  ✗ ${findingLine(f)}`);
    process.exit(1);
  }
  const r = await publish(dir, post, null);
  if ("error" in r) {
    console.log(`  ✗ ${r.error}`);
    process.exit(1);
  }
  log(
    `dry run ${post.file}: ${r.chars} chars, ${r.images} images, Post enabled; screenshot ${r.screenshot}`,
  );
  console.log("  ✓ dry run — nothing posted");
  process.exit(0);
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
