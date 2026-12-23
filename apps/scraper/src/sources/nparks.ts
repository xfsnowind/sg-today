import { categorizeEvent } from "../lib/category/categorize.js";
import { politeFetch } from "../lib/fetch/fetch.js";
import {
  type FetchFailure,
  recordFetchFailure,
  recordSweepFailures,
} from "../lib/health/fetch-failure-stats.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { extractNparksCostPrice, extractNparksDetailPrice } from "../lib/handlers/nparks-price.js";
import { upsertEvents } from "../lib/store/upsert.js";
import { extractDateTime, scheduleToISO } from "../lib/dates/date-handler.js";
import { parseDateRange } from "../lib/handlers/nparks.js";
import { applyDateAutoFix } from "../lib/autofix/inline-autofix.js";
import { reportAbandonedRows } from "../lib/store/abandoned-rows.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../lib/fetch/map-with-concurrency.js";
import { SGTODAY_UA } from "../lib/fetch/fetch.js";
import { sgtDate } from "../lib/dates/sgt-time.js";
import type { EventInsert, ScraperEvent } from "@sg-today/types";

const BASE_URL = "https://www.nparks.gov.sg";
const API_URL = `${BASE_URL}/visit/events/EventList/`;
const MAX_PAGES = 5;
// I6 (audit 2026-06-21) — detail-page price enrichment loop. Mirrors the
// sportshub pattern (MAX_DETAIL_FETCHES + DETAIL_BATCH_SIZE) so we cap
// outbound HTTP per scrape run and never block the whole pipeline on one
// slow detail page.
const MAX_DETAIL_FETCHES = 100;
const DETAIL_BATCH_SIZE = 5;

// parseDateRange imported from lib/handlers/nparks.ts

const TYPE_HEAD_MAP: Record<string, string> = {
  exhibitions: "Exhibition",
  exhibition: "Exhibition",
  "guided tours": "Guided Tour",
  "guided tour": "Guided Tour",
  performances: "Performance",
  performance: "Performance",
  workshops: "Workshop",
  workshop: "Workshop",
  festivals: "Festival",
  festival: "Festival",
  competitions: "Competition",
  competition: "Competition",
  "lectures/talks": "Lecture / Talk",
  "lecture/talk": "Lecture / Talk",
  lectures: "Lecture",
  lecture: "Lecture",
  talks: "Talk",
  talk: "Talk",
};

export function normalizeEventType(raw: string): string | null {
  const stripped = raw
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+(Free|Paid|\$\S*)\s*$/i, "")
    .trim();
  if (!stripped) return null;
  const segments = stripped
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return stripped;
  const head = segments[0].toLowerCase();
  const normalizedHead = TYPE_HEAD_MAP[head] ?? toTitleCase(segments[0]);
  const tail = segments.slice(1).map(toTitleCase);
  return [normalizedHead, ...tail].join(" | ");
}

function toTitleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s-/])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
}

