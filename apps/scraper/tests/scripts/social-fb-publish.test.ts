/**
 * The step of `social:fb-publish -- --due` that sends a post and writes
 * `_published.json`. Arming is tested through `armSchedule`
 * (fb-history.test.ts), and when a post is due through `stateOf` and
 * `dueTarget` (fb-schedule.test.ts).
 *
 * The real publisher runs from launchd against the owner's logged-in Chrome,
 * so this never runs it. Each case copies the script into a temp dir (its
 * `src/` a symlink to the real one), so the script's own output root, lock and
 * alert files resolve inside the temp dir, and runs the copy with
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
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const SCRAPER = join(import.meta.dirname, "..", "..");
const WORLD = join(import.meta.dirname, "fb-publish-world.mjs");
const TSX = join(SCRAPER, "node_modules", "tsx", "dist", "loader.mjs");

// Wed 16 Dec 2026, 11:00 SGT. The week folder is named by its Monday.
const NOW = "2026-12-16T03:00:00.000Z";
const WEEK = "2026-12-14";
const DUE = "2026-12-16T02:50:00.000Z";
// Last Wednesday's slot: its catch-up ended Sat 12 Dec, 12pm.
const LONG_GONE = "2026-12-09T01:00:00.000Z";

const GROUPS = {
  1: "https://www.facebook.com/groups/ExpatSingaporeEvents/",
  5: "https://www.facebook.com/groups/kiddygreat/",
  7: "https://www.facebook.com/groups/355636928205111/",
  13: "https://www.facebook.com/groups/singaporevents/",
} as const;
type N = keyof typeof GROUPS;

const BODY = (n: N) =>
  `THIS WEEKEND IN SINGAPORE (#${n})\n\nSat: Gardens light trail, free\nSun: Jazz by the bay\n\nhttps://sgtoday.sg/weekend?utm_source=facebook`;
const fileOf = (n: N) => `${n}-group-${n}.md`;
const md = (n: N) =>
  [
    `# Post ${n}`,
    `- Group: ${GROUPS[n]}`,
    "- Post on: Wed 16 Dec",
    `- Image: \`card-${n}.png\``,
    `- Photos: \`photo-${n}a.jpg\` \`photo-${n}b.jpg\``,
    "---",
    BODY(n),
    "",
  ].join("\n");

interface Run {
  week: string;
  status: number | null;
  stderr: string;
  world: Array<Record<string, unknown>>;
  published: Record<string, { status: string; at: string; error?: string }> | null;
  alerts: Record<string, string> | null;
  root: string;
}

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

/**
 * Arm `posts` (each `[group, slot]`, in schedule order) in a fresh temp copy
 * and run `--due` once. `edited` posts change after arming.
 */
function runDue(
  posts: Array<[N, string]>,
  scenario: "post" | "pending" | "stuck" | "no-tab",
  edited: N[] = [],
): Run {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fb-publish-")));
  roots.push(root);
  mkdirSync(join(root, "scripts"));
  copyFileSync(
    join(SCRAPER, "scripts", "social-fb-publish.ts"),
    join(root, "scripts", "social-fb-publish.ts"),
  );
  symlinkSync(join(SCRAPER, "src"), join(root, "src"));
  writeFileSync(join(root, "package.json"), '{ "type": "module" }\n');
  mkdirSync(join(root, "tmp"));
  const week = join(root, "output", "social", "fb-groups", WEEK);
  mkdirSync(week, { recursive: true });
  const armed = posts.map(([n, at]) => {
    writeFileSync(join(week, fileOf(n)), md(n));
    const sha = createHash("sha256").update(md(n)).digest("hex");
    if (edited.includes(n)) writeFileSync(join(week, fileOf(n)), md(n).replace("Jazz", "Blues"));
    return { file: fileOf(n), at, sha };
  });
  writeFileSync(join(week, "_schedule.json"), JSON.stringify(armed, null, 2));

  const node = [
    process.execPath,
    "--import",
    pathToFileURL(WORLD).href,
    "--import",
    pathToFileURL(TSX).href,
    join(root, "scripts", "social-fb-publish.ts"),
    "--due",
  ];
  const profile =
    "(version 1)(allow default)(deny network-outbound (remote ip))" +
    `(deny file-write* (require-all (require-not (subpath "${root}")) (require-not (subpath "/dev"))))`;
  const [cmd, ...args] =
    process.platform === "darwin" ? ["/usr/bin/sandbox-exec", "-p", profile, ...node] : node;
  const out = spawnSync(cmd, args, {
    cwd: root,
    encoding: "utf8",
    timeout: 60_000,
    env: {
      PATH: process.env.PATH,
      HOME: root,
      TMPDIR: join(root, "tmp"),
      TSX_DISABLE_CACHE: "1",
      FB_WORLD: JSON.stringify({ root, now: NOW, scenario }),
    },
  });
  const read = <T>(f: string): T | null =>
    existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as T) : null;
  const log = join(root, "world.jsonl");
  return {
    week,
    status: out.status,
    stderr: out.stderr,
    world: existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l))
      : [],
    published: read(join(week, "_published.json")),
    alerts: read(join(root, "output", "social", "fb-groups", ".fb-publish-alerts.json")),
    root,
  };
}

