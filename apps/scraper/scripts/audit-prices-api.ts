/**
 * Price accuracy audit (API slice) — eventbrite / meetup / sistic.
 *
 * For each of these 3 sources, sample 20 random upcoming events with non-null
 * source_url, fetch the live page (or Eventbrite API when EVENTBRITE_API_KEY
 * is set), and compare DB price fields (price_min, price_max, currency,
 * is_free) against the live values.
 *
 * Output: docs/audits/prices-<YYYY-MM-DD>-api.md
 *
 * Usage:
 *   pnpm tsx --env-file=../../.env apps/scraper/scripts/audit-prices-api.ts
 *
 * Note: Supabase-js does not support raw `ORDER BY random()`. We approximate
 * by fetching the upcoming-event window (200 rows) and Fisher-Yates shuffling
 * client-side, matching the pattern used by audit-prices.ts.
 */

import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFile, mkdir } from "node:fs/promises";
import { politeFetch } from "../src/lib/fetch/fetch.js";
import { supabase } from "../src/lib/store/supabase.js";

const TODAY = new Date().toISOString().slice(0, 10);
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..", "..", "..");
const OUT_DIR = resolve(REPO_ROOT, "docs/audits");
const OUT_PATH = resolve(OUT_DIR, `prices-${TODAY}-api.md`);

const SOURCES = ["eventbrite", "meetup", "sistic"] as const;
type Source = (typeof SOURCES)[number];

const SAMPLE_SIZE = 20;
const FETCH_TIMEOUT_MS = 10_000;
const CONCURRENCY = 3;
const PRICE_TOLERANCE = 1; // SGD

interface EventRow {
  id: string;
  source: Source;
  source_id: string | null;
  title: string;
  source_url: string | null;
  ticket_url: string | null;
  price_min: number | null;
  price_max: number | null;
  currency: string | null;
  is_free: boolean | null;
}

interface Observed {
  priceMin: number | null;
  priceMax: number | null;
  currency: string | null;
  isFree: boolean | null;
  notes: string;
}

type Verdict = "MATCH" | "DB_MISSING" | "DB_WRONG" | "IS_FREE_MISMATCH" | "UNKNOWN";

interface Result {
  event: EventRow;
  observed: Observed | null;
  verdict: Verdict;
  fetchedUrl: string | null;
  error?: string;
}

interface SourceSummary {
  source: Source;
  total: number;
  match: number;
  dbMissing: number;
  dbWrong: number;
  isFreeMismatch: number;
  unknown: number;
}

// ---------- DB sampling ----------

async function sampleEvents(source: Source): Promise<EventRow[]> {
  const { data, error } = await supabase
    .from("events")
    .select(
      "id, source, source_id, title, source_url, ticket_url, price_min, price_max, currency, is_free",
    )
    .eq("source", source)
    .eq("status", "active")
    .not("source_url", "is", null)
    .gte("start_time", new Date().toISOString())
    .order("start_time", { ascending: true })
    .limit(200);

  if (error) {
    console.error(`[sample] ${source} error:`, error.message);
    return [];
  }
  if (!data || data.length === 0) return [];

  const rows = data as unknown as EventRow[];
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  return rows.slice(0, SAMPLE_SIZE);
}

// ---------- Fetch helpers ----------

const responseCache = new Map<string, string | null>();

