/**
 * Can a reader still get in? Checked on the source page at selection time.
 *
 * The 2026-10-04..09 batch selected 13 distinct events that the main thread
 * then dropped by hand after the slides were designed; 10 were knowable from
 * the source page when Phase A ran (the other 3 were judgement calls: a
 * not-for-Singapore-residents crypto event, a members-only walk, an overseas
 * online meetup). NLB is the bulk of it: its listing API carries
 * no seat field and the scraper writes `is_sold_out: false` for every row, so
 * a session with "no seats available" ranks like any other. Checking the
 * scraper side would mean ~400 libcal detail fetches a day; checking the
 * ~50 candidates of a Phase A job costs a few seconds and is fresher.
 *
 * Each rule reads only a signal that is specific to the event. Template text
 * that appears on every page of a source is not a signal — see the tests.
 */

export type AvailabilityState = "open" | "full" | "gone" | "unknown";

export interface Availability {
  state: AvailabilityState;
  reason: string;
}

export interface FetchedPage {
  /** Final URL after redirects. */
  url: string;
  status: number;
  html: string;
}

/** Sources with a rule. Others are not probed. ADD a source only after seeing its real markup. */
export const PROBED_SOURCES = new Set(["nlb", "eventbrite", "nparks"]);

export function readAvailability(
  source: string | null | undefined,
  page: FetchedPage,
): Availability {
  if (!source || !PROBED_SOURCES.has(source)) return { state: "open", reason: "no rule" };
  if (source === "nparks" && /page-not-found/i.test(page.url)) {
    return { state: "gone", reason: "redirected to page-not-found" };
  }
  if (page.status >= 400) return { state: "unknown", reason: `HTTP ${page.status}` };

  switch (source) {
    case "nlb": {
      // libcal: "There are no seats available but a waiting list is available."
      if (/There are no seats available/i.test(page.html))
        return { state: "full", reason: "no seats available" };
      return { state: "open", reason: "seats or walk-in" };
    }
    case "eventbrite": {
      // Every Eventbrite page carries "Sold out" / "Sales ended" in template
      // strings; only the structured status is specific to the event.
      const m = /"salesStatus":\{"salesStatus":"(\w+)"/.exec(page.html);
      if (!m) return { state: "unknown", reason: "no salesStatus on page" };
      if (m[1] === "sold_out" || m[1] === "sales_ended")
        return { state: "full", reason: `salesStatus ${m[1]}` };
      return { state: "open", reason: `salesStatus ${m[1]}` };
    }
    case "nparks": {
      // Not "Event has been cancelled." — that is a JS alert on every page —
      // and not "Fully subscribed", which Welcome Waders uses for one of its
      // sub-sessions while the event itself is open.
      if (/This event is full/i.test(page.html))
        return { state: "full", reason: "this event is full" };
      return { state: "open", reason: "no full notice" };
    }
  }
  return { state: "open", reason: "no rule" };
}

export interface AvailabilityVerdict<E> {
  kept: E[];
  dropped: Array<{ title: string; state: "full" | "gone"; reason: string }>;
  /** Kept because the page could not be read — the caller prints them. */
  unknown: Array<{ title: string; reason: string }>;
}

export async function dropUnavailable<
  E extends { title: string; source: string | null; source_url: string | null },
>(
  events: E[],
  probe: (e: E & { source_url: string }) => Promise<Availability>,
): Promise<AvailabilityVerdict<E>> {
  const out: AvailabilityVerdict<E> = { kept: [], dropped: [], unknown: [] };
  for (const e of events) {
    if (!e.source || !e.source_url || !PROBED_SOURCES.has(e.source)) {
      out.kept.push(e);
      continue;
    }
    let verdict: Availability;
    try {
      verdict = await probe(e as E & { source_url: string });
    } catch (err) {
      out.kept.push(e);
      out.unknown.push({
        title: e.title,
        reason: err instanceof Error ? err.message : String(err),
      });
      continue;
    }
    if (verdict.state === "full" || verdict.state === "gone") {
      out.dropped.push({ title: e.title, state: verdict.state, reason: verdict.reason });
    } else {
      out.kept.push(e);
      if (verdict.state === "unknown") out.unknown.push({ title: e.title, reason: verdict.reason });
    }
  }
  return out;
}
