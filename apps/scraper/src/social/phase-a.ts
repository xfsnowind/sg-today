/**
 * Phase A of the weekly social batch: pick the events for every post.
 *
 * WHY THIS IS A MODULE AND NOT A PER-RUN SCRIPT. Phase A used to be hand-copied
 * into `scripts/_phase-a-<date>.mjs` for each run, with the theme list, the
 * publish-date map and the per-platform `max` written out by hand. Those copies
 * drifted: the two left on disk still carry the retired `weekend-guide` job and
 * predate both `tech` and `live-music`, so running one would silently generate
 * last quarter's cadence. Deriving the job list from BATCH_THEMES + eventTarget
 * means adding a theme is a one-line change in types.ts and every run picks it
 * up, and it lets the selection logic carry tests.
 *
 * The date math and the candidate narrowing are pure functions so they can be
 * tested without Supabase; the IO lives in `phase-a-io.ts`.
 */

import { startOfSgtDay, type Event } from "@sg-today/types";
import { addDays, fromSGTWallClock, weekdayOf } from "../lib/dates/sgt-time.js";
import type { AvailabilityOpts } from "./availability.js";
import type { Audience } from "./score.js";
import { policyOf } from "./theme-policy.js";
import { BATCH_THEMES, eventTarget, type Platform, type ThemeKey } from "./types.js";
import { isNonSingapore } from "./event-facts.js";

/**
 * Day offset from the batch's Sunday anchor to each theme's publish date.
 *
 * The batch runs Friday evening or at the weekend and covers the upcoming
 * Sunday through the Friday after it, so `next-week` publishes FIRST. It used to
 * anchor on the next Monday and put `next-week` last — generated nine days
 * before it went out, so everything listed in between was missing from it.
 */
const THEME_DAY_OFFSET: Record<ThemeKey, number> = {
  "next-week": 0, // Sun — the week that starts tomorrow
  "week-preview": 1, // Mon
  tech: 2, // Tue
  family: 3, // Wed
  "live-music": 4, // Thu
  "friday-night": 5, // Fri 08:00 — same folder as weekend-essentials
  "weekend-essentials": 5, // Fri 17:30
  "weekend-guide": 6, // Sat — not in BATCH_THEMES; ad-hoc only
};

/**
 * Latest SGT time a Sunday run can still make that day's `next-week` post:
 * it goes out at 17:30 and a slot must be armed at least 3h ahead.
 */
export const SUNDAY_NEXT_WEEK_CUTOFF = "14:30";

const CLUSTER_CAP = 2;

export interface PhaseAJob {
  platform: Platform;
  theme: ThemeKey;
  audience: Audience;
  /**
   * The theme's slide TARGET (`eventTarget`), not its floor. Phase A fills up
   * to this and reports any shortfall; only a count under `eventFloor` is a
   * failure. See types.ts for why the two numbers are separate.
   */
  max: number;
}

/** Is this SGT calendar date a Sunday? False for a string that is no date. */
export function isSunday(dateIso: string): boolean {
  return weekdayOf(dateIso) === 0;
}

/**
 * The batch's Sunday anchor for a run on `today` at `nowHHMM` (both SGT).
 *
 * - Friday / Saturday: the coming Sunday.
 * - Sunday: today. After SUNDAY_NEXT_WEEK_CUTOFF today's `next-week` can no
 *   longer be generated, reviewed and armed before 17:30, so it is skipped and
 *   the batch starts at Monday — the previous run already covered today.
 * - Monday–Thursday: refused. The batch is a Friday-to-Sunday job; run on a
 *   weekday it would schedule posts days away from any review window.
 *
 * `explicitDate` is the operator's own Sunday (`--date`), today or later, and it
 * is taken on any day.
 */
