/**
 * Retire rows the upstream listing has stopped mentioning.
 *
 * WHY THIS EXISTS. `UNIQUE(source, source_id)` treats an upstream slug as a
 * permanent identity, but a CMS can change how it generates slugs.
 * thekallang.com.sg did on 2026-08-24: `bts-world-tour-arirang-singapore`
 * became `bts-world-tour--arirang--in-singapore` because its new pipeline
 * replaces each punctuation character individually instead of collapsing runs.
 * The upsert then creates a NEW row and never touches the old one — which keeps
 * `status: "active"` and a future `start_time`, so it stays on the site and
 * nothing will ever update it again. Nine such rows were live, BTS among them:
 * 71 days untouched, with a start date one day off the live listing's.
 *
 * WHY A SCRIPT AND NOT `supabase/maintenance/*.sql`. The predicate needs to
 * know what the upstream listing CURRENTLY contains, which no SQL statement can
 * determine — a maintenance file could only hardcode today's ids, making it
 * single-use. An upstream slug change can recur at any time, so the repair has
 * to recompute its own scope. It shares `findAbandonedRows` with the digest
 * detector so the two can never disagree about which rows are abandoned.
 *
 * DRY-RUN BY DEFAULT — writes require `--apply`. The scope comes from a live
 * HTTP response, so it cannot be reviewed as a diff beforehand; the operator
 * reviews the printed list instead.
 *
 *   pnpm --filter @sg-today/scraper retire:abandoned -- --source sportshub
 *   pnpm --filter @sg-today/scraper retire:abandoned -- --source sportshub --apply
 *
 * Flags:
 *   --source <name>  which source to check (required)
 *   --apply          actually write (default: dry-run)
 *   --limit <n>      cap the number of rows retired, for a cautious first pass
 */
import { politeFetch, SGTODAY_UA } from "../src/lib/fetch.js";
import {
  retireAbandonedRows,
  type AbandonedPair,
  type LiveListing,
} from "../src/lib/abandoned-rows.js";
import { EVENTS_URL, parseCardListingJson } from "../src/sources/sports-hub.js";

const DAY_MS = 86_400_000;

/**
 * How to obtain the CURRENT set of upstream ids for a source.
 *
 * Deliberately per-source and deliberately reusing the source's own parser: a
 * second implementation would produce a different id set from the scraper's,
 * and every difference becomes a wrongly-retired row. Add an entry here when a
 * source needs the same repair.
 */
const LISTING_READERS: Record<string, () => Promise<LiveListing[]>> = {
  sportshub: async () => {
    const res = await politeFetch(EVENTS_URL, {
      headers: {
        "User-Agent": SGTODAY_UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    if (!res.ok) throw new Error(`upstream listing returned HTTP ${res.status}`);
    const events = parseCardListingJson(await res.text());
    return events.map((e) => ({ source_id: e.source_id, title: e.title }));
  },
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function printPairs(pairs: AbandonedPair[]): void {
  const now = Date.now();
  for (const r of pairs) {
    const stale = Math.floor((now - new Date(r.updated_at).getTime()) / DAY_MS);
    const mark = r.liveId ? "RENAMED " : "UNPAIRED";
    console.log(
      `  ${mark} ${r.source_id.padEnd(48)} start=${r.start_time.slice(0, 10)}  ` +
        `${String(stale).padStart(3)}d stale  ${r.title.slice(0, 38)}`,
    );
    if (r.liveId) console.log(`           -> now listed as ${r.liveId}`);
  }
}

async function main(): Promise<void> {
  const source = arg("source");
  const apply = process.argv.includes("--apply");
  const limitRaw = arg("limit");
  const limit = limitRaw != null ? Number(limitRaw) : undefined;

  if (!source) {
    console.error("--source is required. Known sources:", Object.keys(LISTING_READERS).join(", "));
    process.exit(1);
  }
  const reader = LISTING_READERS[source];
  if (!reader) {
    console.error(
      `No listing reader for "${source}". Known sources:`,
      Object.keys(LISTING_READERS).join(", "),
    );
    process.exit(1);
  }
  if (limit != null && (!Number.isInteger(limit) || limit < 1)) {
    console.error("--limit must be a positive integer");
    process.exit(1);
  }

  console.log(`[retire-abandoned] reading the live ${source} listing…`);
  const live = await reader();
  const seenIds = new Set(live.map((l) => l.source_id));
  console.log(`[retire-abandoned] upstream currently lists ${seenIds.size} events`);

  // A fetch that succeeded but parsed to nothing is a parser break, not a mass
  // cancellation. `findAbandonedRows` refuses to act on it too, but failing
  // loudly here tells the operator WHY nothing happened.
  if (seenIds.size === 0) {
    console.error(
      `[retire-abandoned] ABORT — the listing parsed to 0 events. That is a fetch or parser ` +
        `failure, not a mass cancellation: acting on it would cancel every future ${source} row.`,
    );
    process.exit(1);
  }

  const { matched, retired, pairs, unpaired } = await retireAbandonedRows(source, seenIds, {
    apply,
    limit,
    live,
  });

  if (matched === 0) {
    console.log(
      `[retire-abandoned] nothing abandoned — every future ${source} row is still listed`,
    );
    return;
  }

  console.log(
    `\n[retire-abandoned] ${matched} future active rows are no longer upstream:` +
      `\n  (they keep status="active" and a future start_time, so they still show on the site)\n`,
  );
  printPairs(pairs);

  const renamed = matched - unpaired.length;
  console.log(
    `\n[retire-abandoned] ${renamed} renamed (safe to retire), ${unpaired.length} unpaired.`,
  );
  if (unpaired.length > 0) {
    console.log(
      `[retire-abandoned] UNPAIRED rows are NOT retired, whatever the flags. Nothing upstream\n` +
        `  matches them, so they may be genuine cancellations whose row is the only record we\n` +
        `  hold. Decide those by hand.`,
    );
  }

  if (!apply) {
    console.log(
      `\n[retire-abandoned] DRY RUN — nothing written. Re-run with --apply to soft-cancel the\n` +
        `  renamed rows. Soft-cancel sets status="cancelled": reviewable in /admin, reversible\n` +
        `  with one UPDATE, and event_occurrences are left intact.`,
    );
    return;
  }

  console.log(`\n[retire-abandoned] soft-cancelled ${retired} of ${renamed} renamed rows.`);
  if (retired < renamed) {
    console.log(
      `[retire-abandoned] --limit ${limit} held back ${renamed - retired}; re-run to continue.`,
    );
  }
}

await main();
