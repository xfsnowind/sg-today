import {
  isEventOver,
  isSGTMidnight,
  type DateView,
  type Event,
  type SchedulePattern,
} from "@sg-today/types";
import { prettySourceName, sourceUrl } from "@/lib/source-utils";
import { localeToBCP47 } from "@/lib/format-date";
import { timesAreOnRows } from "@/lib/schedule-pattern";

export { isEventOver, isSGTMidnight };

/**
 * Whether an event has an image the card can actually render. Must stay in sync
 * with `<EventCard>`'s own `startsWith("http")` test — ranking an image the card
 * then refuses to draw promotes a blank card to the top.
 */
export function hasUsableImage(e: Pick<Event, "image_url">): boolean {
  return !!e.image_url && e.image_url.trim().startsWith("http");
}

type RankableEvent = Pick<Event, "image_url" | "is_sold_out" | "start_time" | "end_time">;

/**
 * Lower sorts earlier. Sold out outranks image: a sold-out event is
 * unactionable. Ended outranks sold out: a sold-out event might restock, a
 * finished one cannot.
 *
 * `nowMs` is OPTIONAL and the ended tier only exists when it is supplied. Only
 * search results contain events that have already ended (see getEvents' search
 * carve-out), and there chronological order would otherwise lead with the dead
 * ones — they started earlier in the day. Browse views pass nothing and keep the
 * original two-tier ranking, which is also what stops the "today" view from
 * re-sorting its dimmed morning section out of time order.
 */
function displayRank(e: RankableEvent, nowMs?: number): number {
  if (nowMs != null && isEventOver(e, nowMs)) return 3;
  if (e.is_sold_out) return 2;
  return hasUsableImage(e) ? 0 : 1;
}

/**
 * Comparator for events within one time section: imaged cards first, sold out
 * last, and — only when `nowMs` is given — already-ended last of all (see
 * displayRank). 25% of active events render as a blank card, and 350 of those 377 are
 * onepa — whose API carries no image at all, so this permanently sinks ~23% of
 * the catalogue (measured + accepted 2026-08-15).
 *
 * Returns 0 for equal ranks by design: `getEvents` orders by `start_time` and
 * Array.sort is stable, so each tier stays chronological. A tiebreak here would
 * make a section called "Evening" stop reading in time order.
 *
 * Not ranked on `category` — it is multi-valued, and ranking genres is an
 * editorial claim with no data behind it.
 */
export function compareForDisplay(a: RankableEvent, b: RankableEvent, nowMs?: number): number {
  return displayRank(a, nowMs) - displayRank(b, nowMs);
}

/**
 * Collapse occurrence-expanded rows back to one row per event.id, restoring
 * the parent's series window so lifecycle copy ("Daily", "Until 31 Jul",
 * "Opens 2 May") reflects the campaign — not whichever single occurrence
 * happened to fall in the queried date range.
 *
 * Use this ONLY for "campaign-level" views (`/exhibitions`, `ExhibitionRail`).
 * Time-bucketed views (`TimeSections`) intentionally render per-occurrence so
 * a Saturday workshop and Sunday workshop show on their respective days.
 *
 * Rows without `_parent_start_time` keep their own start/end as a defensive
 * fallback — Q1 (non-recurring) rows pass through unchanged, since they only
 * appear once in the input.
 */
