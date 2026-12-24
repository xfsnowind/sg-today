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

function howFar({ read, total, of }: ListingWalk, ending = ""): string {
  const pages = `listing pages${of ? ` of ${of}` : ""}${ending}`;
  const far =
    total === null
      ? `read ${read} ${pages}, and the site does not say how many there are`
      : `read ${read} of ${total} ${pages}`;
  return `${far}, so the events on the rest are not read this run`;
}

/** For a walk that ended at `MAX_PAGES`. A listing of just as many pages was read whole. */
export function reportPageCap(walk: ListingWalk): void {
  if (walk.total !== null && walk.total <= walk.read) return;
  const { source, url } = walk;
  reportBudgetCap({ source, selector: "listing pages (MAX_PAGES)", detail: howFar(walk), url });
}

/** For a walk that ended at a page that failed. Without a page read, the failure says it all. */
export function reportPageFailed(walk: ListingWalk): void {
  if (walk.read === 0) return;
  const { source, url } = walk;
  const detail = howFar(walk, " before one failed");
  reportCutShort({ source, selector: "listing pages", detail, url });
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
