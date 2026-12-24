/**
 * Which events the site hides as duplicates, decided from the rows alone.
 * Nothing here reads the database or the clock, or writes a log line: `dedup.ts`
 * reads the rows, prints the decisions and writes the statuses.
 */
import { sgtDate } from "../dates/sgt-time.js";
import { areDuplicates, canonicalUrl, stripVenueSuffix, whyApart } from "./dedup-utils.js";

/** A stored event that is `active`, or that an earlier run hid as a `duplicate`. */
export interface DedupRow {
  id: string;
  title: string;
  source: string;
  start_time: string;
  status: string;
  source_url: string | null;
  /**
   * The last write to the row, set by the `events_updated_at` trigger. Every
   * upsert writes, so this advances whenever the source lists the row again.
   * dedup's own status writes advance it too: for a day after one, the row looks
   * listed again. Nullable because the column has a default, not a NOT NULL.
   */
  updated_at: string | null;
}

interface Decision {
  /** The id of the row to hide, or null when both rows stay. */
  hides: string | null;
  /** What was compared and why it was decided so: one line for the log. */
  line: string;
}

interface DedupPlan {
  /** Every decision, in the order of the passes. */
  decisions: Decision[];
  /** Every row that a decision hides, also those an earlier run has hidden. */
  duplicates: ReadonlySet<string>;
  /** The active rows that a decision hides. */
  toHide: string[];
  /** The hidden rows that no decision hides any more. */
  toShow: string[];
}

/**
 * Decides over all rows afresh, whatever an earlier run hid, in three passes:
 *
 * 1. rows of several sources that link to one page, on any day;
 * 2. rows of one source on one UTC day;
 * 3. rows of two sources with one title on one SGT day.
 *
 * The second and the third skip a row that they have hidden themselves. The
 * third also skips what the first two hid, so it comes last: else the session
 * that pass 2 hides behind its own series would hide another source's listing of
 * that session too, and the site would show neither.
 */
export function planDedup(rows: DedupRow[]): DedupPlan {
  const early = [...samePage(rows), ...sameSource(rows)];
  const decisions = [...early, ...sameTitle(rows, hiddenBy(early))];
  const duplicates = hiddenBy(decisions);
  const toHide = rows.filter((r) => r.status === "active" && duplicates.has(r.id));
  const toShow = rows.filter((r) => r.status === "duplicate" && !duplicates.has(r.id));
  return {
    decisions,
    duplicates,
    toHide: toHide.map((r) => r.id),
    toShow: toShow.map((r) => r.id),
  };
}

function hiddenBy(decisions: Decision[]): Set<string> {
  return new Set(decisions.flatMap(({ hides }) => hides ?? []));
}

// Source priority — higher index = higher priority (keep this one when duplicating).
//
// Rule: canonical organiser / venue source > visitsg syndicator.
// visitsg (STB) aggregates events surfaced from venues; whenever the same row
// is published by the venue's own canonical source, the canonical row wins
// because it has richer / more accurate metadata (real start_time, ticket-tier
// price ranges, structured occurrences). The 2026-06-20 audit captured two
// concrete natgallery vs visitsg matches via the same canonical URL where
// visitsg was still winning — this ordering closes that gap.
//
// activesg / onepa / nparks stay below visitsg because they tend to surface
// only when STB doesn't, so cross-overlap is rare and the visitsg row often
// carries a curated description we'd rather keep. Revisit if real-world data
// surfaces overlaps where the canonical source is clearly better.
const SOURCE_PRIORITY: string[] = [
  "activesg",
  "onepa",
  "nparks",
  "visitsg",
  "sentosa",
  "mandai",
  "natgallery",
  "esplanade",
  "heritage-museum",
  "heritage-fest",
  "gbtb",
  "sportshub",
  "nlb",
  "meetup",
  "eventbrite",
  "luma",
  "sistic",
];

function sourcePriority(source: string): number {
  return SOURCE_PRIORITY.indexOf(source);
}

/**
 * Pass 1. One canonical URL is the strongest signal, so the day does not limit
 * it: a syndicator often disagrees with the venue on when a long run opens. The
 * highest-priority source keeps all its rows: they can be the sessions of a
 * series with one page.
 */
function samePage(rows: DedupRow[]): Decision[] {
  const decisions: Decision[] = [];
  for (const [url, group] of groupBy(rows, (row) => canonicalUrl(row.source_url))) {
    const keeper = group.reduce((best, row) =>
      sourcePriority(row.source) > sourcePriority(best.source) ? row : best,
    );
    for (const row of group) {
      if (row.source === keeper.source) continue;
      decisions.push({
        hides: row.id,
        line: `Duplicate (same canonical url ${url}): "${keeper.title}" (${keeper.source}) ≈ "${row.title}" (${row.source}) — marking ${row.source}/${row.id}`,
      });
    }
  }
  return decisions;
}

