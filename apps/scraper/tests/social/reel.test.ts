import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import sharp from "sharp";
import {
  renderReelFrames,
  assembleReel,
  generateReel,
  collectReelSlides,
  collectFinishedSlides,
  padSlideTo916,
  reelFileName,
} from "../../src/social/reel.js";

const hasFfmpeg = (() => {
  try {
    return spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
  } catch {
    return false;
  }
})();

// A finished carousel slide is 4:5 (1080×1350) with distinct top (pale) and
// bottom (dark) bands, so we can assert the padding samples edge colours.
async function slide(path: string, w = 1080, h = 1350): Promise<void> {
  const top = await sharp({
    create: { width: w, height: h / 2, channels: 3, background: { r: 230, g: 235, b: 250 } },
  })
    .png()
    .toBuffer();
  await sharp({
    create: { width: w, height: h, channels: 3, background: { r: 40, g: 60, b: 200 } },
  })
    .composite([{ input: top, top: 0, left: 0 }])
    .jpeg()
    .toFile(path);
}

async function dims(path: string): Promise<{ width?: number; height?: number }> {
  const m = await sharp(await readFile(path)).metadata();
  return { width: m.width, height: m.height };
}

function ffprobe(path: string, entries: string, streams = "v:0"): string {
  const r = spawnSync(
    "ffprobe",
    ["-v", "error", "-select_streams", streams, "-show_entries", entries, "-of", "csv=p=0", path],
    { encoding: "utf8" },
  );
  return r.stdout.trim();
}