/**
 * How many of `events` the page actually turns into cards — the number the hero
 * stat, the active date pill, the range trigger and MobileFilters all show.
 *
 * DERIVED from the rendered array on purpose. The number used to be
 * `getEvents`' `dbMatchCount`, which is the pre-filter PostgREST total: it counts rows
 * the query matched, not rows the page keeps after `isEventOver` and the r1/r2
 * merge. Measured against prod on 2026-09-12 the two had drifted far apart —
 * `?date=week` reported 1,035 over 288 rendered cards (five of the week's seven
 * days were already past), `?date=weekend` 646 over 288, `?date=today` 468 over
 * 467 — and the reported case, `?date=weekend&category=tech&search=ai`, read 5
 * over 2. A count that is computed from a different set than the one on screen
 * will always find a new way to disagree with it; computing it from the same
 * array is the only shape that can't.
 *
 * The two buckets mirror how the page splits the array, and they count
 * differently:
 * - TIMED events go to `TimeSections`, which renders one card per OCCURRENCE —
 *   a Saturday and a Sunday session of the same workshop are two cards.
 * - ALL-DAY events go to `ExhibitionRail`, which collapses them to one card per
 *   `event.id` via `dedupExhibitionEvents` (a year-long tour must not burn the
 *   rail's 8 slots with itself).
 *
 * Counted independently, so an inconsistent source/recurrence pair that made a
 * row read as both can never subtract a card from the total.
 *
 * NOT counted: the concert rail. It runs its own query that deliberately
 * ignores `date`/`search` (a fixed shelf of what is coming up, not a view of the
 * current filter) and carries its own `totalCount` — folding it in would make
 * the headline number stop describing the filter the user set.
 *
 * Must stay in sync with the `isAllDayEvent` split in `TimeSections` /
 * `ExhibitionRail`. A change there without a change here re-opens exactly the
 * gap this function exists to close.
 */
export function countRenderedEvents(events: Event[]): number {
  let timed = 0;
  const allDayIds = new Set<string>();
  for (const e of events) {
    if (isAllDayEvent(e)) allDayIds.add(e.id);
    else timed++;
  }
  return timed + allDayIds.size;
}

export function dedupExhibitionEvents(events: Event[]): Event[] {
  const byId = new Map<string, Event>();
  for (const e of events) {
    if (byId.has(e.id)) continue;
    if (e._parent_start_time) {
      byId.set(e.id, {
        ...e,
        start_time: e._parent_start_time,
        end_time: e._parent_end_time ?? null,
      });
    } else {
      byId.set(e.id, e);
    }
  }
  return Array.from(byId.values());
}

export const NO_TIME_SOURCES = new Set([
  "esplanade",
  "natgallery",
  "sportshub",
  "visitsg",
  // Heritage museum exhibitions are permanent/ongoing displays with no start
  // time — treat as all-day so the UI doesn't render a misleading "12:00 am".
  // (heritage-fest is NOT here: it carries real dated/timed sessions.)
  "heritage-museum",
  // OnePA was here pre-2026-06-05. The carousel API actually reports concrete
  // start hours (yoga at 09:00, basketball at 18:00, courses at 08:00) and
  // 94% of upcoming rows have span < 2 days. The remaining ~6% multi-day rows
  // are course/league enrolment windows (e.g. "TE Football Academy 4 Apr to
  // 6 Jun"), not all-day attractions — they belong in time-of-day buckets so
  // the start hour stays visible. Removing OnePA also stops surfacing rows
  // whose detail page has already 404'd on the OnePA SPA but is still pinned
  // in the list endpoint.
  // Mandai's CMS rarely publishes timeLabels — most events store SGT-midnight
  // start_time as a placeholder (campaigns "open during park hours"). Treating
  // mandai as a no-time source suppresses the misleading "12:00 am" badge on
  // event cards and lets multi-day Mandai exhibitions appear on /exhibitions.
  "mandai",
  // Sentosa's structured time fields are an unreliable feature-window, not the
  // real session time. The APIM endpoint went 500/null (2026-06-17), so the
  // scraper falls back to the page __JSS_STATE__, whose startDate/endDate never
  // match the detail prose: K-POP's JSS 10:00Z (=18:00 SGT) vs prose 8:30pm;
  // Coastes' 02:00Z (=10:00 SGT) vs flyer 10:30am; Street Entertainment is a
  // multi-month 1 Apr→27 Jun operating window. Like STB's feature-window trap —
  // surface Sentosa as an all-day card rather than a misleading time-of-day.
  "sentosa",
]);

