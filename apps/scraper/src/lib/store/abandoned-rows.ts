/**
 * Report rows the upstream listing has stopped mentioning (#60 follow-up).
 *
 * WHY THIS IS A FOURTH FAILURE CATEGORY. We already report three: a fetch that
 * was refused (`fetch-failure-stats.ts`), a source that returned nothing for N
 * days (`zero-streaks.ts`), and a parser whose expected markup vanished
 * (`structure-warnings.ts`). This is none of them — the fetch succeeded, the
 * parse succeeded, the source yields a healthy number of events, and yet
 * specific rows have silently stopped tracking reality.
 *
 * The mechanism, found 2026-09-03 while building #60 and by no alert at all:
 * `UNIQUE(source, source_id)` treats the upstream slug as a permanent identity,
 * but a CMS can change how it generates slugs. thekallang.com.sg did on
 * 2026-08-24 — `bts-world-tour-arirang-singapore` became
 * `bts-world-tour--arirang--in-singapore`, because the new pipeline replaces
 * each punctuation character individually instead of collapsing runs
 * (`'Arirang'` contributes two hyphens; `Guns N'` contributes one). The upsert
 * then creates a NEW row and the old one is never touched again — while
 * keeping `status: "active"` and a future `start_time`, so it stays on the
 * site. Nine such rows were live, BTS among them: 71 days untouched, with a
 * start date one day off the live listing's.
 *
 * DETECTION ONLY, deliberately. Auto-retiring these rows needs a hysteresis
 * rule (absent for N consecutive runs) plus a hard guard against acting on an
 * empty or partial listing — one upstream 403 would otherwise retire the whole
 * source, which is the same mistake as hiding a real outage in
 * `KNOWN_EMPTY_SOURCES`. Designing that needs measured data on how much the
 * listing actually fluctuates, and this reporting is what produces it.
 */
import { fetchAllPages, inChunks } from "@sg-today/supabase-client";
import { ID_CHUNK, notOverFilter } from "./ended-rows.js";
import { supabase } from "./supabase.js";
import { sgtDate } from "../dates/sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";

/** Rows named in the digest excerpt. The count is always the true total. */
const SAMPLE_LIMIT = 4;

const DAY_MS = 86_400_000;

export type AbandonedRow = {
  source_id: string;
  title: string;
  start_time: string;
  updated_at: string;
};

/** The selector the abandoned-row warning is filed under. */
export const ABANDONED_ROWS_SELECTOR = "abandonedRows";

/**
 * How much of the listing this run read as ids that match the stored rows, in
 * a unit the caller names: pages, cards, or one blob. `total` is upstream's own
 * count (`totalPages`, `total_records`, the pager's last page), or null when
 * upstream gave none.
 */
export type ListingCoverage = { read: number; total: number | null; unit: string };

/**
 * Compare the ids this run actually saw against the source's active rows that
 * are not over, and report the difference.
 *
 * `seenIds` must be every id the listing named THIS run, counted before any
 * per-card filter: a card dropped for an unreadable date is still listed, and
 * reporting it would name a slug change that did not happen. The caller must
 * pass it only after a successful parse. An empty set is treated as "we learned
 * nothing" and reports nothing — see the guard below.
 *
 * `coverage`: unless it proves the run read all of the listing, every row the
 * run could not see would read as abandoned. Such a run skips the check and
 * says so in the digest (`skippedCheck`), which also keeps the last report's
 * streak going. A paged listing counts pages, and an empty page before
 * upstream's count is a gap, not the end (PR #194 review). A one-response
 * listing passes it too when part of that response can yield no stored id:
 * visitsg counts the cards whose JSON parsed, sportshub reads 0 of 1 blob when only
 * the cards of a page name its shows, whose ids need not be those of the stored rows.
 * Omitted only when every listed id is always read.
 *
 * `unwritten`: the ids in `seenIds` whose listing entry yielded no event this
 * run (a sportshub card with no dates yet, #294; a visitsg card with no
 * readable start date, #264; a mandai card or natgallery page dropped, mostly
 * for its date, #419). A stored active row among them is not abandoned, but
 * nothing updated it, so the site keeps its old date. Until its event is over
 * (PR #424 review) it gets a Watch line of its own, with its stored start
 * whether past or future (PR #391 review), which does not escalate the subject
 * (PR #327 review).
 *
 * `repeated`: the ids in `seenIds` whose event this run wrote under another id
 * (natgallery: a festival programme that also has a page of its own). A stored
 * active row among them gets a Watch line too, in words of its own, because its
 * date was read (PR #640 review).
 *
 * `leftOut`: the ids in `seenIds` of the events that are not for the site (sistic: a show
 * abroad, #872). A stored active row among them gets a Watch line until somebody takes it off
 * the site.
 *
 * Best-effort: this is telemetry, so a read failure must never fail a scrape
 * that has already fetched and upserted its events.
 */