/**
 * Pass 2. Two rows of one source are one event when only the venue at the end of
 * their titles differs ("Workshop @ Tampines", "Workshop @ Novena"), or when an
 * organiser published it twice: the same start and nearly the same title
 * ("Painting with Watercolour", "Painting w. Watercolour"). Another start makes
 * the latter two sessions of a series.
 *
 * The UTC day is the one these rows were always grouped by. The SGT day would
 * hide some that show today: a 5am and a 9am screening are two matches (#183).
 *
 * A row that is hidden here hides no other (#768). Else a title without a place,
 * hidden behind the event of one place, would hide the event of another; and
 * three rows written just under a day apart would hide one another, all three.
 */
function sameSource(rows: DedupRow[]): Decision[] {
  const hidden = new Set<string>();
  const decisions: Decision[] = [];
  for (const [date, a, b] of pairsByDay(rows, (iso) => iso.slice(0, 10))) {
    if (a.source !== b.source || hidden.has(a.id) || hidden.has(b.id)) continue;
    const series = stripVenueSuffix(a.title).toLowerCase();
    const venueVariant = series.length >= 15 && series === stripVenueSuffix(b.title).toLowerCase();
    const republished = a.start_time === b.start_time && areDuplicates(a.title, b.title);
    if (!venueVariant && !republished) continue;

    const { loser, kept } = loserOfOneSource(a, b);
    const winner = loser === a ? b : a;
    hidden.add(loser.id);
    decisions.push({
      hides: loser.id,
      line: `Same-source ${venueVariant ? "series" : "republish"} on ${date}: "${a.title}" ≈ "${b.title}" — keeping ${kept} (${winner.source}/${winner.id})`,
    });
  }
  return decisions;
}

/**
 * Rows written by one scrape differ by milliseconds, so only a gap this wide
 * says that the source stopped listing one row and went on listing the other.
 */
const STALE_GAP_MS = 24 * 60 * 60 * 1000;

/**
 * Which of one source's two rows to hide, and what the other one is.
 *
 * Keep the row the SOURCE still lists. `UNIQUE(source, source_id)` treats an
 * upstream slug as a permanent identity, so when a CMS regenerates its slugs
 * (onepa went "10710480" → "PA-Event-10710480") the upsert inserts a new row and
 * never touches the old one, which stays `active` with its image, date and price
 * frozen at the rename (#60). The start says nothing about which slug is alive:
 * of the 18 such pairs among 13,246 active rows on 2026-09-05, keeping the first
 * kept the abandoned row 18 times. `abandoned-rows.ts` reads the same signal.
 *
 * When the write times do not tell, keep the row the last run kept. The write
 * that hid the other one makes it look as fresh as the live one the next day, and
 * keeping the first there put an abandoned row back on the site every second or
 * third day.
 */
function loserOfOneSource(a: DedupRow, b: DedupRow): { loser: DedupRow; kept: string } {
  // NaN for a missing time, and no gap to NaN is wide enough.
  const [at, bt] = [Date.parse(a.updated_at ?? ""), Date.parse(b.updated_at ?? "")];
  if (Math.abs(at - bt) >= STALE_GAP_MS) return { loser: at < bt ? a : b, kept: "freshest" };
  if (a.status !== b.status) {
    return { loser: a.status === "duplicate" ? a : b, kept: "current" };
  }
  return { loser: b, kept: "first" };
}

/**
 * Pass 3. Two sources with one title on one day list one event, unless something
 * else says that the two only share a name (#728). The higher-priority source
 * stays. No two rows with one URL get here: pass 1 has hidden one of them.
 *
 * The day is the SGT day, not the UTC one: a day without a clock is stored as
 * SGT midnight, which is 16:00 UTC the day before, and it never met the evening
 * show of its own day (#183).
 */
function sameTitle(rows: DedupRow[], hiddenBefore: ReadonlySet<string>): Decision[] {
  const hidden = new Set(hiddenBefore);
  const decisions: Decision[] = [];
  for (const [date, a, b] of pairsByDay(rows, sgtDate)) {
    if (a.source === b.source || hidden.has(a.id) || hidden.has(b.id)) continue;
    if (!areDuplicates(a.title, b.title)) continue;

    const apart = whyApart(a, b);
    if (apart) {
      decisions.push({
        hides: null,
        line: `Kept both on ${date} (${apart}): "${a.title}" (${a.source}) and "${b.title}" (${b.source})`,
      });
      continue;
    }
    const loser = sourcePriority(a.source) >= sourcePriority(b.source) ? b : a;
    hidden.add(loser.id);
    decisions.push({
      hides: loser.id,
      line: `Duplicate on ${date} (title match): "${a.title}" (${a.source}) ≈ "${b.title}" (${b.source}) — marking ${loser.source}/${loser.id}`,
    });
  }
  return decisions;
}

/** Every two rows that start on one day, in the order of the rows. */
function* pairsByDay(
  rows: DedupRow[],
  dayOf: (iso: string) => string,
): Generator<[date: string, a: DedupRow, b: DedupRow]> {
  for (const [date, group] of groupBy(rows, (row) => dayOf(row.start_time))) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) yield [date, group[i], group[j]];
    }
  }
}

/** The rows by key, without those that have none. */
function groupBy(
  rows: DedupRow[],
  keyOf: (row: DedupRow) => string | null,
): Map<string, DedupRow[]> {
  const groups = new Map<string, DedupRow[]>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key === null) continue;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}
