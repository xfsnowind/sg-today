/**
 * Pick and mix a royalty-free audio bed into an Instagram reel.
 *
 * WHY A BED AT ALL. `social-reel.ts` produced a deliberately SILENT mp4, on the
 * assumption that a human would add trending audio in the Instagram app at
 * publish time. Automating the publish removes that step, so the bed has to be
 * embedded during generation instead.
 *
 * WHY NOT THE TRENDING CATALOGUE. The music visible in the Instagram app is
 * licensed for in-app *reference* by personal/creator accounts — it is attached
 * to a reel by id, never embedded in the file. Downloading it and mixing it in
 * converts a licensed reference into an embedded copy, which Meta Rights Manager
 * fingerprints and which a brand account's licence does not cover. Automating
 * that would turn a one-off exposure into a systematic one. So the beds come
 * from the Meta Sound Collection (`assets/audio/`), which grants commercial use.
 *
 * LICENCE CONSTRAINT, enforced in `pickTrack` rather than left to callers:
 * Meta forbids using this audio "separately from the Meta Company Products", so
 * a bed may only ship in content published to Instagram or Facebook. RedNote and
 * every other platform stay silent. Details: `assets/audio/README.md`.
 */
import { spawn } from "node:child_process";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Platforms whose output may legally carry a Meta Sound Collection bed. */
const META_PLATFORMS = new Set(["instagram", "facebook"]);

/**
 * Owner's rule (2026-09-20): every play is RECORDED, and the least-played track
 * wins — so the feed does not develop a signature tune while other tracks go
 * unplayed. There is NO cap. The first version stopped a track at 3 plays;
 * once a pool had run down that left reels silent (4 of 6 in one week), and a
 * repeated bed is a far smaller fault than a silent reel.
 *
 * How far into the track a repeat play starts, per play before it.
 */
export const OFFSET_STEP_SEC = 9;

export interface AudioTrack {
  /** Path relative to `assets/audio/`, e.g. `family/animal.m4a`. */
  file: string;
  title: string;
  durationSec: number;
  artist?: string;
  genre?: string;
  tempo?: string;
}

export interface AudioManifest {
  themes: Record<string, AudioTrack[]>;
}

/** `{ "family/animal.m4a": 2 }` — how many times each track has shipped. */
export type UsageLedger = Record<string, number>;

/**
 * Choose the bed for one post, or null when none is allowed or available.
 *
 * Returns null (rather than throwing or falling back) in every "no legal or
 * suitable track" case, so the caller ships a SILENT reel and can warn. A silent
 * reel is a much smaller fault than a licence breach.
 *
 * `minDurationSec` guards against a bed shorter than the video, which would
 * either loop audibly or cut out mid-reel.
 */
export function pickTrack(
  manifest: AudioManifest,
  usage: UsageLedger,
  theme: string,
  platform: string,
  minDurationSec = 0,
): AudioTrack | null {
  if (!META_PLATFORMS.has(platform)) return null;

  const candidates = manifest.themes[theme];
  if (!candidates || candidates.length === 0) return null;

  const eligible = candidates.filter((t) => t.durationSec >= minDurationSec);
  if (eligible.length === 0) return null;

  // Least-used wins; ties break on filename so a rerun picks the same track
  // (a reel regenerated for the same date must not silently swap its music).
  eligible.sort((a, b) => {
    const ua = usage[a.file] ?? 0;
    const ub = usage[b.file] ?? 0;
    return ua !== ub ? ua - ub : a.file.localeCompare(b.file);
  });
  return eligible[0];
}

/**
 * Where in the track to start, so repeat uses of the same bed differ.
 *
 * Skips the first 4s (intros are usually a slow build, which reads as dead air
 * over a 20s reel) and advances `OFFSET_STEP_SEC` per earlier play, wrapping
 * round once the window would leave the track — plays are uncapped, so the
 * offset must cycle, not run off the end.
 */
export function pickOffsetSec(track: AudioTrack, timesUsed: number, reelSec: number): number {
  const INTRO_SKIP = 4;
  const latest = Math.max(0, track.durationSec - reelSec - 0.2);
  if (latest <= INTRO_SKIP) return Math.max(0, latest);
  const range = latest - INTRO_SKIP;
  return INTRO_SKIP + ((timesUsed * OFFSET_STEP_SEC) % (range + 0.001));
}

