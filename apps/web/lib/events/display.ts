import {
  isEventOver,
  isSGTMidnight,
  type DateView,
  type Event,
  type EventTimes,
} from "@sg-today/types";
import { localeToBCP47 } from "@/lib/format-date";
import { isAllDayEvent } from "./classify";

/**
 * Whether an event has an image the card can actually render. Must stay in sync
 * with `<EventCard>`'s own `startsWith("http")` test — ranking an image the card
 * then refuses to draw promotes a blank card to the top.
 */
export function hasUsableImage(e: Pick<Event, "image_url">): boolean {
  return !!e.image_url && e.image_url.trim().startsWith("http");
}

type RankableEvent = Pick<Event, "image_url" | "is_sold_out"> & EventTimes;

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