export function resolveBatchAnchor(
  today: string,
  nowHHMM: string,
  explicitDate?: string,
): { anchor: string; skipNextWeek: boolean } {
  const batchFrom = (anchor: string) => ({
    anchor,
    skipNextWeek: anchor === today && nowHHMM > SUNDAY_NEXT_WEEK_CUTOFF,
  });
  if (explicitDate) {
    if (!isSunday(explicitDate)) {
      throw new Error(
        `--date ${explicitDate} is not a Sunday. weekly-batch anchors on the Sunday its\n` +
          `  next-week post goes out (then Mon–Fri of the week after); pass a Sunday.`,
      );
    }
    if (explicitDate < today) {
      throw new Error(`--date ${explicitDate} is in the past (today is ${today} SGT).`);
    }
    return batchFrom(explicitDate);
  }

  const dow = weekdayOf(today);
  if (dow === 5) return batchFrom(addDays(today, 2));
  if (dow === 6) return batchFrom(addDays(today, 1));
  if (dow === 0) return batchFrom(today);
  const name = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][dow];
  throw new Error(
    `weekly-batch runs Friday evening to Sunday; today (${today}) is a ${name}. ` +
      `Wait for Friday, or pass --date <a Sunday> to run it anyway.`,
  );
}

/**
 * Per-platform exceptions to THEME_DAY_OFFSET.
 *
 * RedNote weekend-essentials → Saturday 09:00 (owner's call, 2026-10-18).
 * Xiaohongshu's permanent account warning named the Saturday repeat — a new
 * cover over Friday's 17 event slides, "仅对素材做少量修改就发布". The owner kept
 * the Saturday slot and dropped the Friday 17:30 one, so RedNote posts the
 * theme ONCE, as its own post; REPOSTS keeps rednote out. Instagram is
 * unchanged: Friday 17:30 plus its Saturday repeat.
 */
const PLATFORM_DAY_OFFSET: Partial<Record<Platform, Partial<Record<ThemeKey, number>>>> = {
  rednote: { "weekend-essentials": 6 },
};

/**
 * Each cadence theme's own publish date, derived from the Sunday anchor. Pass
 * the platform — RedNote's weekend-essentials is a day later (PLATFORM_DAY_OFFSET).
 */
export function computePublishDates(
  anchorSunday: string,
  platform?: Platform,
): Record<string, string> {
  const out: Record<string, string> = {};
  const extra = platform ? (PLATFORM_DAY_OFFSET[platform] ?? {}) : {};
  for (const theme of BATCH_THEMES)
    out[theme] = addDays(anchorSunday, extra[theme] ?? THEME_DAY_OFFSET[theme]);
  return out;
}

/**
 * The availability options a theme selects with — Phase A and social:select
 * both call this, so a backfill drops what Phase A drops. Family reads the
 * child tiers and age limits; friday-night drops children's sessions; every
 * theme drops a registration that closes less than SLOT_LEAD_MS after its post
 * goes out (2026-12-13..19 batch: the select script passed the family rule only).
 */
export function availabilityOpts(theme: ThemeKey, publishDate: string): AvailabilityOpts {
  return {
    readers: policyOf(theme).readers,
    postAt: slotInstant(theme, publishDate) + SLOT_LEAD_MS,
  };
}

/** SGT clock of the themes that do not go out at 08:00. */
const EVENING_SLOT: Partial<Record<ThemeKey, string>> = {
  "weekend-essentials": "17:30",
  "next-week": "17:30",
};

/**
 * When a theme's post goes out on `publishDate`, epoch ms. weekend-essentials
 * has two slots, told apart by the day: RedNote's Saturday and Instagram's
 * Friday. The IG worker's THEME_SLOTS must agree; repost-slots.test.ts pins it.
 */
export function slotInstant(theme: ThemeKey, publishDate: string): number {
  const clock =
    theme === "weekend-essentials" && weekdayOf(publishDate) === 6
      ? "09:00"
      : (EVENING_SLOT[theme] ?? "08:00");
  return fromSGTWallClock(`${publishDate}T${clock}`).toMillis();
}

/**
 * Epoch ms before which an event on the publish day has already started when
 * the post appears — only where the date window opens well before the slot:
 * RedNote weekend-essentials on a Saturday (window from 00:00, post at 09:00).
 * Every other theme returns null.
 */
export function slotCutoff(
  theme: ThemeKey,
  platform: Platform,
  releaseDate: string,
): number | null {
  if (platform !== "rednote" || theme !== "weekend-essentials" || weekdayOf(releaseDate) !== 6)
    return null;
  return slotInstant(theme, releaseDate);
}

/**
 * How long after a morning slot an event must start for a reader of the post
 * to make it. Owner's call, 2026-11-13: the 2026-11-21 Saturday 09:00 post
 * opened on two walks starting at 09:00 (one wanting check-in 15 min early) —
 * the slot itself was the cutoff then. Shared with the Instagram Saturday
 * repeat (planRepost in repost.ts).
 */
