import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { scoreEvent } from "../../src/social/score.js";
import { queryEvents } from "../../src/social/query.js";
import { THEMES, eventTarget, type Platform, type ThemeKey } from "../../src/social/types.js";
import { CORPUS, KINDS, fakeSupabase, fetchPage } from "./_selection-world.js";

/**
 * Golden files for the event selection of the RedNote and Instagram posts: the
 * two scripts run whole, over the made-up fortnight in _selection-world.ts,
 * with the database, the source pages and the disk replaced. They are the proof
 * that a reshape of the selection (#167) changes no post.
 *
 * - `{theme}.txt`: for each platform and each weekday a post can go out, the
 *   candidate pool in order, what is dropped and why, and the picks in order.
 * - `scores.txt`: the score of every kind of event under every theme.
 * - `phase-a.txt`: one whole weekly batch, where each post sees the ones before it.
 * - `arguments.txt`: which days and arguments the scripts take, and what they refuse.
 *
 * To re-record after an intended change: `pnpm exec vitest run
 * tests/social/selection-golden.test.ts -u`, then read the diff of every file.
 */

const world = vi.hoisted(() => ({ files: new Map<string, string>() }));

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: fakeSupabase() }));

// `/tmp` and `output/social` hold the real lists and posts of this machine.
vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  const { resolve } = await import("node:path");
  const at = (p: unknown) => resolve(String(p));
  const isPost = (p: unknown) => at(p).startsWith("/tmp/") || at(p).includes("/output/social");
  const under = (p: unknown) => [...world.files.keys()].filter((f) => f.startsWith(`${at(p)}/`));
  return {
    ...real,
    existsSync: (p: string) =>
      isPost(p) ? world.files.has(at(p)) || under(p).length > 0 : real.existsSync(p),
    readdirSync: (p: string, ...rest: []) =>
      isPost(p)
        ? [...new Set(under(p).map((f) => f.slice(at(p).length + 1).split("/")[0]))]
        : real.readdirSync(p, ...rest),
    readFileSync: (p: string, ...rest: []) => {
      if (!isPost(p)) return real.readFileSync(p, ...rest);
      const text = world.files.get(at(p));
      if (text === undefined) throw new Error(`ENOENT ${at(p)}`);
      return text;
    },
    mkdirSync: () => undefined,
    writeFileSync: (p: string, text: string) => {
      if (!isPost(p)) throw new Error(`unexpected write to ${at(p)}`);
      world.files.set(at(p), text);
    },
  };
});

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const PLATFORMS: readonly Platform[] = ["rednote", "instagram"];

/** Every title of the corpus as its event id; a title that repeats, as its kind. */
const ids = new Map<string, string>();
const decode = (t: string) => t.replace("&amp;", "&").replace("&rsquo;", "’");
for (const e of CORPUS) {
  const id = ids.has(e.title) ? e.id.split("@")[0] : e.id;
  ids.set(e.title, id).set(decode(e.title), id);
}
const idOf = (title: string) => ids.get(title) ?? `?? ${title}`;
const withIds = (text: string) =>
  [...ids.keys()].reduce((s, title) => s.replaceAll(title, ids.get(title)!), text);

interface Run {
  out: string[];
  /** `process.exit`'s code, or 0 for a script that ran to its end. */
  code: number;
}

let runs = 0;
async function run(script: "social-phase-a" | "social-select", ...args: string[]): Promise<Run> {
  const out: string[] = [];
  let code: number | undefined;
  let finish = () => {};
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const print = (line: unknown) => {
    if (code === undefined) out.push(String(line));
    if (/^✓ Phase A complete|^\n--dry-run/.test(String(line))) finish();
  };
  const spies = [
    vi.spyOn(console, "log").mockImplementation(print),
    vi.spyOn(console, "warn").mockImplementation(print),
    vi.spyOn(console, "error").mockImplementation(print),
    vi.spyOn(process, "exit").mockImplementation(((c?: number) => {
      if (code !== undefined) return;
      code = c ?? 0;
      finish();
      throw new Error("process.exit");
    }) as never),
  ];
  process.argv = ["node", script, ...args];
  runs += 1;
  await import(/* @vite-ignore */ `../../scripts/${script}.ts?run=${runs}`).catch((err) => {
    if (code === undefined) throw err;
  });
  if (script === "social-phase-a") await finished;
  for (const s of spies) s.mockRestore();
  return { out: out.flatMap((l) => l.split("\n")), code: code ?? 0 };
}

