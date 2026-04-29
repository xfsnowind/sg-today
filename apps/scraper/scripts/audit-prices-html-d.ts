/**
 * Price accuracy audit slice D — nlb + onepa only.
 *
 * Samples 20 random upcoming events with non-null source_url from each source,
 * fetches the live page, scrapes $-amounts and "free" signals from the page
 * text, and compares against the DB price_min/price_max/is_free fields.
 *
 * Output: docs/audits/prices-2026-04-29-html-d.md
 *
 * Usage:
 *   pnpm tsx apps/scraper/scripts/audit-prices-html-d.ts
 */

import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFile, mkdir } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

const TODAY = "2026-04-29";
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..", "..", "..");
const OUT_DIR = resolve(REPO_ROOT, "docs/audits");
const OUT_PATH = resolve(OUT_DIR, `prices-${TODAY}-html-d.md`);

const SOURCES = ["nlb", "onepa"] as const;
type Source = (typeof SOURCES)[number];

const SAMPLE_SIZE = 20;
const FETCH_TIMEOUT_MS = 10_000;
const CONCURRENCY = 3;
const PRICE_TOLERANCE = 1; // SGD

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const FREE_KEYWORDS_RE =
  /\b(?:free\s+(?:admission|entry|event|of\s+charge|attendance)|free!?|complimentary|no\s+charge|no\s+admission|no\s+fee|FOC)\b/i;
const DOLLAR_RE = /\$\s*(\d+(?:\.\d+)?)/g;
// Footer/menu/min-spend phrases where a $ amount is clearly NOT a ticket fee.
const PRICE_NOISE_PHRASES_RE =
  /minimum\s+spending|min(?:imum)?\s+order|gift\s+card|(?:from|over|above|under|below)\s+\$\d|prize\s+pool|prize\s+purse|US\$|usd\s*\$|s\$\d{4,}/i;

// ----- Supabase -----

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  throw new Error("Missing SUPABASE_URL/NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
}
const supabase = createClient(url, key, { auth: { persistSession: false } });

// ----- Types -----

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
  description: string | null;
}

interface Observed {
  priceMin: number | null;
  priceMax: number | null;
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

// ----- DB sampling -----

async function sampleEvents(source: Source): Promise<EventRow[]> {
  // Supabase JS doesn't support raw ORDER BY random(); fetch a wide upcoming
  // window then shuffle client-side.
  const { data, error } = await supabase
    .from("events")
    .select(
      "id, source, source_id, title, source_url, ticket_url, price_min, price_max, currency, is_free, description",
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

// ----- Fetch -----

async function fetchHtml(url: string): Promise<string | null> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: ac.signal,
      headers: {
        "User-Agent": BROWSER_UA,
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ----- HTML utilities -----

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/\s+/g, " ")
    .trim();
}

function summarise(text: string, anchorIdx: number, maxLen = 80): string {
  if (anchorIdx === -1) return "";
  const start = Math.max(0, anchorIdx - 30);
  const end = Math.min(text.length, anchorIdx + 60);
  const slice = text.slice(start, end).replace(/\s+/g, " ").trim();
  return slice.length > maxLen ? slice.slice(0, maxLen) + "..." : slice;
}

// OnePA detail pages are SPAs but inline a JSON state blob with the canonical
// minPrice/maxPrice for the event. Parse those before falling back to text.
function extractOnepaJsonPrices(html: string): Observed | null {
  // Pull every "minPrice":<n>,"maxPrice":<n> pair (there can be many — one per
  // ticket type — but they all roll up to the event-level min/max).
  const pairs = Array.from(
    html.matchAll(/"minPrice"\s*:\s*(-?\d+(?:\.\d+)?)\s*,\s*"maxPrice"\s*:\s*(-?\d+(?:\.\d+)?)/g),
  );
  if (pairs.length === 0) return null;
  const mins: number[] = [];
  const maxs: number[] = [];
  for (const m of pairs) {
    const a = Number.parseFloat(m[1]);
    const b = Number.parseFloat(m[2]);
    if (Number.isFinite(a) && a >= 0 && a <= 5000) mins.push(a);
    if (Number.isFinite(b) && b >= 0 && b <= 5000) maxs.push(b);
  }
  if (mins.length === 0 || maxs.length === 0) return null;
  const min = Math.min(...mins);
  const max = Math.max(...maxs);
  return {
    priceMin: min,
    priceMax: max,
    isFree: min === 0 && max === 0,
    notes: `OnePA inline JSON minPrice/maxPrice = ${min}/${max} (${pairs.length} ticket tiers)`,
  };
}

function extractFromHtml(html: string, source: Source): Observed | null {
  // Source-specific: OnePA inline JSON
  if (source === "onepa") {
    const j = extractOnepaJsonPrices(html);
    if (j) return j;
  }

  const text = stripHtml(html);
  if (!text) return null;

  // Look for $ amounts first
  const dollars: number[] = [];
  for (const m of text.matchAll(DOLLAR_RE)) {
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n) && n >= 0 && n <= 5000) dollars.push(n);
  }