async function fetchTextWithTimeout(url: string): Promise<string | null> {
  if (responseCache.has(url)) return responseCache.get(url)!;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await politeFetch(url, { acceptHtml: true, signal: ac.signal });
    if (!res.ok) {
      responseCache.set(url, null);
      return null;
    }
    const text = await res.text();
    responseCache.set(url, text);
    return text;
  } catch {
    responseCache.set(url, null);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonWithTimeout(
  url: string,
  headers: Record<string, string> = {},
): Promise<unknown | null> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await politeFetch(url, {
      acceptJson: true,
      headers,
      signal: ac.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- HTML / JSON-LD utilities ----------

function findJsonLdOffers(
  html: string,
): { min: number | null; max: number | null; currency: string | null } | null {
  const blocks = Array.from(
    html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi),
  );
  for (const [, raw] of blocks) {
    try {
      const json = JSON.parse(raw.trim());
      const arr = Array.isArray(json) ? json : [json];
      for (const node of arr) {
        const found = scanOffersNode(node);
        if (found) return found;
      }
    } catch {
      // ignore malformed json-ld
    }
  }
  return null;
}

function scanOffersNode(
  node: unknown,
): { min: number | null; max: number | null; currency: string | null } | null {
  if (!node || typeof node !== "object") return null;
  const obj = node as Record<string, unknown>;
  const offers = obj.offers;
  if (offers) {
    const list = Array.isArray(offers) ? offers : [offers];
    const prices: number[] = [];
    let currency: string | null = null;
    for (const o of list) {
      if (!o || typeof o !== "object") continue;
      const off = o as Record<string, unknown>;
      const p = off.price ?? off.lowPrice ?? off.highPrice;
      const lo = off.lowPrice;
      const hi = off.highPrice;
      const c = typeof off.priceCurrency === "string" ? off.priceCurrency : null;
      if (c) currency = c;
      for (const v of [p, lo, hi]) {
        if (v == null) continue;
        const n = typeof v === "number" ? v : Number.parseFloat(String(v));
        if (Number.isFinite(n)) prices.push(n);
      }
    }
    if (prices.length > 0) {
      return {
        min: Math.min(...prices),
        max: Math.max(...prices),
        currency: currency ?? "SGD",
      };
    }
  }
  for (const key of ["@graph", "mainEntity", "subEvent"]) {
    const child = obj[key];
    if (Array.isArray(child)) {
      for (const c of child) {
        const found = scanOffersNode(c);
        if (found) return found;
      }
    } else if (child) {
      const found = scanOffersNode(child);
      if (found) return found;
    }
  }
  return null;
}

// ---------- Per-source extractors ----------

async function extractEventbrite(event: EventRow): Promise<Observed | null> {
  const apiKey = process.env.EVENTBRITE_API_KEY;
  if (apiKey && event.source_id) {
    const apiUrl = `https://www.eventbriteapi.com/v3/events/${encodeURIComponent(
      event.source_id,
    )}/?expand=ticket_availability`;
    const data = (await fetchJsonWithTimeout(apiUrl, {
      Authorization: `Bearer ${apiKey}`,
    })) as {
      is_free?: boolean;
      ticket_availability?: {
        minimum_ticket_price?: { major_value?: string; currency?: string };
        maximum_ticket_price?: { major_value?: string; currency?: string };
        is_free?: boolean;
      };
    } | null;
    if (data) {
      const ta = data.ticket_availability ?? {};
      const min = ta.minimum_ticket_price?.major_value;
      const max = ta.maximum_ticket_price?.major_value;
      const cur = ta.minimum_ticket_price?.currency ?? ta.maximum_ticket_price?.currency ?? "SGD";
      const isFreeRaw = data.is_free ?? ta.is_free ?? null;
      const minN = min != null ? Number.parseFloat(min) : null;
      const maxN = max != null ? Number.parseFloat(max) : null;
      if (minN != null || maxN != null || isFreeRaw != null) {
        const isFree =
          isFreeRaw === true || (minN === 0 && maxN === 0)
            ? true
            : isFreeRaw === false
              ? false
              : null;
        return {
          priceMin: minN,
          priceMax: maxN,
          currency: cur,
          isFree,
          notes: `EB API: min=${minN ?? "-"} max=${maxN ?? "-"} cur=${cur} free=${isFreeRaw ?? "?"}`,
        };
      }
    }
  }
  // HTML fallback via JSON-LD
  if (!event.source_url) return null;
  const html = await fetchTextWithTimeout(event.source_url);
  if (!html) return null;
  const offers = findJsonLdOffers(html);
  if (offers) {
    const isFree = offers.min === 0 && offers.max === 0 && offers.currency != null ? true : null;
    return {
      priceMin: offers.min,
      priceMax: offers.max,
      currency: offers.currency ?? "SGD",
      isFree,
      notes: `JSON-LD offers ${offers.min ?? "?"}–${offers.max ?? "?"} ${offers.currency ?? ""}`,
    };
  }
  return null;
}

async function extractMeetup(event: EventRow): Promise<Observed | null> {
  if (!event.source_url) return null;
  const html = await fetchTextWithTimeout(event.source_url);
  if (!html) return null;
  const offers = findJsonLdOffers(html);
  if (offers) {
    const isFree = offers.min === 0 && offers.max === 0 && offers.currency != null ? true : null;
    return {
      priceMin: offers.min,
      priceMax: offers.max,
      currency: offers.currency ?? "SGD",
      isFree,
      notes: `JSON-LD offers ${offers.min ?? "?"}–${offers.max ?? "?"} ${offers.currency ?? ""}`,
    };
  }
  // feeSettings inline JSON
  const feeMatch =
    /"feeSettings"\s*:\s*\{[^}]*"amount"\s*:\s*"?(\d+(?:\.\d+)?)"?[^}]*"currency"\s*:\s*"([A-Z]{3})"/i.exec(
      html,
    );
  if (feeMatch) {
    const amount = Number.parseFloat(feeMatch[1]);
    return {
      priceMin: amount,
      priceMax: amount,
      currency: feeMatch[2],
      isFree: amount === 0,
      notes: `feeSettings ${amount} ${feeMatch[2]}`,
    };
  }
  // Default: Meetup events without JSON-LD/feeSettings are typically free.
  // Be conservative — only mark as free if the page contains a free signal.
  if (/\bfree\b/i.test(html.slice(0, 200_000))) {
    return {
      priceMin: 0,
      priceMax: 0,
      currency: "SGD",
      isFree: true,
      notes: "No JSON-LD/feeSettings; 'free' keyword found in HTML",
    };
  }
  return null;
}

async function extractSistic(event: EventRow): Promise<Observed | null> {
  if (!event.source_url) return null;
  const html = await fetchTextWithTimeout(event.source_url);
  if (!html) return null;
  const priceMeta =
    /<meta\s+property=["']product:price:amount["']\s+content=["']([^"']+)["']/i.exec(html);
  const currencyMeta =
    /<meta\s+property=["']product:price:currency["']\s+content=["']([^"']+)["']/i.exec(html);
  if (priceMeta) {
    const n = Number.parseFloat(priceMeta[1]);
    if (Number.isFinite(n)) {
      return {
        priceMin: n,
        priceMax: n,
        currency: currencyMeta?.[1] ?? "SGD",
        isFree: n === 0,
        notes: `meta product:price:amount=${n}`,
      };
    }
  }
  const fromMatch = /From\s+SGD\s+(\d+(?:\.\d+)?)/i.exec(html);
  if (fromMatch) {
    const n = Number.parseFloat(fromMatch[1]);
    return {
      priceMin: n,
      priceMax: null,
      currency: "SGD",
      isFree: n === 0,
      notes: `"From SGD ${n}" string`,
    };
  }
  // Inline JSON: minPrice / lowPrice / fromPrice / etc.
  const inlineMatch =
    /"(?:minPrice|lowPrice|fromPrice|priceFrom|minimumPrice|price)"\s*:\s*"?(\d+(?:\.\d+)?)"?/i.exec(
      html,
    );
  if (inlineMatch) {
    const n = Number.parseFloat(inlineMatch[1]);
    if (Number.isFinite(n) && n > 0) {
      return {
        priceMin: n,
        priceMax: n,
        currency: "SGD",
        isFree: false,
        notes: `inline JSON price=${n}`,
      };
    }
  }
  return null;
}

// ---------- Verdict logic ----------

function classify(event: EventRow, observed: Observed | null): Verdict {
  if (!observed) return "UNKNOWN";

  const dbHasPrice = event.price_min != null || event.price_max != null;
  const obsHasPrice = observed.priceMin != null || observed.priceMax != null;

  // Both agree the event is free with no numeric price set on either side.
  if (!obsHasPrice && observed.isFree == null && event.is_free === true && !dbHasPrice) {
    return "MATCH";
  }

  if (!obsHasPrice && observed.isFree == null) return "UNKNOWN";

  const dbIsFree = event.is_free === true;
  const obsIsFree = observed.isFree === true;
  if (dbIsFree !== obsIsFree && observed.isFree != null) {
    if (dbIsFree && obsHasPrice && (observed.priceMin ?? 0) > 0) return "IS_FREE_MISMATCH";
    if (obsIsFree && dbHasPrice && ((event.price_min ?? 0) > 0 || (event.price_max ?? 0) > 0))
      return "IS_FREE_MISMATCH";
  }

  if (obsIsFree && dbIsFree && observed.priceMin === 0 && observed.priceMax === 0 && !dbHasPrice) {
    return "MATCH";
  }

  if (!dbHasPrice && obsHasPrice && !(observed.priceMin === 0 && observed.priceMax === 0)) {
    return "DB_MISSING";
  }

  if (dbHasPrice && obsHasPrice) {
    const dbMin = event.price_min ?? event.price_max ?? 0;
    const dbMax = event.price_max ?? event.price_min ?? 0;
    const obsMin = observed.priceMin ?? observed.priceMax ?? 0;
    const obsMax = observed.priceMax ?? observed.priceMin ?? 0;
    const minDiff = Math.abs(dbMin - obsMin);
    const maxDiff = Math.abs(dbMax - obsMax);
    if (minDiff <= PRICE_TOLERANCE && maxDiff <= PRICE_TOLERANCE) return "MATCH";
    return "DB_WRONG";
  }

  if (!dbHasPrice && !obsHasPrice) {
    if (observed.isFree === true && event.is_free === true) return "MATCH";
    if (observed.isFree === true && event.is_free !== true) return "IS_FREE_MISMATCH";
    return "UNKNOWN";
  }

  return "UNKNOWN";
}

// ---------- Per-source orchestration ----------

async function runSource(source: Source): Promise<Result[]> {
  const sample = await sampleEvents(source);
  if (sample.length === 0) {
    console.log(`[${source}] no upcoming events to sample`);
    return [];
  }
  console.log(`[${source}] sampled ${sample.length} events`);

  const results: Result[] = [];
  for (let i = 0; i < sample.length; i += CONCURRENCY) {
    const batch = sample.slice(i, i + CONCURRENCY);
    const settled = await Promise.all(
      batch.map(async (event): Promise<Result> => {
        const url = event.source_url ?? event.ticket_url;
        if (!url) {
          return {
            event,
            observed: null,
            verdict: "UNKNOWN",
            fetchedUrl: null,
            error: "no source_url",
          };
        }
        try {
          let observed: Observed | null;
          switch (source) {
            case "eventbrite":
              observed = await extractEventbrite(event);
              break;
            case "meetup":
              observed = await extractMeetup(event);
              break;
            case "sistic":
              observed = await extractSistic(event);
              break;
          }
          const verdict = classify(event, observed);
          return { event, observed, verdict, fetchedUrl: url };
        } catch (err) {
          return {
            event,
            observed: null,
            verdict: "UNKNOWN",
            fetchedUrl: url,
            error: (err as Error).message,
          };
        }
      }),
    );
    results.push(...settled);
  }
  return results;
}

// ---------- Reporting ----------

function summarise(source: Source, results: Result[]): SourceSummary {
  const s: SourceSummary = {
    source,
    total: results.length,
    match: 0,
    dbMissing: 0,
    dbWrong: 0,
    isFreeMismatch: 0,
    unknown: 0,
  };
  for (const r of results) {
    switch (r.verdict) {
      case "MATCH":
        s.match++;
        break;
      case "DB_MISSING":
        s.dbMissing++;
        break;
      case "DB_WRONG":
        s.dbWrong++;
        break;
      case "IS_FREE_MISMATCH":
        s.isFreeMismatch++;
        break;
      case "UNKNOWN":
        s.unknown++;
        break;
    }
  }
  return s;
}

function accuracy(s: SourceSummary): string {
  const denom = s.match + s.dbMissing + s.dbWrong + s.isFreeMismatch;
  if (denom === 0) return "n/a";
  return `${((s.match / denom) * 100).toFixed(1)}%`;
}

function fmtPrice(min: number | null | undefined, max: number | null | undefined): string {
  if (min == null && max == null) return "null";
  if (min != null && max != null && min !== max) return `${min}–${max}`;
  return String(min ?? max);
}

function takeawaysFor(source: Source, summary: SourceSummary, _results: Result[]): string[] {
  const out: string[] = [];
  const denom = summary.match + summary.dbMissing + summary.dbWrong + summary.isFreeMismatch;
  const acc = denom > 0 ? summary.match / denom : 0;

  if (denom === 0) {
    out.push(
      `All ${summary.total} samples returned UNKNOWN — fetch issues or no extractable price.`,
    );
  } else if (acc >= 0.95) {
    out.push(`Healthy: ${(acc * 100).toFixed(1)}% accuracy (${summary.match}/${denom}).`);
  } else if (acc >= 0.8) {
    out.push(`Acceptable: ${(acc * 100).toFixed(1)}% accuracy (${summary.match}/${denom}).`);
  } else {
    out.push(`Below threshold: ${(acc * 100).toFixed(1)}% accuracy (${summary.match}/${denom}).`);
  }
  if (summary.dbMissing >= 3) {
    out.push(
      `DB_MISSING ${summary.dbMissing}/${summary.total} — parser may be skipping price fields.`,
    );
  }
  if (summary.dbWrong >= 2) {
    out.push(
      `DB_WRONG ${summary.dbWrong}/${summary.total} — price drift since scrape; consider re-scraping more often.`,
    );
  }
  if (summary.isFreeMismatch >= 2) {
    out.push(`IS_FREE_MISMATCH ${summary.isFreeMismatch}/${summary.total} — is_free flag drifted.`);
  }
  if (summary.unknown >= summary.total / 2 && summary.total > 0) {
    out.push(
      `Heavy UNKNOWN (${summary.unknown}/${summary.total}) — extractor or fetch reliability needs attention for ${source}.`,
    );
  }
  return out;
}

function buildReport(perSource: Map<Source, Result[]>): { md: string; text: string } {
  const summaries = Array.from(perSource.entries()).map(([src, rs]) => summarise(src, rs));

  const lines: string[] = [];
  lines.push(`# Price accuracy audit (API slice) — ${TODAY}`);
  lines.push("");
  lines.push(
    `Sampled up to ${SAMPLE_SIZE} upcoming events per source from \`events\`, fetched the live page (or Eventbrite API when available), and compared DB price fields against observed values. Tolerance: ±${PRICE_TOLERANCE} SGD.`,
  );
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(
    "| Source | Sampled | MATCH | DB_MISSING | DB_WRONG | FREE_MISMATCH | UNKNOWN | Accuracy |",
  );
  lines.push("|---|---:|---:|---:|---:|---:|---:|---:|");
  for (const s of summaries) {
    lines.push(
      `| ${s.source} | ${s.total} | ${s.match} | ${s.dbMissing} | ${s.dbWrong} | ${s.isFreeMismatch} | ${s.unknown} | ${accuracy(s)} |`,
    );
  }
  lines.push("");
  lines.push(
    "**Legend:** MATCH = both null/free, OR DB price within ±$1 of observed AND is_free agrees. DB_MISSING = DB null but observed has a numeric price. DB_WRONG = both have prices but differ >$1. FREE_MISMATCH = is_free flag disagrees. UNKNOWN = fetch failed or no extractable price (excluded from accuracy denominator).",
  );
  lines.push("");

  // Per-source detail
  for (const [source, results] of perSource) {
    const summary = summaries.find((s) => s.source === source)!;
    const interesting = results.filter((r) => r.verdict !== "MATCH" && r.verdict !== "UNKNOWN");
    lines.push(`## ${source}`);
    lines.push("");
    if (interesting.length === 0) {
      lines.push(
        "_No DB_MISSING / DB_WRONG / FREE_MISMATCH — all sampled events match or were UNKNOWN._",
      );
    } else {
      lines.push(
        "| Verdict | Title | DB price | DB is_free | Observed price | Observed notes | URL |",
      );
      lines.push("|---|---|---|---|---|---|---|");
      for (const r of interesting) {
        const dbPrice =
          `${fmtPrice(r.event.price_min, r.event.price_max)} ${r.event.currency ?? ""}`.trim();
        const obsPrice = r.observed
          ? `${fmtPrice(r.observed.priceMin, r.observed.priceMax)} ${r.observed.currency ?? ""}`.trim()
          : "—";
        const notes = r.observed?.notes ?? r.error ?? "—";
        const title = r.event.title.replace(/\|/g, "\\|").slice(0, 80);
        const url = r.fetchedUrl ?? "—";
        lines.push(
          `| ${r.verdict} | ${title} | ${dbPrice || "null"} | ${r.event.is_free ?? "null"} | ${obsPrice || "null"} | ${notes.replace(/\|/g, "\\|").slice(0, 120)} | ${url} |`,
        );
      }
    }
    lines.push("");

    lines.push(`### Takeaways — ${source}`);
    lines.push("");
    const tks = takeawaysFor(source, summary, results);
    for (const t of tks) lines.push(`- ${t}`);
    lines.push("");
  }

  // Compact text summary for stdout
  const tlines: string[] = [];
  tlines.push(`Price audit (API slice) ${TODAY}`);
  tlines.push("");
  tlines.push("Source       Sampled  MATCH  MISS  WRONG  FREE_MM  UNK  Acc");
  for (const s of summaries) {
    tlines.push(
      `${s.source.padEnd(12)} ${String(s.total).padStart(7)} ${String(s.match).padStart(6)} ${String(s.dbMissing).padStart(5)} ${String(s.dbWrong).padStart(6)} ${String(s.isFreeMismatch).padStart(8)} ${String(s.unknown).padStart(4)}  ${accuracy(s)}`,
    );
  }

  return { md: lines.join("\n"), text: tlines.join("\n") };
}

// ---------- Main ----------

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  const perSource = new Map<Source, Result[]>();
  for (const source of SOURCES) {
    const t0 = Date.now();
    try {
      const results = await runSource(source);
      perSource.set(source, results);
      console.log(`[${source}] done in ${Date.now() - t0}ms`);
    } catch (err) {
      console.error(`[${source}] failed:`, (err as Error).message);
      perSource.set(source, []);
    }
  }

  const { md, text } = buildReport(perSource);
  await writeFile(OUT_PATH, md, "utf8");
  console.log(`\n[audit] wrote ${OUT_PATH}\n`);
  console.log(text);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
