// CLI: check generated social slide images against the geometry rules in
// src/social/image-lint.ts. Exits 1 on any violation so it works as a gate.
//
//   pnpm --filter @sg-today/scraper social:image-lint            # all dates
//   pnpm --filter @sg-today/scraper social:image-lint -- 2026-09-07
//
// Why a gate and not a warning: the 2026-09-05 weekly batch ran three rounds of
// independent visual audit and still shipped four covers with 344-605px dead
// bands, each recorded as "cover: clean". A pixel-row scan is a computable
// fact; asking an auditor to eyeball 129 images is what failed. Companion to
// social:caption-lint, which exists for exactly the same reason one axis over.
import { existsSync, globSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
import {
  geometryFor,
  lintPostImages,
  maxFlatBand,
  type PostImageInput,
  type ReelMeasurement,
  type RowStat,
  type SlideMeasurement,
} from "../src/social/image-lint.js";

/** Per-row mean/stddev of luminance — the input `maxFlatBand` reduces. */
async function rowStats(file: string): Promise<{ width: number; height: number; rows: RowStat[] }> {
  const img = sharp(file);
  const meta = await img.metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  const raw = await img.raw().toBuffer();
  const channels = raw.length / (width * height);
  const rows: RowStat[] = [];
  for (let y = 0; y < height; y++) {
    let sum = 0;
    let sumSq = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels;
      const v = (raw[i] + raw[i + 1] + raw[i + 2]) / 3;
      sum += v;
      sumSq += v * v;
    }
    const mean = sum / width;
    rows.push({ mean, sd: Math.sqrt(Math.max(0, sumSq / width - mean * mean)) });
  }
  return { width, height, rows };
}

async function measureSlide(dir: string, rel: string, isCover: boolean): Promise<SlideMeasurement> {
  const { width, height, rows } = await rowStats(join(dir, rel));
  return { file: rel, isCover, width, height, maxBandPx: maxFlatBand(rows).length };
}

function probe(file: string, args: string[]): string {
  try {
    return execFileSync("ffprobe", ["-v", "error", ...args, "-of", "csv=p=0", file], {
      encoding: "utf8",
    }).trim();
  } catch {
    return "";
  }
}

function measureReel(dir: string, date: string): ReelMeasurement {
  const file = `reel-${date}.mp4`;
  const full = join(dir, file);
  if (!existsSync(full)) {
    return { file, exists: false, width: 0, height: 0, audioCodec: null };
  }
  const v = probe(full, ["-select_streams", "v", "-show_entries", "stream=width,height"]);
  const [w, h] = v.split(",").map((n) => Number(n) || 0);
  const audio = probe(full, ["-select_streams", "a", "-show_entries", "stream=codec_name"]);
  return { file, exists: true, width: w, height: h, audioCodec: audio || null };
}

function numFromName(f: string): number {
  const m = /(\d+)/.exec(basename(f));
  return m ? Number(m[1]) : 0;
}

async function collect(postJson: string): Promise<PostImageInput | null> {
  const dir = dirname(postJson);
  const parts = dir.split("/");
  const theme = parts[parts.length - 1];
  const platform = parts[parts.length - 2];
  const date = parts[parts.length - 3];
  if (!geometryFor(platform)) return null; // facebook / threads: caption-only

  let events: { source_url?: string }[] = [];
  let repostImages: string[] | null = null;
  try {
    const parsed = JSON.parse(readFileSync(postJson, "utf8")) as {
      events?: unknown;
      repost_of?: string;
      images?: unknown;
    };
    if (Array.isArray(parsed.events)) events = parsed.events as { source_url?: string }[];
    // A repeat post references its source post's event images instead of
    // copying them (src/social/repost.ts) — measure those, in post.json order.
    if (parsed.repost_of && Array.isArray(parsed.images)) repostImages = parsed.images as string[];
  } catch {
    events = [];
  }
  const missingFiles: string[] = [];
  const measureRefs = async (refs: string[]) => {
    for (const rel of refs) {
      if (existsSync(join(dir, rel))) slides.push(await measureSlide(dir, rel, false));
      else missingFiles.push(rel);
    }
  };

  const slides: SlideMeasurement[] = [];
  let reel: ReelMeasurement | null = null;
  let strayFiles: string[] = [];

  if (platform === "instagram") {
    const cover = join(dir, "reel", "00-cover.jpg");
    if (existsSync(cover)) slides.push(await measureSlide(dir, "reel/00-cover.jpg", true));
    if (repostImages) await measureRefs(repostImages);
    else {
      const frames = globSync(join(dir, "reel", "[0-9][0-9].jpg")).sort(
        (a, b) => numFromName(a) - numFromName(b),
      );
      for (const f of frames) slides.push(await measureSlide(dir, `reel/${basename(f)}`, false));
    }
    reel = measureReel(dir, date);
    strayFiles = [...globSync(join(dir, "cover.jpg")), ...globSync(join(dir, "event-*.jpg"))].map(
      (f) => basename(f),
    );
  } else {
    if (existsSync(join(dir, "cover.jpg"))) slides.push(await measureSlide(dir, "cover.jpg", true));
    if (repostImages) await measureRefs(repostImages);
    else {
      const events_ = globSync(join(dir, "event-*.jpg")).sort(
        (a, b) => numFromName(a) - numFromName(b),
      );
      for (const f of events_) slides.push(await measureSlide(dir, basename(f), false));
    }
    const mp4 = globSync(join(dir, "reel-*.mp4"));
    if (mp4.length > 0) {
      reel = { file: basename(mp4[0]), exists: true, width: 0, height: 0, audioCodec: null };
    }
  }

  return { platform, theme, slides, reel, strayFiles, events, missingFiles };
}

async function main(): Promise<void> {
  const dateArg = process.argv.slice(2).find((a) => !a.startsWith("-"));
  const pattern = `output/social/${dateArg ?? "*"}/*/*/post.json`;
  const posts = globSync(pattern).sort();

  if (posts.length === 0) {
    console.error(`[image-lint] no post.json matched ${pattern}`);
    process.exit(1);
  }

  let checked = 0;
  let failed = 0;
  for (const p of posts) {
    const input = await collect(p);
    if (!input) continue; // caption-only platform
    checked += 1;
    const errs = lintPostImages(input);
    if (errs.length > 0) {
      failed += 1;
      console.log(`FAIL ${dirname(p)}  (${input.slides.length} image(s))`);
      for (const e of errs) console.log(`       ${e}`);
    }
  }

  if (checked === 0) {
    console.error(`[image-lint] matched ${posts.length} post.json but none had renderable images`);
    process.exit(1);
  }

  console.log(`\n[image-lint] ${checked} post(s): ${checked - failed} pass, ${failed} FAIL`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
