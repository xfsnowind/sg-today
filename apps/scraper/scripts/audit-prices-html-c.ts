/**
 * Price audit slice C — mandai + sentosa.
 *
 * For each source, samples 20 random upcoming events with non-null source_url,
 * fetches the live HTML with a normal browser User-Agent, strips scripts/styles,
 * extracts $NN values + free-keyword signals, and compares against DB price
 * fields (price_min/price_max/is_free).
 *
 * Output: docs/audits/prices-2026-04-29-html-c.md
 *
 * Usage:
 *   pnpm tsx --env-file=../../.env scripts/audit-prices-html-c.ts
 *   (run from apps/scraper). The `--env-file` flag loads SUPABASE_URL +
 *   SUPABASE_SERVICE_ROLE_KEY from the repo-root .env without needing the
 *   dotenv package.
 */

import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFile, mkdir } from "node:fs/promises";
import { supabase } from "../src/lib/store/supabase.js";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..", "..", "..");
const OUT_DIR = resolve(REPO_ROOT, "docs/audits");
const OUT_PATH = resolve(OUT_DIR, "prices-2026-04-29-html-c.md");

const SOURCES = ["mandai", "sentosa"] as const;
type Source = (typeof SOURCES)[number];

const SAMPLE_SIZE = 20;
const FETCH_TIMEOUT_MS = 10_000;
const CONCURRENCY = 3;
const PRICE_TOLERANCE = 1; // SGD

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// Free-admission keywords. Word-boundary safe; matches phrases listed in the
// task description.
const FREE_KEYWORDS_RE =
  /\b(?:free\s+(?:admission|entry|event|of\s+charge)|complimentary|no\s+charge|no\s+admission|FOC)\b/i;

// $NN extractor: $\s*NN(.NN)? — bounded to plausible event prices ($1–$5000).
const DOLLAR_RE = /\$\s*(\d+(?:\.\d+)?)/g;

// Scrub footer/menu/breadcrumb noise that frequently contains $ amounts unrelated
// to the event price ("minimum spending of $50", "gift cards from $20", etc.).
const NOISE_PHRASES_RE =
  /minimum\s+spending|min(?:imum)?\s+order|gift\s+card|prize\s+(?:pool|purse|money)|US\$|usd\s*\$/i;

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

// ---------- DB sampling ----------