/**
 * Every source `isAllDayEvent` can accept. Its first line returns false for
 * any other, so a read that keeps only all-day rows can pass this as
 * getEvents' `source` and lose nothing (/exhibitions, #79).
 */
export const ALL_DAY_SOURCES: readonly string[] = [...NO_TIME_SOURCES, "sistic", "gbtb"];

const MULTI_DAY_THRESHOLD_MS = 2 * 86_400_000; // ≥ 2 days

// Exhibitions / placeholder hours from NO_TIME_SOURCES are always early
// morning (NatGallery 08:00, Esplanade 09:00, GBTB 09:00). Real ticketed
// shows (SISTIC concerts at 20:00, SportsHub games at 19:00) start at 10:00
// or later — so a start hour ≥ this threshold is a signal that the event
// has a concrete time-of-day and does NOT belong in the exhibition bucket.
const PLACEHOLDER_HOUR_THRESHOLD = 10;

/**
 * An event is "all-day / no specific time" — i.e. belongs in the Exhibitions
 * section, not in a time-of-day bucket like "Early Birds":
 *   - SGT midnight start from a NO_TIME_SOURCES (or sistic) source
 *     — the long-standing placeholder shape;
 *   - NO_TIME_SOURCES (or sistic) event with no end_time AND a placeholder
 *     start hour (< 10am SGT). Covers shapes the scraper has nulled out
 *     (e.g. NatGallery's start===end at 08:00 SGT). SISTIC/SportsHub real
 *     shows (8pm concerts, 7pm games) keep their time-of-day bucket;
 *   - NO_TIME_SOURCES (or sistic) event spanning ≥ 2 days — multi-day
 *     exhibitions whose CMS stamps a placeholder hour like 08:00 because the
 *     real meaning is "open during museum hours".
 *
 * The last two never take a recurring event: its occurrence rows carry the
 * clock of each session, and a 9:30 am children's show is one (#537). A session
 * without a clock borrows the row's, so an 08:00 stamp there reads as a time.
 */
