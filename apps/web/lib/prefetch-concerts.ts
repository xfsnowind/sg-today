import type { Event } from "@sg-today/types";
import { getConcerts } from "@sg-today/supabase-client";
import {
  concertFilterCounts,
  NO_CONCERTS_LEFT_OUT,
  type ConcertsLeftOut,
} from "@/lib/concert-filters";
import {
  byStartAsc,
  HEADLINER_SOURCE,
  rankConcertList,
  splitStadiumConcerts,
} from "@/lib/concert-rail-rank";

/** What `/concerts` reads. The client reads all of it again once the page is open. */
export interface ConcertsPrefetch {
  /** The concerts the HTML holds. */
  events: Event[];
  leftOut: ConcertsLeftOut;
  /** All upcoming concerts. */
  count: number;
}

export const EMPTY_CONCERTS: ConcertsPrefetch = {
  events: [],
  leftOut: NO_CONCERTS_LEFT_OUT,
  count: 0,
};

/** Concerts in the HTML, by newest ticket release. Every visitor downloads them. */
const MAX_BY_RELEASE = 100;

/**
 * Sports Hub shows in the HTML beside those. Most have no release time and stand at the
 * tail of the ~250 rows: among the first 100 there was none, so first paint, the JSON-LD
 * and the crawler list showed community karaoke instead of Post Malone.
 */
const MAX_HEADLINERS = 40;

export async function prefetchConcerts(
  supabase: Parameters<typeof getConcerts>[0],
): Promise<ConcertsPrefetch> {
  const { data, dbMatchCount } = await getConcerts(supabase, {
    orderBy: "on_sale_at",
    fetchAll: true,
  });
  const now = new Date();
  const headliners = data.filter((e) => e.source === HEADLINER_SOURCE).sort(byStartAsc);
  const listed = new Set([
    ...data.slice(0, MAX_BY_RELEASE),
    ...headliners.slice(0, MAX_HEADLINERS),
  ]);
  const { stadium, rest } = splitStadiumConcerts(
    data.filter((e) => !listed.has(e)),
    now,
  );
  return {
    events: rankConcertList([...listed], now),
    leftOut: { stadium: concertFilterCounts(stadium, now), rest: concertFilterCounts(rest, now) },
    count: dbMatchCount,
  };
}
