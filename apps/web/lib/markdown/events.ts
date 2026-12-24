import { sgtDayOf, type Event } from "@sg-today/types";
import { formatEventCard } from "./format";
import { SITE_URL } from "@/lib/page-metadata";

const SGT = "Asia/Singapore";

const dayHeadingFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: SGT,
  weekday: "long",
  day: "numeric",
  month: "short",
});

/** Section of the events that already run, on a page grouped by day. Sorts after every day key. */
const ONGOING = "Ongoing";

interface RenderOptions {
  heading: string;
  lead?: string;
  /** In the order they are listed. */
  events: ReadonlyArray<Event & { occurrence_date?: string }>;
  /** Those of {@link events} that started before the window: their first day gets no heading. */
  running?: ReadonlySet<Event>;
  /**
   * The read behind {@link events} did not read everything, so the window holds
   * more than these. There is no total to print: getEvents' `dbMatchCount` is
   * the DB match before the ended-event filter and the r1/r2 merge (#104).
   */
  truncated?: boolean;
  /** Cap event cards in the markdown output. */
  limit?: number;
  /** Group events under day headings (## Friday 24 Apr). Default false. */
  groupByDay?: boolean;
  /** Path to the HTML version, e.g. "/events/today". */
  canonicalPath?: string;
}

function eventDateKey(event: Event & { occurrence_date?: string }): string {
  if (event.occurrence_date) return event.occurrence_date;
  return sgtDayOf(new Date(event.start_time));
}

function dayHeading(dateKey: string): string {
  // dateKey is YYYY-MM-DD in SGT — anchor it back to a real timestamp.
  return dayHeadingFormatter.format(new Date(`${dateKey}T12:00:00+08:00`));
}

function pluralEvents(n: number): string {
  return n === 1 ? "1 event" : `${n} events`;
}

export function renderEventsMarkdown(opts: RenderOptions): string {
  const { heading, lead, events, running, truncated, limit, groupByDay, canonicalPath } = opts;

  const lines: string[] = [`# ${heading}`, ""];
  if (lead) {
    lines.push(lead);
    lines.push("");
  }

  if (events.length === 0) {
    lines.push(
      truncated
        ? "_The events of this view are listed on the web page._"
        : "_No events match this view right now._",
    );
    if (canonicalPath) {
      lines.push("");
      lines.push(`View on the web: ${SITE_URL}${canonicalPath}`);
    }
    return lines.join("\n").trimEnd() + "\n";
  }

  const cap = limit ?? events.length;
  const shown = events.slice(0, cap);
  if (truncated) {
    lines.push(
      `_Showing the first ${pluralEvents(shown.length)}; more are listed on the web page._`,
    );
  } else if (cap < events.length) {
    lines.push(`_Showing ${shown.length} of ${events.length} events._`);
  } else {
    lines.push(`_${pluralEvents(shown.length)}._`);
  }
  lines.push("");

  if (groupByDay) {
    const buckets = new Map<string, Array<Event & { occurrence_date?: string }>>();
    for (const e of shown) {
      const key = running?.has(e) ? ONGOING : eventDateKey(e);
      const bucket = buckets.get(key) ?? [];
      bucket.push(e);
      buckets.set(key, bucket);
    }
    const sortedKeys = [...buckets.keys()].sort();
    for (const key of sortedKeys) {
      lines.push(`## ${key === ONGOING ? key : dayHeading(key)}`);
      lines.push("");
      for (const e of buckets.get(key)!) {
        lines.push(formatEventCard(e));
        lines.push("");
      }
    }
  } else {
    for (const e of shown) {
      lines.push(formatEventCard(e));
      lines.push("");
    }
  }

  if (canonicalPath) {
    lines.push(`---`);
    lines.push("");
    lines.push(`View on the web: ${SITE_URL}${canonicalPath}`);
  }

  return lines.join("\n").trimEnd() + "\n";
}
