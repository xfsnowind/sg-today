// Reel generator — assembles a 9:16 vertical short video (Instagram / Facebook
// Reels) from a social run.
//
// Frame source, in priority order (see generateReel):
//   1. `reel/` subfolder of bespoke, native-1080×1920 slides — used verbatim
//      (numeric sort). This is the CANONICAL path: the sg-today-instagram skill
//      has the designer write `slides/00-cover.html`, `slides/01.html` … and
//      `social:render-html` renders them into `reel/00-cover.jpg`,
//      `reel/01.jpg` …, and the reel is composed from them. See "Step 5 —
//      Compose the reel" in the skill (Step 2.G in the -fixed P×S skill).
//   2. Fallback (headless / legacy): pad each already-finished 4:5 carousel
//      slide (`cover.jpg` / `event-*.jpg`) onto a 1080×1920 canvas with
//      edge-sampled colour bars. Used only when a run has finished carousel
//      slides but no `reel/` set. This leaves colour bands top/bottom, so it is
//      a last resort — prefer rendering `reel/` slides via the skill.
//
// AUDIO: for instagram/facebook the reel mixes in a royalty-free audio bed
// (`./reel-audio.ts`, tracks under `assets/audio/`). `--silent` (opts.silent)
// skips it, and rednote reels stay silent. Trending audio can still be layered
// in the platform app at publish time.

