// Prepare one post for the HTML design pipeline.
//
//   pnpm social:prep -- output/social/{date}/{platform}/{theme}
//   pnpm social:prep -- output/social/{date}/{platform}/{theme} --from /tmp/x.json
//
// Reads the AUTHORITATIVE Phase A list (default /tmp/{platform}-{theme}.json),
// refuses it if any event starts before the publish date, downloads every
// event's image_url (already hi-res-enriched by Phase A via resolveBestImage)
// to raw/event-N.jpg, and writes _persist.json: the Phase A events in order,
// each with `n`, `photo` ({w,h} or null) and `image_file`.
//
// Replaces the per-run scripts/_prep-*.mjs a renderer used to hand-write
// (gitignored, so invisible to lint and git status). A failed download is
// never silent: the event keeps `photo: null` + `image_error`, the line is
// printed, and the run exits 1 so the designer decides — a type-led slide or a
// better photo — instead of finding a broken <img> at render time.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { assertEventsAreFuture } from "../src/social/query.js";
import { parsePostDir } from "../src/social/post-dir.js";
import { unescapeHtml } from "../src/social/image-enricher.js";

const args = process.argv.slice(2).filter((a) => a !== "--");
const dirArg = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--from");
if (!dirArg) {
  console.error("usage: social:prep -- <post dir> [--from <phase-a json>]");
  process.exit(2);
}
const dir = resolve(dirArg);
const { date, platform, theme } = parsePostDir(dir);
const fromIdx = args.indexOf("--from");
const from = fromIdx === -1 ? `/tmp/${platform}-${theme}.json` : args[fromIdx + 1];

interface PhaseAEvent {
  title: string;
  image_url: string | null;
  start_time?: string | null;
  [k: string]: unknown;
}
const src = JSON.parse(readFileSync(from, "utf8")) as {
  events: PhaseAEvent[];
  dateRange: string;
  releaseDate: string;
  cover_template?: string;
  /** Phase A's cross-post rotation plan (src/social/variety.ts); absent on older /tmp files. */
  variety?: unknown;
};
if (src.releaseDate !== date) {
  console.error(
    `social:prep: ${from} was selected for ${src.releaseDate}, not this post's ${date}`,
  );
  process.exit(1);
}
assertEventsAreFuture(src.events, date, `social:prep ${platform}/${theme}`);

const rawDir = join(dir, "raw");
mkdirSync(rawDir, { recursive: true });

async function download(url: string, dest: string): Promise<{ w: number; h: number }> {
  // Some sources store the URL HTML-escaped (esplanade: "&amp;hash=…" → 404).
  const res = await fetch(unescapeHtml(url), {
    signal: AbortSignal.timeout(20_000),
    headers: { "User-Agent": "Mozilla/5.0 (compatible; SGToday/1.0; +https://sgtoday.sg)" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  // Normalise webp/png/avif to jpg so every slide references raw/event-N.jpg.
  const jpeg = await sharp(Buffer.from(await res.arrayBuffer()))
    .jpeg({ quality: 92 })
    .toBuffer();
  writeFileSync(dest, jpeg);
  const meta = await sharp(jpeg).metadata();
  return { w: meta.width ?? 0, h: meta.height ?? 0 };
}

let failed = 0;
const events = [];
for (const [i, e] of src.events.entries()) {
  const n = i + 1;
  const image_file = `raw/event-${n}.jpg`;
  if (!e.image_url) {
    failed += 1;
    console.log(`✗ ${n} ${e.title} — no image_url`);
    events.push({ ...e, n, image_file: null, photo: null, image_error: "no image_url" });
    continue;
  }
  try {
    const photo = await download(e.image_url, join(dir, image_file));
    console.log(`✓ ${n} ${photo.w}x${photo.h} ${e.title}`);
    events.push({ ...e, n, image_file, photo });
  } catch (err) {
    failed += 1;
    const image_error = err instanceof Error ? err.message : String(err);
    console.log(`✗ ${n} ${e.title} — ${image_error} (${e.image_url})`);
    events.push({ ...e, n, image_file: null, photo: null, image_error });
  }
}

writeFileSync(
  join(dir, "_persist.json"),
  JSON.stringify(
    {
      platform,
      theme,
      releaseDate: date,
      dateRange: src.dateRange,
      cover_template: src.cover_template ?? null,
      // social:variety-lint checks the finished post against this plan.
      variety: src.variety ?? null,
      events,
    },
    null,
    2,
  ),
);
console.log(
  `\nwrote ${join(dir, "_persist.json")} — ${events.length} events, ${failed} without a photo`,
);
if (failed > 0) process.exit(1);