  // Look for context-anchored fees ("Course Fee:", "Cost:", "Fee:", "Fees:", "Admission:")
  const contextHits: number[] = [];
  for (const m of text.matchAll(
    /(?:Course\s+Fee|Cost|Fees?|Admission|Price|Ticket\s+Price|Member\s+Fee|Non[- ]Member\s+Fee)\s*[:-]\s*(?:S?\$|SGD\s*\$?)?\s*(\d+(?:\.\d+)?)\s*(?:[-–—]\s*(?:S?\$|SGD\s*\$?)?\s*(\d+(?:\.\d+)?))?/gi,
  )) {
    const a = Number.parseFloat(m[1]);
    const b = m[2] != null ? Number.parseFloat(m[2]) : null;
    if (Number.isFinite(a) && a >= 0 && a <= 5000) contextHits.push(a);
    if (b != null && Number.isFinite(b) && b >= 0 && b <= 5000) contextHits.push(b);
  }

  const noisy = PRICE_NOISE_PHRASES_RE.test(text);
  const freeSignal = FREE_KEYWORDS_RE.test(text);
  const dollarIdx = text.search(/\$\s*\d/);

  // Prefer context hits over bare $-matches
  if (contextHits.length > 0) {
    const min = Math.min(...contextHits);
    const max = Math.max(...contextHits);
    const ctx =
      /(?:Course\s+Fee|Cost|Fees?|Admission|Price|Ticket\s+Price|Member\s+Fee|Non[- ]Member\s+Fee)\s*[:-]\s*(?:S?\$|SGD\s*\$?)?\s*\d/i.exec(
        text,
      );
    return {
      priceMin: min,
      priceMax: max,
      isFree: min === 0 && max === 0,
      notes: ctx ? summarise(text, ctx.index ?? -1) : `Fee: ${min}-${max}`,
    };
  }

  if (dollars.length > 0 && !noisy) {
    const min = Math.min(...dollars);
    const max = Math.max(...dollars);
    return {
      priceMin: min,
      priceMax: max,
      isFree: min === 0 && max === 0,
      notes: `$ in body: ${summarise(text, dollarIdx)}`,
    };
  }

  if (freeSignal) {
    const freeMatch = FREE_KEYWORDS_RE.exec(text);
    return {
      priceMin: 0,
      priceMax: 0,
      isFree: true,
      notes: freeMatch ? `Free: ${summarise(text, freeMatch.index)}` : "Free signal",
    };
  }

  // No signal at all
  return {
    priceMin: null,
    priceMax: null,
    isFree: null,
    notes: noisy
      ? "Only footer/min-spend $ amounts; no clear ticket price"
      : "No $ amount and no free signal found",
  };
}

// ----- Verdict -----

function classify(event: EventRow, observed: Observed | null): Verdict {
  if (!observed) return "UNKNOWN";

  const dbHasPrice = event.price_min != null || event.price_max != null;
  const obsHasPrice = observed.priceMin != null || observed.priceMax != null;

  // Both sides agree there's no fee and no $ amount -> MATCH
  if (!obsHasPrice && observed.isFree == null && event.is_free === true && !dbHasPrice) {
    return "MATCH";
  }

  // No info anywhere
  if (!obsHasPrice && observed.isFree == null) return "UNKNOWN";

  const dbIsFree = event.is_free === true;
  const obsIsFree = observed.isFree === true;

  // is_free disagreement with strong observed signal
  if (observed.isFree != null && dbIsFree !== obsIsFree) {
    if (dbIsFree && obsHasPrice && (observed.priceMin ?? 0) > 0) return "IS_FREE_MISMATCH";
    if (obsIsFree && dbHasPrice && ((event.price_min ?? 0) > 0 || (event.price_max ?? 0) > 0))
      return "IS_FREE_MISMATCH";
    if (dbIsFree && obsIsFree === false && (observed.priceMin ?? 0) > 0) return "IS_FREE_MISMATCH";
    if (!dbIsFree && obsIsFree && !dbHasPrice) return "IS_FREE_MISMATCH";
  }

  // Both free, both null prices -> MATCH
  if (obsIsFree && dbIsFree && observed.priceMin === 0 && observed.priceMax === 0 && !dbHasPrice) {
    return "MATCH";
  }

  // DB null, observed has non-zero -> DB_MISSING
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

// ----- Orchestration -----

async function runOne(event: EventRow): Promise<Result> {
  const url = event.source_url ?? event.ticket_url;
  if (!url) {
    return { event, observed: null, verdict: "UNKNOWN", fetchedUrl: null, error: "no source_url" };
  }
  try {
    const html = await fetchHtml(url);
    if (!html) {
      return { event, observed: null, verdict: "UNKNOWN", fetchedUrl: url, error: "fetch failed" };
    }
    const observed = extractFromHtml(html, event.source);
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
}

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
    const settled = await Promise.all(batch.map(runOne));
    results.push(...settled);
  }
  return results;
}

