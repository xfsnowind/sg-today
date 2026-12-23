/**
 * Price accuracy audit — HTML slice B (esplanade, sportshub, visitsg).
 *
 * For each of the 3 sources, samples 20 random upcoming events with a non-null
 * source_url, fetches the live page, and compares DB price fields against
 * generic-HTML extracted prices ($NN scrape + free-keyword detection).
 *
 * Output: docs/audits/prices-2026-04-29-html-b.md
 *
 * Usage:
 *   pnpm tsx --env-file=.env apps/scraper/scripts/audit-prices-html-b.ts
 */

import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFile, mkdir } from "node:fs/promises";
import { politeFetch } from "../src/lib/fetch/fetch.js";
import { supabase } from "../src/lib/store/supabase.js";

const TODAY = "2026-04-29";
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..", "..", "..");
const OUT_DIR = resolve(REPO_ROOT, "docs/audits");
const OUT_PATH = resolve(OUT_DIR, `prices-${TODAY}-html-b.md`);

const SOURCES = ["esplanade", "sportshub", "visitsg"] as const;

const SAMPLE_SIZE = 20;
const FETCH_TIMEOUT_MS = 10_000;
const CONCURRENCY = 3;
const PRICE_TOLERANCE = 1; // SGD

// Free-event signals
const FREE_KEYWORDS_RE =
  /\b(?:free\s+(?:admission|entry|event|of\s+charge)|free!?|complimentary|no\s+charge|FOC)\b/i;

// $NN matcher
const DOLLAR_RE = /\$\s*(\d+(?:\.\d+)?)/g;

// Phrases that should disqualify a $-amount from being treated as a ticket price.
const PRICE_NOISE_PHRASES_RE =
  /minimum\s+spending|min(?:imum)?\s+order|gift\s+card|prize\s+pool|prize\s+purse|US\$|usd\s*\$|s\$\d{4,}|whatsapp|\+65\s*\d|non-refundable\s+fee|administrative\s+fee|booking\s+fee|service\s+charge/i;

// Common UI labels we want to exclude (e.g. "$0" placeholders).
const UI_LABEL_HITS = new Set(["0"]);

interface EventRow {
  id: string;
  source: string;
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
  source: string;
  total: number;
  match: number;
  dbMissing: number;
  dbWrong: number;
  isFreeMismatch: number;
  unknown: number;
}

// ---------- DB sampling ----------

