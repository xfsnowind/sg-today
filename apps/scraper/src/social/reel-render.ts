// Shared reel render harness — turns an authored event list into a full
// Instagram/Facebook reel slide set (reel/00-cover.jpg + reel/NN.jpg) + post.json,
// rendering each event slide through a DIFFERENT chassis variant (see
// reel-chassis.ts) so the reel varies in structure, not just palette. Per-theme
// one-shot scripts supply the authored editorial copy + cover meta and call
// renderReelPost — all the download / palette / layout-selection / compose-prep
// mechanics live here so every theme renders identically.

import { writeFile, mkdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { derivePaletteFromImage } from "./layouts/auto-color.js";
import {
  renderChassis,
  pickChassis,
  type ChassisBody,
  type ChassisPalette,
} from "./reel-chassis.js";
import { renderCover, type CoverTemplate } from "./reel-cover.js";

const JPEG = { quality: 88, progressive: true, mozjpeg: true } as const;

/** Authored copy for one event slide (the creative content). */
export interface ReelEventInput extends Omit<ChassisBody, "index" | "total"> {
  url: string;
  source_url: string;
  title: string;
  venue: string;
  time: string;
  price: string;
  category: string[];
}

export interface ReelCoverMeta {
  titleA: string;
  titleB: string;
  kicker: string; // e.g. "SG TODAY · THIS WEEKEND"
  dateLine: string; // e.g. "Sat 11 Jul 2026 · Singapore"
  tagLine: string; // e.g. "GAMES · READING · ARTS"
  footer?: string; // default "Save this · sgtoday.sg"
  template?: CoverTemplate; // cover layout: mosaic (default) | duotone | masthead | grid-panel | swiss
}

export interface ReelPostMeta {
  theme: string;
  dateRange: string;
  title: string;
  text: string;
  tags: string[];
  hook_style: string;
  highlight_event: string;
  cover_template?: string;
}

async function fetchImage(url: string): Promise<Buffer> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(20000),
    headers: { "User-Agent": "SGToday/1.0" },
  });
  if (!res.ok) throw new Error(`fetch ${res.status} ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

function toChassisPalette(
  palette: { text?: string; paper: string; surface: string },
  brand: string,
): ChassisPalette {
  return { ink: palette.text || "#1a1a1a", paper: palette.paper, brand, surface: palette.surface };
}

/**
 * Render a full reel post: downloads each event photo → raw/, derives a palette
 * per photo, renders each event slide through a rotating chassis variant into
 * reel/NN.jpg, renders the adaptive mosaic cover into reel/00-cover.jpg, and
 * writes post.json. Returns the palette presets used (for logging).
 */
export async function renderReelPost(opts: {
  outDir: string;
  events: ReelEventInput[];
  cover: ReelCoverMeta;
  post: ReelPostMeta;
}): Promise<string[]> {
  const { outDir, events, cover, post } = opts;
  const rawDir = join(outDir, "raw");
  const reelDir = join(outDir, "reel");
  await mkdir(rawDir, { recursive: true });
  await mkdir(reelDir, { recursive: true });

  const presets: string[] = [];
  const rawB64: string[] = [];
  const eventsMeta: Array<Record<string, unknown>> = [];

  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const dl = await fetchImage(e.url);
    const base = await sharp(dl).jpeg(JPEG).toBuffer(); // normalize png/webp → jpg
    await writeFile(join(rawDir, `event-${i + 1}.jpg`), base);
    const b64 = base.toString("base64");
    rawB64.push(b64);
    const { palette, preset, brand } = await derivePaletteFromImage(base);
    presets.push(preset);
    const pal = toChassisPalette(palette, brand);
    const body: ChassisBody = {
      index: i + 1,
      total: events.length,
      titleA: e.titleA,
      titleB: e.titleB,
      kicker: e.kicker,
      subline: e.subline,
      schedule: e.schedule,
      venueLine: e.venueLine,
      hint: e.hint,
      bullets: e.bullets,
      pull: e.pull,
    };
    const svg = renderChassis(pickChassis(i + 1), b64, pal, body);
    await writeFile(
      join(reelDir, `${String(i + 1).padStart(2, "0")}.jpg`),
      await sharp(Buffer.from(svg)).jpeg(JPEG).toBuffer(),
    );
    eventsMeta.push({
      title: e.title,
      venue: e.venue,
      time: e.time,
      price: e.price,
      category: e.category,
      source_url: e.source_url,
      image_file: `reel/${String(i + 1).padStart(2, "0")}.jpg`,
      has_original_image: true,
      chassis: pickChassis(i + 1),
      palette_preset: preset,
      palette_brand: brand,
    });
  }

  // Cover — palette seeded from the first (strongest) event photo; layout by
  // the theme's chosen template (mosaic / duotone / masthead / grid-panel / swiss).
  const { palette: cp, brand: cb } = await derivePaletteFromImage(
    await readFile(join(rawDir, "event-1.jpg")),
  );
  const coverPal = toChassisPalette(cp, cb);
  const coverSvg = renderCover(cover.template, rawB64, coverPal, cover);
  await writeFile(
    join(reelDir, "00-cover.jpg"),
    await sharp(Buffer.from(coverSvg)).jpeg(JPEG).toBuffer(),
  );

  const postJson = {
    platform: "instagram",
    theme: post.theme,
    generated_at: "2026-07-05T00:00:00.000Z",
    date_range: post.dateRange,
    title: post.title,
    text: post.text,
    tags: post.tags,
    hook_style: post.hook_style,
    highlight_event: post.highlight_event,
    cover: "reel/00-cover.jpg",
    cover_template: cover.template ?? "mosaic",
    images: events.map((_, i) => `reel/${String(i + 1).padStart(2, "0")}.jpg`),
    events: eventsMeta,
  };
  await writeFile(join(outDir, "post.json"), JSON.stringify(postJson, null, 2));

  if (!existsSync(reelDir)) throw new Error("reel dir missing after render");
  return presets;
}