export async function reportAbandonedRows(
  source: string,
  seenIds: Set<string>,
  coverage?: ListingCoverage,
  unwritten: Set<string> = new Set(),
  repeated: Set<string> = new Set(),
  leftOut: Set<string> = new Set(),
): Promise<void> {
  if (coverage && (coverage.total === null || coverage.read < coverage.total)) {
    recordStructureWarning({
      source,
      selector: `${ABANDONED_ROWS_SELECTOR} check`,
      detail:
        `abandoned-row check skipped (read ${coverage.read} of ` +
        `${coverage.total ?? "an unknown number of"} ${coverage.unit})`,
      skippedCheck: ABANDONED_ROWS_SELECTOR,
    });
    return;
  }
  // The empty-listing guard lives in `findAbandonedRows` so both callers share
  // it. An empty listing is a fetch or parse failure — already covered by
  // fetch-failure-stats and the per-source zero-event alerts — not a mass
  // cancellation.
  try {
    // Only written ids feed the empty-listing guard: a listing of undated
    // cards alone reports no stale row.
    const written = new Set([...seenIds].filter((id) => !unwritten.has(id)));
    const stale = (await findAbandonedRows(source, written)).filter(
      (r) => !unwritten.has(r.source_id),
    );
    const held = await findStoredRows(source, unwritten);
    const twice = await findStoredRows(source, repeated);
    const shown = await findStoredRows(source, leftOut);

    const watch = (rows: AbandonedRow[], what: string) => {
      if (rows.length === 0) return;
      recordStructureWarning({
        source,
        selector: ABANDONED_ROWS_SELECTOR,
        detail: `${rows.length} active rows ${what}`,
        sample: rows
          .slice(0, SAMPLE_LIMIT)
          .map((r) => `${r.source_id} (stored ${sgtDate(r.start_time)})`)
          .join("; "),
        kind: "unwritten",
      });
    };
    watch(
      held,
      "are still listed, but this run read no start date for them, so it did not update " +
        "them and the site keeps their stored start",
    );
    watch(
      twice,
      "repeat an event that this run wrote under another id, so nothing updates them and " +
        "the site lists the event twice",
    );
    watch(
      shown,
      "are of events that this run leaves out by choice, so nothing updates them and the site " +
        "still lists them",
    );
    if (stale.length === 0) return;

    const now = Date.now();
    const excerpt = stale
      .slice(0, SAMPLE_LIMIT)
      .map((r) => {
        const days = Math.floor((now - new Date(r.updated_at).getTime()) / DAY_MS);
        return `${r.source_id} (${r.title.slice(0, 40)}, ${days}d stale)`;
      })
      .join("; ");

    recordStructureWarning({
      source,
      selector: ABANDONED_ROWS_SELECTOR,
      detail:
        `${stale.length} active rows that are not over are no longer in the upstream listing — ` +
        `they will never be updated again. Likely an upstream id/slug change.`,
      sample: excerpt.slice(0, 380),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.warn(`[abandoned-rows] check failed for ${source}: ${reason}`);
    // A check that did not run says so, like the partial-listing skip above,
    // so the last run's warnings carry over instead of reading as cleared (#342).
    // Unlike that skip, nothing else reports the cause, so the failed read is a
    // database failure of its own, which escalates. Both details are fixed: the
    // reason can be a gateway's whole HTML page, and it changes from day to day.
    recordStructureWarning({
      source,
      selector: `${ABANDONED_ROWS_SELECTOR} check`,
      detail: "abandoned-row check skipped (events read failed)",
      sample: reason,
      skippedCheck: ABANDONED_ROWS_SELECTOR,
    });
    recordStructureWarning({
      source,
      selector: `${ABANDONED_ROWS_SELECTOR} events read`,
      detail: "stored-row read for the abandoned-row check failed",
      sample: reason,
      kind: "database",
    });
  }
}

/**
 * supabase-js resolves `error` as a plain object, which a log prints as
 * "[object Object]", and an error with no body has message "" (#342).
 */
function readFailure(error: { message: string; code?: string }, status: number): Error {
  return new Error(
    `events read failed: ${error.message || "no message"}` +
      `${error.code ? `, code ${error.code}` : ""}${status ? `, HTTP ${status}` : ""}`,
  );
}

/**
 * The active rows stored under `ids` whose event is not over, whatever their
 * start. A row #264 stored at scrape time starts in the past, and with a future
 * end the site shows it as ongoing, so a start filter would hide exactly the
 * rows that need naming. A row that is over is left out: natgallery's sitemap
 * keeps the pages of ended events, and each would be named on every run.
 *
 * A recurring row is always kept. The site lists it by its occurrences, so its
 * own window cannot say it is over: a mandai "Daily" row has no end_time and
 * starts at its first session.
 */
async function findStoredRows(source: string, ids: Set<string>): Promise<AbandonedRow[]> {
  const notOver = `${notOverFilter(new Date())},is_recurring.is.true`;
  const chunks = await inChunks([...ids], ID_CHUNK, async (chunk) => {
    const { data, error, status } = await supabase
      .from("events")
      .select("source_id, title, start_time, updated_at")
      .eq("source", source)
      .eq("status", "active")
      .in("source_id", chunk)
      .or(notOver)
      .range(0, ID_CHUNK - 1);
    if (error) throw readFailure(error, status);
    return (data ?? []) as AbandonedRow[];
  });
  return chunks.flat().filter((r) => ids.has(r.source_id));
}

/**
 * The single definition of "abandoned", shared by the digest report and the
 * cleanup script.
 *
 * Two implementations of this predicate would drift, and the drift is silent:
 * the digest says 9 rows while the cleanup touches 8, and there is no way to
 * tell which number is right. So both callers go through here.
 *
 * `seenIds` must be every id the listing produced THIS run, passed only after a
 * successful parse.
 */
export async function findAbandonedRows(
  source: string,
  seenIds: Set<string>,
): Promise<AbandonedRow[]> {
  // 🚨 An empty listing makes EVERY row look abandoned. For the digest that
  // would be an alert crying wolf; for the cleanup it would cancel the entire
  // source on a single upstream 403. Guarded here so neither caller can forget.
  if (seenIds.size === 0) return [];

  // Only rows whose event is not over: not started, started and still running
  // (#450), or with a session from today on (#731). A past event legitimately
  // drops out of an upcoming-events listing, and reporting those would bury the
  // real signal under every show that ever ran. The sessions are asked for, not
  // `is_recurring`: over 200 sistic rows are recurring and over, and the site
  // lists the sessions of a row whose flag is false too. A started row with no
  // end_time and no session ahead is left out: nothing says whether it is over.
  const nowIso = new Date().toISOString();

  const { rows } = await fetchAllPages(async (offset, pageSize) => {
    const { data, count, error, status } = await supabase
      .from("events")
      .select("source_id, title, start_time, updated_at, event_occurrences(date)", {
        count: "exact",
      })
      .eq("source", source)
      .eq("status", "active")
      .gte("event_occurrences.date", sgtDate(nowIso))
      .or(`start_time.gt.${nowIso},end_time.gte.${nowIso},event_occurrences.not.is.null`)
      // A stable order, or a row can come back on two pages (#444).
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) throw readFailure(error, status);
    return { rows: (data ?? []) as AbandonedRow[], total: count };
  });
  return rows.filter((row) => !seenIds.has(row.source_id));
}

/**
 * Retire the rows `findAbandonedRows` identifies (the reusable cleanup).
 *
 * 🚨 Retires ONLY rows that pair to a live counterpart. That is the safety
 * property which makes this runnable without hand-checking every row: a paired
 * row is provably the slug-change case, where the show is still upstream under
 * a new id and the old row is pure duplication. An UNPAIRED row is a different
 * situation — the show may genuinely have been taken down, and its row is then
 * the only record we hold — so it is returned for a human to decide and never
 * written. Without a `live` listing nothing can be proven, so nothing is
 * written at all.
 *
 * SOFT-CANCEL, not DELETE. `status = "cancelled"` keeps the row reviewable in
 * `/admin`, keeps it reversible with one UPDATE, and leaves `event_occurrences`
 * intact — a DELETE would cascade those away. It also matches what
 * `pruneCancelledEventbriteEvents` already does for a URL that 404s, so the
 * admin surface treats both the same way.
 *
 * DRY-RUN BY DEFAULT, mirroring `scripts/backfill-category.ts`: a repair whose
 * scope is computed from a live HTTP response cannot be reviewed as a diff
 * beforehand, so the operator gets to see the list first.
 *
 * Why this is a script rather than maintenance SQL: the predicate needs to know
 * what the UPSTREAM listing currently contains, which no SQL statement can
 * determine. A `supabase/maintenance/*.sql` file could only hardcode today's
 * ids, making it single-use — the opposite of what this problem needs, since an
 * upstream slug change can happen again at any time.
 */
export async function retireAbandonedRows(
  source: string,
  seenIds: Set<string>,
  opts: { apply: boolean; limit?: number; live?: LiveListing[] },
): Promise<{
  matched: number;
  retired: number;
  pairs: AbandonedPair[];
  unpaired: AbandonedRow[];
}> {
  const rows = await findAbandonedRows(source, seenIds);
  if (rows.length === 0) return { matched: 0, retired: 0, pairs: [], unpaired: [] };

  const pairs = pairAbandonedRows(rows, opts.live ?? []);
  const paired = pairs.filter((p) => p.liveId != null);
  const unpaired = pairs.filter((p) => p.liveId == null);

  // No live listing, or nothing provable: report only.
  if (!opts.apply || opts.live == null || paired.length === 0) {
    return { matched: rows.length, retired: 0, pairs, unpaired };
  }

  const target = opts.limit != null ? paired.slice(0, opts.limit) : paired;
  const { error } = await supabase
    .from("events")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("source", source)
    .in(
      "source_id",
      target.map((r) => r.source_id),
    );
  if (error) throw error;

  return { matched: rows.length, retired: target.length, pairs, unpaired };
}

/** Minimal shape of a live listing entry — whatever the source's parser produced. */
export type LiveListing = { source_id: string; title: string; start_time: string };

/**
 * What a listing reader for `scripts/retire-abandoned-rows.ts` saw upstream.
 *
 * `seenIds` is every id the listing names: a row it holds is not abandoned.
 * `live` is only the events the scrape writes, the sole entries a stale row
 * may pair to. A card listed with no dates yet is in the first and not the
 * second: paired to it, a stale row would be cancelled with nothing written
 * in its place, and the show would vanish from the site (PR #327 review).
 */
export type UpstreamListing = { seenIds: Set<string>; live: LiveListing[] };

export type AbandonedPair = AbandonedRow & {
  /** The live id this show now uses, or null when nothing upstream matches it. */
  liveId: string | null;
};

/** Entities first (stored titles carry `&#039;`, `&lt;`), then accents and punctuation. */
function normaliseTitle(t: string): string {
  return t
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Words distinctive enough to identify a show. Short words are dropped because
 * "the"/"in"/"2026" appear in most titles, and matching on those pairs the
 * wrong show — which would retire a row that is still live.
 */
const MIN_TOKEN_LEN = 4;
const MIN_TOKENS = 2;
const MAX_APART_MS = 2 * DAY_MS;

function tokens(title: string): string[] {
  return normaliseTitle(title)
    .split(" ")
    .filter((w) => w.length >= MIN_TOKEN_LEN);
}

/**
 * Match each abandoned row against the live listing (#60 follow-up).
 *
 * 🚨 An abandoned row is only safe to retire when the SAME show is still listed
 * under a NEW id — that is the slug-change case this whole mechanism exists
 * for. A row with no live counterpart is a different situation entirely: the
 * show may genuinely have been taken down, and its row is then the only record
 * we have. Retiring it would silently discard data we cannot re-fetch, so the
 * caller must treat unpaired rows as needing a human decision.
 *
 * Matching is on the TITLE, not the slug, because the slug is precisely what
 * changed. Titles differ too — the stored ones carry HTML entities where the
 * live listing has real punctuation — so both sides are normalised first.
 *
 * A live title that only holds the words of the stored one can be another show (#758).
 * "Sam Lee「One Day」World Tour - Singapore" is left with "world", "tour" and "singapore",
 * which IVE's title has too. So these two must also start less than two days apart. The same
 * title needs no date: a card's date can be wrong, and a run starts later once its first
 * days are over.
 */
export function pairAbandonedRows(abandoned: AbandonedRow[], live: LiveListing[]): AbandonedPair[] {
  const listed = live.map((l) => ({
    ...l,
    key: normaliseTitle(l.title),
    tokens: new Set(tokens(l.title)),
  }));

  return abandoned.map((row) => {
    const want = tokens(row.title);
    // Too few distinctive words to identify anything — refuse to guess.
    if (want.length < MIN_TOKENS) return { ...row, liveId: null };

    const key = normaliseTitle(row.title);
    // False for a day that cannot be read.
    const isNear = (start: string) =>
      Math.abs(Date.parse(start) - Date.parse(row.start_time)) < MAX_APART_MS;
    const hit =
      listed.find((l) => l.key === key) ??
      listed.find((l) => want.every((w) => l.tokens.has(w)) && isNear(l.start_time));
    return { ...row, liveId: hit?.source_id ?? null };
  });
}
