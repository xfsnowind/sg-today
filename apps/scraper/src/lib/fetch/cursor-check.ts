/** What a page of a listing gives, when each page has the cursor to the next one. */
interface CursorPage {
  /** Of its events. */
  ids: readonly string[];
  /** Whether the site says that there is a page after it. */
  hasMore: boolean;
  cursor: string | null;
}

/**
 * Looks at the pages of one listing in turn, and says why a page leads nowhere although the listing
 * goes on, or null. Without it, a site that sends its first page again and again looks like a
 * listing read up to our limit (#812 review). Some events come twice on a normal day, because the
 * listing moves during the walk: 24 of 587 on 2026-12-24 at meetup. A cursor that comes twice is no
 * fault by itself, as a site may keep one for the whole walk: if it leads back, the next page shows.
 */
export function cursorCheck(): (page: CursorPage) => string | null {
  const seen = new Set<string>();
  let n = 0;
  return ({ ids, hasMore, cursor }) => {
    n++;
    const fresh = ids.filter((id) => !seen.has(id));
    for (const id of fresh) seen.add(id);
    if (!hasMore) return null;
    if (ids.length === 0) return `page ${n} is empty`;
    if (fresh.length === 0) return `page ${n} has only events of the pages before it`;
    return cursor ? null : `page ${n} gives no cursor to the next page`;
  };
}
