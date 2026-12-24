/**
 * The price backstop: when no extractor and no learned pattern read a price,
 * ask DeepSeek during the scrape and fix the event in memory, before
 * `upsertEvents`.
 */
import type { ScraperEvent } from "@sg-today/types";
import {
  PRICE_ASK_TTL_DAYS,
  processPriceAutoFix,
  type PriceAutoFixResult,
} from "./price-auto-fix.js";
import { priceAskedColumnEnabled } from "./price-ask-state.js";
import { dedupedDeepSeekCall } from "../run/scrape-session-dedup.js";
import { recordPriceFix } from "../autofix/autofix-buffer.js";
import { recordStructureWarning } from "../health/structure-warnings.js";

/** True when we already asked DeepSeek about THIS snippet recently enough. */
function alreadyAsked(event: ScraperEvent, snippet: string): boolean {
  // With the column disabled the stamp can never round-trip, so honouring one
  // would suppress on a value that will never persist.
  if (!priceAskedColumnEnabled()) return false;
  if (!event.price_asked_at) return false;
  // A different snippet is a different question — the source page was edited, so
  // the previous verdict no longer applies.
  if (event.raw_price_text && event.raw_price_text !== snippet) return false;
  const askedAt = new Date(event.price_asked_at).getTime();
  // An unparseable stamp must not suppress forever.
  if (Number.isNaN(askedAt)) return false;
  return Date.now() - askedAt <= PRICE_ASK_TTL_DAYS * 86_400_000;
}

/**
 * Apply DeepSeek price autofix to an event whose hardcoded price extractor and
 * `tryPricePatterns` both missed. The caller passes the price-relevant prose
 * snippet. Mutates the event in place:
 *
 *   - confident answer (`resolved=true`, `price !== null`):
 *       writes price_min / price_max / currency / is_free
 *   - DeepSeek replied but with low confidence (`deepseekResponse !== null`,
 *     `resolved=false`): no-op (event keeps its null prices; future scrape
 *     re-attempts)
 *   - DeepSeek short-circuited (SKIP_DEEPSEEK or no API key →
 *     `deepseekResponse === null`): no-op
 *   - empty / undefined snippet: no-op
 *   - it threw: no-op, reported in the digest, as in `applyDateAutoFix`
 *
 * Dedup key `(\`price:${source}\`, snippet)`. The `price:` prefix keeps this
 * namespace separate from `applyDateAutoFix`'s inside the shared
 * `scrape-session-dedup` map, so a byte-identical date string and price snippet
 * can never collide and return the wrong-typed cached promise.
 */
export async function applyPriceAutoFix(
  event: ScraperEvent,
  source: string,
  snippet: string,
): Promise<void> {
  if (!snippet) return;

  // Already asked about this exact prose: skip the call entirely. Without this
  // state a confident-but-ONE-SIDED answer (min null, max 15000) left the event
  // byte-identical, so the same visitsg card was re-answered on two consecutive
  // slow runs at ~2,900 tokens each.
  if (alreadyAsked(event, snippet)) return;

  // Snapshot pre-patch values so the digest can render an "old -> new" delta.
  const oldPrice = {
    min: event.price_min ?? null,
    max: event.price_max ?? null,
    isFree: event.is_free ?? false,
  };

  let isOriginator = false;
  let result: PriceAutoFixResult;
  try {
    result = await dedupedDeepSeekCall(`price:${source}`, snippet, () => {
      isOriginator = true;
      return processPriceAutoFix(source, snippet, { title: event.title });
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(
      `[${source}] price auto-fix failed for "${event.title?.slice(0, 60)}" (continuing): ${message}`,
    );
    recordStructureWarning({
      source,
      selector: "price backstop",
      detail:
        "the price backstop threw — an event whose price did not parse gets none from it this run",
      sample: message,
      kind: "database",
    });
    return;
  }

  // Record that we asked, whichever way the answer went — an UNUSABLE answer is
  // exactly the one that used to be re-asked forever, so suppressing only the
  // successful ones would leave the loop intact. Mutated in place like the price
  // fields, so the pending upsertEvents carries it (no extra round-trip). The
  // snippet goes with it: `raw_price_text` exists for precisely this ("prose the
  // hardcoded extractor could not parse"), and storing it lets a reader see WHAT
  // was unparseable rather than only that something was.
  //
  // A TRUNCATED answer is stamped too: the same snippet overruns the same
  // ceiling every run, so re-asking only re-buys ~4000 tokens of nothing. So is
  // one in the wrong form ("from 20"), which was paid for as well (#674).
  // NOT stamped for any other null (SKIP_DEEPSEEK / no API key / 403 /
  // timeout): nothing was learned, and a retry may work.
  if (result.deepseekResponse !== null || result.unusable) {
    // `raw_price_text` is a pre-existing column, so it is always safe to write.
    event.raw_price_text = snippet;
    if (priceAskedColumnEnabled()) event.price_asked_at = new Date().toISOString();
  }

  if (result.resolved && result.price) {
    event.price_min = result.price.min;
    event.price_max = result.price.max;
    event.currency = result.price.currency;
    event.is_free = result.price.isFree;
    recordPriceFix({
      title: event.title,
      source,
      oldPrice,
      newPrice: {
        min: result.price.min,
        max: result.price.max,
        currency: result.price.currency,
      },
      ruleSaved: isOriginator && result.ruleSaved,
      ruleSaveError: isOriginator ? (result.ruleSaveError ?? undefined) : undefined,
    });
  }
  // Low-confidence or short-circuit: leave the event untouched. With no
  // post-scrape cron there is nothing to "save the snippet for", so we don't
  // write raw_price_text.
}