export function isAllDayEvent(e: {
  start_time: string;
  end_time: string | null | undefined;
  source: string;
  is_recurring?: boolean | null;
  schedule_pattern?: { repeatFrequency?: string } | null;
  /** Series window on expanded recurring occurrence rows (see getEvents). */
  _parent_start_time?: string;
  _parent_end_time?: string | null;
}): boolean {
  if (!ALL_DAY_SOURCES.includes(e.source)) return false;
  // GBTB daily long-runners (Botero, David Hockney, Disney Garden of
  // Wonder, the flower-field shows): open EVERY day for weeks/months with
  // real opening hours — exhibitions, not time-bucket events. gbtb can't
  // join NO_TIME_SOURCES wholesale (it also lists genuinely timed concerts
  // and evening-only shows like Borealis), so the gate is: recurring, a
  // multi-day series window, and NO explicit weekly cadence — gbtb's own
  // occurrence generation treats "no Every-weekday wording" as open-daily,
  // so a P1W byDay pattern is precisely what separates fixed-day shows
  // (Borealis, Get Crafty workshops) from daily attractions. Recurring rows
  // arrive as per-day occurrences, so the window lives in _parent_*.
  if (
    e.source === "gbtb" &&
    e.is_recurring &&
    (e.schedule_pattern == null || e.schedule_pattern.repeatFrequency === "P1D")
  ) {
    const windowStart = e._parent_start_time ?? e.start_time;
    const windowEnd = e._parent_end_time ?? e.end_time;
    if (windowEnd) {
      const span = new Date(windowEnd).getTime() - new Date(windowStart).getTime();
      if (Number.isFinite(span) && span >= MULTI_DAY_THRESHOLD_MS) return true;
    }
  }

  const noTimeSource = NO_TIME_SOURCES.has(e.source) || e.source === "sistic";
  if (!noTimeSource) return false;
  if (isSGTMidnight(e.start_time)) {
    // sportshub listing cards carry a date but often no time, so the scraper
    // falls back to SGT midnight. When the scraper also stamped a same-day
    // end_time (e.g. G.E.M. start=end=2026-05-24T00:00 SGT), the row is an
    // enrichment failure for a single-day concert, not a real all-day
    // attraction — show it in a time bucket where the broken time is
    // visible. Multi-day sportshub (span >= 2d) or recurring rows still
    // pass through this branch.
    //
    // `end_time: null` counts as single-day too (changed 2026-09-04). It used
    // to fall through to "exhibition", which made `getEventTimeDisplay` return
    // null and hid the DATE along with the time — Jay Chou and Maroon 5 showed
    // no date at all next to cards reading "Wed, 25 Nov · 8:00 pm". Midnight
    // on a sportshub concert means "time unknown" (upstream publishes no
    // `icon-clock` for them), never "runs all day", and the date is both known
    // and useful. The shape became common only when the fabricated 23:59 end
    // times were cleared, which is what surfaced this.
    const spanMs = e.end_time
      ? new Date(e.end_time).getTime() - new Date(e.start_time).getTime()
      : 0;
    if (e.source === "sportshub" && !e.is_recurring && spanMs < MULTI_DAY_THRESHOLD_MS) {
      return false;
    }
    return true;
  }
  if (e.is_recurring) return false; // a session's clock is a real one
  if (!e.end_time) return getSingaporeHour(e.start_time) < PLACEHOLDER_HOUR_THRESHOLD;
  const span = new Date(e.end_time).getTime() - new Date(e.start_time).getTime();
  return Number.isFinite(span) && span >= MULTI_DAY_THRESHOLD_MS;
}

export function getSingaporeHour(dateStr: string): number {
  return parseInt(
    new Date(dateStr).toLocaleString("en-US", {
      hour: "numeric",
      hour12: false,
      timeZone: "Asia/Singapore",
    }),
    10,
  );
}

/** The day a card prints, in SGT: "Sat, 9 Jan". */
export function formatDay(iso: string, locale?: "en" | "zh"): string {
  return new Date(iso).toLocaleDateString(localeToBCP47(locale ?? "en"), {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "Asia/Singapore",
  });
}

/**
 * The time line a card prints for a row: "Thu, 3 Dec · 8:00 pm – 10:00 pm".
 * Null when the row runs all day and has no time to print.
 *
 * `now` is the render clock (`useNow()`), never `new Date()`: a prerendered page
 * hydrates hours after its HTML was built, and the "today → drop the date cue"
 * decision must match that HTML.
 */