describe("reel generator", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "reel-test-"));
    await slide(join(dir, "cover.jpg"));
    for (let i = 1; i <= 8; i++) await slide(join(dir, `event-${i}.jpg`));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("padSlideTo916 pads a 4:5 slide to exactly 1080×1920", async () => {
    const padded = await padSlideTo916(join(dir, "event-1.jpg"));
    const m = await sharp(padded).metadata();
    expect(m.width).toBe(1080);
    expect(m.height).toBe(1920);
  });

  it("collectFinishedSlides returns cover first, then events, capped", async () => {
    const slides = await collectFinishedSlides(dir, 6);
    expect(slides.map((p) => p.split("/").pop())).toEqual([
      "cover.jpg",
      "event-1.jpg",
      "event-2.jpg",
      "event-3.jpg",
      "event-4.jpg",
      "event-5.jpg",
      "event-6.jpg",
    ]);
  });

  it("FALLBACK: pads finished carousel posts to 9:16 (cover + capped events)", async () => {
    const frames = await renderReelFrames(dir, { maxEvents: 6 });
    expect(frames.length).toBe(7); // cover + 6 events
    for (const f of frames) {
      expect(existsSync(f)).toBe(true);
      const { width, height } = await dims(f);
      expect(width).toBe(1080);
      expect(height).toBe(1920);
    }
  });

  it("returns [] / throws when a run has no finished slides", async () => {
    const empty = await mkdtemp(join(tmpdir(), "reel-empty-"));
    expect(await renderReelFrames(empty)).toEqual([]);
    expect(await collectReelSlides(empty)).toEqual([]);
    await expect(generateReel(empty)).rejects.toThrow(/No slides/);
    await rm(empty, { recursive: true, force: true });
  });

  it("reelFileName embeds the publish date, falling back to reel.mp4 without one", () => {
    expect(reelFileName("2026-08-17")).toBe("reel-2026-08-17.mp4");
    expect(reelFileName()).toBe("reel.mp4");
  });

  // The Saturday repeat (src/social/repost.ts) keeps only its own cover frame;
  // its post.json images point at the Friday post's frames.
  it("builds a repeat from its own cover + the source post's frames, in post.json order", async () => {
    const root = await mkdtemp(join(tmpdir(), "reel-repost-"));
    const fri = join(root, "2026-10-09", "instagram", "weekend-essentials");
    const sat = join(root, "2026-10-10", "instagram", "weekend-essentials");
    await mkdir(join(fri, "reel"), { recursive: true });
    await mkdir(join(sat, "reel"), { recursive: true });
    for (const n of ["00-cover", "01", "02"])
      await slide(join(fri, "reel", `${n}.jpg`), 1080, 1920);
    await slide(join(sat, "reel", "00-cover.jpg"), 1080, 1920);
    const ref = "../../../2026-10-09/instagram/weekend-essentials/reel";
    await writeFile(
      join(sat, "post.json"),
      JSON.stringify({
        repost_of: "2026-10-09/instagram/weekend-essentials",
        images: [`${ref}/02.jpg`, `${ref}/01.jpg`],
      }),
    );
    expect(await collectReelSlides(sat)).toEqual([
      join(sat, "reel", "00-cover.jpg"),
      join(fri, "reel", "02.jpg"),
      join(fri, "reel", "01.jpg"),
    ]);
    await rm(root, { recursive: true, force: true });
  });

  it("refuses a repeat whose referenced frame is missing rather than shipping a short reel", async () => {
    const root = await mkdtemp(join(tmpdir(), "reel-repost-missing-"));
    const sat = join(root, "2026-10-10", "instagram", "weekend-essentials");
    await mkdir(join(sat, "reel"), { recursive: true });
    await slide(join(sat, "reel", "00-cover.jpg"), 1080, 1920);
    await writeFile(
      join(sat, "post.json"),
      JSON.stringify({
        repost_of: "2026-10-09/instagram/weekend-essentials",
        images: ["../../../2026-10-09/instagram/weekend-essentials/reel/01.jpg"],
      }),
    );
    await expect(collectReelSlides(sat)).rejects.toThrow(/missing.*2026-10-09.*reel\/01\.jpg/);
    await rm(root, { recursive: true, force: true });
  });

  it("prefers a bespoke reel/ set over the finished posts (numeric sort)", async () => {
    const withReel = await mkdtemp(join(tmpdir(), "reel-provided-"));
    await slide(join(withReel, "cover.jpg"));
    await slide(join(withReel, "event-1.jpg"));
    await mkdir(join(withReel, "reel"), { recursive: true });
    for (const n of ["02", "00-cover", "01"])
      await slide(join(withReel, "reel", `${n}.jpg`), 1080, 1920);
    const slides = await collectReelSlides(withReel);
    expect(slides.map((p) => p.split("/").pop())).toEqual(["00-cover.jpg", "01.jpg", "02.jpg"]);
    await rm(withReel, { recursive: true, force: true });
  });

  it.skipIf(!hasFfmpeg)(
    "assembles a silent 1080×1920 mp4 of sane duration",
    async () => {
      const { path: out, audio } = await generateReel(dir, {
        maxEvents: 4,
        perFrameSec: 1.6,
        transitionSec: 0.4,
        date: "2026-08-17",
      });
      expect(out.endsWith("/reel-2026-08-17.mp4")).toBe(true);
      expect(existsSync(out)).toBe(true);
      expect(ffprobe(out, "stream=width,height")).toBe("1080,1920");
      expect(ffprobe(out, "stream=codec_type", "a")).toBe(""); // no audio stream
      // No theme passed, so silence is CORRECT here — not a missing-audio defect.
      expect(audio.attached).toBe(false);
      expect(audio.expected).toBe(true);
      const duration = parseFloat(ffprobe(out, "format=duration"));
      // cover + 4 events = 5 frames; ~5*1.6 - 4*0.4 = 6.4s
      expect(duration).toBeGreaterThan(3);
      expect(duration).toBeLessThan(11);
    },
    60000,
  );

  it.skipIf(!hasFfmpeg)(
    "assembleReel handles a single frame",
    async () => {
      const one = await padSlideTo916(join(dir, "cover.jpg"));
      const p = join(dir, "one.png");
      await writeFile(p, one);
      const out = join(dir, "single.mp4");
      await assembleReel([p], out, { perFrameSec: 1.5 });
      expect(ffprobe(out, "stream=width,height")).toBe("1080,1920");
    },
    30000,
  );
});