export const SLOT_LEAD_MS = 60 * 60_000;

/**
 * Drop events timed after midnight but before `cutoff` + SLOT_LEAD_MS on the
 * cutoff's day. A start exactly at SGT midnight is a date-only (all-day)
 * listing and stays. Runs on the candidate pool, BEFORE narrowCandidates, so
 * the slots backfill.
 */
export function dropStartedBeforeSlot<T extends { start_time?: string | null }>(
  events: T[],
  cutoff: number,
): { kept: T[]; dropped: T[] } {
  const midnight = startOfSgtDay(new Date(cutoff)).getTime();
  const kept: T[] = [];
  const dropped: T[] = [];
  for (const e of events) {
    const t = e.start_time ? Date.parse(e.start_time) : NaN;
    (Number.isFinite(t) && t > midnight && t < cutoff + SLOT_LEAD_MS ? dropped : kept).push(e);
  }
  return { kept, dropped };
}

/** What one post asks for, on whatever date it goes out. */
export function jobFor(platform: Platform, theme: ThemeKey): PhaseAJob {
  return {
    platform,
    theme,
    audience: platform === "rednote" ? "cn" : "general",
    max: eventTarget(theme, platform),
  };
}

/**
 * The 12 selection jobs, in the order Phase A must run them.
 *
 * Order matters within a platform: `loadRecentSelectedUrls` reads the
 * placeholder post.json files already on disk, so a theme only sees the dedup
 * set of the themes that ran before it. Cadence order means each post dedups
 * against the ones its readers have actually seen.
 */
export function buildJobs(
  themes: readonly string[] = BATCH_THEMES,
  platform?: string,
): PhaseAJob[] {
  const PLATFORMS: readonly Platform[] = ["rednote", "instagram"];
  const platforms = PLATFORMS.filter((p) => platform === undefined || p === platform);
  if (platforms.length === 0) {
    throw new Error(`Unknown platform: ${platform}. Valid: ${PLATFORMS.join(", ")}.`);
  }
  const unknown = themes.filter((t) => !BATCH_THEMES.includes(t as ThemeKey));
  if (unknown.length > 0) {
    throw new Error(
      `Not weekly-cadence themes: ${unknown.join(", ")}. ` +
        `Valid: ${BATCH_THEMES.join(", ")}. ` +
        `(weekend-guide is ad-hoc only — use /sg-today-rednote or /sg-today-instagram.)`,
    );
  }
  const selected = BATCH_THEMES.filter((t) => themes.includes(t));
  const jobs: PhaseAJob[] = [];
  // Scoping to one platform is what makes --force safe: re-selection rewrites
  // post.json as a placeholder, so a job for a platform you did not intend to
  // touch silently destroys a finished post's metadata.
  for (const p of platforms) {
    for (const theme of selected) {
      jobs.push(jobFor(p, theme));
    }
  }
  return jobs;
}

export function clusterOf(e: Event): string {
  const t = (e.title || "").toLowerCase();
  if (/storytelling|storytime|read|book|library club|kokkarakko/.test(t)) return "library-reading";
  if (/dance|tai chi|yoga|meditation|mindful|禅坐|qigong|barre/.test(t)) return "wellness-movement";
  if (/board game|trivia|meetup|networking/.test(t)) return "social-game";
  if (/sketch|paint|watercolour|craft|ceramic|pottery|knit/.test(t)) return "craft-workshop";
  if (/musician|concert|jazz|symphony|piano|live music|live at|melodies|orchestra|opera/.test(t))
    return "music-live";
  if (/cook|tasting|fish ball|wine|beer|market|brunch|hawker/.test(t)) return "food";
  if (/nature|garden|trail|hunt|outdoor|forest|hike|kayak|sail|park run|bird/.test(t))
    return "outdoor-nature";
  if (/\bai\b|tech|code|digital|vibe code|cyber|workshop ai/.test(t)) return "tech";
  if (/pub crawl|walking tour|heritage walk|guided walk/.test(t)) return "tour-walk";
  if (/comedy|stand-?up|improv/.test(t)) return "comedy";
  if (/movie|cinema|film screening|screening/.test(t)) return "cinema";
  if (/exhibition|gallery|museum/.test(t)) return "exhibition";
  if (/temple|church|religious/.test(t)) return "religion";
  if (/festival|carnival|fair/.test(t)) return "festival";
  if (/race|run\b|marathon|cycling/.test(t)) return "sport";
  return "other";
}