export function formatTime(
  event: Pick<Event, "start_time" | "end_time" | "source" | "is_recurring">,
  { dateFilter, locale, now }: { dateFilter?: DateView; locale: "en" | "zh"; now: Date },
): string | null {
  const { start_time: startStr, end_time: endStr, source } = event;
  const startDate = new Date(startStr);

  // Suppress time display for events that are effectively all-day for their
  // source — covers SGT-midnight placeholders, null end_time, and multi-day
  // NO_TIME_SOURCES exhibitions whose start hour is a placeholder. Only these
  // four fields: with its schedule and series window, a daily gbtb attraction
  // counts as all-day too, and a card would lose its opening hours.
  if (
    isAllDayEvent({
      start_time: startStr,
      end_time: endStr,
      source,
      is_recurring: event.is_recurring,
    })
  ) {
    return null;
  }
  if (isSGTMidnight(startStr) && source === "sistic") return null;

  // 24h for Chinese locale, 12h for English. The locale tag also feeds
  // toLocaleTimeString / toLocaleDateString so weekday + month names and
  // digit grouping render in the active locale's conventions.
  const useChinese = locale === "zh";
  const timeLocale = localeToBCP47(locale);

  const timeFmt = (s: string) =>
    new Date(s).toLocaleTimeString(timeLocale, {
      hour: "numeric",
      minute: "2-digit",
      hour12: !useChinese,
      timeZone: "Asia/Singapore",
    });

  const dateFmt = (s: string) => formatDay(s, locale);

  // Filters whose window spans multiple days always show the date cue —
  // including custom from/to ranges (review F5: a long-running event under
  // the range's first-day section otherwise rendered a bare "8:00 pm").
  const isMultiDayFilter =
    dateFilter === "weekend" ||
    dateFilter === "week" ||
    dateFilter === "next-week" ||
    dateFilter === "range";

  const eventDay = startDate.toLocaleDateString("en-SG", { timeZone: "Asia/Singapore" });
  const todayDay = now.toLocaleDateString("en-SG", { timeZone: "Asia/Singapore" });

  const isLongRunning = startDate.getTime() < now.getTime() - 86400000;
  const showDate = isMultiDayFilter || (eventDay !== todayDay && !isLongRunning);
  const datePrefix = showDate ? `${dateFmt(startStr)} · ` : "";

  // A midnight start that reached this far is a PLACEHOLDER, not a show at
  // 12am: sportshub rows land here when upstream states a date and no clock
  // (no `icon-clock` on the detail page). Print the date alone — "12:00 am"
  // asserts a start time nobody published. Returning null instead would hide
  // the date too, which is the bug this replaced.
  if (isSGTMidnight(startStr)) {
    // ALWAYS the date, even when `showDate` is false (same-day events drop the
    // date cue because the time carries the information). Here there is no
    // time, so dropping the date too would return null and blank the line —
    // exactly the bug this replaced.
    return dateFmt(startStr);
  }

  const startTime = timeFmt(startStr);
  if (endStr && !isSGTMidnight(endStr)) {
    const endTime = timeFmt(endStr);
    if (endTime !== startTime) return `${datePrefix}${startTime} – ${endTime}`;
  }
  return `${datePrefix}${startTime}`;
}

// 12h window (down from 24h). With a 6-hourly scrape cadence the 24h window
// kept the "New" badge lit on every other card; halving it keeps "New" actually
// signalling something fresh. Audit item #116.
export function isNew(createdAt: string, nowMs: number = Date.now()): boolean {
  return nowMs - new Date(createdAt).getTime() < 12 * 3600 * 1000;
}

