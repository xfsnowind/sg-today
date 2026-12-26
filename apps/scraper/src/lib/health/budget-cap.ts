import { recordStructureWarning, type StructureWarning } from "./structure-warnings.js";

/** What a run left unread, in the words of the digest. */
type Unread = Required<Pick<StructureWarning, "source" | "selector" | "detail" | "url">>;

/**
 * Says on the console and in the digest that a cap of ours on the requests of a run left
 * something unread. The digest escalates it, as we can raise the cap. Not for a ceiling of the
 * site itself, see `StructureWarning.truncation`.
 */
export function reportBudgetCap(unread: Unread): void {
  console.error(`[${unread.source}] ${unread.detail}`);
  recordStructureWarning({ ...unread, truncation: "budget" });
}

/**
 * The same for a page that failed and so ended the reading. The failure has a line of its own,
 * which escalates, so this one is only watched.
 */
export function reportCutShort(unread: Unread): void {
  console.error(`[${unread.source}] ${unread.detail}`);
  recordStructureWarning({ ...unread, kind: "unwritten" });
}

/** How far a run walked the pages of a listing. */
interface ListingWalk {
  source: string;
  url: string;
  read: number;
  /** Null when the site does not say how many there are. */
  total: number | null;
  /** Which listing, for a source that walks more than one: "2027-01". */
  of?: string;
}

function howFar(
  { read, total, of }: Omit<ListingWalk, "total"> & { total: number | string | null },
  ending = "",
): string {
  const pages = `listing pages${of ? ` of ${of}` : ""}${ending}`;
  return total === null
    ? `read ${read} ${pages}, and the site does not say how many there are`
    : `read ${read} of ${total} ${pages}`;
}

const REST_UNREAD = ", so the events on the rest are not read this run";

/**
 * The sources that leave a part unread every day because we decided so, on a
 * measured cost, and why that is right. The digest gives the line every run and it never
 * escalates. A new entry needs that decision first (a guard test pins them); a cap without one
 * is a budget cap.
 */
export const CHOSEN_LIMITS = {
  onepa: "the rest closes for registration later and comes into reach by itself",
  eventbrite:
    "each event costs up to two more requests, and the API limits how many it answers an hour",
  meetup:
    "two in three events on the rest are in Singapore (counted on 2026-12-24), but more of " +
    "meetup would change what the home page shows first, and the owner decided against that",
  luma:
    "the site refused the 98th of a run on 2026-12-25. The pages of the events that start " +
    "first are read. The others keep the times of the listing, and a new one that it calls free " +
    "is stored without a price",
};

function sayChosen(unread: Omit<Unread, "source"> & { source: keyof typeof CHOSEN_LIMITS }): void {
  const detail = `${unread.detail}, by choice: ${CHOSEN_LIMITS[unread.source]}`;
  console.log(`[${unread.source}] ${detail}`);
  recordStructureWarning({ ...unread, detail, truncation: "chosen" });
}

/**
 * For a walk that ended at the `MAX_PAGES` we chose, on a listing that goes on. `total` is a text
 * for a site that does not say it, when we counted once: "about 29".
 */
export function reportChosenLimit(
  walk: Omit<ListingWalk, "source" | "total"> & {
    source: keyof typeof CHOSEN_LIMITS;
    total: number | string | null;
  },
): void {
  const { source, url } = walk;
  sayChosen({ source, selector: "listing pages (MAX_PAGES)", detail: howFar(walk), url });
}

/**
 * The first `limit` of `items`, a limit that we chose. `pages` is what they are: "event pages". The
 * line says "at most", as a refusal can still end the reading before the limit.
 */
export function withinChosenLimit<T>(
  items: readonly T[],
  limit: number,
  what: { source: keyof typeof CHOSEN_LIMITS; selector: string; pages: string; url: string },
): T[] {
  const { pages, ...of } = what;
  if (items.length > limit) {
    sayChosen({ ...of, detail: `reads at most ${limit} of ${items.length} ${pages}` });
  }
  return items.slice(0, limit);
}

/**
 * For a walk that ended at `MAX_PAGES`. A listing of just as many pages was read whole. `risk` is
 * a sentence on what is known of the events on the rest.
 */
export function reportPageCap(walk: ListingWalk, risk?: string | null): void {
  if (walk.total !== null && walk.total <= walk.read) return;
  const { source, url } = walk;
  const detail = howFar(walk) + REST_UNREAD + (risk ? `. ${risk}` : "");
  reportBudgetCap({ source, selector: "listing pages (MAX_PAGES)", detail, url });
}

/** For a walk that ended at a page that failed. Without a page read, the failure says it all. */
export function reportPageFailed(walk: ListingWalk): void {
  if (walk.read === 0) return;
  const { source, url } = walk;
  const detail = howFar(walk, " before one failed") + REST_UNREAD;
  reportCutShort({ source, selector: "listing pages", detail, url });
}

/**
 * For a walk that ended at a page that leads nowhere, although the listing goes on. `fault` is what
 * `cursorCheck` says of the page. The answers of the site changed, so it escalates.
 */
export function reportDeadEnd(walk: ListingWalk, selector: string, fault: string): void {
  const { source, url } = walk;
  const detail = `${fault}, and the listing goes on: ${howFar(walk)}${REST_UNREAD}`;
  console.error(`[${source}] ${detail}`);
  recordStructureWarning({ source, selector, detail, url });
}

/** The first `cap` of `items`. With more than that, reports what `unread` says of their number. */
export function withinBudget<T>(
  items: readonly T[],
  cap: number,
  unread: (listed: number) => Unread,
): T[] {
  if (items.length > cap) reportBudgetCap(unread(items.length));
  return items.slice(0, cap);
}