// Widened on 2026-09-19 after the family run: NLB pulled a Tamil storytelling
// session and said so ONLY in the description ("📍 Woodlands Library — Please
// note that this programme is cancelled."), leaving the title untouched, so the
// title-only pattern kept it and a renderer spent a slide on a programme nobody
// could attend. ADD-only: every title the old pattern caught is still caught.
// The description arm requires an auxiliary verb ("is/has been/was cancelled")
// so boilerplate like "cancellation policy" or "refunds for cancelled bookings"
// does not drop a live event.
const isCancelled = (e: Event) =>
  /^\[CANCELLED\]|cancelled/i.test(e.title ?? "") ||
  /\b(?:is|are|has been|have been|was|were)\s+cancelled\b/i.test(e.description ?? "");
// Widened from the original `BNI|Networking Meeting|business meeting` after a
// live tech run kept "CyberConnect: Virtual Career & Networking Hub" — the tech
// pool carries several virtual career/networking hubs, which are neither
// Singapore-physical nor something a reader can turn up to. ADD-only: every
// title the old pattern caught is still caught.
const isNetworking = (e: Event) =>
  /BNI|business meeting|networking (?:meeting|hub|event)|virtual (?:career|job)/i.test(
    e.title ?? "",
  );
const isVietnameseOrOnline = (e: Event) => {
  if (/miễn phí|online.*conversation practice|🌎.*online/i.test(e.title ?? "")) return true;

  // Some listings announce the format ONLY in the title, with a description
  // that never mentions it — "ASEAN Market Entry Masterclass (Online)" reads
  // "Building Market Opportunities ... Across Southeast Asia". Every
  // description arm below therefore stayed silent and four webinars reached
  // rendered slides in the 2026-09-21 run.
  //
  // Judge on an explicit FORMAT marker — parenthesised/bracketed, or the word
  // "webinar" — never on a bare keyword. "AI for Singapore Business Owners:
  // See a Virtual Team in Action" is an in-person demo ABOUT an AI team, and
  // "Register online for our walking tour" is a booking step; an unbracketed
  // match would drop both. Same discipline as `isNonSingapore` reading venues
  // rather than titles.
  //
  // NOTE: this narrows the already-thin `tech` pool (target and floor both 6),
  // so `tech` may report UNDER FLOOR more often. That is the intended
  // trade-off — surface it, never pad the post to hide it.
  const title = e.title ?? "";
  if (
    /\((?:online|virtual)\)/i.test(title) ||
    /\[(?:online|virtual|live\s+webinar|webinar)\]/i.test(title) ||
    /\bwebinar\b/i.test(title) ||
    // A separator-suffixed label at the END: "AWS User Group Trichy: MCP
    // Edition | Online Event" (2026-10-09). The separator + end anchor is what
    // keeps "Online Safety for Parents | Bedok Library" in.
    /\s[|–—-]\s*online(?:\s+(?:event|session|only))?\s*$/i.test(title)
  ) {
    return true;
  }

  // NLB marks an online-only programme by returning `location.venue = "N/A"`,
  // which src/sources/nlb.ts renders as a leading "📍 N/A —" in the description.
  // Four picks in one live run carried it and all four were Zoom-only on
  // nlb.libcal.com. The word "Zoom" lives only inside the poster image, so this
  // prefix is the only signal available in the data.
  if (/^\s*📍\s*N\/A\b/.test(e.description ?? "")) return true;

  // Other sources say it in prose. "Free 2 Day Microsoft Power App Workshop"
  // reached a rendered slide under a poster reading "VIRTUAL 2-DAY BOOTCAMP",
  // and its meetup description said "virtual bootcamp" in plain text — the
  // filter simply was not reading the description.
  //
  // Match the FORMAT being online, not the booking step: "register online" and
  // "sign up online" appear in in-person listings constantly, so a bare
  // "online" is not enough.
  const desc = e.description ?? "";
  return (
    /\bthis is an online event\b|\bconducted (?:entirely )?online\b|\bheld (?:online|virtually)\b/i.test(
      desc,
    ) ||
    /\bvirtual (?:bootcamp|workshop|event|session|tour|meetup|talk|class)\b/i.test(desc) ||
    /\b(?:on|via|over)\s+zoom\b|\bzoom (?:link|webinar|session|call)\b/i.test(desc) ||
    /\bwebinar\b/i.test(desc) ||
    /\b(?:microsoft|ms)\s+teams\b|\bgoogle meet\b/i.test(desc)
  );
};
/**
 * Lead-gen events: property expos, investment/trading seminars, MLM pitches.
 *
 * Observed together in one live week-preview run (Dubai property expo, a REITs
 * passive-income seminar, a VC panel, a founder meetup). They are free because
 * they sell something in the room, and they read as spam in a consumer feed.
 */