export function buildEventSchema(event: {
  title: string;
  description?: string | null;
  start_time: string;
  end_time: string | null;
  venue?: {
    name: string;
    address?: string | null;
    location?: unknown;
  } | null;
  image_url?: string | null;
  source_url: string | null;
  ticket_url?: string | null;
  source: string;
  category?: string[];
  is_free: boolean;
  is_sold_out?: boolean | null;
  /** True once a source actually REPORTED sold-out state (#60). */
  is_sold_out_known?: boolean | null;
  price_min?: number | null;
  price_max?: number | null;
  schedule_pattern?: SchedulePattern | null;
}) {
  const image = event.image_url && /^https?:\/\//i.test(event.image_url) ? event.image_url : null;
  const description = event.description?.slice(0, 300).trim() || null;
  const offerUrl = event.ticket_url ?? event.source_url ?? null;
  // Three states, not two. `availability` is OPTIONAL in schema.org, so
  // OMITTING it is the correct way to say "unknown" — whereas an unconditional
  // InStock is an active false claim to crawlers: 13 of 16 scrapers hardcode
  // `is_sold_out = false` without ever checking. Sources that DO read a real
  // upstream flag (eventbrite, luma, and now sistic) carry
  // `is_sold_out_known = true` and keep their answer.
  //
  // This mirrors the "empty → omit" treatment json-ld.tsx already gives
  // `dateModified`, and it matters beyond tidiness: the UI badge is honest
  // because it gates on `is_sold_out_known`, and leaving the markup
  // unconditional would reproduce the same lie one layer down.
  const availability = event.is_sold_out_known
    ? event.is_sold_out
      ? "https://schema.org/SoldOut"
      : "https://schema.org/InStock"
    : null;
  const priceRange =
    event.price_min != null && event.price_max != null && event.price_max > event.price_min
      ? `$${event.price_min}–$${event.price_max}`
      : null;

  let offers: Record<string, unknown> | undefined;
  if (event.is_free) {
    offers = {
      "@type": "Offer",
      price: 0,
      priceCurrency: "SGD",
      ...(availability ? { availability } : {}),
      ...(offerUrl ? { url: offerUrl } : {}),
    };
  } else if (event.price_min != null) {
    offers = {
      "@type": "Offer",
      price: event.price_min,
      priceCurrency: "SGD",
      ...(availability ? { availability } : {}),
      ...(offerUrl ? { url: offerUrl } : {}),
      ...(priceRange ? { priceSpecification: { "@type": "PriceSpecification", priceRange } } : {}),
    };
  } else if (offerUrl) {
    offers = { "@type": "Offer", ...(availability ? { availability } : {}), url: offerUrl };
  }

  const streetAddress = event.venue?.address?.trim() || null;
  const geo = extractGeoCoordinates(event.venue?.location);
  const performer = buildPerformer(event);

  // I4 — when a structured schedule_pattern is set, emit `eventSchedule`
  // and OMIT the `startDate` / `endDate` properties on the parent Event
  // per schema.org canonical recurring-event modeling (F1.2 / F3.1). The
  // Schedule object's `repeatFrequency` / `byDay` / `startTime` / `endTime`
  // / `scheduleTimezone` give crawlers exact cadence info; concrete dates
  // come from each occurrence row separately. When the pattern is null we
  // keep the long-standing startDate/endDate fields untouched so existing
  // SEO + dateModified + Google's rich-result expectations are unaffected.
  // The same when the pattern has days and no time: only the row has it.
  const sp = timesAreOnRows(event.schedule_pattern) ? null : (event.schedule_pattern ?? null);
  const eventSchedule = sp
    ? {
        "@type": "Schedule" as const,
        repeatFrequency: sp.repeatFrequency,
        ...(sp.byDay && sp.byDay.length > 0 ? { byDay: sp.byDay } : {}),
        ...(sp.startTime ? { startTime: sp.startTime } : {}),
        ...(sp.endTime ? { endTime: sp.endTime } : {}),
        ...(sp.scheduleTimezone
          ? { scheduleTimezone: sp.scheduleTimezone }
          : { scheduleTimezone: "Asia/Singapore" }),
      }
    : null;

  // Build the date / schedule portion conditionally — keep startDate /
  // endDate as plain optional fields on the union so existing tests can
  // still assert `.endDate` shape (TS treats union-only properties as
  // unsafe to access otherwise).
  const dateFields: {
    startDate?: string;
    endDate?: string;
    eventSchedule?: typeof eventSchedule;
  } = sp
    ? { eventSchedule }
    : {
        startDate: event.start_time,
        ...(event.end_time ? { endDate: event.end_time } : {}),
      };

  return {
    // MusicEvent is a schema.org SUBTYPE of Event, so this is strictly more
    // specific markup rather than a different contract — and it is what makes
    // a concert eligible for music-specific rich results.
    //
    // Keyed off `performer` rather than re-testing `category` so the two can
    // never drift: a PerformingGroup performer on a plain Event is exactly the
    // inconsistency a second switch would eventually produce.
    "@type": performer ? "MusicEvent" : "Event",
    name: event.title,
    ...(description ? { description } : {}),
    ...(image ? { image } : {}),
    ...dateFields,
    location: {
      "@type": "Place",
      name: event.venue?.name ?? "Singapore",
      address: {
        "@type": "PostalAddress",
        ...(streetAddress ? { streetAddress } : {}),
        addressLocality: "Singapore",
        addressCountry: "SG",
      },
      ...(geo ? { geo } : {}),
    },
    ...(event.source_url ? { url: event.source_url } : {}),
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    organizer: {
      "@type": "Organization",
      name: prettySourceName(event.source),
      ...(sourceUrl(event.source) ? { url: sourceUrl(event.source)! } : {}),
    },
    ...(performer ? { performer } : {}),
    ...(event.is_free ? { isAccessibleForFree: true } : {}),
    ...(offers ? { offers } : {}),
  };
}

