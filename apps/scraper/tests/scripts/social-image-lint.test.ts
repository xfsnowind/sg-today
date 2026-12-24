/**
 * `social:image-lint` end to end over small post folders: which files it
 * measures, in which order, and which ones it calls stray. Every image here is
 * 40×60, so each file it measures shows up as a size error. The rules have
 * their own tests (src/social/__tests__/image-lint.test.ts).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCRAPER = join(import.meta.dirname, "..", "..");
const events = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ source_url: `https://example.org/${i}` }));

let cwd: string;
let run: ReturnType<typeof spawnSync>;

/** The lines printed under a post's FAIL line. */
const findings = (post: string) => {
  const lines = String(run.stdout).split("\n");
  const from = lines.findIndex((l) => l.startsWith(`FAIL output/social/2026-12-28/${post} `)) + 1;
  const n = lines.slice(from).findIndex((l) => !l.startsWith("       "));
  return from ? lines.slice(from, from + n).map((l) => l.trim()) : null;
};

beforeAll(async () => {
  cwd = mkdtempSync(join(tmpdir(), "image-lint-"));
  const jpg = await sharp({ create: { width: 40, height: 60, channels: 3, background: "teal" } })
    .jpeg()
    .toBuffer();
  const write = (path: string, data: Buffer | object) => {
    const file = join(cwd, "output/social", path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.isBuffer(data) ? data : JSON.stringify(data));
  };

  const rednote = "2026-12-28/rednote/tech";
  write(`${rednote}/post.json`, { events: events(3) });
  for (const f of ["cover", "event-10", "event-2", "event-1", "draft"])
    write(`${rednote}/${f}.jpg`, jpg);
  write(`${rednote}/reel-2026-12-28.mp4`, jpg);

  const reel = "2026-12-28/instagram/tech";
  write(`${reel}/post.json`, { events: events(3) });
  for (const f of ["reel/00-cover", "reel/10", "reel/02", "reel/01", "reel/draft", "reel/3"])
    write(`${reel}/${f}.jpg`, jpg);
  for (const f of ["cover", "event-1"]) write(`${reel}/${f}.jpg`, jpg);

  // A repeat: its own cover, and the event images of the day before.
  const source = "../../../2026-12-27/instagram/family/reel";
  write("2026-12-27/instagram/family/reel/01.jpg", jpg);
  const repeat = "2026-12-28/instagram/family";
  write(`${repeat}/post.json`, {
    events: events(2),
    repost_of: "2026-12-27/instagram/family",
    images: [`${source}/01.jpg`, `${source}/02.jpg`],
  });
  for (const f of ["00-cover", "01"]) write(`${repeat}/reel/${f}.jpg`, jpg);

  write("2026-12-28/facebook/tech/post.json", { events: events(3) });

  run = spawnSync(
    join(SCRAPER, "node_modules/.bin/tsx"),
    [join(SCRAPER, "scripts/social-image-lint.ts"), "2026-12-28"],
    { cwd, encoding: "utf8", timeout: 60_000 },
  );
});

afterAll(() => rmSync(cwd, { recursive: true, force: true }));

describe("social:image-lint", () => {
  it("measures a RedNote post's cover, then its event slides by number", () => {
    expect(findings("rednote/tech")).toEqual([
      "cover.jpg: 40×60 — expected 1080×1440",
      "event-1.jpg: 40×60 — expected 1080×1440",
      "event-2.jpg: 40×60 — expected 1080×1440",
      "event-10.jpg: 40×60 — expected 1080×1440",
      "reel-2026-12-28.mp4: rednote ships a carousel, not a reel — unexpected mp4",
      '3 event slide(s) < floor 6 for theme "tech"',
    ]);
  });

  it("measures an Instagram post's frames under reel/, and names carousel files beside it", () => {
    expect(findings("instagram/tech")).toEqual([
      "reel/00-cover.jpg: 40×60 — expected 1080×1920",
      "reel/01.jpg: 40×60 — expected 1080×1920",
      "reel/02.jpg: 40×60 — expected 1080×1920",
      "reel/10.jpg: 40×60 — expected 1080×1920",
      "stray top-level carousel file(s) in a reel-first post: cover.jpg, event-1.jpg",
      "reel missing: reel-2026-12-28.mp4 not found",
      '3 event slide(s) < floor 6 for theme "tech"',
    ]);
  });

  it("measures a repeat's own cover and the event images its post.json points at", () => {
    expect(findings("instagram/family")?.slice(0, 3)).toEqual([
      "reel/00-cover.jpg: 40×60 — expected 1080×1920",
      "../../../2026-12-27/instagram/family/reel/01.jpg: 40×60 — expected 1080×1920",
      "referenced image missing: ../../../2026-12-27/instagram/family/reel/02.jpg",
    ]);
  });

  it("leaves a caption-only platform out of the count, and exits 1", () => {
    expect(run.stdout).toContain("[image-lint] 3 post(s): 0 pass, 3 FAIL");
    expect(run.status).toBe(1);
  });
});
