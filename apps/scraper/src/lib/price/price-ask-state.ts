/**
 * Load the "we already asked DeepSeek about this price prose" state from the DB
 * onto freshly-scraped events, so `applyPriceAutoFix` can act on it.
 *
 * Why this module exists (measured 2026-08-11, AFTER `price_asked_at` shipped):
 * the stamp was landing in the database and `price_patterns` had grown from 0 to
 * 2 rows, yet two consecutive slow runs each still paid 2,293 tokens for the same
 * visitsg card. The skip inside `applyPriceAutoFix` reads
 * `event.price_asked_at`, but the price path runs in the SCRAPER, on
 * `EventInsert` objects just constructed from the source page — where that field
 * is always undefined because nothing on that path reads the database.
 *
 * So the write direction worked (in-memory object -> upsertEvents -> DB) and the
 * read direction simply did not exist. `applyDateAutoFix` gets away with the
 * same pattern only because it runs INSIDE `upsertEvents`, which has already
 * read the stored rows; the price enrichment runs BEFORE the upsert.
 *
 * One request per batch, mirroring `upsertEvents`' own read of the stored rows — a
 * per-event query would add hundreds of round-trips to every scrape for what is
 * only suppression state. Best-effort: a failure leaves the events unhydrated,
 * which merely re-asks DeepSeek, so it must never fail the scrape. The digest
 * reports it, as the same prose is then paid for again.
 */
import { readErrorMessage } from "@sg-today/supabase-client";
import { recordAnswerCacheFailure } from "../deepseek/answer-cache-failure.js";
import { supabase } from "../store/supabase.js";
import type { EventInsert } from "@sg-today/types";

/**
 * Whether `events.price_asked_at` exists in the deployed schema.
 *
 * VERIFIED against production 2026-08-11: an upsert carrying an unknown column
 * does NOT degrade gracefully — PostgREST rejects the whole request ("Could not
 * find the 'price_asked_at' column of 'events' in the schema cache") and
 * `upsertEvents` throws on that error, losing the ENTIRE batch. So this code must
 * ship able to run against the pre-migration schema: set
 * `PRICE_ASKED_COLUMN=0` until `20260811000000_add_price_asked_at.sql` is
 * applied. Defaults to ON, because the steady state is "migration applied" and a
 * silent default-off would quietly restore the repeat billing.
 */
export function priceAskedColumnEnabled(): boolean {
  const flag = process.env.PRICE_ASKED_COLUMN;
  return flag !== "0" && flag !== "false";
}

export async function hydratePriceAskState(
  source: string,
  events: Array<Pick<EventInsert, "source_id"> & Partial<EventInsert>>,
): Promise<void> {
  if (!priceAskedColumnEnabled()) return;

  const ids = events.map((e) => e.source_id).filter((id): id is string => Boolean(id));
  if (ids.length === 0) return;

  try {
    const { data, error, status } = await supabase
      .from("events")
      .select("source_id, price_asked_at, raw_price_text")
      .eq("source", source)
      .in("source_id", ids);

    if (error) throw new Error(readErrorMessage(error, status));

    const stored = new Map(
      (data ?? []).map((row) => [
        row.source_id as string,
        row as { price_asked_at: string | null; raw_price_text: string | null },
      ]),
    );

    for (const ev of events) {
      const row = ev.source_id ? stored.get(ev.source_id) : undefined;
      if (!row) continue;
      if (row.price_asked_at) ev.price_asked_at = row.price_asked_at;
      // Don't clobber a snippet this run already derived — the stored one is
      // older. The stamp has no in-memory counterpart, so it always hydrates.
      if (!ev.raw_price_text && row.raw_price_text) ev.raw_price_text = row.raw_price_text;
    }
  } catch (err) {
    console.warn(
      `[price-ask-state] read failed for ${source}:`,
      err instanceof Error ? err.message : String(err),
    );
    recordAnswerCacheFailure(source, "price", "read", err);
  }
}