// Best-effort extraction of GeoCoordinates from whatever shape supabase returns
// for a PostGIS point. We accept either a parsed GeoJSON Point or an object
// with explicit lat/lng fields. Anything else (WKB hex, empty) → null, so we
// silently omit `geo` rather than emit garbage.
function extractGeoCoordinates(
  loc: unknown,
): { "@type": "GeoCoordinates"; latitude: number; longitude: number } | null {
  if (!loc || typeof loc !== "object") return null;
  const obj = loc as Record<string, unknown>;
  // GeoJSON Point: { type: "Point", coordinates: [lng, lat] }
  if (obj.type === "Point" && Array.isArray(obj.coordinates) && obj.coordinates.length >= 2) {
    const [lng, lat] = obj.coordinates;
    if (typeof lat === "number" && typeof lng === "number") {
      return { "@type": "GeoCoordinates", latitude: lat, longitude: lng };
    }
  }
  // Plain { lat, lng } / { latitude, longitude } shape
  const lat =
    typeof obj.lat === "number" ? obj.lat : typeof obj.latitude === "number" ? obj.latitude : null;
  const lng =
    typeof obj.lng === "number"
      ? obj.lng
      : typeof obj.longitude === "number"
        ? obj.longitude
        : null;
  if (lat !== null && lng !== null) {
    return { "@type": "GeoCoordinates", latitude: lat, longitude: lng };
  }
  return null;
}

// Music events get a PerformingGroup performer falling back to the event title
// (the act name often IS the title for SISTIC/Eventbrite gigs). Non-music
// events return null — emitting a generic Person/Organization without a real
// name is worse than omitting the property.
function buildPerformer(event: {
  title: string;
  category?: string[];
}): { "@type": string; name: string } | null {
  if (!event.category?.includes("music")) return null;
  const name = event.title.trim();
  if (!name) return null;
  return { "@type": "PerformingGroup", name };
}

export function escapeJsonLd(json: string): string {
  return json.replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

import {
  DATE_LABELS,
  CATEGORY_LABELS,
  type DateParam,
  type CategoryParam,
} from "@/lib/ssg-constants";
import { absoluteUrl } from "@/lib/page-metadata";
import type { Locale } from "@/i18n/routing";

/**
 * Home → date (→ category) trail for an /events cell. English by default;
 * the /zh cells pass their locale and translated labels so the trail names
 * Chinese pages and links the /zh URLs (until 2026-12-02 every /zh cell
 * emitted the English trail).
 */
export function buildBreadcrumbSchema(
  date: string,
  category?: string,
  localized?: { locale: Locale; home: string; dateLabel: string; categoryLabel?: string },
) {
  const locale = localized?.locale ?? "en";
  const items: { name: string; url: string }[] = [
    { name: localized?.home ?? "Home", url: absoluteUrl("/", locale) },
    {
      name: localized?.dateLabel ?? DATE_LABELS[date as DateParam] ?? date,
      url: absoluteUrl(`/events/${date}`, locale),
    },
  ];

  if (category) {
    items.push({
      name: localized?.categoryLabel ?? CATEGORY_LABELS[category as CategoryParam] ?? category,
      url: absoluteUrl(`/events/${date}/${category}`, locale),
    });
  }

  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: item.url,
    })),
  };
}
