/**
 * The network half of `availability.ts`, for the selection scripts only.
 *
 * One fetch per source page, cached by URL (query string stripped) across
 * the whole run — the twelve Phase A jobs share most of their candidates.
 */
import { dropUnavailable, probeUrl, readAvailability, type Availability } from "./availability.js";

const UA = "Mozilla/5.0 (compatible; SGToday/1.0; +https://sgtoday.sg)";
const cache = new Map<string, Promise<Availability>>();

/** One event's verdict, cached. `social:fb-pool` reads it to keep NLB audience tiers. */
export function probeAvailability(e: {
  source: string | null;
  source_url: string;
}): Promise<Availability> {
  return probe(e);
}

function probe(e: { source: string | null; source_url: string }): Promise<Availability> {
  // SISTIC: the detail API, not the client-rendered page (probeUrl).
  const url = probeUrl(e.source, e.source_url);
  let hit = cache.get(url);
  if (!hit) {
    hit = (async () => {
      const res = await fetch(url, {
        headers: { "User-Agent": UA },
        redirect: "follow",
        signal: AbortSignal.timeout(20_000),
      });
      return readAvailability(e.source, {
        url: res.url,
        status: res.status,
        html: await res.text(),
      });
    })();
    cache.set(url, hit);
  }
  return hit;
}

export async function availablePool<
  E extends { title: string; source: string | null; source_url: string | null },
>(
  candidates: E[],
  log: (line: string) => void = console.log,
  opts: { childAudience?: boolean; adultAudience?: boolean; publishDate?: string } = {},
): Promise<E[]> {
  // Warm the cache in parallel; dropUnavailable then reads it in order.
  await Promise.allSettled(
    candidates.filter((e) => e.source_url).map((e) => probe(e as E & { source_url: string })),
  );
  const verdict = await dropUnavailable(candidates, probe, opts);
  for (const d of verdict.dropped) log(`  − unavailable (${d.state}: ${d.reason}): ${d.title}`);
  for (const u of verdict.unknown)
    log(`  ⚠ availability unreadable, kept: ${u.title} — ${u.reason}`);
  return verdict.kept;
}
