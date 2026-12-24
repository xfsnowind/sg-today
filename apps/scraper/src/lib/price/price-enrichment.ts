/**
 * The price path of a source whose pages name a price only in prose (visitsg and
 * mandai, the MVP of issue #6): cut the price prose out of the description, try
 * the learned `price_patterns`, then ask DeepSeek.
 */
import type { ScraperEvent } from "@sg-today/types";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../fetch/map-with-concurrency.js";
import { hydratePriceAskState } from "./price-ask-state.js";
import { applyPriceAutoFix } from "../autofix/inline-autofix.js";
import { extractPriceProse } from "./price-prose.js";
import { tryPricePatterns } from "./price-runner.js";

/**
 * For every event that still has no price: apply the learned pattern that reads
 * its description's price prose, else hand the prose to `applyPriceAutoFix`
 * (DeepSeek runs during the scrape, subject to throttle + scrape-session dedup).
 */
export async function enrichPriceFromProse(source: string, events: ScraperEvent[]): Promise<void> {
  // Bounded parallelism: independent per event, and a `for await` here let one
  // 5-minute DeepSeek timeout stall every remaining priceless card.
  const priceTargets = events.flatMap((ev) => {
    if (ev.price_min != null || ev.is_free || !ev.description) return [];
    const prose = extractPriceProse(ev.description);
    return prose ? [{ ev, prose }] : [];
  });

  // Load "already asked DeepSeek about this prose" from the DB before the
  // autofix runs. These events were just built from the source page, so
  // `price_asked_at` is undefined on all of them until this point — without it
  // the skip inside applyPriceAutoFix can never fire and the same card is
  // re-billed every run (measured: 2,293 tokens on two consecutive slow runs
  // even after the stamp was landing in the DB). One request for the batch.
  await hydratePriceAskState(
    source,
    priceTargets.map(({ ev }) => ev),
  );

  await mapWithConcurrency(priceTargets, DEEPSEEK_CONCURRENCY, async ({ ev, prose }) => {
    const learned = await tryPricePatterns(source, prose);
    if (learned) {
      ev.price_min = learned.min;
      ev.price_max = learned.max;
      ev.currency = learned.currency;
      if (learned.isFree) ev.is_free = true;
    } else {
      await applyPriceAutoFix(ev, source, prose);
    }
  });
}