/**
 * Mux `audioPath` onto `videoPath`, writing `outPath`.
 *
 * `-c:v copy` — the video bitstream is NOT re-encoded. It was already verified
 * to match Meta's Reels spec (H264 / 1080x1920 / 30fps / faststart), so
 * re-encoding would only risk drifting out of spec and cost quality. Measured:
 * adding AAC costs ~19KB on a 3MB reel.
 *
 * `-shortest` ends at the video, and the fades keep the trimmed bed from
 * starting or stopping abruptly mid-phrase.
 */
export async function muxAudio(
  videoPath: string,
  audioPath: string,
  outPath: string,
  opts: { offsetSec?: number; durationSec: number; fadeSec?: number; ffmpegPath?: string } = {
    durationSec: 0,
  },
): Promise<string> {
  const fade = opts.fadeSec ?? 0.6;
  const dur = opts.durationSec;
  const fadeOutStart = Math.max(0, dur - fade);
  const filter = `[1:a]afade=t=in:st=0:d=${fade},afade=t=out:st=${fadeOutStart.toFixed(2)}:d=${fade},aresample=48000[a]`;

  const args = [
    "-y",
    "-i",
    videoPath,
    "-ss",
    String(opts.offsetSec ?? 0),
    "-t",
    String(dur),
    "-i",
    audioPath,
    "-filter_complex",
    filter,
    "-map",
    "0:v",
    "-map",
    "[a]",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-shortest",
    "-movflags",
    "+faststart",
    outPath,
  ];

  await new Promise<void>((resolve, reject) => {
    const p = spawn(opts.ffmpegPath ?? "ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr?.on("data", (d) => (err += String(d)));
    p.on("error", reject);
    p.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}:\n${err.slice(-1200)}`)),
    );
  });
  return outPath;
}

/** `assets/audio/`, resolved from this module so callers need no path knowledge. */
export function audioRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../../assets/audio");
}

/**
 * Read `assets/audio/manifest.json` into the shape this module uses.
 *
 * The manifest stores `duration_sec` (snake, written by the download tooling)
 * while `AudioTrack` uses `durationSec`. A silent mismatch here would make every
 * track look zero-length, fail the min-duration filter, and produce silent reels
 * with no error — so a test pins the mapping.
 */
export function loadManifest(root = audioRoot()): AudioManifest {
  const raw = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8")) as {
    themes: Record<
      string,
      Array<{
        file: string;
        title: string;
        duration_sec: number;
        artist?: string;
        genre?: string;
        tempo?: string;
      }>
    >;
  };
  const themes: Record<string, AudioTrack[]> = {};
  for (const [theme, tracks] of Object.entries(raw.themes)) {
    themes[theme] = tracks.map((t) => ({
      file: t.file,
      title: t.title,
      durationSec: t.duration_sec,
      artist: t.artist,
      genre: t.genre,
      tempo: t.tempo,
    }));
  }
  return { themes };
}

/**
 * Read the usage ledger. A missing OR malformed file yields `{}` rather than
 * throwing: losing the counts over-uses a track, which is a far smaller fault
 * than failing an entire weekly batch on a corrupt bookkeeping file.
 */
export function loadUsage(root = audioRoot()): UsageLedger {
  const p = join(root, "usage.json");
  if (!existsSync(p)) return {};
  try {
    const parsed = JSON.parse(readFileSync(p, "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as UsageLedger;
    }
    return {};
  } catch {
    return {};
  }
}

/**
 * Run `mutate` with the ledger directory locked, and persist atomically.
 *
 * WHY A LOCK. Both ledgers were read-modify-write with nothing between the read
 * and the write, while `/sg-today-weekly-batch` fans out 12 parallel sub-agents
 * — 6 of them Instagram reels, each invoking `social:reel` as its own process.
 * Two finishing inside the same window both read the pre-write file and the
 * second write dropped the first's record. For `usage.json` a lost increment
 * only loosened a count; for `assignments.json` a lost record means the next
 * rerun re-picks a DIFFERENT bed for that reel, which is the exact defect the
 * assignment ledger exists to prevent. Reproduced with six concurrent writers
 * in `reel-audio-ledger.test.ts`.
 *
 * `mkdirSync` is the lock: it is atomic on every platform we run on, unlike an
 * `existsSync` check followed by a create. The write itself goes to a temp file
 * and is `renameSync`d over the target, so a concurrent READER — which takes no
 * lock — never sees a half-written file. A stale lock older than
 * `LOCK_STALE_MS` is broken rather than waited on, so a crashed renderer
 * cannot wedge the batch.
 */
/**
 * Block this process for `ms` without spinning the CPU.
 *
 * These ledger writes happen once per reel at the very end of a render, so a
 * blocking wait costs nothing worth optimising — and six renderers busy-waiting
 * on the same lock would compete with the ffmpeg muxes still running.
 */
function sleepSync(ms: number): void {
  const shared = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(shared), 0, 0, ms);
}

const LOCK_STALE_MS = 30_000;
function withLedgerLock<T>(root: string, name: string, mutate: () => T): T {
  const lock = join(root, `${name}.lock`);
  const deadline = Date.now() + LOCK_STALE_MS;
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      // Someone holds it. Break a stale one, else spin briefly and retry.
      try {
        const age = Date.now() - statSync(lock).mtimeMs;
        if (age > LOCK_STALE_MS) rmSync(lock, { recursive: true, force: true });
      } catch {
        // The holder released it between our failure and this check: retry.
      }
      if (Date.now() > deadline) {
        // Never fail a written reel over bookkeeping: proceed unlocked rather
        // than throw away a rendered mp4. The worst case is the pre-existing
        // lost-update, and it is reported rather than silent.
        console.warn(`reel-audio: ${name}.lock held for >${LOCK_STALE_MS}ms — writing unlocked`);
        return mutate();
      }
      sleepSync(20);
      continue;
    }
  }
  try {
    return mutate();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

/** Write `text` to `file` so a reader sees either the old bytes or the new. */
function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

/** Increment a track's count and persist. Call only after a reel is written. */
export function recordUsage(root: string, file: string): UsageLedger {
  return withLedgerLock(root, "usage", () => {
    // Re-read INSIDE the lock: a copy loaded before it would be stale.
    const usage = loadUsage(root);
    usage[file] = (usage[file] ?? 0) + 1;
    writeAtomic(join(root, "usage.json"), `${JSON.stringify(usage, null, 2)}\n`);
    return usage;
  });
}

/**
 * `{ "2026-09-23/instagram/family": { file, offsetSec } }` — the bed each reel
 * shipped with, by publish date, platform and theme.
 *
 * WHY. The usage ledger counts plays, and a reel REGENERATED for the same date
 * — a fix round, a second pass over the same week — counted as a new play. One
 * week rendered twice left 4 of 6 Instagram reels silent: every track had
 * reached its three plays on the first pass. The bed is part of the reel's
 * identity, so a rerun reuses the bed it shipped with and touches no count.
 */
export type AssignmentLedger = Record<string, { file: string; offsetSec: number }>;

/** The assignment key, or null when the reel has no publish date to be keyed by. */
export function assignmentKey(
  date: string | undefined,
  platform: string,
  theme: string,
): string | null {
  return date ? `${date}/${platform}/${theme}` : null;
}

/** Read the assignment ledger; missing or malformed reads as empty, like `loadUsage`. */
export function loadAssignments(root = audioRoot()): AssignmentLedger {
  const p = join(root, "assignments.json");
  if (!existsSync(p)) return {};
  try {
    const parsed = JSON.parse(readFileSync(p, "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as AssignmentLedger;
    }
    return {};
  } catch {
    return {};
  }
}

/** Remember which bed a reel shipped with. Call only after the mux succeeded. */
export function recordAssignment(
  root: string,
  key: string,
  assignment: { file: string; offsetSec: number },
): AssignmentLedger {
  return withLedgerLock(root, "assignments", () => {
    const all = loadAssignments(root);
    all[key] = assignment;
    writeAtomic(join(root, "assignments.json"), `${JSON.stringify(all, null, 2)}\n`);
    return all;
  });
}

/**
 * The bed for one reel: the one it shipped with before, when it is still in the
 * manifest, long enough and legal for the platform; otherwise a fresh
 * least-used pick. `reused` tells the caller whether to count a play.
 */
export function resolveTrack(
  manifest: AudioManifest,
  usage: UsageLedger,
  assignments: AssignmentLedger,
  q: { key: string | null; theme: string; platform: string; reelSec: number },
): { track: AudioTrack; offsetSec: number; reused: boolean } | null {
  if (q.key !== null && META_PLATFORMS.has(q.platform)) {
    const prior = assignments[q.key];
    const track = prior
      ? (manifest.themes[q.theme] ?? []).find((t) => t.file === prior.file)
      : undefined;
    if (prior && track && track.durationSec >= q.reelSec) {
      return { track, offsetSec: prior.offsetSec, reused: true };
    }
  }
  const track = pickTrack(manifest, usage, q.theme, q.platform, q.reelSec);
  if (!track) return null;
  return {
    track,
    offsetSec: pickOffsetSec(track, usage[track.file] ?? 0, q.reelSec),
    reused: false,
  };
}

/** Why a reel ended up without a bed, when it did. */
export type AudioFailure = "pool-exhausted" | "mux-failed" | "manifest-missing";

export interface AudioOutcome {
  /** True when a bed was mixed in. */
  attached: boolean;
  /**
   * True when the result is CORRECT — either audio attached, or silence was the
   * right answer (non-Meta platform, `--silent`, no theme).
   *
   * False means audio was expected and is missing: a defect to report, not a
   * line to scroll past. This distinction is the whole point of the type — the
   * first version logged all four silence reasons at `warn` and returned only a
   * path, so "deliberately silent" and "silently broken" looked identical.
   */
  expected: boolean;
  reason: string;
  track?: AudioTrack;
  offsetSec?: number;
  useCount?: number;
  /** True when the bed is the one this reel shipped with before (a rerun). */
  reused?: boolean;
}

export function classifyAudioOutcome(input: {
  platform: string;
  theme?: string;
  silent?: boolean;
  failure?: AudioFailure;
  detail?: string;
  track?: AudioTrack;
  offsetSec?: number;
  useCount?: number;
}): AudioOutcome {
  if (input.track) {
    return {
      attached: true,
      expected: true,
      reason: "attached",
      track: input.track,
      offsetSec: input.offsetSec,
      useCount: input.useCount,
    };
  }

  // Expected-silence cases, checked before failures: a RedNote reel has no
  // audio because it legally cannot, which is not a defect.
  if (input.silent) {
    return { attached: false, expected: true, reason: "silent requested explicitly" };
  }
  if (!META_PLATFORMS.has(input.platform)) {
    return {
      attached: false,
      expected: true,
      reason: `platform "${input.platform}" carries no bed — the Meta Sound Collection licence covers Instagram/Facebook only`,
    };
  }
  if (!input.theme) {
    return { attached: false, expected: true, reason: "no theme given, so no track pool" };
  }

  switch (input.failure) {
    case "manifest-missing":
      return {
        attached: false,
        expected: false,
        reason: `audio manifest unreadable${input.detail ? `: ${input.detail}` : ""}`,
      };
    case "pool-exhausted":
      return {
        attached: false,
        expected: false,
        reason: `no track for theme "${input.theme}" is long enough for the reel${input.detail ? ` — ${input.detail}` : ""}`,
      };
    case "mux-failed":
      return {
        attached: false,
        expected: false,
        reason: `ffmpeg could not mix the bed${input.detail ? `: ${input.detail}` : ""}`,
      };
    default:
      return { attached: false, expected: false, reason: "no bed attached, reason unrecorded" };
  }
}

/**
 * One log line for an outcome.
 *
 * An unexpected silence is prefixed `⚠️  AUDIO MISSING` in caps precisely so it
 * cannot read as progress chatter: a weekly batch renders 8 posts, and a
 * lowercase warning among that output is what lets a silent reel ship unnoticed.
 */
export function formatAudioOutcome(o: AudioOutcome): string {
  if (o.attached && o.track) {
    const use = o.useCount ? ` play #${o.useCount}` : "";
    const at = o.offsetSec != null ? ` from ${o.offsetSec.toFixed(1)}s` : "";
    return `[reel] audio: ${o.track.title} (${o.track.file})${at},${use}`;
  }
  if (o.expected) return `[reel] no audio bed — ${o.reason}`;
  return `[reel] ⚠️  AUDIO MISSING — ${o.reason}. The reel shipped SILENT; fix before publishing.`;
}