export function slugFromPath(href: string, title: string): string {
  const parts = href.split("/").filter(Boolean);
  const last = parts.pop();
  if (last && last.length > 2) return last.slice(0, 120);
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

/**
 * Fetch one listing page. Returns `null` when the upstream rejected the
 * request (non-OK status or a network/timeout error) — recorded for the
 * digest, because a rejection and an empty listing need opposite fixes.
 */
async function fetchPage(page: number): Promise<string | null> {
  const body = new URLSearchParams({
    searchQuery: "",
    DateFrom: "",
    DateTo: "",
    DateType: "time-anytime",
    FreePrice: "false",
    SelectedOpenRegistration: "false",
    currentPage: String(page),
  });

  let raw: string;
  try {
    const res = await politeFetch(API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-SF-ANTIFORGERY-REQUEST": "1",
        "User-Agent": SGTODAY_UA,
        Accept: "text/html, */*",
        Referer: `${BASE_URL}/visit/events`,
      },
      body: body.toString(),
    });
    if (!res.ok) {
      console.error(`[nparks] HTTP ${res.status} on page ${page}`);
      recordListingFailure({ source: "nparks", url: API_URL, status: res.status });
      return null;
    }
    raw = await res.text();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[nparks] Fetch error on page ${page}: ${message}`);
    recordFetchFailure({ source: "nparks", url: API_URL, error: message });
    return null;
  }
  // Response may be JSON-encoded HTML string — unescape it
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === "string") return parsed;
    return raw;
  } catch {
    return raw;
  }
}

/**
 * The listing's page count, from the pager's "last page" item
 * (`<li class="page-item next-last" data-pagerindex="16">` on 2026-12-20);
 * null when the page has no pager.
 */
export function parseLastPage(html: string): number | null {
  const m = /class="[^"]*\bnext-last\b[^"]*"[^>]*\bdata-pagerindex="(\d+)"/i.exec(html);
  return m ? Number(m[1]) : null;
}

export function parseEventCards(html: string): EventInsert[] {
  const inserts: EventInsert[] = [];
  const wrapperCount = (html.match(/card-wrapper/gi) || []).length;
  const titleCount = (html.match(/event-card-title/gi) || []).length;
  console.log(
    `[nparks] HTML length: ${html.length}, wrappers: ${wrapperCount}, titles: ${titleCount}`,
  );
  // Debug: show first title match area
  const firstTitle = html.indexOf("event-card-title");
  if (firstTitle > -1) {
    console.log(`[nparks] First title context: ${html.slice(firstTitle, firstTitle + 200)}`);
  }

  // Find all event-card-title links — each represents one event

  // Check for non-ASCII quotes
  const q = html.charAt(html.indexOf("event-card-title") - 1);
  console.log(`[nparks] Quote before event-card-title: charCode=${q.charCodeAt(0)} char='${q}'`);

  // Replace curly/special quotes with straight quotes
  const cleanHtml = html
    .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'");

  // Use indexOf to find all event cards
  const links: { href: string; title: string; context: string }[] = [];
  let searchFrom = 0;
  while (true) {
    const idx = cleanHtml.indexOf("event-card-title", searchFrom);
    if (idx === -1) break;
    searchFrom = idx + 20;

    const start = Math.max(0, idx - 1200); // image is ~913 chars before title in NParks cards
    const end = Math.min(cleanHtml.length, idx + 500);
    const context = cleanHtml.slice(start, end);

    // Use a very loose match
    const hrefMatch = context.match(/href=.([^"'\s>]+)/);
    const titleMatch = context.match(/title=.([^"'>]+)/);
    if (hrefMatch && titleMatch && titleMatch[1].length > 3) {
      links.push({ href: hrefMatch[1], title: titleMatch[1], context });
    } else {
      console.log(`[nparks] Failed to match in context: href=${!!hrefMatch} title=${!!titleMatch}`);
      if (!hrefMatch) console.log(`[nparks] No href near: ${context.slice(0, 100)}`);
    }
  }
  console.log(`[nparks] Found ${links.length} events via indexOf`);

  for (const link of links) {
    const wrapper = link.context;
    const href = link.href;
    const title = link.title.trim();
    if (!title) continue;

    const sourceUrl = href.startsWith("http")
      ? href
      : `${BASE_URL}${href.startsWith("/") ? "" : "/"}${href}`;
    const sourceId = slugFromPath(href, title);

    // Image
    const imgMatch = wrapper.match(/<img[^>]+src="([^"]+)"/i);
    const rawSrc = imgMatch ? imgMatch[1] : "";
    const imageUrl = rawSrc
      ? rawSrc.startsWith("http")
        ? rawSrc
        : `${BASE_URL}${rawSrc.startsWith("/") ? "" : "/"}${rawSrc}`
      : null;

    // Event type + cost label, e.g. "EXHIBITIONS | LIMITED PERIOD", "GUIDED TOURS | RECURRING $10".
    // NParks listing cards expose this via `event-card-type-cost`. The cost text may sit
    // inside a `<p>`, a `<span>`, a nested `<div>`, or directly as the element's text node —
    // anchor on the outer element's own tag (\1 backreference) so the inner wrapping is
    // irrelevant. The strip-tags fallback below then flattens whatever HTML survives.
    const typeMatch = wrapper.match(
      /<(\w+)[^>]*class="[^"]*event-card-type-cost[^"]*"[^>]*>([\s\S]*?)<\/\1>/i,
    );
    const rawTypeCost = typeMatch ? typeMatch[2].replace(/<[^>]+>/g, " ").trim() : "";
    const eventType = typeMatch ? normalizeEventType(typeMatch[2]) : null;

    // Price — when the pill carries a $ amount (e.g. "$55.05"), preserve it
    // before normalizeEventType strips it off. Free events have no $ and
    // already get is_free=true from the existing /Free</ check below.
    const price = rawTypeCost ? extractNparksCostPrice(rawTypeCost) : null;

    // Date: event-card-particular — the element may contain date + time on separate lines:
    //   "Sat, 04 Apr 2026\n09:00AM - 10:00AM"
    const dateBlockMatch = wrapper.match(/event-card-particular[^>]*>([\s\S]*?)(?:<\/|$)/i);
    const dateBlockRaw = dateBlockMatch ? dateBlockMatch[1] : "";
    // Strip inner tags and normalise whitespace to a single string we can search
    const dateBlockText = dateBlockRaw
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    // Extract just the date portion (first part, before any time)
    const dateText = dateBlockText.split(/\s{2,}|\n/)[0].trim() || dateBlockText;
    // A date the parser can't read holds the row on today's SGT date until
    // applyDateAutoFix answers, at UTC midnight like the parser's dates. The
    // UTC date is yesterday at the 03:00 SGT scrape (#271).
    const [startTime, endTime] = dateText
      ? (parseDateRange(dateText) ?? [`${sgtDate(new Date().toISOString())}T00:00:00.000Z`, null])
      : [new Date().toISOString(), null];

    // Extract daily opening/closing times from "09:00AM - 06:00PM"
    const timeRangeMatch = dateBlockText.match(
      /(\d{1,2}:\d{2})\s*(AM|PM)\s*[-–]\s*(\d{1,2}:\d{2})\s*(AM|PM)/i,
    );
    const singleTimeMatch = !timeRangeMatch
      ? dateBlockText.match(/(\d{1,2}:\d{2})\s*(AM|PM)/i)
      : null;

    let resolvedStartTime = startTime;
    let resolvedEndTime = endTime;

    if (timeRangeMatch && startTime) {
      // Parse opening time
      const [, openHHMM, openMer, closeHHMM, closeMer] = timeRangeMatch;
      const parseTime = (hhmm: string, mer: string) => {
        const [hh, mm] = hhmm.split(":").map(Number);
        let h = hh;
        // Guard against 24-hour values already having PM applied (e.g., "18:00PM" → 30)
        if (h <= 12) {
          if (mer.toUpperCase() === "PM" && h !== 12) h += 12;
          if (mer.toUpperCase() === "AM" && h === 12) h = 0;
        }
        // Final clamp: NParks listings occasionally surface malformed times
        // like "30:00PM" verbatim. Postgres rejects T30:00:00, so clip to a
        // valid range. Better to pin to 23:59 than fail the entire batch.
        if (h > 23) h = 23;
        if (h < 0) h = 0;
        return { h, m: mm };
      };
      const open = parseTime(openHHMM, openMer);
      const close = parseTime(closeHHMM, closeMer);

      // Start: series start DATE + daily opening TIME
      const sObj = new Date(startTime);
      resolvedStartTime = `${sObj.getUTCFullYear()}-${String(sObj.getUTCMonth() + 1).padStart(2, "0")}-${String(sObj.getUTCDate()).padStart(2, "0")}T${String(open.h).padStart(2, "0")}:${String(open.m).padStart(2, "0")}:00+08:00`;

      // End: series end DATE + daily closing TIME (if endTime exists)
      if (endTime) {
        const eObj = new Date(endTime);
        resolvedEndTime = `${eObj.getUTCFullYear()}-${String(eObj.getUTCMonth() + 1).padStart(2, "0")}-${String(eObj.getUTCDate()).padStart(2, "0")}T${String(close.h).padStart(2, "0")}:${String(close.m).padStart(2, "0")}:00+08:00`;
      }
    } else if (singleTimeMatch && startTime) {
      // Single opening time, no closing
      const [, hhmm, meridiem] = singleTimeMatch;
      const [hhStr, mmStr] = hhmm.split(":");
      let hours = parseInt(hhStr, 10);
      const minutes = parseInt(mmStr, 10);
      // Guard: same as the range-time branch above. NParks listings
      // occasionally surface "18:00PM" already in 24-hour form; without this
      // guard we'd add 12 → hour 30 → ISO out-of-range and the upsert fails.
      if (hours <= 12) {
        if (meridiem.toUpperCase() === "PM" && hours !== 12) hours += 12;
        if (meridiem.toUpperCase() === "AM" && hours === 12) hours = 0;
      }
      if (hours > 23) hours = 23;
      if (hours < 0) hours = 0;
      const dateObj = new Date(startTime);
      resolvedStartTime = `${dateObj.getUTCFullYear()}-${String(dateObj.getUTCMonth() + 1).padStart(2, "0")}-${String(dateObj.getUTCDate()).padStart(2, "0")}T${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00+08:00`;
    }

    // Free
    // Audit 2026-06-21 (P2a Pattern A): NParks "Plant-A-Tree" donation cards
    // expose a "$300.00" cost pill on the listing but the event itself is
    // free to attend — the $300 is a tax-deductible donation per tree planted,
    // not an admission fee. The event-detail page tags these as "Free
    // Admission". Detect the "Donation of $X" / "$X per tree" / "$X per
    // donation" idiom in the title and force `is_free=true`; we still preserve
    // `price_min`/`price_max` from the cost pill above so the UI can render
    // the suggested donation amount ("Donate $300") if it chooses.
    const cardSaysFree = />\s*Free\s*</i.test(wrapper);
    const titleSaysDonation =
      /\bdonation of\s*\$\s*\d/i.test(title) ||
      /\$\s*\d[\d.,]*\s*per\s*(?:tree|donation|contribution)\b/i.test(title);
    const isFree = cardSaysFree || titleSaysDonation;

    inserts.push({
      title,
      description: eventType,
      start_time: resolvedStartTime,
      end_time: resolvedEndTime,
      category: categorizeEvent(title, eventType, isFree, "nparks"),
      is_free: isFree,
      is_sold_out: false,
      ticket_url: sourceUrl,
      image_url: imageUrl,
      source: "nparks",
      raw_date_text: dateBlockText || null,
      source_id: sourceId,
      source_url: sourceUrl,
      ...(price ? { price_min: price.min, price_max: price.max, currency: price.currency } : {}),
    } satisfies EventInsert);
  }

  return inserts;
}

/**
 * Report the detail pages that answered but named neither a fee nor "Free" in
 * their ticket panel (#441). Every event page has the panel (49 of 49 on
 * 2026-12-23), so a page without one is a "Page not found" or a maintenance
 * page served with a 200, and the site keeps what an earlier run stored. A few
 * are listed under Watch. More than half, and at least 5, means that the page
 * changed.
 */
function reportPagesWithoutPrice(events: ScraperEvent[], read: number): void {
  if (events.length === 0) return;
  const counted = `${events.length} of ${read} detail pages named no fee and no "Free" in a ticket panel`;
  const changed = events.length >= 5 && events.length * 2 > read;
  const detail = changed
    ? `${counted}, more than half, so the page has probably changed`
    : `${counted}, so a price stored earlier is not cleared`;
  console.error(`[nparks] ${detail}`);
  recordStructureWarning({
    source: "nparks",
    selector: "ticket.png + <strong>",
    detail,
    url: events[0].source_url ?? undefined,
    sample: events
      .slice(0, 4)
      .map((e) => e.source_id)
      .join("; "),
    ...(changed ? {} : { kind: "unwritten" as const }),
  });
}

export async function scrapeNParks(): Promise<{ found: number; created: number; updated: number }> {
  const allInserts: ScraperEvent[] = [];
  const seen = new Set<string>();
  // How far the walk got against the pager's page count: the abandoned-row
  // check runs only when it reached the end (PR #194 review).
  let pagesRead = 0;
  let lastPage: number | null = null;
  // A 200 with no cards before the pager's last page (a maintenance answer)
  // is a gap in the listing, not its end.
  const warnIfGap = (page: number) => {
    if (lastPage === null || page > lastPage) return;
    recordStructureWarning({
      source: "nparks",
      selector: "div.event-card",
      detail: `page ${page} of ${lastPage} had no event cards, before the listing's last page`,
      url: API_URL,
    });
  };

  for (let page = 1; page <= MAX_PAGES; page++) {
    const html = await fetchPage(page);
    if (html === null) break;
    pagesRead = page;
    lastPage = parseLastPage(html) ?? lastPage;

    // Stop if no event cards in response
    if (!/<div[^>]*class="[^"]*event-card[^"]*"/i.test(html)) {
      console.log(`[nparks] No event cards on page ${page}, stopping`);
      warnIfGap(page);
      break;
    }

    const cards = parseEventCards(html);
    console.log(`[nparks] Page ${page}: ${cards.length} events`);

    if (cards.length === 0) {
      warnIfGap(page);
      break;
    }

    for (const card of cards) {
      if (!card.source_id || seen.has(card.source_id)) continue;
      seen.add(card.source_id);
      allInserts.push(card);
    }
  }

  console.log(`[nparks] Total events collected: ${allInserts.length}`);

  if (allInserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  // Try extractDateTime pipeline (DB rules → shared parsers → source handler)
  // for events that have raw_date_text. PR 3 of inline-autofix-removal:
  // when the pipeline returns null we hand the event over to
  // `applyDateAutoFix` directly. applyDateAutoFix runs inline before
  // upsertEvents (in lib/autofix/inline-autofix.ts) — DeepSeek runs during the
  // scrape, subject to throttle + scrape-session dedup, so the row lands
  // in DB with its corrected start_time/end_time on the same scrape tick.
  // Events with no raw_date_text have nothing to feed DeepSeek; skip them.
  // Bounded parallelism: each card's pipeline + DeepSeek fallback is
  // independent, and a `for await` here let one 5-minute DeepSeek timeout stall
  // every remaining card.
  const dateTargets = allInserts.filter((event) => event.raw_date_text);
  await mapWithConcurrency(dateTargets, DEEPSEEK_CONCURRENCY, async (event) => {
    const extracted = await extractDateTime(event.raw_date_text!, "nparks");
    const fromPipeline = extracted ? scheduleToISO(extracted) : null;
    // P0c (audit 2026-06-21): the pipeline can return `extracted.start === "00:00"`
    // when a poisoned `date_format_rules` row matches but its extract_logic only
    // derives the date (not the time). The card-parser at lines 218-264 may
    // already have set a real time from the HH:MMAM regex; in that case the
    // pipeline's midnight would overwrite the card-parser's good time. Only
    // accept the pipeline result when it carries a non-midnight time.
    // Affects: Fort Canning Heritage Tour, Heritage Guided Walk Rail Corridor,
    // Plants & their Superpowers Sounds of Nature S2 (3 events). When the card
    // had no time, the card-parser left start_time at midnight UTC and the
    // pipeline's real time is welcome — that case still flows through as before.
    const pipelineHasRealTime = extracted?.start && extracted.start !== "00:00";
    if (fromPipeline && pipelineHasRealTime) {
      [event.start_time, event.end_time] = [fromPipeline[0], fromPipeline[1]];
    } else if (!fromPipeline || !extracted?.start) {
      await applyDateAutoFix(event, "nparks");
    }
  });

  // I6 (audit 2026-06-21) — detail-page price enrichment.
  // The listing card's `event-card-type-cost` pill is sometimes optimistic
  // ("Free" tag even when the real fee lives in the detail-page ticket
  // panel — audit P2a Pattern B: "June School Holiday Programmes" $60-$72,
  // "Cyanotype Printing" $300). We fetch detail pages for two cohorts:
  //   1. Card said Free → maybe the panel has a real fee that overrides
  //   2. Card has no price at all → look for one
  // Events with a card-level numeric price are left untouched (audit
  // didn't flag those; ADD-only discipline).
  //
  // Pattern mirrors sportshub's loop (best-effort, capped, batched).
  // Replicating the loop locally rather than hoisting to a shared helper
  // because the eligibility filter and the override semantics are
  // source-specific. A page that fails to load is skipped and recorded
  // through `recordSweepFailures`, so a block reaches the digest (#346).
  const toEnrich = allInserts
    .filter((e) => e.source_url && (e.is_free === true || e.price_min == null))
    .slice(0, MAX_DETAIL_FETCHES);

  if (toEnrich.length > 0) {
    console.log(`[nparks] Fetching detail pages for ${toEnrich.length} events...`);
    if (
      allInserts.filter((e) => e.source_url && (e.is_free === true || e.price_min == null)).length >
      MAX_DETAIL_FETCHES
    ) {
      console.warn(
        `[nparks] Detail-fetch cap hit (${MAX_DETAIL_FETCHES}); remaining events keep card-level price.`,
      );
    }
    let enrichedCount = 0;
    const failed: Array<Omit<FetchFailure, "count">> = [];
    const noPrice: ScraperEvent[] = [];
    const feeUnread = (event: ScraperEvent) => {
      if (event.price_min == null) event._feeUnread = true;
    };
    const notRead = (event: ScraperEvent, cause: Pick<FetchFailure, "status" | "error">) => {
      failed.push({ source: "nparks", url: event.source_url ?? undefined, ...cause });
      feeUnread(event);
    };
    for (let i = 0; i < toEnrich.length; i += DETAIL_BATCH_SIZE) {
      const batch = toEnrich.slice(i, i + DETAIL_BATCH_SIZE);
      await Promise.allSettled(
        batch.map(async (event) => {
          if (!event.source_url) return;
          let html: string;
          try {
            const res = await politeFetch(event.source_url, {
              headers: { "User-Agent": SGTODAY_UA },
              signal: AbortSignal.timeout(10_000),
            });
            if (!res.ok) {
              notRead(event, { status: res.status });
              return;
            }
            // The abort timer still runs while the body streams.
            html = await res.text();
          } catch (err) {
            notRead(event, { error: err instanceof Error ? err.message : String(err) });
            return;
          }
          const price = extractNparksDetailPrice(html);
          if (!price) {
            noPrice.push(event);
            feeUnread(event);
            return;
          }
          if (price.is_free) {
            // Confirmed-free — don't stamp price_min/max for a free event
            // (leave them null so the UI doesn't render "$0"); just ensure
            // is_free remains true.
            event.is_free = true;
            return;
          }
          // Real fee — override the card-level free fallback.
          event.price_min = price.min;
          event.price_max = price.max;
          event.currency = price.currency;
          event.is_free = false;
          enrichedCount++;
        }),
      );
    }
    recordSweepFailures(failed, toEnrich.length);
    reportPagesWithoutPrice(noPrice, toEnrich.length - failed.length);
    console.log(`[nparks] Detail-page price enrichment: ${enrichedCount} events updated`);
  }

  const { created, updated } = await upsertEvents(allInserts);
  await reportAbandonedRows("nparks", seen, { read: pagesRead, total: lastPage, unit: "pages" });
  return { found: allInserts.length, created, updated };
}
