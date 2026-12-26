/**
 * Runs `social:fb-publish` or `social:fb-lint` over fixture week folders, for
 * the tests of the two scripts.
 *
 * The real publisher runs from launchd against the owner's logged-in Chrome,
 * so nothing here ever runs it. Each case copies the script into a temp dir
 * (its `src/` a symlink to the real one), so the script's own output root,
 * lock and alert files resolve inside the temp dir, and runs the copy with
 * fb-publish-world.mjs preloaded: a fake CDP proxy playing the group page,
 * recorded notifications, a fixed clock, and no file write outside the temp
 * dir. On macOS the run is also inside `sandbox-exec`, which denies every
 * outbound connection, the real proxy on localhost:3456 included, and every
 * file write outside the temp dir.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "vitest";

const SCRAPER = join(import.meta.dirname, "..", "..");
const WORLD = join(import.meta.dirname, "fb-publish-world.mjs");
const LOCK = ".fb-publish.lock";
const TSX = join(SCRAPER, "node_modules", "tsx", "dist", "loader.mjs");

export type Scenario = "post" | "pending" | "stuck" | "no-tab" | "no-browser" | "killed";
/** A week folder's files: a string is written as it is, anything else as JSON. */
export type WeekFiles = Record<string, unknown>;

export interface Run {
  root: string;
  /** Where its clock stood. */
  now: string;
  status: number | null;
  /** What the script printed, line by line, with ICU's narrow spaces made plain. */
  lines: string[];
  stderr: string;
  /** Requests, notifications and refusals, as fb-publish-world.mjs recorded them. */
  world: Array<Record<string, unknown>>;
  /** The absolute path of a week folder, or of a file in it. */
  path: (week: string, file?: string) => string;
  /** A JSON file of a week after the run; null when there is none. */
  json: <T = unknown>(week: string, file: string) => T | null;
  alerts: Record<string, string> | null;
}

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");

const roots: string[] = [];
export function removeRuns() {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
}

export interface RunOptions {
  now: string;
  scenario?: Scenario;
  /**
   * When the run first calls `route`, a proxy route or a file function, someone
   * else saves this file, or the clock moves to `now`.
   */
  during?: { route: string } & ({ week: string; file: string; content: unknown } | { now: string });
  /** The run cannot write this file, or anything in this week folder. */
  readOnly?: { week: string; file?: string };
  /** Go on in this earlier run's folder. A lock it left is as old as that run. */
  after?: Run;
  /** The web-access versions in the plugin cache. One that is `false` lacks the check-deps script. */
  webAccess?: Record<string, boolean>;
}
/** Under the home folder, one folder per version. */
export const WEB_ACCESS = ".claude/plugins/cache/web-access/web-access";

/**
 * Write `weeks` (folder name → files) into a fresh temp copy, or into the
 * folder of an earlier run, and run `script args` there once, the clock
 * standing at `now`. An argument that names one of the weeks becomes that
 * folder's path.
 */
export function runWeeks(
  script: "social-fb-publish.ts" | "social-fb-lint.ts",
  args: string[],
  weeks: Record<string, WeekFiles>,
  { now, scenario = "post", during, readOnly, after, webAccess = { "2.6.0": true } }: RunOptions,
): Run {
  const root = after?.root ?? realpathSync(mkdtempSync(join(tmpdir(), "fb-publish-")));
  const groups = join(root, "output", "social", "fb-groups");
  const lock = join(groups, LOCK);
  const log = join(root, "world.jsonl");
  const path = (week: string, file = "") => join(groups, week, file);
  const text = (content: unknown) =>
    typeof content === "string" ? content : JSON.stringify(content, null, 2);
  if (after) {
    rmSync(log, { force: true });
    const then = new Date(after.now);
    if (existsSync(lock)) utimesSync(lock, then, then);
  } else {
    roots.push(root);
    mkdirSync(join(root, "scripts"));
    copyFileSync(join(SCRAPER, "scripts", script), join(root, "scripts", script));
    symlinkSync(join(SCRAPER, "src"), join(root, "src"));
    writeFileSync(join(root, "package.json"), '{ "type": "module" }\n');
    mkdirSync(join(root, "tmp"));
    mkdirSync(groups, { recursive: true });
    for (const [version, complete] of Object.entries(webAccess)) {
      const scripts = join(root, WEB_ACCESS, version, "scripts");
      mkdirSync(scripts, { recursive: true });
      if (complete) writeFileSync(join(scripts, "check-deps.mjs"), "");
    }
  }
  for (const [week, files] of Object.entries(weeks)) {
    mkdirSync(path(week), { recursive: true });
    for (const [name, content] of Object.entries(files))
      writeFileSync(path(week, name), text(content));
  }

  const node = [
    process.execPath,
    "--import",
    pathToFileURL(WORLD).href,
    "--import",
    pathToFileURL(TSX).href,
    join(root, "scripts", script),
    ...args.map((a) => (a in weeks ? path(a) : a)),
  ];
  const profile =
    "(version 1)(allow default)(deny network-outbound (remote ip))" +
    `(deny file-write* (require-all (require-not (subpath "${root}")) (require-not (subpath "/dev"))))`;
  const [cmd, ...rest] =
    process.platform === "darwin" ? ["/usr/bin/sandbox-exec", "-p", profile, ...node] : node;
  const out = spawnSync(cmd, rest, {
    cwd: root,
    encoding: "utf8",
    timeout: 60_000,
    env: {
      PATH: process.env.PATH,
      HOME: root,
      TMPDIR: join(root, "tmp"),
      TSX_DISABLE_CACHE: "1",
      FB_WORLD: JSON.stringify({
        root,
        now,
        scenario,
        during:
          during && "file" in during
            ? {
                route: during.route,
                path: path(during.week, during.file),
                text: text(during.content),
              }
            : during,
        readOnly: readOnly && resolve(path(readOnly.week, readOnly.file)),
      }),
    },
  });
  const read = <T>(f: string): T | null =>
    existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as T) : null;
  return {
    root,
    now,
    status: out.status,
    lines: out.stdout.replace(/[\u202f\u00a0]/g, " ").split("\n"),
    stderr: out.stderr,
    world: existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l))
      : [],
    path,
    json: (week, file) => read(path(week, file)),
    alerts: read(join(groups, ".fb-publish-alerts.json")),
  };
}

export const of = (r: Run, kind: string) => r.world.filter((e) => e.kind === kind);
export const proxyCalls = (r: Run, route: string) =>
  of(r, "proxy").filter((e) => String(e.path).split("?")[0] === route);
export const notices = (r: Run) => of(r, "notify").map((e) => String(e.script));

/** Nothing reached anything but the fake proxy, and no write left the temp dir. */
export function expectContained(r: Run) {
  expect(r.stderr).not.toMatch(/refused/);
  for (const kind of ["refused-fetch", "refused-write", "refused-command", "unknown-eval"]) {
    expect(of(r, kind), kind).toEqual([]);
  }
  expect(existsSync(join(r.root, "output", "social", "fb-groups", LOCK))).toBe(false);
}