import { writeFile, mkdir, rm, readdir, readFile } from "node:fs/promises";
import { existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import sharp from "sharp";
import { CANVAS } from "./image-lint.js";
import { repostFrames } from "./repost.js";
import {
  loadManifest,
  loadUsage,
  resolveTrack,
  recordAssignment,
  loadAssignments,
  assignmentKey,
  recordUsage,
  muxAudio,
  audioRoot,
  classifyAudioOutcome,
  formatAudioOutcome,
  type AudioOutcome,
} from "./reel-audio.js";

const { width: W, height: H } = CANVAS.instagram;

export interface ReelOptions {
  /**
   * Publish date (the `output/social/{date}` directory name, YYYY-MM-DD).
   * Names the output `reel-{date}.mp4` so downloaded files stay identifiable
   * outside their folder (manual in-app Reel upload). Omitted → `reel.mp4`.
   */
  date?: string;
  /** seconds each slide holds (before crossfade). Default 2.4 */
  perFrameSec?: number;
  /** crossfade duration between slides, seconds. Default 0.5 */
  transitionSec?: number;
  /** output frames-per-second. Default 30 */
  fps?: number;
  /** cap the number of event slides (excludes the cover). Default 6 */
  maxEvents?: number;
  /** override the ffmpeg binary (default "ffmpeg" on PATH) */
  ffmpegPath?: string;
  /**
   * Cadence theme (`family`, `next-week`, …) — selects which audio folder the
   * bed comes from. Omit to leave the reel silent.
   */
  theme?: string;
  /**
   * Target platform. A Meta Sound Collection bed may ONLY ship in content
   * published to Instagram/Facebook (licence forbids use "separately from the
   * Meta Company Products"), so anything else stays silent. Default
   * `"instagram"` because that is the only platform this generator serves.
   */
  platform?: string;
  /** Set true to skip audio entirely even for a Meta platform. */
  silent?: boolean;
}

const DEFAULTS = { perFrameSec: 2.4, transitionSec: 0.5, fps: 30, maxEvents: 6 } as const;

type RGB = { r: number; g: number; b: number };

/** Average colour of a thin strip at the top or bottom edge of an image. */
async function edgeColor(path: string, which: "top" | "bottom"): Promise<RGB> {
  const meta = await sharp(path).metadata();
  const w = meta.width ?? W;
  const h = meta.height ?? H;
  const stripH = Math.max(2, Math.round(h * 0.03));
  const top = which === "top" ? 0 : Math.max(0, h - stripH);
  const { data } = await sharp(path)
    .extract({ left: 0, top, width: w, height: stripH })
    .resize(1, 1)
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { r: data[0], g: data[1], b: data[2] };
}

/**
 * Pad a finished slide onto a 1080×1920 canvas. Fit-to-width, centre
 * vertically, fill the top band with the slide's top-edge colour and the
 * bottom band with its bottom-edge colour so the padding reads as a seamless
 * bleed. Tall slides (≥ 9:16) are cover-cropped instead.
 */
export async function padSlideTo916(slidePath: string): Promise<Buffer> {
  const resized = await sharp(slidePath).resize({ width: W }).toBuffer();
  const meta = await sharp(resized).metadata();
  const h2 = meta.height ?? H;

  if (h2 >= H) {
    return sharp(slidePath).resize(W, H, { fit: "cover", position: "attention" }).png().toBuffer();
  }

  const topPad = Math.floor((H - h2) / 2);
  const [topC, botC] = await Promise.all([
    edgeColor(slidePath, "top"),
    edgeColor(slidePath, "bottom"),
  ]);
  const topBand = await sharp({
    create: { width: W, height: topPad, channels: 3, background: topC },
  })
    .png()
    .toBuffer();

  return sharp({ create: { width: W, height: H, channels: 3, background: botC } })
    .composite([
      { input: topBand, top: 0, left: 0 },
      { input: resized, top: topPad, left: 0 },
    ])
    .png()
    .toBuffer();
}

/**
 * Ordered finished-post slide paths for a run: `cover.jpg` first (if present),
 * then `event-1.jpg` … capped at `maxEvents`. Returns [] when none exist.
 */
export async function collectFinishedSlides(dir: string, maxEvents: number): Promise<string[]> {
  const out: string[] = [];
  const cover = join(dir, "cover.jpg");
  if (existsSync(cover)) out.push(cover);
  for (let i = 1; i <= maxEvents; i++) {
    const p = join(dir, `event-${i}.jpg`);
    if (existsSync(p)) out.push(p);
    else break;
  }
  return out;
}

/**
 * Skill-provided bespoke 9:16 slide set in `{dir}/reel/`, in play order
 * (numeric sort). Overrides the finished-post path when present.
 */
export async function collectReelSlides(dir: string): Promise<string[]> {
  const reelDir = join(dir, "reel");
  if (!existsSync(reelDir)) return [];
  // A repeat post (src/social/repost.ts) keeps only its own cover frame; its
  // post.json images point at the source post's frames, in play order.
  const postPath = join(dir, "post.json");
  if (existsSync(postPath)) {
    const post = JSON.parse(await readFile(postPath, "utf8")) as {
      repost_of?: string;
      images?: string[];
    };
    if (post.repost_of) {
      const cover = join(reelDir, "00-cover.jpg");
      const frames = [...(existsSync(cover) ? [cover] : []), ...repostFrames(dir, post)];
      const missing = frames.filter((f) => !existsSync(f));
      if (missing.length) {
        throw new Error(`repeat post ${dir}: referenced frame(s) missing — ${missing.join(", ")}`);
      }
      return frames;
    }
  }
  const entries = await readdir(reelDir);
  return entries
    .filter((f) => /\.(jpe?g|png)$/i.test(f))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .map((f) => join(reelDir, f));
}

function runFfmpeg(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d.toString()));
    proc.on("error", reject);
    proc.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}:\n${stderr.slice(-1200)}`)),
    );
  });
}

/**
 * Static crossfade filtergraph. Each still is held for `perFrameSec` and
 * dissolved into the next; no Ken Burns zoom, so a designed slide's edges
 * (title, bottom CTA bar) are never cropped. offset_k = k*(D - T).
 */
function buildFilter(
  count: number,
  perFrameSec: number,
  transitionSec: number,
  fps: number,
): string {
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    parts.push(
      `[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},` +
        `setsar=1,fps=${fps},format=yuv420p[c${i}]`,
    );
  }
  if (count === 1) {
    parts.push(`[c0]copy[vout]`);
    return parts.join(";");
  }
  let prev = "c0";
  for (let i = 1; i < count; i++) {
    const out = i === count - 1 ? "vout" : `x${i}`;
    const offset = (i * (perFrameSec - transitionSec)).toFixed(3);
    parts.push(
      `[${prev}][c${i}]xfade=transition=fade:duration=${transitionSec}:offset=${offset}[${out}]`,
    );
    prev = out;
  }
  return parts.join(";");
}

/**
 * Assemble the given ordered 1080×1920 images into a silent H.264 MP4 at
 * `outPath`. Requires ffmpeg on PATH (or opts.ffmpegPath).
 */
export async function assembleReel(
  framePaths: string[],
  outPath: string,
  opts: ReelOptions = {},
): Promise<string> {
  const perFrameSec = opts.perFrameSec ?? DEFAULTS.perFrameSec;
  const transitionSec = opts.transitionSec ?? DEFAULTS.transitionSec;
  const fps = opts.fps ?? DEFAULTS.fps;
  const bin = opts.ffmpegPath ?? "ffmpeg";

  const inputs: string[] = [];
  for (const p of framePaths) {
    inputs.push("-loop", "1", "-t", String(perFrameSec), "-i", p);
  }
  const args = [
    "-y",
    ...inputs,
    "-filter_complex",
    buildFilter(framePaths.length, perFrameSec, transitionSec, fps),
    "-map",
    "[vout]",
    "-r",
    String(fps),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    outPath,
  ];
  await runFfmpeg(bin, args);
  return outPath;
}

/**
 * FALLBACK render: pad each already-finished 4:5 carousel slide onto a
 * 1080×1920 canvas (edge-sampled colour bars) into `{dir}/reel-frames/` and
 * return their paths in play order. Returns [] when the run has no finished
 * slides. Prefer skill-rendered `reel/` slides (generateReel uses those first);
 * this path leaves colour bands top/bottom and exists only for runs that lack a
 * `reel/` set.
 */
export async function renderReelFrames(dir: string, opts: ReelOptions = {}): Promise<string[]> {
  const maxEvents = opts.maxEvents ?? DEFAULTS.maxEvents;
  const slides = await collectFinishedSlides(dir, maxEvents);
  if (slides.length === 0) return [];

  const framesDir = join(dir, "reel-frames");
  await rm(framesDir, { recursive: true, force: true });
  await mkdir(framesDir, { recursive: true });

  const paths: string[] = [];
  for (let i = 0; i < slides.length; i++) {
    const padded = await padSlideTo916(slides[i]);
    const p = join(framesDir, `frame-${String(i).padStart(2, "0")}.png`);
    await writeFile(p, padded);
    paths.push(p);
  }
  return paths;
}

/** Output filename for a composed reel: `reel-{date}.mp4`, or `reel.mp4` without a date. */
export function reelFileName(date?: string): string {
  return date ? `reel-${date}.mp4` : "reel.mp4";
}

/**
 * End-to-end: assemble `{dir}/reel-{opts.date}.mp4` (`reel.mp4` when no date is
 * given). Frame source priority:
 *   1. a bespoke `{dir}/reel/` set of native 1080×1920 slides (skill-rendered)
 *      — used verbatim; the canonical path;
 *   2. padded finished 4:5 carousel slides (edge-sampled bars) — fallback.
 * Throws if the run has neither. Returns the output path.
 */
export interface ReelResult {
  path: string;
  /**
   * What happened to the audio bed. Returned rather than only logged so a
   * caller (the CLI, a batch skill) can FAIL on an unexpected silence instead of
   * shipping a silent reel that nobody noticed.
   */
  audio: AudioOutcome;
}

export async function generateReel(dir: string, opts: ReelOptions = {}): Promise<ReelResult> {
  const out = join(dir, reelFileName(opts.date));

  const provided = await collectReelSlides(dir);
  const frames = provided.length > 0 ? provided : await renderReelFrames(dir, opts);
  if (frames.length === 0) {
    throw new Error(
      `No slides to build a reel from in ${dir} — expected a reel/ folder of 1080×1920 slides, or finished cover.jpg / event-*.jpg.`,
    );
  }
  await assembleReel(frames, out, opts);
  const audio = await addAudioBed(out, frames.length, opts);
  console.log(formatAudioOutcome(audio));
  return { path: out, audio };
}

/**
 * Mix a royalty-free bed onto a freshly assembled reel, in place.
 *
 * Silence is the safe fallback everywhere: no theme given, a non-Meta platform,
 * an exhausted track pool, or an ffmpeg failure all leave the silent reel that
 * `assembleReel` just wrote. A silent reel is publishable; a licence breach, an
 * over-used track, or a failed batch are not.
 *
 * The play is recorded only AFTER the mux succeeds, so a failure does not count
 * as a play and skew the least-used order.
 */
async function addAudioBed(
  out: string,
  frameCount: number,
  opts: ReelOptions,
): Promise<AudioOutcome> {
  const platform = opts.platform ?? "instagram";
  const base = { platform, theme: opts.theme, silent: opts.silent };

  // Expected-silence paths short-circuit before any file work.
  if (opts.silent || !opts.theme || !["instagram", "facebook"].includes(platform)) {
    return classifyAudioOutcome(base);
  }

  const perFrame = opts.perFrameSec ?? DEFAULTS.perFrameSec;
  const trans = opts.transitionSec ?? DEFAULTS.transitionSec;
  // Same arithmetic buildFilter uses: frames overlap by one transition each.
  const reelSec = Math.max(0.1, frameCount * perFrame - (frameCount - 1) * trans);

  let manifest;
  try {
    manifest = loadManifest();
  } catch (err) {
    return classifyAudioOutcome({
      ...base,
      failure: "manifest-missing",
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  const root = audioRoot();
  const usage = loadUsage(root);
  // A reel regenerated for the same date keeps the bed it shipped with; only a
  // first render picks, and only a first render counts as a play.
  const key = assignmentKey(opts.date, platform, opts.theme);
  const resolved = resolveTrack(manifest, usage, loadAssignments(root), {
    key,
    theme: opts.theme,
    platform,
    reelSec,
  });
  if (!resolved) {
    return classifyAudioOutcome({
      ...base,
      failure: "pool-exhausted",
      detail: `need >= ${reelSec.toFixed(1)}s`,
    });
  }
  const { track, offsetSec: offset, reused } = resolved;

  const tmp = `${out}.audio.mp4`;
  try {
    await muxAudio(out, join(root, track.file), tmp, {
      offsetSec: offset,
      durationSec: reelSec,
      ffmpegPath: opts.ffmpegPath,
    });
    renameSync(tmp, out);
    if (!reused) {
      recordUsage(root, track.file);
      if (key !== null) recordAssignment(root, key, { file: track.file, offsetSec: offset });
    }
    return {
      ...classifyAudioOutcome({
        ...base,
        track,
        offsetSec: offset,
        useCount: (usage[track.file] ?? 0) + (reused ? 0 : 1),
      }),
      reused,
    };
  } catch (err) {
    if (existsSync(tmp)) rmSync(tmp, { force: true });
    return classifyAudioOutcome({
      ...base,
      failure: "mux-failed",
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}