const isSalesPitch = (e: Event) => {
  const t = (e.title ?? "").toLowerCase();
  const titleHit =
    /property (?:expo|showcase|investment)|passive income|\breits?\b|wealth (?:seminar|masterclass)/.test(
      t,
    ) ||
    /forex|crypto trading|trading (?:masterclass|bootcamp|workshop)|financial freedom/.test(t) ||
    /\bvcs? across\b|startup founder meetup/.test(t) ||
    // "Meet Investors 1-1": a paid investor-meeting booking (2026-10-09).
    /\bmeet investors\b/.test(t);
  if (titleHit) return true;

  // Title keywords alone are not enough: "Singapore Stocks Are Hitting Record
  // Highs. Should You Invest Now?" reads like editorial and slipped through,
  // while its description was the standard funnel copy ("FREE Seminar •
  // Learn from Market Experts • Limited Seats").
  //
  // So pair an investment SUBJECT with a lead-gen MARKER. Both are required,
  // which is what keeps a genuine NLB budgeting talk in the pool.
  const blob = `${t} ${(e.description ?? "").toLowerCase()}`;
  const investmentSubject =
    /\b(?:stocks?|shares|equities|invest(?:ing|ment)?|portfolio|dividends?|crypto|bitcoin|trading)\b/.test(
      blob,
    );
  const leadGenMarker =
    /limited seats|market experts?|free seminar|register now to secure|financial advis|wealth (?:coach|mentor)|guaranteed returns/.test(
      blob,
    );
  return investmentSubject && leadGenMarker;
};

/**
 * A title too short to carry a slide. A live run picked one titled exactly
 * "What" — the renderer has nothing to typeset and the reader learns nothing.
 */
const isTitleTooShort = (e: Event) => (e.title ?? "").trim().length < 6;

const isLearnLang = (e: Event) =>
  /learn mandarin|learn chinese|mandarin practice|chinese practice|华语练习|学中文|学华语|普通话练习/i.test(
    e.title ?? "",
  );

const TITLE_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&nbsp;": " ",
  "&hellip;": "…",
  "&mdash;": "—",
  "&ndash;": "–",
  // Curly quotes and bullets are what the sources actually emit most. The
  // first version of this map omitted them, and a sweep of 12 live posts still
  // found 19 fields carrying &rsquo; / &lsquo; / &ldquo; / &rdquo; / &bull;.
  "&rsquo;": "\u2019",
  "&lsquo;": "\u2018",
  "&rdquo;": "\u201d",
  "&ldquo;": "\u201c",
  "&bull;": "•",
  "&middot;": "·",
  "&deg;": "°",
  "&eacute;": "é",
  "&egrave;": "è",
  "&uuml;": "ü",
  "&ouml;": "ö",
  "&auml;": "ä",
  "&times;": "×",
  "&trade;": "™",
  "&reg;": "®",
  "&copy;": "©",
};

/**
 * Decode HTML entities in scraped text (title, description, venue).
 *
 * Applied at SELECTION time, not in a renderer. A renderer that runs text
 * through `escapeXml` re-escapes an entity and prints "&#39;" on the slide —
 * and each post's renderer is bespoke, so relying on 12 of them to remember is
 * how "In a Day&#39;s Work" reached a live selection. Decoding once here covers
 * every downstream path.
 *
 * Handles named entities from the table above plus ANY numeric entity
 * (&#8217; / &#x2019;), because the sources mix all three forms. An unknown
 * named entity is left untouched rather than mangled.
 */
