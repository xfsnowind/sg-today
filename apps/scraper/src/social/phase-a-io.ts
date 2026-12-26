/**
 * Selects the events of ONE post and writes the list Phase B designs from.
 *
 * `social:phase-a` runs this for every post of the week, `social:select` for
 * one date and theme. Each script had its own copy once, and a backfill then
 * took events that Phase A drops (2026-12-13..19 batch).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Event } from "@sg-today/types";
import { availablePool } from "./availability-io.js";
import { coverSignalsFor, rankCoverTemplates, type CoverSignals } from "./cover-signals.js";
import { localizeVenueZh, priceFact, toSelectedEvent, type PriceFact } from "./event-facts.js";
import { liveMusicPool } from "./live-music-io.js";
import {
  availabilityOpts,
  dropStartedBeforeSlot,
  narrowCandidates,
  slotCutoff,
  type PhaseAJob,
} from "./phase-a.js";
import { phaseAListPath } from "./post-dir.js";
import { queryEvents } from "./query.js";
import { policyOf } from "./theme-policy.js";
import { dateRangeOf } from "./theme-window.js";
import { THEMES, type Platform, type SelectedEvent } from "./types.js";
import { loadPostRecords } from "./variety-io.js";
import { planVariety, VARIETY_WINDOW_DAYS, type CoverKey, type VarietyPlan } from "./variety.js";

/**
 * One event as the renderers read it. They run in parallel, so what they must
 * not work out for themselves is settled here: a stadium tour once got a 免费
 * pill, and Geylang East shipped as 加冷东.
 */
export interface ListedEvent extends Omit<SelectedEvent, "source_url"> {
  description: string;
  source: string | null;
  source_url: string | null;
  /**
   * The price to print, in the language of the post. "unknown" means the
   * source's fields disagree or quote no amount: print 详情见官网 / "See Official
   * Page", and never read a free claim from `price` or `is_free` alone.
   */
  price_fact: PriceFact;
  /** The Chinese venue name. A name left in English has no known translation; do not make one up. */
  venue_zh: string;
}

export interface SelectedPost {
  /** How many events the query offered, before any was dropped. */
  candidates: number;
  picked: Event[];
  /** The days `picked` spans, not those of the wider candidate pool. */
  dateRange: string;
  /** `picked`, as the list file holds it. */
  events: ListedEvent[];
  coverSignals: CoverSignals;
  /** The covers that suit the photos, best first. `variety` holds the one chosen. */
  coverRanked: CoverKey[];
  variety: VarietyPlan;
}

/** Prints a line per event it drops, and per event whose page or genre it could not read. */
export async function selectPost(
  { platform, theme, audience, max }: PhaseAJob,
  publishDate: string,
): Promise<SelectedPost> {
  // 3x the target, so the post still fills up after the drops and the cluster cap.
  const { events: candidates } = await queryEvents(THEMES[theme], max * 3, audience, {
    releaseDate: publishDate,
    platform,
  });

  let pool = policyOf(theme).musicOnly ? await liveMusicPool(candidates) : candidates;
  pool = await availablePool(pool, console.log, availabilityOpts(theme, publishDate));
  const cutoff = slotCutoff(theme, platform, publishDate);
  if (cutoff !== null) {
    const { kept, dropped } = dropStartedBeforeSlot(pool, cutoff);
    for (const e of dropped)
      console.log(`  · starts before 10:00 (09:00 slot + 1h lead), dropped: ${e.title}`);
    pool = kept;
  }
  const picked = narrowCandidates(pool, max);

  const coverSignals = coverSignalsFor(picked, theme);
  const coverRanked = rankCoverTemplates(coverSignals);
  return {
    candidates: candidates.length,
    picked,
    dateRange: dateRangeOf(picked),
    events: picked.map((e) => listedEvent(e, platform)),
    coverSignals,
    coverRanked,
    // Rotated against the platform's posts on disk, the placeholders of this
    // run included: Xiaohongshu warned the account for posts that look alike
    // (2026-10-18), and the parallel designers cannot see each other's.
    variety: planVariety({
      date: publishDate,
      platform,
      theme,
      eventCount: picked.length,
      coverRanked,
      history: loadPostRecords("output/social", platform, publishDate, VARIETY_WINDOW_DAYS),
    }),
  };
}

function listedEvent(e: Event, platform: Platform): ListedEvent {
  const language = platform === "rednote" ? "zh" : "en";
  const shown = toSelectedEvent(e, language);
  return {
    ...shown,
    description: e.description ?? "",
    source: e.source,
    source_url: e.source_url,
    price_fact: priceFact(shown, language),
    venue_zh: localizeVenueZh(shown.venue),
  };
}

/** Writes the list `social:prep` reads, and returns its path. */
export function writePhaseAList(
  { platform, theme }: PhaseAJob,
  publishDate: string,
  { events, dateRange, variety }: SelectedPost,
): string {
  const path = phaseAListPath(platform, theme);
  const list = {
    events,
    dateRange,
    releaseDate: publishDate,
    cover_template: variety.cover_template,
    variety,
  };
  writeFileSync(path, JSON.stringify(list, null, 2));
  return path;
}

/**
 * Leaves a placeholder `post.json` in `outDir` for the posts selected after this
 * one: the -5 for a repeat (`loadRecentSelectedUrls`) and the variety plan
 * (`loadPostRecords`) both read it. False when a finished post is there: the
 * designer's metadata cannot be made again from a selection, and its links
 * serve the repeat check as well.
 */
export function writePlaceholder(
  outDir: string,
  { platform, theme }: PhaseAJob,
  { events, dateRange, variety }: SelectedPost,
): boolean {
  const path = join(outDir, "post.json");
  if (isFinishedPost(path)) return false;
  mkdirSync(outDir, { recursive: true });
  const placeholder = {
    platform,
    theme,
    generated_at: new Date().toISOString(),
    date_range: dateRange,
    cover_template: variety.cover_template,
    variety,
    _placeholder: true,
    _note: "Phase A — the Phase B sub-agent overwrites this with slide metadata",
    events: events.map((e) => ({
      source_url: e.source_url,
      title: e.title,
      image_url: e.image_url,
      time: e.time,
      venue: e.venue,
      venue_zh: e.venue_zh,
      price: e.price,
      price_fact: e.price_fact,
    })),
  };
  writeFileSync(path, JSON.stringify(placeholder, null, 2));
  return true;
}

/** A file that is not JSON is no finished post, and is replaced. */
function isFinishedPost(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    const post = JSON.parse(readFileSync(path, "utf8")) as { _placeholder?: boolean };
    return post._placeholder !== true;
  } catch {
    return false;
  }
}