const select = (date: string, platform: Platform, theme: ThemeKey, ...more: string[]) =>
  run("social-select", "--date", date, "--platform", platform, "--theme", theme, ...more);

const list = (platform: Platform, theme: ThemeKey) =>
  JSON.parse(world.files.get(`/tmp/${platform}-${theme}.json`)!) as {
    events: Array<{ title: string; source_url: string }>;
  };

/** "reason: id id id" per reason a script printed, in the order it first came up. */
function verdicts(out: string[]): string[] {
  const by = new Map<string, string[]>();
  for (const line of out) {
    const m =
      /^ {2}− (?:unavailable |not music )\((.+)\): (.+)$/.exec(line) ??
      /^ {2}· (starts before .+), dropped: (.+)$/.exec(line);
    const kept = /^ {2}⚠ (.+ unreadable, kept): (.+) — (.+)$/.exec(line);
    const [why, title] = m ? [m[1], m[2]] : kept ? [`${kept[1]}, ${kept[3]}`, kept[2]] : [];
    if (why && title) by.set(why, [...(by.get(why) ?? []), idOf(title)]);
  }
  return [...by].map(([why, who]) => `  ${why}: ${who.join(" ")}`);
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubGlobal("fetch", fetchPage);
});
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  // Friday noon SGT, when a weekly batch may run.
  vi.setSystemTime(new Date("2026-02-27T12:00:00+08:00"));
  world.files.clear();
});

describe("one post, on every weekday it can go out", () => {
  it.each(Object.keys(THEMES) as ThemeKey[])("%s", async (theme) => {
    const text: string[] = [];
    for (const platform of PLATFORMS) {
      const max = eventTarget(theme, platform);
      for (const [i, weekday] of WEEKDAYS.entries()) {
        const date = `2026-03-0${2 + i}`;
        world.files.clear();
        const { events: pool } = await queryEvents(
          THEMES[theme],
          max * 3,
          platform === "rednote" ? "cn" : "general",
          { releaseDate: date, platform },
        );
        const { out, code } = await select(date, platform, theme);
        const picked = list(platform, theme).events.map((e) => idOf(e.title));
        const verdict = verdicts(out);
        const named = new Set([...picked, ...verdict.join(" ").split(" ")]);
        text.push(
          `## ${platform}, published ${weekday} ${date}: ${picked.length} of ${max}, exit ${code}`,
          `pool: ${pool.map((e) => e.id).join(" ")}`,
          "dropped:",
          ...verdict,
          `  without a word: ${pool
            .map((e) => idOf(e.title))
            .filter((id) => !named.has(id))
            .join(" ")}`,
          `picked: ${picked.join(" ")}`,
          "",
        );
      }
    }
    await expect(text.join("\n")).toMatchFileSnapshot(`./__golden__/selection/${theme}.txt`);
  });
});

describe("the score of an event", () => {
  it("under every theme and audience, fresh and already posted", async () => {
    const release = "2026-03-02";
    const themes = Object.keys(THEMES) as ThemeKey[];
    const rows = [
      ...Object.keys(KINDS),
      "arena-0",
      "arena-7",
      "tickets-open-soon",
      "x-tickets-old",
    ];
    const text = [
      `published ${release}: score for cn / general, then with the event posted this week`,
      `${"".padEnd(20)}${themes.map((t) => t.padEnd(20)).join("")}`.trimEnd(),
    ];
    for (const id of rows) {
      const e = CORPUS.find((x) => x.id === id || x.id.startsWith(`${id}@`))!;
      const seen = new Set([e.source_url!]);
      const cells = themes.map((t) => {
        const bias = THEMES[t].valueBias;
        const score = (audience: "cn" | "general", posted: Set<string> | null) =>
          scoreEvent(e, bias, audience, posted, t, release);
        return `${score("cn", null)}/${score("general", null)} ${score("cn", seen)}/${score("general", seen)}`;
      });
      text.push(`${id.padEnd(20)}${cells.map((c) => c.padEnd(20)).join("")}`.trimEnd());
    }
    await expect(`${text.join("\n")}\n`).toMatchFileSnapshot("./__golden__/selection/scores.txt");
  });
});