export function decodeTitleEntities(text: string): string {
  return (
    text
      // Double-encoded first ("&amp;rsquo;" -> "&rsquo;" -> "'"), else the
      // inner entity survives as visible text.
      .replace(/&amp;(#?\w+;)/g, "&$1")
      .replace(/&\w+;/g, (m) => TITLE_ENTITIES[m] ?? m)
      // Numeric: decimal and hex.
      .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  );
}

/**
 * Collapse "same activity, different occurrence" to one key.
 *
 * A weekly storytelling session appears once per date in the DB; without this,
 * a carousel can be four slides of the same thing at four times.
 */
export function activityKey(e: Event): string {
  return (
    (e.title || "")
      .replace(/^\[.*?\]\s*/, "")
      .replace(/\s*\(\d+\/\d+\)\s*/g, "")
      // "(Session 2)" / "(Part 3)" / "(Day 2)" — a numbered series is ONE activity.
      .replace(/\s*\((?:session|part|day|week|round)\s*\d+\)\s*/gi, "")
      .replace(/\s*\|.*$/g, "")
      .replace(/\s*[-—–]\s*Singapore.*$/i, "")
      .replace(/\s*\((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun).*?\)/gi, "")
      .replace(/[^a-zA-Z0-9一-龥]/g, "")
      .toLowerCase()
      .slice(0, 30)
  );
}

/**
 * Narrow a scored candidate list down to at most `target` events.
 *
 * Three passes, in order of what we are least willing to give up:
 *   1. hard drops (cancelled / networking / online / learn-language) — never kept
 *   2. same-activity dedup — never kept
 *   3. cluster cap of 2 — relaxed if that is the only way to hit the target
 *
 * The count beats cluster variety because a short post reads as a broken post,
 * while a third event from one cluster only reads as a slightly repetitive one.
 * Returns fewer than `target` only when the pool genuinely cannot supply it —
 * callers MUST surface that rather than padding.
 *
 * NOTE at the raised targets (17 rednote / 14 instagram, 2026-09-05): with 16
 * clusters and a cap of 2 the cap can supply at most 32, but real weeks cluster
 * far tighter than that, so the backfill branch below now fires on most posts
 * and repetition is the thing to watch — Phase D's rhythm axis, not this
 * function, is what catches it.
 */
export function narrowCandidates(candidates: Event[], target: number): Event[] {
  const eligible: Event[] = [];
  const seen = new Set<string>();
  for (const raw of candidates) {
    // Decode first so the filters and activityKey compare real text. The
    // description matters too — it fills each slide's editorial body slot.
    const hasEntity = (v: string | null | undefined) => !!v && /&[a-z#0-9]+;/i.test(v);
    const e: Event =
      hasEntity(raw.title) || hasEntity(raw.description)
        ? {
            ...raw,
            title: hasEntity(raw.title) ? decodeTitleEntities(raw.title) : raw.title,
            description: hasEntity(raw.description)
              ? decodeTitleEntities(raw.description as string)
              : raw.description,
          }
        : raw;
    if (
      isCancelled(e) ||
      isNetworking(e) ||
      isVietnameseOrOnline(e) ||
      isLearnLang(e) ||
      isSalesPitch(e) ||
      isTitleTooShort(e) ||
      // A venue outside Singapore is not a Singapore event. Overseas resale
      // listings arrive through SISTIC carrying their real venue; matching on
      // the venue (never the title) keeps foreign acts playing here.
      isNonSingapore(e)
    )
      continue;
    const k = activityKey(e);
    if (seen.has(k)) continue;
    seen.add(k);
    eligible.push(e);
  }

  const picked: Event[] = [];
  const clusters = new Map<string, number>();
  for (const e of eligible) {
    if (picked.length >= target) break;
    const c = clusterOf(e);
    const n = clusters.get(c) ?? 0;
    if (n >= CLUSTER_CAP) continue;
    clusters.set(c, n + 1);
    picked.push(e);
  }

  // Backfill: the cluster cap is a preference, the count is what matters.
  if (picked.length < target) {
    const taken = new Set(picked.map((e) => e.id));
    for (const e of eligible) {
      if (picked.length >= target) break;
      if (!taken.has(e.id)) picked.push(e);
    }
  }

  return picked;
}
