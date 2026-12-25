/**
 * Which events the site hides as duplicates, decided from the rows alone.
 * Nothing here reads the database or the clock, or writes a log line: `dedup.ts`
 * reads the rows, prints the decisions and writes the statuses.
 */
import { sgtDate } from "../dates/sgt-time.js";
import { areDuplicates, canonicalUrl, stripVenueSuffix, whyApart } from "./dedup-utils.js";
import {
  conferenceOf,
  eveningOf,
  exhibitionsOf,
  groupOf,
  holdsOneKind,
  isElsewhere,
  isForSome,
  isItsPage,
  isOnEventbrite,
  isRestOfRun,
  isOtherLanguage,
  isSignUpFor,
  isTicketOfConference,
  type Showing,
  whyOneEvent,
  withoutMuseum,
} from "./one-event.js";

/** A stored event that is `active`, or that an earlier run hid as a `duplicate`. */
export interface DedupRow extends Showing {
  id: string;
  status: string;
  /** Sold out, or cancelled: `onepa.ts` stores a cancelled event so. */
  is_sold_out: boolean | null;
  source_url: string | null;
  /**
   * The last write to the row, set by the `events_updated_at` trigger. Every
   * upsert writes, so this advances whenever the source lists the row again.
   * dedup's own status writes advance it too: for a day after one, the row looks
   * listed again. Nullable because the column has a default, not a NOT NULL.
   */
  updated_at: string | null;
  /** When the source first listed the row. */
  created_at: string | null;
}