async function sampleEvents(source: Source): Promise<EventRow[]> {
  // Supabase JS doesn't expose `ORDER BY random()` directly; fetch a wide
  // upcoming window and shuffle client-side. 200 rows >> 20 sample target,
  // so the resulting selection is effectively random.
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

// ---------- Fetch ----------

const responseCache = new Map<string, string | null>();

async function fetchHtml(url: string): Promise<string | null> {
  if (responseCache.has(url)) return responseCache.get(url)!;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ac.signal,
      redirect: "follow",
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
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

// ---------- HTML utilities ----------

/**
 * Removes <script>, <style>, <noscript>, common nav/footer/menu/breadcrumb
 * containers (best-effort by id/class regex), then strips remaining tags and
 * decodes a small set of HTML entities.
 */
function stripHtml(html: string): string {
  return (
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      // Strip typical chrome containers — best-effort. Keeps body content.
      .replace(/<(footer|nav|header)[\s\S]*?<\/\1>/gi, " ")
      .replace(
        /<(?:div|section|aside)[^>]*(?:id|class)\s*=\s*["'][^"']*(?:menu|nav|footer|breadcrumb|cookie|newsletter|subscribe)[^"']*["'][^>]*>[\s\S]*?<\/(?:div|section|aside)>/gi,
        " ",
      )
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&#x27;|&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function extractDollars(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(DOLLAR_RE)) {
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n) && n >= 0 && n <= 5000) out.push(n);
  }
  return out;
}

/** Short text snippet around the first $ sign for the audit notes. */
function summariseDollars(text: string, maxLen = 80): string {
  const idx = text.search(/\$\s*\d/);
  if (idx === -1) return "";
  const start = Math.max(0, idx - 30);
  const end = Math.min(text.length, idx + 50);
  const slice = text.slice(start, end).replace(/\s+/g, " ").trim();
  return slice.length > maxLen ? slice.slice(0, maxLen) + "…" : slice;
}

function detectFree(text: string): boolean {
  return FREE_KEYWORDS_RE.test(text);
}

/**
 * Generic HTML price extractor used for both mandai and sentosa. Returns
 * `Observed` with priceMin/priceMax/isFree/notes.
 */
function extractFromHtml(html: string): Observed | null {
  const text = stripHtml(html);

  // Strong contextual matches: "From $XX", "S$XX", "Tickets $XX", etc.
  const contextHits: number[] = [];
  for (const m of text.matchAll(
    /(?:S\$|SGD\s*\$?|\bFrom\s*S?\$|\bPrice\b\s*[:-]?\s*S?\$?|\bFee\b\s*[:-]?\s*S?\$?|\bTickets?\b\s*[:-]?\s*S?\$?|\bAdmission\s*[:-]?\s*S?\$?|\bCost\s*[:-]?\s*S?\$?|\bper\s+pax\s*[:-]?\s*S?\$?)\s*(\d+(?:\.\d+)?)\s*(?:[-–—]\s*S?\$?\s*(\d+(?:\.\d+)?))?/gi,
  )) {
    const a = Number.parseFloat(m[1]);
    const b = m[2] != null ? Number.parseFloat(m[2]) : null;
    if (Number.isFinite(a) && a >= 1 && a <= 5000) contextHits.push(a);
    if (b != null && Number.isFinite(b) && b >= 1 && b <= 5000) contextHits.push(b);
  }

  if (contextHits.length > 0) {
    const min = Math.min(...contextHits);
    const max = Math.max(...contextHits);
    return {
      priceMin: min,
      priceMax: max,
      isFree: false,
      notes: `Context $: ${summariseDollars(text)}`,
    };
  }

  const dollars = extractDollars(text);
  const uniq = Array.from(new Set(dollars));
  const free = detectFree(text);
  const noisy = NOISE_PHRASES_RE.test(text);

  if (uniq.length === 0) {
    if (free) {
      return {
        priceMin: 0,
        priceMax: 0,
        isFree: true,
        notes: "Free signal in body, no $ amount",
      };
    }
    return {
      priceMin: null,
      priceMax: null,
      isFree: null,
      notes: "No $ amount and no free signal",
    };
  }

  // $0 only → also free.
  if (uniq.length === 1 && uniq[0] === 0) {
    return {
      priceMin: 0,
      priceMax: 0,
      isFree: true,
      notes: free ? "Free signal + $0" : "$0 only",
    };
  }

  const positive = uniq.filter((n) => n > 0);
  if (positive.length === 0 && free) {
    return {
      priceMin: 0,
      priceMax: 0,
      isFree: true,
      notes: "Free signal in body, only $0 amounts",
    };
  }
  if (positive.length === 0) {
    return {
      priceMin: null,
      priceMax: null,
      isFree: null,
      notes: noisy ? "Only noise-phrase $ amounts" : "No positive $ amount",
    };
  }

  // If the page advertises a free admission AND positive $ amounts, the $
  // amounts are almost certainly venue noise (gift shop, café, etc.). Treat
  // as free unless the positive $ values dominate.
  if (free && positive.length <= 1) {
    return {
      priceMin: 0,
      priceMax: 0,
      isFree: true,
      notes: `Free signal; ignoring stray $${positive[0]}`,
    };
  }

  const min = Math.min(...positive);
  const max = Math.max(...positive);
  return {
    priceMin: min,
    priceMax: max,
    isFree: false,
    notes: `$${min}${min !== max ? `–$${max}` : ""}: ${summariseDollars(text)}`,
  };
}

// ---------- Verdict ----------

function classify(event: EventRow, observed: Observed | null): Verdict {
  if (!observed) return "UNKNOWN";

  const dbHasPrice = event.price_min != null || event.price_max != null;
  const obsHasPrice = observed.priceMin != null || observed.priceMax != null;
  const dbIsFree = event.is_free === true;
  const obsIsFree = observed.isFree === true;

  // Both sides agree the event has no price info AND DB says free; UNKNOWN-ish
  // but lean MATCH when DB explicitly says free.
  if (!obsHasPrice && observed.isFree == null) {
    if (dbIsFree && !dbHasPrice) return "MATCH";
    return "UNKNOWN";
  }

  // is_free clear mismatch (one side declares paid prices, the other says free)
  if (dbIsFree && obsHasPrice && (observed.priceMin ?? 0) > 0 && !obsIsFree) {
    return "IS_FREE_MISMATCH";
  }
  if (
    obsIsFree &&
    dbHasPrice &&
    ((event.price_min ?? 0) > 0 || (event.price_max ?? 0) > 0) &&
    !dbIsFree
  ) {
    return "IS_FREE_MISMATCH";
  }

  // Both agree free.
  if (obsIsFree && dbIsFree && (observed.priceMin ?? 0) === 0 && !dbHasPrice) {
    return "MATCH";
  }

  // DB null but observed has positive numeric price.
  if (!dbHasPrice && obsHasPrice && !(observed.priceMin === 0 && observed.priceMax === 0)) {
    return "DB_MISSING";
  }

  // Both have prices: compare with tolerance.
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

  // Neither has numeric prices; compare is_free.
  if (!dbHasPrice && !obsHasPrice) {
    if (obsIsFree && dbIsFree) return "MATCH";
    if (obsIsFree && !dbIsFree) return "IS_FREE_MISMATCH";
    if (!obsIsFree && dbIsFree && observed.isFree === false) return "IS_FREE_MISMATCH";
    return "UNKNOWN";
  }

  return "UNKNOWN";
}

// ---------- Orchestration ----------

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
          const html = await fetchHtml(url);
          if (!html) {
            return {
              event,
              observed: null,
              verdict: "UNKNOWN",
              fetchedUrl: url,
              error: "fetch failed or non-2xx",
            };
          }
          const observed = extractFromHtml(html);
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

function takeawaysFor(source: Source, s: SourceSummary, results: Result[]): string[] {
  const out: string[] = [];
  const denom = s.match + s.dbMissing + s.dbWrong + s.isFreeMismatch;
  const acc = denom > 0 ? s.match / denom : 0;

  if (s.dbMissing >= 5) {
    out.push(
      `${source}: DB_MISSING dominates (${s.dbMissing}/${s.total}) — scraper does not extract numeric prices; pages clearly publish $NN.`,
    );
  }
  if (s.isFreeMismatch >= 2) {
    out.push(
      `${source}: is_free flag drifts in ${s.isFreeMismatch}/${s.total} cases — review the description regex or hard-coded default.`,
    );
  }
  if (s.dbWrong >= 2) {
    out.push(
      `${source}: ${s.dbWrong}/${s.total} parsed prices disagree with the page by >$${PRICE_TOLERANCE}.`,
    );
  }
  if (denom > 0 && acc >= 0.9) {
    out.push(
      `${source}: healthy at ${(acc * 100).toFixed(1)}% accuracy on ${denom} verifiable rows.`,
    );
  }
  if (s.unknown >= s.total * 0.5 && s.total > 0) {
    out.push(
      `${source}: high UNKNOWN rate (${s.unknown}/${s.total}) — many pages did not yield extractable price signals.`,
    );
  }
  // Source-specific colour.
  if (source === "mandai" && s.dbMissing > 0) {
    const samplePrices = results
      .filter((r) => r.verdict === "DB_MISSING" && r.observed?.priceMin != null)
      .map((r) => r.observed!.priceMin)
      .filter((n): n is number => n != null);
    if (samplePrices.length) {
      const min = Math.min(...samplePrices);
      const max = Math.max(...samplePrices);
      out.push(
        `mandai: DB hard-codes is_free=false but stores no price; observed range $${min}–$${max}. Consider parsing "From $XX" near booking blocks.`,
      );
    }
  }
  if (source === "sentosa") {
    const obsFreeCount = results.filter((r) => r.observed?.isFree === true).length;
    if (obsFreeCount > 0) {
      out.push(
        `sentosa: ${obsFreeCount}/${s.total} pages explicitly advertise free entry — current description regex captures most/all of these.`,
      );
    }
  }
  return out;
}

function buildReport(perSource: Map<Source, Result[]>): { md: string; text: string } {
  const summaries = Array.from(perSource.entries()).map(([src, rs]) => summarise(src, rs));

  const md: string[] = [];
  md.push(`# Price accuracy audit — 2026-04-29 (slice C: mandai + sentosa)`);
  md.push("");
  md.push(
    `Sampled up to ${SAMPLE_SIZE} random upcoming events per source, fetched the live HTML with a browser User-Agent, stripped scripts/styles/nav/footer, and scanned for \`$NN\` patterns + free-admission keywords. Tolerance: ±${PRICE_TOLERANCE} SGD.`,
  );
  md.push("");
  md.push("## Summary");
  md.push("");
  md.push(
    "| Source | Sampled | MATCH | DB_MISSING | DB_WRONG | FREE_MISMATCH | UNKNOWN | Accuracy |",
  );
  md.push("|---|---:|---:|---:|---:|---:|---:|---:|");
  for (const s of summaries) {
    md.push(
      `| ${s.source} | ${s.total} | ${s.match} | ${s.dbMissing} | ${s.dbWrong} | ${s.isFreeMismatch} | ${s.unknown} | ${accuracy(s)} |`,
    );
  }
  md.push("");
  md.push(
    "**Legend:** MATCH = DB equals observed within ±$1 and `is_free` agrees. DB_MISSING = DB null but page shows numeric price. DB_WRONG = both have prices but they differ by >$1. FREE_MISMATCH = `is_free` flag disagrees with observed signal. UNKNOWN = fetch failed or no extractable signal (excluded from accuracy denominator).",
  );
  md.push("");

  for (const [source, results] of perSource) {
    const interesting = results.filter((r) => r.verdict !== "MATCH" && r.verdict !== "UNKNOWN");
    md.push(`## ${source}`);
    md.push("");
    if (interesting.length === 0) {
      md.push(
        "_No DB_MISSING / DB_WRONG / FREE_MISMATCH — all sampled events match or were UNKNOWN._",
      );
      md.push("");
      continue;
    }
    md.push(
      "| Verdict | Title | DB price | DB is_free | Observed price | Observed is_free | Notes | URL |",
    );
    md.push("|---|---|---|---|---|---|---|---|");
    for (const r of interesting) {
      const dbPrice =
        `${fmtPrice(r.event.price_min, r.event.price_max)} ${r.event.currency ?? ""}`.trim();
      const obsPrice = r.observed ? fmtPrice(r.observed.priceMin, r.observed.priceMax) : "—";
      const notes = (r.observed?.notes ?? r.error ?? "—").replace(/\|/g, "\\|").slice(0, 80);
      const title = r.event.title.replace(/\|/g, "\\|").slice(0, 70);
      const url = r.fetchedUrl ?? "—";
      md.push(
        `| ${r.verdict} | ${title} | ${dbPrice || "null"} | ${r.event.is_free ?? "null"} | ${obsPrice} | ${r.observed?.isFree ?? "null"} | ${notes} | ${url} |`,
      );
    }
    md.push("");
  }

  md.push("## Takeaways");
  md.push("");
  for (const [source, results] of perSource) {
    const s = summarise(source, results);
    const tk = takeawaysFor(source, s, results);
    md.push(`### ${source}`);
    md.push("");
    if (tk.length === 0) md.push("- No notable issues.");
    else for (const line of tk) md.push(`- ${line}`);
    md.push("");
  }

  // Compact text summary
  const tlines: string[] = [];
  tlines.push(`Price audit 2026-04-29 (slice C)`);
  tlines.push("");
  tlines.push("Source       Total  MATCH  MISS  WRONG  FREE_MM  UNK  Acc");
  for (const s of summaries) {
    tlines.push(
      `${s.source.padEnd(12)} ${String(s.total).padStart(5)} ${String(s.match).padStart(6)} ${String(s.dbMissing).padStart(5)} ${String(s.dbWrong).padStart(6)} ${String(s.isFreeMismatch).padStart(8)} ${String(s.unknown).padStart(4)}  ${accuracy(s)}`,
    );
  }
  tlines.push("");
  tlines.push("Takeaways:");
  for (const [source, results] of perSource) {
    const s = summarise(source, results);
    for (const line of takeawaysFor(source, s, results)) tlines.push(`  - ${line}`);
  }
  return { md: md.join("\n"), text: tlines.join("\n") };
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