describe("a weekly batch", () => {
  it("prints, lists and records the same posts", async () => {
    const first = await run("social-phase-a");
    const lists = [...world.files].filter(([f]) => f.startsWith("/tmp/")).sort();
    const family = [...world.files].find(([f]) =>
      f.endsWith("2026-03-04/rednote/family/post.json"),
    );
    // Next week's live-music post must not repeat this week's months-out shows.
    vi.setSystemTime(new Date("2026-03-06T12:00:00+08:00"));
    const second = await run("social-phase-a", "--themes", "live-music");
    const text = [
      ...first.out,
      "",
      "======== the week after, --themes live-music",
      ...second.out,
      "",
      "======== lists",
      ...lists.map(([f]) => f),
      "",
      "======== /tmp/instagram-live-music.json",
      list("instagram", "live-music") && world.files.get("/tmp/instagram-live-music.json")!,
      "",
      "======== the placeholder post.json of rednote/family",
      family![1],
      "",
    ];
    await expect(withIds(text.join("\n"))).toMatchFileSnapshot(
      "./__golden__/selection/phase-a.txt",
    );
  });

  it("writes the list social:select writes for the same post", async () => {
    for (const platform of PLATFORMS) {
      for (const theme of ["tech", "live-music", "weekend-essentials"] as const) {
        world.files.clear();
        await run("social-phase-a", "--themes", theme, "--platform", platform);
        const [post] = [...world.files.keys()].filter((f) => f.endsWith("post.json"));
        const batch = world.files.get(`/tmp/${platform}-${theme}.json`);
        world.files.clear();
        await select(post.split("/").at(-4)!, platform, theme);
        expect(world.files.get(`/tmp/${platform}-${theme}.json`), `${platform}/${theme}`).toBe(
          batch,
        );
      }
    }
  });
});