/** One run of one source, from `scraper_runs`. */
export interface SourceRun {
  source: string;
  started_at: string;
  finished_at: string | null;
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
 * Decides over all rows afresh, whatever an earlier run hid, in four passes. `runs`
 * are the sources' runs, the newest first: they say which rows a source still lists.
 *
 * 1. rows of several sources that link to one page, on any day;
 * 2. rows of one source on one UTC day;
 * 3. rows of one source on one SGT day that a rule of `one-event.ts` joins;
 * 4. rows of two sources with one title on one SGT day, or on two days of one run.
 *
 * Every pass but the first skips a row that it has hidden itself. The third also
 * skips what the second hid, and the last one what any other hid, so it comes last:
 * else the session that pass 2 hides behind its own series would hide another
 * source's listing of that session too, and the site would show neither.
 *
 * A ticket whose exhibitions have a card of their own is no row of any pass, because it is
 * never the card.
 */
export function planDedup(stored: DedupRow[], runs: SourceRun[]): DedupPlan {
  const tickets = ticketsBesideCards(stored);
  const isTicket = hiddenBy(tickets);
  const rows = stored
    .filter((row) => !isTicket.has(row.id))
    .map((row) => ({ ...row, title: withoutMuseum(row.title) }));
  const ownSource = sameSource(rows, runs);
  const early = [
    ...samePage(rows),
    ...ownSource,
    ...oneEventOfSource(rows, runs, hiddenBy(ownSource)),
  ];
  const decisions = [...tickets, ...early, ...sameTitle(rows, hiddenBy(early))];
  const duplicates = hiddenBy(decisions);
  const toHide = stored.filter((r) => r.status === "active" && duplicates.has(r.id));
  const toShow = stored.filter((r) => r.status === "duplicate" && !duplicates.has(r.id));
  return {
    decisions,
    duplicates,
    toHide: toHide.map((r) => r.id),
    toShow: toShow.map((r) => r.id),
  };
}

/**
 * The rows whose price decides: the tickets of a conference that has several (#866), and the
 * pages of SISTIC that can be for one evening (#896). The caller reads the prices of these
 * only, a dozen rows of 27,000.
 */
export function pricesToRead(rows: DedupRow[]): DedupRow[] {
  return [conferenceOf, eveningOf]
    .flatMap((keyOf) => [...groupBy(rows, keyOf).values()])
    .filter((several) => several.length > 1)
    .flat();
}

/**
 * The meetups that Eventbrite can sell too (#896), a row of 3,600 on 2026-12-25. Their text decides,
 * and the caller reads it. Only of a group that holds one kind of meetup: nothing tells which of two
 * a page is for.
 */
export function meetupsToRead(rows: DedupRow[]): DedupRow[] {
  const pagesAt = groupBy(rows, (row) => (row.source === "eventbrite" ? row.start_time : null));
  const meetupsOf = groupBy(rows, (row) => (row.source === "meetup" ? groupOf(row) : null));
  return rows.filter(
    (row) =>
      pagesAt.get(row.start_time)?.some((page) => isOnEventbrite(row, page)) &&
      holdsOneKind(meetupsOf.get(groupOf(row) ?? "") ?? []),
  );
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
 * The tickets of ArtScience Museum whose every exhibition has a card (#849): the card of VisitSG,
 * which has its first and its last day, or for a ticket for several the page of each.
 *
 * A card that was over when SISTIC last listed the ticket does not count. The names must be the
 * same: a pair that differs shows twice, and none is hidden for another one.
 */
function ticketsBesideCards(rows: DedupRow[]): Decision[] {
  const cards = rows.flatMap((row) => {
    const names = exhibitionsOf(row);
    return names.length === 1 ? { row, name: names[0] } : [];
  });
  return rows.flatMap((ticket) => {
    const names = ticket.source === "sistic" ? exhibitionsOf(ticket) : [];
    const listed = sgtDate(ticket.updated_at ?? ticket.start_time);
    const cardOf = (name: string) =>
      cards.find(
        ({ row, name: its }) =>
          its === name &&
          (row.source === "visitsg" || names.length > 1) &&
          sgtDate(row.end_time ?? row.start_time) >= listed,
      );
    const own = names.flatMap((name) => cardOf(name) ?? []);
    if (own.length === 0 || own.length < names.length) return [];
    const ids = own.map(({ row }) => `${row.source}/${row.id}`).join(", ");
    return {
      hides: ticket.id,
      line: `Ticket for exhibitions that have a card (${ids}): "${ticket.title}" — marking ${ticket.source}/${ticket.id}`,
    };
  });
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
 * Pass 2. Two rows of one source are one event when their titles differ only behind
 * "@" or "at" ("Workshop @ Novena", "Workshop @ Novena Square"), or when an
 * organiser published it twice: the same start and nearly the same title
 * ("Painting with Watercolour", "Painting w. Watercolour"), in no other language
 * (#837). Another start makes the latter two sessions of a series. So it does two
 * rows with one full title, when the source lists both (#789). What two places or two
 * communities hold is never one event here (#852): "Workshop @ Tampines" shows too.
 *
 * The UTC day is the one these rows were always grouped by. The SGT day would
 * hide some that show today: a 5am and a 9am screening are two matches (#183).
 *
 * A row that is hidden here hides no other (#768). Else a title without a place,
 * hidden behind the event of one place, would hide the event of another; and
 * three rows written just under a day apart would hide one another, all three.
 */
function sameSource(rows: DedupRow[], runs: SourceRun[]): Decision[] {
  const runsOf = groupBy(runs, (run) => run.source);
  const hidden = new Set<string>();
  const decisions: Decision[] = [];
  for (const [date, a, b] of pairsByDay(rows, (iso) => iso.slice(0, 10))) {
    if (a.source !== b.source || hidden.has(a.id) || hidden.has(b.id)) continue;
    const series = stripVenueSuffix(a.title).toLowerCase();
    const venueVariant = series.length >= 15 && series === stripVenueSuffix(b.title).toLowerCase();
    const republished =
      a.start_time === b.start_time &&
      areDuplicates(a.title, b.title) &&
      !isOtherLanguage(a.title, b.title);
    if ((!venueVariant && !republished) || isElsewhere(a, b)) continue;
    const own = runsOf.get(a.source) ?? [];
    if (a.title === b.title && a.start_time !== b.start_time && areBothListed(a, b, own)) {
      decisions.push({
        hides: null,
        line: `Kept both on ${date} (two sessions): "${a.title}" (${a.source}/${a.id} and ${b.source}/${b.id})`,
      });
      continue;
    }

    const { loser, kept } = loserOfOneSource(a, b, own);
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
 * Pass 3. Two rows of one source whose titles differ too much for pass 2, or whose
 * starts do, and that a rule of `one-event.ts` still joins (#742).
 *
 * A row hides behind one that shows, or behind the event that it is a sign-up for.
 * The rows come in the order of preference, so what shows is never hidden later, and
 * a second run finds the same: a row that is hidden now comes no earlier then.
 */
function oneEventOfSource(
  rows: DedupRow[],
  runs: SourceRun[],
  hiddenBefore: ReadonlySet<string>,
): Decision[] {
  const runsOf = groupBy(runs, (run) => run.source);
  const decisions: Decision[] = [];
  for (const [day, group] of groupBy(rows, (r) => `${sgtDate(r.start_time)} in ${r.source}`)) {
    const shown: DedupRow[] = [];
    const ranked = cheapestTicketFirst(preferredFirst(group, runsOf.get(group[0].source) ?? []));
    for (const { row, unfit } of ranked) {
      if (hiddenBefore.has(row.id)) continue;
      const event = ranked.find(
        (other) => isSignUpFor(row, other.row) && standsFor(other.unfit, unfit),
      )?.row;
      const keeper = event ?? shown.find((other) => whyOneEvent(row, other));
      if (!keeper) {
        shown.push(row);
        continue;
      }
      const why = event ? "a sign-up beside the event" : whyOneEvent(row, keeper);
      decisions.push({
        hides: row.id,
        line: `Same-source match on ${day} (${why}): "${keeper.title}" ≈ "${row.title}" — keeping ${keeper.source}/${keeper.id}`,
      });
    }
  }
  return decisions;
}

interface Ranked {
  row: DedupRow;
  /**
   * How little the row is worth as the only card of several: 2 when it was cancelled or is
   * sold out, or when the source has dropped it while it lists another one of them, 1 when
   * only the residents of an estate or the members of a club may come.
   */
  unfit: number;
  /** When the source last listed it, or -Infinity when nothing tells. */
  listed: number;
}

function rank(rows: DedupRow[], runs: SourceRun[]): Ranked[] {
  const listings = rows.map((row) => lastListed(row, runs) || -Infinity);
  const newest = Math.max(...listings);
  return rows.map((row, i) => {
    const isGone = row.is_sold_out || newest - listings[i] >= DROPPED_AFTER_MS;
    return { row, unfit: isGone ? 2 : Number(isForSome(row)), listed: listings[i] };
  });
}

/** An event stands for its sign-up, but a page that is gone never hides one that is open. */
const standsFor = (event: number, signUp: number) => event < 2 || signUp === 2;

/**
 * What a reader can go to comes first, then what the source listed last, then what the
 * site shows, then the first.
 */
function preferredFirst(rows: DedupRow[], runs: SourceRun[]): Ranked[] {
  const isActive = ({ row }: Ranked) => Number(row.status === "active");
  return rank(rows, runs).sort(
    (a, b) => a.unfit - b.unfit || b.listed - a.listed || isActive(b) - isActive(a),
  );
}

/**
 * The same order, with the tickets of each conference from the cheapest to the dearest in the
 * places they had: the visitor's ticket costs less than the vendor's (#866). One that is unfit
 * stays last, and one without a price stays where it was.
 */
function cheapestTicketFirst(ranked: Ranked[]): Ranked[] {
  const order = [...ranked];
  const conferences = groupBy(ranked, ({ row }) => {
    const conference = row.lowest ? conferenceOf(row) : null;
    return conference && `${conference}\n${row.lowest!.currency}`;
  });
  for (const tickets of conferences.values()) {
    const places = tickets.map((ticket) => ranked.indexOf(ticket));
    const sorted = [...tickets].sort(
      (a, b) => a.unfit - b.unfit || a.row.lowest!.price - b.row.lowest!.price,
    );
    places.forEach((place, i) => (order[place] = sorted[i]));
  }
  return order;
}

/** The dearer one of two tickets of one conference, or null when their prices do not tell. */
function dearerTicket(a: DedupRow, b: DedupRow): DedupRow | null {
  if (!a.lowest || !b.lowest || a.lowest.currency !== b.lowest.currency) return null;
  if (a.lowest.price === b.lowest.price || !isTicketOfConference(a, b)) return null;
  return a.lowest.price > b.lowest.price ? a : b;
}

/**
 * Rows written by one scrape differ by milliseconds, so only a gap this wide
 * says that the source stopped listing one row and went on listing the other.
 */
const STALE_GAP_MS = 24 * 60 * 60 * 1000;

/**
 * When the source last listed the row, or NaN when the last write to it does not tell.
 *
 * A write during a run of the source is a listing. It counts as of the end of the run,
 * which stores its events in several requests. Any other write to a hidden row can be the
 * one that hid it. That comes minutes after one run, or before the next one, so the time
 * between two writes cannot tell it from a listing (#789).
 */
function lastListed(row: DedupRow, runs: SourceRun[]): number {
  const written = Date.parse(row.updated_at ?? "");
  for (const { started_at, finished_at } of runs) {
    const end = Date.parse(finished_at ?? "");
    if (written >= Date.parse(started_at) && written <= end) return end;
  }
  return row.status === "active" ? written : NaN;
}

/** A listing can leave an event out of one daily run and have it back in the next. */
const DROPPED_AFTER_MS = 36 * 60 * 60 * 1000;

/**
 * Whether the source has listed both rows in one run and has dropped neither since.
 * A row that replaces one of an old id (#60) is stored only after the old one was last
 * listed.
 */
function areBothListed(a: DedupRow, b: DedupRow, runs: SourceRun[]): boolean {
  const [at, bt] = [lastListed(a, runs), lastListed(b, runs)];
  return (
    at >= Date.parse(b.created_at ?? "") &&
    bt >= Date.parse(a.created_at ?? "") &&
    Math.abs(at - bt) < DROPPED_AFTER_MS
  );
}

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
 * A row that the last run listed wins. The gap decides only when that run listed both or
 * neither: the daily runs start some seconds more or less than a day apart, so on the
 * first day of a new slug it kept the old one every other time.
 *
 * When the times do not tell, leave the pair as the last dedup left it. Keeping the
 * first there put an abandoned row back on the site every second or third day.
 *
 * Before all that, an event wins over a sign-up beside it (#742): the two are no old
 * and new slug of one page. So does a row that everybody can go to over one that was
 * cancelled or is for the residents of an estate. But two rows with one title are one
 * event, and the old slug knows nothing of its cancellation or of its limits. Of two
 * tickets for one conference that are both listed, the cheaper one is the visitor's (#866).
 */
function loserOfOneSource(
  a: DedupRow,
  b: DedupRow,
  runs: SourceRun[],
): { loser: DedupRow; kept: string } {
  const [au, bu] = rank([a, b], runs).map(({ unfit }) => unfit);
  if (isSignUpFor(a, b) && standsFor(bu, au)) return { loser: a, kept: "event" };
  if (isSignUpFor(b, a) && standsFor(au, bu)) return { loser: b, kept: "event" };
  if (au !== bu && a.title !== b.title && areBothListed(a, b, runs)) {
    return { loser: au > bu ? a : b, kept: "open" };
  }
  const dearer = au === bu && dearerTicket(a, b);
  if (dearer && areBothListed(a, b, runs)) return { loser: dearer, kept: "cheapest" };
  const [at, bt] = [lastListed(a, runs), lastListed(b, runs)];
  const lastRun = Date.parse(runs[0]?.started_at);
  const [aListed, bListed] = [at >= lastRun, bt >= lastRun];
  if (aListed !== bListed) return { loser: aListed ? b : a, kept: "listed" };
  // No gap to NaN is wide enough.
  if (Math.abs(at - bt) >= STALE_GAP_MS) return { loser: at < bt ? a : b, kept: "freshest" };
  if (a.status !== b.status) {
    return { loser: a.status === "duplicate" ? a : b, kept: "current" };
  }
  return { loser: b, kept: "first" };
}

/**
 * Pass 4. Two sources with one title on one day list one event, unless something
 * else says that the two only share a name (#728). So do two whose titles differ more,
 * when a rule of `one-event.ts` joins them (#742). The higher-priority source
 * stays. No two rows with one URL get here: pass 1 has hidden one of them.
 *
 * The day is the SGT day, not the UTC one: a day without a clock is stored as
 * SGT midnight, which is 16:00 UTC the day before, and it never met the evening
 * show of its own day (#183). A show of the Esplanade is also compared with the tickets
 * that SISTIC has for its later days (#876).
 */
function sameTitle(rows: DedupRow[], hiddenBefore: ReadonlySet<string>): Decision[] {
  const hidden = new Set(hiddenBefore);
  const decisions: Decision[] = [];
  const sellable = new Set(meetupsToRead(rows).map(({ id }) => id));
  const isSoldToo = (a: DedupRow, b: DedupRow) =>
    (sellable.has(a.id) || sellable.has(b.id)) && isOnEventbrite(a, b) && isItsPage(a, b);
  for (const [date, a, b] of pairsToCompare(rows)) {
    if (a.source === b.source || hidden.has(a.id) || hidden.has(b.id)) continue;
    const why = areDuplicates(a.title, b.title)
      ? "title match"
      : (whyOneEvent(a, b) ?? (isSoldToo(a, b) && "a meetup that Eventbrite sells too"));
    if (!why) continue;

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
      line: `Duplicate on ${date} (${why}): "${a.title}" (${a.source}) ≈ "${b.title}" (${b.source}) — marking ${loser.source}/${loser.id}`,
    });
  }
  return decisions;
}

/** Every two rows that start on one day, in the order of the rows. */
function* pairsByDay(rows: DedupRow[], dayOf: (iso: string) => string): Generator<Pair> {
  for (const [date, group] of groupBy(rows, (row) => dayOf(row.start_time))) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) yield [date, group[i], group[j]];
    }
  }
}

type Pair = [date: string, a: DedupRow, b: DedupRow];

/** Every two rows that start on one day, and every show of the Esplanade with the tickets for the rest of its run. */
function* pairsToCompare(rows: DedupRow[]): Generator<Pair> {
  yield* pairsByDay(rows, sgtDate);
  const tickets = rows
    .filter((row) => row.source === "sistic")
    .map((row) => ({ row, starts: Date.parse(row.start_time) }));
  for (const show of rows) {
    if (show.source !== "esplanade" || !show.end_time) continue;
    const [first, last] = [Date.parse(show.start_time), Date.parse(show.end_time)];
    for (const { row, starts } of tickets) {
      const isInRun = starts > first && starts <= last;
      if (isInRun && isRestOfRun(show, row)) yield [sgtDate(row.start_time), show, row];
    }
  }
}

/** The rows by key, without those that have none. */
function groupBy<Row>(rows: Row[], keyOf: (row: Row) => string | null): Map<string, Row[]> {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key === null) continue;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}
