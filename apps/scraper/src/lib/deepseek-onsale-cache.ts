/**
 * Cross-run answer cache for thekallang ticket-release extraction (#61).
 *
 * Backed by `deepseek_onsale_cache`. Keys (source, sha256(source ‖ NUL ‖
 * onsaleSignature(body))) → (on_sale_at, on_sale_tiers, confidence).
 *
 * The requirement this exists for: an event whose copy has not changed must
 * never be sent to DeepSeek twice. Content-hash keying rather than an
 * event-level "already processed" flag, because 7 of 34 live pages carry no
 * ticketing block TODAY and a promoter adding a presale tier later has to
 * re-trigger extraction. Unchanged copy → hit, zero cost; new tier → the
 * signature changes → automatic re-ask.
 *
 * Shape follows `deepseek-category-cache.ts` rather than `deepseek-cache.ts`,
 * deliberately — see `hit_count` note on the read path below.
 */
import { hashRawText } from "./deepseek-cache.js";
import { supabase } from "./supabase.js";

/**
 * Days a cached answer stays servable.
 *
 * 365, and deliberately NOT `deepseek-cache.ts`'s 60. A release instant that
 * has passed is immutable history: re-extracting it every two months buys
 * nothing. An event's DATE can move (postponement, reschedule), which is what
 * justifies the shorter window there; a release time that already happened
 * cannot. Same reasoning as `CATEGORY_CACHE_TTL_DAYS`.
 *
 * A release time that has NOT yet happened can of course be moved by the
 * promoter — but that rewrites the page copy, which changes the signature and
 * therefore the key, so it re-asks immediately regardless of TTL.
 */
export const ONSALE_CACHE_TTL_DAYS = 365;

/** Keep the audit sample readable in admin queries. */
const RAW_SAMPLE_MAX_CHARS = 500;

/** One release window as extracted from the page. */
export interface OnSaleTier {
  /** Upstream's own label — `Artist Presale`, `KrisFlyer Priority Sale`, … */
  label: string;
  /** UTC instant the tier opens. */
  startsAt: string | null;
  /** UTC instant it closes, when stated. */
  endsAt?: string | null;
  /** Which performance it belongs to, for per-show ladders (BIGBANG). */
  showDate?: string | null;
}

export interface CachedOnSale {
  /** Earliest FUTURE tier at the time of extraction; null = none upcoming. */
  onSaleAt: string | null;
  tiers: OnSaleTier[];
  confidence: number;
}

/**
 * Read a cached answer. Returns null on miss or past TTL.
 *
 * 🚨 An empty signature short-circuits BEFORE touching the database. sha256("")
 * is a constant, so every page whose text extraction failed would collide onto
 * one row — and a hit on that row is a permanent hit, which silently means
 * "that event's release info is never read again". Empty signature is treated
 * as "no usable input", never as a cache key.
 *
 * A row with `on_sale_at = null` is a real ANSWER ("checked, nothing
 * upcoming"), not a miss — returning it as a miss would re-extract every
 * ticket-less page on every run, which is the 89% re-billing bug.
 */
export async function getCachedOnSale(
  source: string,
  signature: string,
): Promise<CachedOnSale | null> {
  if (!signature.trim()) return null;
  const hash = hashRawText(source, signature);

  const { data, error } = await supabase
    .from("deepseek_onsale_cache")
    // `hit_count` is listed on purpose. `deepseek-cache.ts:79` omits it, so its
    // `(hit_count ?? 0) + 1` is permanently 1 and the hot/cold-row signal its
    // migration promised has never worked — a type assertion hides it from
    // tsc. Not copying that.
    .select("on_sale_at, on_sale_tiers, confidence, created_at, hit_count")
    .eq("source", source)
    .eq("raw_text_hash", hash)
    .maybeSingle();

  if (error) throw new Error(`deepseek_onsale_cache select failed: ${error.message}`);
  if (!data) return null;

  const ageMs = Date.now() - new Date(data.created_at as string).getTime();
  if (ageMs > ONSALE_CACHE_TTL_DAYS * 86_400_000) return null;

  // Telemetry — fire-and-forget, and a separate UPDATE rather than an upsert so
  // a hot row with concurrent readers cannot deadlock on contention. `.then()`
  // is what actually issues the request: supabase-js's builder is a lazy
  // thenable, so `void <builder>` would never reach the network.
  supabase
    .from("deepseek_onsale_cache")
    .update({
      last_hit_at: new Date().toISOString(),
      hit_count: ((data as { hit_count?: number }).hit_count ?? 0) + 1,
    })
    .eq("source", source)
    .eq("raw_text_hash", hash)
    .then(
      () => {},
      () => {},
    );

  return {
    onSaleAt: (data.on_sale_at as string | null) ?? null,
    tiers: ((data.on_sale_tiers as OnSaleTier[] | null) ?? []) as OnSaleTier[],
    confidence: data.confidence as number,
  };
}

export interface PutCachedOnSaleInput {
  onSaleAt: string | null;
  tiers: OnSaleTier[];
  confidence: number;
}

/**
 * Write or refresh a cached answer.
 *
 * 🚨 HARD RULE 1 — an empty signature is NEVER cached. "This page genuinely
 * carries no release wording" and "text extraction failed" are
 * indistinguishable from an empty signature, and caching it freezes the
 * failure permanently: constant hash → permanent hit → DeepSeek never called
 * again for that event → new release info never read, while the digest reports
 * a healthy cache-hit rate and the bill looks great. Returns
 * `{cached: false}` so the caller retries next run.
 *
 * 🚨 HARD RULE 2 — a CONFIRMED "no upcoming release" IS cached. Caching only
 * corrections is the exact bug that re-billed 89% of suspicious events every
 * run (docs/data-pipeline.md §3). It is distinguishable from rule 1 precisely
 * because the signature is non-empty: we DID read release wording, extraction
 * just found nothing upcoming in it.
 *
 * `created_at` is written explicitly on every upsert. The column default only
 * fires on INSERT, so a conflicting upsert would keep the ORIGINAL value —
 * and since reads expire on `created_at`, an expired row could never be
 * revived (docs/data-pipeline.md §3).
 *
 * `confidence` and `raw_text_sample` are both `not null`; neither is ever
 * passed null, including on the no-release branch, because one violation
 * rejects the whole batch.
 */
export async function putCachedOnSale(
  source: string,
  signature: string,
  answer: PutCachedOnSaleInput,
): Promise<{ cached: boolean }> {
  if (!signature.trim()) return { cached: false };

  const now = new Date().toISOString();
  const { error } = await supabase.from("deepseek_onsale_cache").upsert(
    {
      source,
      raw_text_hash: hashRawText(source, signature),
      raw_text_sample: signature.slice(0, RAW_SAMPLE_MAX_CHARS),
      on_sale_at: answer.onSaleAt,
      on_sale_tiers: answer.tiers,
      confidence: answer.confidence,
      created_at: now,
      last_hit_at: now,
    },
    { onConflict: "source,raw_text_hash" },
  );

  if (error) throw new Error(`deepseek_onsale_cache upsert failed: ${error.message}`);
  return { cached: true };
}