describe("what the scripts refuse and leave alone", () => {
  it("takes the same days and arguments", async () => {
    const cases: Array<[now: string, script: "social-phase-a" | "social-select", ...string[]]> = [
      ["2026-02-27T12:00", "social-phase-a", "--dry-run", "--platform", "rednote"],
      ["2026-02-28T12:00", "social-phase-a", "--dry-run", "--themes", "next-week, tech"],
      ["2026-03-01T14:30", "social-phase-a", "--dry-run", "--themes", "next-week,tech"],
      ["2026-03-01T14:31", "social-phase-a", "--dry-run", "--themes", "next-week,tech"],
      ["2026-03-02T09:00", "social-phase-a", "--dry-run"],
      [
        "2026-03-02T09:00",
        "social-phase-a",
        "--dry-run",
        "--themes",
        "tech",
        "--date",
        "2026-03-08",
      ],
      [
        "2026-03-01T14:30",
        "social-phase-a",
        "--dry-run",
        "--themes",
        "next-week",
        "--date",
        "2026-03-01",
      ],
      [
        "2026-03-01T14:31",
        "social-phase-a",
        "--dry-run",
        "--themes",
        "next-week",
        "--date",
        "2026-03-01",
      ],
      ["2026-02-27T12:00", "social-phase-a", "--date", "2026-03-02"],
      ["2026-02-27T12:00", "social-phase-a", "--date", "2026-02-27"],
      ["2026-02-27T12:00", "social-phase-a", "--date", "2026-02-22"],
      ["2026-02-27T12:00", "social-phase-a", "--date", "next-sunday"],
      ["2026-02-27T12:00", "social-phase-a", "--themes", "weekend-guide"],
      ["2026-02-27T12:00", "social-phase-a", "--platform", "facebook"],
      ["2026-02-27T12:00", "social-select", "--platform", "rednote", "--theme", "tech"],
      [
        "2026-02-27T12:00",
        "social-select",
        "--date",
        "2026-03-03",
        "--platform",
        "x",
        "--theme",
        "tech",
      ],
      [
        "2026-02-27T12:00",
        "social-select",
        "--date",
        "2026-03-03",
        "--platform",
        "rednote",
        "--theme",
        "x",
      ],
      [
        "2026-02-27T12:00",
        "social-select",
        "--date",
        "2026-03-03",
        "--platform",
        "rednote",
        "--theme",
        "tech",
        "--dry-run",
      ],
      [
        "2026-02-27T12:00",
        "social-select",
        "--date",
        "2026-03-07",
        "--platform",
        "rednote",
        "--theme",
        "weekend-guide",
        "--max",
        "12",
        "--dry-run",
      ],
    ];
    const text: string[] = [];
    for (const [now, ...command] of cases) {
      vi.setSystemTime(new Date(`${now}:00+08:00`));
      const { out, code } = await run(...command);
      text.push(`$ ${command.join(" ")}   # at ${now} SGT, exit ${code}`, ...out, "");
    }
    expect([...world.files.keys()]).toEqual([]);
    await expect(withIds(text.join("\n"))).toMatchFileSnapshot(
      "./__golden__/selection/arguments.txt",
    );
  });

  it.each([
    ["--max", "abc"],
    ["--max", "0"],
    ["--max", "-3"],
    ["--max", "1.5"],
    ["--max", "12abc"],
    ["--max", ""],
    ["--max", "--dry-run"],
    ["--max"],
    ["--max=5"],
  ])("social:select refuses %s %s", async (...args) => {
    const { out, code } = await select("2026-03-03", "rednote", "tech", ...args);
    expect(out).toEqual([expect.stringMatching(/^usage: social:select .*\[--max N\]$/)]);
    expect(code).toBe(2);
    expect([...world.files.keys()]).toEqual([]);
  });

  const dir = resolve("output/social/2026-03-03/rednote/tech");
  const tech = ["--themes", "tech", "--platform", "rednote"] as const;
  const posted = () =>
    (JSON.parse(world.files.get(`${dir}/post.json`)!) as ReturnType<typeof list>).events.map(
      (e) => e.source_url,
    );

  it("social:phase-a replaces a placeholder, keeps a finished post and skips a captioned one", async () => {
    world.files.set(`${dir}/post.json`, '{"_placeholder":true}');
    await run("social-phase-a", ...tech);
    expect(posted()).toEqual(list("rednote", "tech").events.map((e) => e.source_url));

    world.files.set(`${dir}/post.json`, '{"cover":"cover.jpg"}');
    await run("social-phase-a", ...tech);
    expect(world.files.get(`${dir}/post.json`)).toBe('{"cover":"cover.jpg"}');

    world.files.set(`${dir}/caption.md`, "# done");
    world.files.delete("/tmp/rednote-tech.json");
    await run("social-phase-a", ...tech);
    expect(world.files.has("/tmp/rednote-tech.json")).toBe(false);
    await run("social-phase-a", ...tech, "--force");
    expect(world.files.has("/tmp/rednote-tech.json")).toBe(true);
    expect(world.files.get(`${dir}/post.json`)).toBe('{"cover":"cover.jpg"}');
  });

  // A placeholder left by an earlier run kept the earlier picks, and the posts
  // after it were then checked for repeats against those (#885).
  it("social:select replaces a placeholder with the one Phase A writes, and keeps a finished post", async () => {
    world.files.set(`${dir}/post.json`, '{"_placeholder":true}');
    await select("2026-03-03", "rednote", "tech");
    expect(posted()).toEqual(list("rednote", "tech").events.map((e) => e.source_url));
    const bySelect = world.files.get(`${dir}/post.json`);

    world.files.clear();
    await run("social-phase-a", ...tech);
    expect(bySelect).toBe(world.files.get(`${dir}/post.json`));

    world.files.set(`${dir}/post.json`, '{"cover":"cover.jpg"}');
    await select("2026-03-03", "rednote", "tech");
    expect(world.files.get(`${dir}/post.json`)).toBe('{"cover":"cover.jpg"}');
  });

  it.each(PLATFORMS)("social:select picks the same events when it runs again (%s)", async (p) => {
    for (const theme of ["tech", "family", "weekend-essentials"] as const) {
      world.files.clear();
      await select("2026-03-03", p, theme);
      const first = world.files.get(`/tmp/${p}-${theme}.json`);
      await select("2026-03-03", p, theme);
      expect(world.files.get(`/tmp/${p}-${theme}.json`), theme).toBe(first);
    }
  });

  // The Saturday repeat is Instagram's alone (#885).
  it("social:phase-a lists a repeat only in a plan of its platform", async () => {
    const plan = async (platform: Platform) =>
      (await run("social-phase-a", "--dry-run", "--platform", platform)).out.join("\n");
    expect(await plan("instagram")).toMatch(/^ {2}repost {4}weekend-essentials/m);
    expect(await plan("rednote")).not.toContain("repost");
  });
});