// ----- Reporting -----

function summariseSource(source: Source, results: Result[]): SourceSummary {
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
  if (min != null && max != null && min !== max) return `${min}-${max}`;
  return String(min ?? max);
}

function buildReport(perSource: Map<Source, Result[]>): { md: string; text: string } {
  const summaries = Array.from(perSource.entries()).map(([src, rs]) => summariseSource(src, rs));

  const lines: string[] = [];
  lines.push(`# Price accuracy audit (slice D: nlb + onepa) - ${TODAY}`);
  lines.push("");
  lines.push(
    `Sampled up to ${SAMPLE_SIZE} random upcoming events per source from \`events\` (with non-null \`source_url\`), fetched the live page with a browser UA, and compared DB price fields against observed text. Tolerance: ±${PRICE_TOLERANCE} SGD.`,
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
    "**Legend:** MATCH = DB equals observed within ±$1 and is_free agrees, or both null + is_free=true. DB_MISSING = DB null but page shows a numeric price. DB_WRONG = both have prices but they differ. FREE_MISMATCH = is_free flag disagrees with page. UNKNOWN = fetch failed or no extractable signal (excluded from accuracy denominator).",
  );
  lines.push("");

  // Per-source detail (non-MATCH, non-UNKNOWN)
  for (const [source, results] of perSource) {
    const interesting = results.filter((r) => r.verdict !== "MATCH" && r.verdict !== "UNKNOWN");
    lines.push(`## ${source}`);
    lines.push("");
    if (interesting.length === 0) {
      lines.push(
        "_No DB_MISSING / DB_WRONG / IS_FREE_MISMATCH events; all sampled either matched or were UNKNOWN._",
      );
      lines.push("");
      continue;
    }
    lines.push(
      "| Verdict | Title | DB price | DB is_free | Observed price | Observed is_free | Notes | URL |",
    );
    lines.push("|---|---|---|---|---|---|---|---|");
    for (const r of interesting) {
      const dbPrice = fmtPrice(r.event.price_min, r.event.price_max);
      const obsPrice = r.observed ? fmtPrice(r.observed.priceMin, r.observed.priceMax) : "-";
      const obsFree = r.observed?.isFree ?? "null";
      const notes = (r.observed?.notes ?? r.error ?? "-").replace(/\|/g, "\\|").slice(0, 100);
      const title = r.event.title.replace(/\|/g, "\\|").slice(0, 70);
      const url = r.fetchedUrl ?? "-";
      lines.push(
        `| ${r.verdict} | ${title} | ${dbPrice} | ${r.event.is_free ?? "null"} | ${obsPrice} | ${obsFree} | ${notes} | ${url} |`,
      );
    }
    lines.push("");
  }

  // Per-source takeaways
  lines.push("## Takeaways");
  lines.push("");
  for (const s of summaries) {
    const denom = s.match + s.dbMissing + s.dbWrong + s.isFreeMismatch;
    const acc = denom === 0 ? "n/a" : `${((s.match / denom) * 100).toFixed(1)}%`;
    const issues: string[] = [];
    if (s.dbMissing > 0) issues.push(`${s.dbMissing} DB_MISSING (page shows price, DB null)`);
    if (s.dbWrong > 0) issues.push(`${s.dbWrong} DB_WRONG (numeric mismatch >$${PRICE_TOLERANCE})`);
    if (s.isFreeMismatch > 0) issues.push(`${s.isFreeMismatch} is_free mismatch`);
    if (s.unknown > 0) issues.push(`${s.unknown} UNKNOWN (fetch/extract failed)`);
    lines.push(`### ${s.source}`);
    lines.push("");
    lines.push(`- Sampled ${s.total}, accuracy ${acc} (denom = ${denom})`);
    if (issues.length === 0) {
      lines.push(`- No issues detected in sample.`);
    } else {
      for (const i of issues) lines.push(`- ${i}`);
    }
    lines.push("");
  }

  // Compact text summary
  const tlines: string[] = [];
  tlines.push(`Price audit ${TODAY} (slice D: nlb + onepa)`);
  tlines.push("");
  tlines.push("Source       Sample  MATCH  MISS  WRONG  FREE_MM  UNK  Acc");
  for (const s of summaries) {
    tlines.push(
      `${s.source.padEnd(12)} ${String(s.total).padStart(6)} ${String(s.match).padStart(6)} ${String(s.dbMissing).padStart(5)} ${String(s.dbWrong).padStart(6)} ${String(s.isFreeMismatch).padStart(8)} ${String(s.unknown).padStart(4)}  ${accuracy(s)}`,
    );
  }

  return { md: lines.join("\n"), text: tlines.join("\n") };
}

// ----- Main -----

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