async function sampleEvents(source: string): Promise<EventRow[]> {
  // Supabase JS doesn't support raw ORDER BY random(); pull a generous window
  // of upcoming events with non-null source_url and shuffle client-side.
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

async function sampleVisitSg(): Promise<{
  source: string;
  rows: EventRow[];
}> {
  let rows = await sampleEvents("visitsg");
  if (rows.length > 0) return { source: "visitsg", rows };
  rows = await sampleEvents("stb");
  return { source: rows.length > 0 ? "stb" : "visitsg", rows };
}

// ---------- Fetch ----------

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

// ---------- HTML helpers ----------

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#?\w{1,6};/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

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
      // ignore malformed JSON-LD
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
      const c = (typeof off.priceCurrency === "string" ? off.priceCurrency : null) ?? null;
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

function summariseDollars(text: string, maxLen = 120): string {
  const idx = text.search(/\$\s*\d/);
  if (idx === -1) return "";
  const start = Math.max(0, idx - 30);
  const end = Math.min(text.length, idx + 90);
  const slice = text.slice(start, end).replace(/\s+/g, " ").trim();
  return slice.length > maxLen ? slice.slice(0, maxLen) + "…" : slice;
}

function detectFreeSignal(text: string): boolean {
  return FREE_KEYWORDS_RE.test(text);
}

// Generic HTML price extractor — JSON-LD first, then context-priced regex,
// then bare $NN with noise-phrase guard. Used by all 3 sources.
function extractGenericFromHtml(html: string): Observed | null {
  // 1) JSON-LD offers (cheap win for any schema.org Event/Product)
  const offers = findJsonLdOffers(html);
  if (offers && (offers.min != null || offers.max != null)) {
    return {
      priceMin: offers.min,
      priceMax: offers.max,
      currency: offers.currency ?? "SGD",
      isFree: offers.min === 0 && offers.max === 0,
      notes:
        `JSON-LD offers ${offers.min ?? "?"}–${offers.max ?? "?"} ${offers.currency ?? ""}`.trim(),
    };
  }

  // 2) meta property tags
  const priceMetaMatch =
    /<meta\s+(?:property|name)=["'](?:product:price:amount|og:price:amount)["']\s+content=["']([^"']+)["']/i.exec(
      html,
    );
  if (priceMetaMatch) {
    const n = Number.parseFloat(priceMetaMatch[1]);
    if (Number.isFinite(n)) {
      return {
        priceMin: n,
        priceMax: n,
        currency: "SGD",
        isFree: n === 0,
        notes: `meta product:price:amount=${n}`,
      };
    }
  }

  const text = stripHtml(html);

  // 2.5) High-confidence "Price S$NN - S$MM" / "Price S$NN" sentences — used by
  // thekallang.com.sg (sportshub) ticket panels. Anchor on the literal "Price"
  // label so we don't catch refund fees ("non-refundable fee of S$10 per item").
  const priceLabelMatch =
    /\bPrice\b\s*[:-]?\s*S?\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:[-–—to]+\s*S?\$\s*(\d+(?:,\d{3})*(?:\.\d+)?))?/i.exec(
      text,
    );
  if (priceLabelMatch) {
    const a = Number.parseFloat(priceLabelMatch[1].replace(/,/g, ""));
    const b =
      priceLabelMatch[2] != null ? Number.parseFloat(priceLabelMatch[2].replace(/,/g, "")) : null;
    if (Number.isFinite(a) && a >= 1 && a <= 5000) {
      const min = a;
      const max = b != null && Number.isFinite(b) ? b : a;
      return {
        priceMin: min,
        priceMax: max,
        currency: "SGD",
        isFree: false,
        notes: `"Price S$" label: ${summariseDollars(text)}`,
      };
    }
  }

  // 3) Context-priced matches (S$, SGD, "Price", "From SGD", "Tickets from $")
  const contextHits: number[] = [];
  for (const m of text.matchAll(
    /(?:S\$|SGD\s*\$?|\bPrice\b\s*[:-]?\s*S?\$?|\bFee\b\s*[:-]?\s*S?\$?|\bTickets?\b\s*[:-]?\s*\$?\s*from\s*S?\$?|\bFrom\b\s*S?\$\s*|\bAdmission\s*[:-]?\s*S?\$?|\bCost\s*[:-]?\s*S?\$?|\bonwards?\b\s*from\s*\$|\$\s*(?:\d+(?:\.\d+)?)\s*onwards?)\s*(\d+(?:\.\d+)?)?(?:\s*[-–—]\s*S?\$?\s*(\d+(?:\.\d+)?))?/gi,
  )) {
    const a = m[1] != null ? Number.parseFloat(m[1]) : NaN;
    const b = m[2] != null ? Number.parseFloat(m[2]) : NaN;
    if (Number.isFinite(a) && a >= 1 && a <= 5000) contextHits.push(a);
    if (Number.isFinite(b) && b >= 1 && b <= 5000) contextHits.push(b);
  }
  // Also pick up "$XX onwards" and "$XX — $YY" without leading keyword
  for (const m of text.matchAll(
    /\$\s*(\d+(?:\.\d+)?)\s*(?:[-–—]\s*\$?\s*(\d+(?:\.\d+)?)\s*)?onwards?/gi,
  )) {
    const a = Number.parseFloat(m[1]);
    const b = m[2] != null ? Number.parseFloat(m[2]) : NaN;
    if (Number.isFinite(a) && a >= 1 && a <= 5000) contextHits.push(a);
    if (Number.isFinite(b) && b >= 1 && b <= 5000) contextHits.push(b);
  }

  if (contextHits.length > 0) {
    const min = Math.min(...contextHits);
    const max = Math.max(...contextHits);
    return {
      priceMin: min,
      priceMax: max,
      currency: "SGD",
      isFree: false,
      notes: `Context-priced: ${summariseDollars(text)}`,
    };
  }

  // 4) Bare $NN scan (with UI-label / noise-phrase filters)
  const noisy = PRICE_NOISE_PHRASES_RE.test(text);
  const dollars: number[] = [];
  for (const m of text.matchAll(DOLLAR_RE)) {
    const raw = m[1];
    if (UI_LABEL_HITS.has(raw)) continue;
    const n = Number.parseFloat(raw);
    if (!Number.isFinite(n)) continue;
    if (n < 1 || n > 5000) continue; // strip "$0" / "$9999" placeholders
    dollars.push(n);
  }

  const isFree = detectFreeSignal(text);

  if (dollars.length === 0 || noisy) {
    if (isFree) {
      return {
        priceMin: 0,
        priceMax: 0,
        currency: "SGD",
        isFree: true,
        notes: noisy
          ? "Free signal; $ amounts present only in noise/footer context"
          : "Free signal in body, no $ amount",
      };
    }
    return {
      priceMin: null,
      priceMax: null,
      currency: null,
      isFree: null,
      notes: noisy
        ? "No clear price context; only footer/noise $ amounts found"
        : "No $ amount and no free signal found",
    };
  }

  const min = Math.min(...dollars);
  const max = Math.max(...dollars);
  return {
    priceMin: min,
    priceMax: max,
    currency: "SGD",
    isFree: min === 0 && max === 0,
    notes: `Body $ scan: ${summariseDollars(text)}`,
  };
}

async function extractFromUrl(url: string): Promise<Observed | null> {
  const html = await fetchTextWithTimeout(url);
  if (!html) return null;
  return extractGenericFromHtml(html);
}

// ---------- Verdict logic ----------

function classify(event: EventRow, observed: Observed | null): Verdict {
  if (!observed) return "UNKNOWN";

  const dbHasPrice = event.price_min != null || event.price_max != null;
  const obsHasPrice = observed.priceMin != null || observed.priceMax != null;

  // No signal anywhere — UNKNOWN
  if (!obsHasPrice && observed.isFree == null) return "UNKNOWN";

  // is_free divergence with clear evidence
  const dbIsFree = event.is_free === true;
  const obsIsFree = observed.isFree === true;
  if (dbIsFree !== obsIsFree && observed.isFree != null) {
    if (dbIsFree && obsHasPrice && (observed.priceMin ?? 0) > 0) return "IS_FREE_MISMATCH";
    if (obsIsFree && dbHasPrice && ((event.price_min ?? 0) > 0 || (event.price_max ?? 0) > 0))
      return "IS_FREE_MISMATCH";
    // DB hard-codes is_free=false but page clearly says free with no contradicting $ → flag
    if (!dbIsFree && obsIsFree && !obsHasPrice) return "IS_FREE_MISMATCH";
  }

  // Both agree free
  if (obsIsFree && dbIsFree && observed.priceMin === 0 && observed.priceMax === 0 && !dbHasPrice) {
    return "MATCH";
  }

  // DB null + observed numeric → DB_MISSING
  if (!dbHasPrice && obsHasPrice && !(observed.priceMin === 0 && observed.priceMax === 0)) {
    return "DB_MISSING";
  }

  // Both numeric — compare with tolerance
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

  // Both null — rely on is_free agreement
  if (!dbHasPrice && !obsHasPrice) {
    if (observed.isFree === true && event.is_free === true) return "MATCH";
    if (observed.isFree === true && event.is_free !== true) return "IS_FREE_MISMATCH";
    return "UNKNOWN";
  }

  return "UNKNOWN";
}

// ---------- Per-source orchestration ----------

async function runSource(source: string, rows: EventRow[]): Promise<Result[]> {
  if (rows.length === 0) {
    console.log(`[${source}] no upcoming events to sample`);
    return [];
  }
  console.log(`[${source}] sampled ${rows.length} events`);

  const results: Result[] = [];

  for (let i = 0; i < rows.length; i += CONCURRENCY) {
    const batch = rows.slice(i, i + CONCURRENCY);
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
          const observed = await extractFromUrl(url);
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

function summarise(source: string, results: Result[]): SourceSummary {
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

function buildTakeaways(summaries: SourceSummary[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const s of summaries) {
    const parts: string[] = [];
    if (s.total === 0) {
      parts.push("No upcoming events sampled.");
    } else if (s.unknown === s.total) {
      parts.push(
        `All ${s.total} events UNKNOWN — page text rarely surfaces a price (likely aggregator / external booking).`,
      );
    } else {
      parts.push(`Sample of ${s.total}, accuracy ${accuracy(s)} (denom ${denom}).`);
      if (s.dbMissing > 0) {
        parts.push(
          `${s.dbMissing} DB_MISSING — page exposes a numeric price the scraper isn't capturing.`,
        );
      }
      if (s.dbWrong > 0) {
        parts.push(`${s.dbWrong} DB_WRONG (parser drift).`);
      }
      if (s.isFreeMismatch > 0) {
        parts.push(
          `${s.isFreeMismatch} IS_FREE_MISMATCH — DB hard-codes is_free=false but page says free.`,
        );
      }
      if (s.unknown > 0) {
        parts.push(`${s.unknown} UNKNOWN — page didn't surface a clear price signal.`);
      }
    }
    map.set(s.source, parts.join(" "));
  }
  return map;
}

function buildReport(perSource: Array<{ source: string; results: Result[] }>): {
  md: string;
  text: string;
} {
  const summaries = perSource.map(({ source, results }) => summarise(source, results));

  const takeawaysMap = buildTakeaways(summaries);

  const lines: string[] = [];
  lines.push(`# Price accuracy audit — ${TODAY} (HTML slice B)`);
  lines.push("");
  lines.push(
    `Sources: \`esplanade\`, \`sportshub\`, \`visitsg\`. All three currently hard-code \`is_free=false\` with null \`price_min\` / \`price_max\` in the DB. Sampled up to ${SAMPLE_SIZE} random upcoming events per source with a non-null \`source_url\`, fetched the live page, and ran a generic-HTML price extractor (JSON-LD → meta tags → context regex → bare $NN). Tolerance: ±${PRICE_TOLERANCE} SGD.`,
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
    "**Legend:** MATCH = DB equals observed within ±$1 and `is_free` agrees, OR DB null and observed has no signal. DB_MISSING = DB null but page shows a numeric price. DB_WRONG = both have prices but they differ. FREE_MISMATCH = `is_free` flag disagrees with page. UNKNOWN = page didn't return price info or fetch failed (excluded from accuracy denominator).",
  );
  lines.push("");

  for (const { source, results } of perSource) {
    const interesting = results.filter((r) => r.verdict !== "MATCH" && r.verdict !== "UNKNOWN");
    lines.push(`## ${source}`);
    lines.push("");
    lines.push(`**Takeaway:** ${takeawaysMap.get(source) ?? "—"}`);
    lines.push("");
    if (interesting.length === 0) {
      lines.push(
        "_No DB_MISSING / DB_WRONG / FREE_MISMATCH events. All sampled events are MATCH or UNKNOWN._",
      );
      lines.push("");
      continue;
    }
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
    lines.push("");
  }

  // Compact text summary for stdout
  const tlines: string[] = [];
  tlines.push(`Price audit ${TODAY} — HTML slice B`);
  tlines.push("");
  tlines.push("Source       Total  MATCH  MISS  WRONG  FREE_MM  UNK  Acc");
  for (const s of summaries) {
    tlines.push(
      `${s.source.padEnd(12)} ${String(s.total).padStart(5)} ${String(s.match).padStart(6)} ${String(s.dbMissing).padStart(5)} ${String(s.dbWrong).padStart(6)} ${String(s.isFreeMismatch).padStart(8)} ${String(s.unknown).padStart(4)}  ${accuracy(s)}`,
    );
  }
  tlines.push("");
  tlines.push("Takeaways:");
  for (const s of summaries) {
    tlines.push(`  - ${s.source}: ${takeawaysMap.get(s.source) ?? "—"}`);
  }

  return { md: lines.join("\n"), text: tlines.join("\n") };
}

// ---------- Main ----------

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  const perSource: Array<{ source: string; results: Result[] }> = [];

  for (const sourceKey of SOURCES) {
    let source: string = sourceKey;
    let rows: EventRow[];
    if (sourceKey === "visitsg") {
      const sampled = await sampleVisitSg();
      source = sampled.source;
      rows = sampled.rows;
    } else {
      rows = await sampleEvents(sourceKey);
    }
    const t0 = Date.now();
    try {
      const results = await runSource(source, rows);
      perSource.push({ source, results });
      const ms = Date.now() - t0;
      console.log(`[${source}] done in ${ms}ms`);
    } catch (err) {
      console.error(`[${source}] failed:`, (err as Error).message);
      perSource.push({ source, results: [] });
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