const of = (r: Run, kind: string) => r.world.filter((e) => e.kind === kind);
const proxyCalls = (r: Run, route: string) =>
  of(r, "proxy").filter((e) => String(e.path).split("?")[0] === route);
const notices = (r: Run) => of(r, "notify").map((e) => String(e.script));

/** Nothing reached anything but the fake proxy, and no write left the temp dir. */
function expectContained(r: Run) {
  expect(r.stderr).not.toMatch(/refused/);
  for (const kind of ["refused-fetch", "refused-write", "refused-command", "unknown-eval"]) {
    expect(of(r, kind), kind).toEqual([]);
  }
  expect(existsSync(join(r.root, "output", "social", "fb-groups", ".fb-publish.lock"))).toBe(false);
}

describe("social:fb-publish --due", () => {
  it("sends the one due post, records it as published, and leaves the rest for later runs", () => {
    const r = runDue(
      [
        [7, LONG_GONE],
        [5, DUE],
        [1, DUE],
        [13, DUE],
      ],
      "post",
      [5],
    );

    expect(r.status).toBe(0);
    expectContained(r);
    expect(r.published).toEqual({
      [fileOf(7)]: {
        status: "missed",
        at: NOW,
        error: expect.stringMatching(/^not posted by .*: the Mac was off or asleep$/),
      },
      [fileOf(1)]: { status: "published", at: NOW },
    });
    // One tab, for #1 only: the edited #5 is skipped, and #13 waits for a later run.
    expect(proxyCalls(r, "/new").map((e) => e.body)).toEqual([GROUPS[1]]);
    expect(of(r, "pasted").map((e) => e.text)).toEqual([BODY(1)]);
    expect(proxyCalls(r, "/setFiles").map((e) => JSON.parse(String(e.body)).files)).toEqual([
      [join(r.week, "card-1.png"), join(r.week, "photo-1a.jpg"), join(r.week, "photo-1b.jpg")],
    ]);
    expect(proxyCalls(r, "/clickAt").map((e) => e.body)).toEqual(["[data-sgt=post]"]);
    expect(proxyCalls(r, "/close")).toHaveLength(1);
    expect(notices(r)).toEqual([
      expect.stringContaining('with title "FB post missed"'),
      expect.stringContaining('with title "FB post not sent"'),
      expect.stringContaining(
        '"All About Singapore - Events: published" with title "FB post sent"',
      ),
    ]);
  });

  it("records a post the group holds for admin approval as pending-approval", () => {
    const r = runDue([[1, DUE]], "pending");

    expect(r.status).toBe(0);
    expectContained(r);
    expect(r.published).toEqual({ [fileOf(1)]: { status: "pending-approval", at: NOW } });
  });

  it("records a composer that stays open after Post as failed, and warns that it may be up", () => {
    const r = runDue([[1, DUE]], "stuck");

    expect(r.status).toBe(0);
    expectContained(r);
    expect(r.published).toEqual({
      [fileOf(1)]: {
        status: "failed",
        at: NOW,
        error:
          "the composer is still open after Post (Post was clicked: it MAY be up — check the group)",
      },
    });
    // The mouse click did not register, so Post is clicked once more in JS.
    expect(proxyCalls(r, "/clickAt").map((e) => e.body)).toEqual(["[data-sgt=post]"]);
    expect(proxyCalls(r, "/click").map((e) => e.body)).toEqual(["[data-sgt=post]"]);
    expect(proxyCalls(r, "/screenshot").map((e) => String(e.path))).toEqual([
      `/screenshot?target=T1&file=${encodeURIComponent(join(r.week, "_failed-1.png"))}`,
    ]);
    expect(notices(r)).toEqual([expect.stringContaining('with title "FB post FAILED"')]);
  });

  it("records nothing when no tab opens, so the post stays due, and says why", () => {
    const r = runDue([[1, DUE]], "no-tab");

    expect(r.status).toBe(0);
    expectContained(r);
    expect(r.published).toBeNull();
    expect(r.alerts).toEqual({ [`${WEEK}/${fileOf(1)}`]: NOW });
    expect(proxyCalls(r, "/clickAt")).toEqual([]);
    expect(notices(r)).toEqual([
      expect.stringMatching(/could not open a Chrome tab .*with title "FB post held"/),
    ]);
  });
});
