/**
 * Price audit slice A — natgallery, nparks, gbtb.
 *
 * For each of the 3 sources, samples 20 random upcoming events from
 * `events` (ORDER BY random() LIMIT 20 via `random_events` SQL view if
 * available; falls back to a window-shuffle), fetches the live HTML for
 * `source_url`, and compares DB price fields against what the page reports.
 *
 * Output: docs/audits/prices-<YYYY-MM-DD>-html-a.md
 *
 * Usage:
 *   pnpm tsx apps/scraper/scripts/audit-prices-html-a.ts
 */

// .env loaded via tsx --env-file flag in the run command.
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFile, mkdir } from "node:fs/promises";
import { politeFetch } from "../src/lib/fetch/fetch.js";
import { supabase } from "../src/lib/store/supabase.js";
import { extractTicketBlock, parseTicketPrice } from "../src/lib/handlers/natgallery-ticket.js";

const TODAY = new Date().toISOString().slice(0, 10);
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..", "..", "..");
const OUT_DIR = resolve(REPO_ROOT, "docs/audits");
const OUT_PATH = resolve(OUT_DIR, `prices-${TODAY}-html-a.md`);

const SOURCES = ["natgallery", "nparks", "gbtb"] as const;
type Source = (typeof SOURCES)[number];

const SAMPLE_SIZE = 20;
const FETCH_TIMEOUT_MS = 10_000;
const CONCURRENCY = 3;
const PRICE_TOLERANCE = 1; // SGD

const FREE_KEYWORDS_RE =
  /\b(?:free\s+(?:admission|entry|event|of\s+charge)|complimentary|no\s+charge|FOC)\b/i;
const DOLLAR_RE = /\$\s*(\d+(?:\.\d+)?)/g;
// Phrases where a $ amount is NOT the event price — phone numbers,
// addresses, footer noise.
const NOISE_RE =
  /minimum\s+spending|gift\s+card|US\$|usd\s*\$|\b\d{3,4}\s*\$\b|tel:\s*\+?\d|whatsapp/i;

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
  // Supabase JS doesn't support `ORDER BY random()` directly, so fetch
  // an upcoming window of 200 and shuffle client-side.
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

async function fetchTextWithTimeout(url: string): Promise<string | null> {
  if (responseCache.has(url)) return responseCache.get(url)!;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await politeFetch(url, {
      acceptHtml: true,
      signal: ac.signal,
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
    .replace(/\s+/g, " ")
    .trim();
}

function extractDollarsContextual(text: string): {
  prices: number[];
  snippets: string[];
} {
  const prices: number[] = [];
  const snippets: string[] = [];
  for (const m of text.matchAll(DOLLAR_RE)) {
    const n = Number.parseFloat(m[1]);
    if (!Number.isFinite(n) || n < 1 || n > 5000) continue;
    const idx = m.index ?? 0;
    const start = Math.max(0, idx - 40);
    const end = Math.min(text.length, idx + 40);
    const snippet = text.slice(start, end);
    if (NOISE_RE.test(snippet)) continue;
    prices.push(n);
    if (snippets.length < 3) snippets.push(snippet.trim());
  }
  return { prices, snippets };
}

function detectFreeSignal(text: string): boolean {
  return FREE_KEYWORDS_RE.test(text);
}

function summariseSnippet(snippet: string, maxLen = 100): string {
  const s = snippet.replace(/\s+/g, " ").trim();
  return s.length > maxLen ? s.slice(0, maxLen) + "…" : s;
}

// ---------- Per-source extractors ----------

async function extractNatGallery(event: EventRow): Promise<Observed | null> {
  if (!event.source_url) return null;
  const html = await fetchTextWithTimeout(event.source_url);
  if (!html) return null;

  const block = extractTicketBlock(html);
  if (block) {
    const lower = block.toLowerCase();
    const isFreeBlock = /\bfree\b|complimentary|no charge/.test(lower) && !/\$/.test(block);
    const parsed = parseTicketPrice(block);
    if (parsed) {
      return {
        priceMin: parsed.min,
        priceMax: parsed.max,
        currency: parsed.currency,
        isFree: parsed.min === 0,
        notes: `Ticket block: ${summariseSnippet(block)}`,
      };
    }
    if (isFreeBlock) {
      return {
        priceMin: 0,
        priceMax: 0,
        currency: "SGD",
        isFree: true,
        notes: `Ticket block (free): ${summariseSnippet(block)}`,
      };
    }
  }

  // No Ticket block — fall back to body grep
  const text = stripHtml(html);
  const { prices, snippets } = extractDollarsContextual(text);
  const isFree = detectFreeSignal(text);

  if (prices.length > 0) {
    return {
      priceMin: Math.min(...prices),
      priceMax: Math.max(...prices),
      currency: "SGD",
      isFree: false,
      notes: `Body $: ${summariseSnippet(snippets[0] ?? "")}`,
    };
  }
  if (isFree) {
    return {
      priceMin: 0,
      priceMax: 0,
      currency: "SGD",
      isFree: true,
      notes: "Body free signal, no $ found",
    };
  }
  return {
    priceMin: null,
    priceMax: null,
    currency: null,
    isFree: null,
    notes: "No ticket block, no $ amount, no free signal",
  };
}

async function extractNparks(event: EventRow): Promise<Observed | null> {
  if (!event.source_url) return null;
  const html = await fetchTextWithTimeout(event.source_url);
  if (!html) return null;

  // Hero "cost" pill: <div class="event-card-type-cost">…<span>$XX</span></div>
  // The FIRST occurrence is the current event's own pill; subsequent ones are
  // sidebar cross-promo cards.
  const match = /<div[^>]*event-card-type-cost[^>]*>([\s\S]*?)<\/div>/i.exec(html);
  if (match) {
    const text = match[1]
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (/\bfree\b/i.test(text) && !/\$/.test(text)) {
      return {
        priceMin: 0,
        priceMax: 0,
        currency: "SGD",
        isFree: true,
        notes: `cost pill: ${summariseSnippet(text)}`,
      };
    }
    const dollar = Array.from(text.matchAll(/\$\s*(\d+(?:\.\d+)?)/g)).map((m) =>
      Number.parseFloat(m[1]),
    );
    if (dollar.length > 0) {
      return {
        priceMin: Math.min(...dollar),
        priceMax: Math.max(...dollar),
        currency: "SGD",
        isFree: false,
        notes: `cost pill: ${summariseSnippet(text)}`,
      };
    }
  }

  // Body fallback
  const text = stripHtml(html);
  const { prices, snippets } = extractDollarsContextual(text);
  const isFree = detectFreeSignal(text);

  if (prices.length > 0) {
    return {
      priceMin: Math.min(...prices),
      priceMax: Math.max(...prices),
      currency: "SGD",
      isFree: false,
      notes: `Body $: ${summariseSnippet(snippets[0] ?? "")}`,
    };
  }
  if (isFree) {
    return {
      priceMin: 0,
      priceMax: 0,
      currency: "SGD",
      isFree: true,
      notes: "Body free signal, no cost pill",
    };
  }
  return {
    priceMin: null,
    priceMax: null,
    currency: null,
    isFree: null,
    notes: "No cost pill, no $ amount, no free signal",
  };
}

async function extractGbtb(event: EventRow): Promise<Observed | null> {
  if (!event.source_url) return null;
  const html = await fetchTextWithTimeout(event.source_url);
  if (!html) return null;

  const text = stripHtml(html);

  // Free-admission style phrases first (before $ extraction)
  const freeRe = /\b(?:free\s+(?:admission|entry|event)|complimentary|no\s+charge|free\s*!?)\b/i;
  const freeMatch = freeRe.exec(text);

  // Pull "From $XX", "$XX per pax", "$XX onwards" patterns explicitly
  const fromMatch = /\bFrom\s+(?:S?\$|SGD\s*\$?)\s*(\d+(?:\.\d+)?)/i.exec(text);
  const perPaxMatch = /\$\s*(\d+(?:\.\d+)?)\s*(?:per\s+(?:pax|person|adult|child)|onwards)/i.exec(
    text,
  );

  const { prices, snippets } = extractDollarsContextual(text);

  if (fromMatch) {
    const n = Number.parseFloat(fromMatch[1]);
    return {
      priceMin: n,
      priceMax: prices.length > 0 ? Math.max(...prices) : n,
      currency: "SGD",
      isFree: false,
      notes: `"From $${n}" pattern; snippet: ${summariseSnippet(snippets[0] ?? "")}`,
    };
  }

  if (perPaxMatch) {
    const n = Number.parseFloat(perPaxMatch[1]);
    return {
      priceMin: n,
      priceMax: prices.length > 0 ? Math.max(...prices) : n,
      currency: "SGD",
      isFree: false,
      notes: `"$${n} per pax/onwards"; snippet: ${summariseSnippet(snippets[0] ?? "")}`,
    };
  }

  if (prices.length > 0) {
    return {
      priceMin: Math.min(...prices),
      priceMax: Math.max(...prices),
      currency: "SGD",
      isFree: false,
      notes: `Body $: ${summariseSnippet(snippets[0] ?? "")}`,
    };
  }

  if (freeMatch) {
    const idx = freeMatch.index ?? 0;
    const slice = text.slice(Math.max(0, idx - 30), Math.min(text.length, idx + 60));
    return {
      priceMin: 0,
      priceMax: 0,
      currency: "SGD",
      isFree: true,
      notes: `Free signal: ${summariseSnippet(slice)}`,
    };
  }

  return {
    priceMin: null,
    priceMax: null,
    currency: null,
    isFree: null,
    notes: "No $ amount, no free signal",
  };
}

// ---------- Verdict ----------

function classify(event: EventRow, observed: Observed | null): Verdict {
  if (!observed) return "UNKNOWN";

  const dbHasPrice = event.price_min != null || event.price_max != null;
  const obsHasPrice = observed.priceMin != null || observed.priceMax != null;

  // DB says free, observed has no price signal → MATCH (page legitimately silent on price).
  if (!obsHasPrice && observed.isFree == null && event.is_free === true && !dbHasPrice) {
    return "MATCH";
  }

  // No info anywhere → UNKNOWN.
  if (!obsHasPrice && observed.isFree == null) return "UNKNOWN";

  const dbIsFree = event.is_free === true;
  const obsIsFree = observed.isFree === true;
  if (dbIsFree !== obsIsFree && observed.isFree != null) {
    if (dbIsFree && obsHasPrice && (observed.priceMin ?? 0) > 0) return "IS_FREE_MISMATCH";
    if (obsIsFree && dbHasPrice && ((event.price_min ?? 0) > 0 || (event.price_max ?? 0) > 0))
      return "IS_FREE_MISMATCH";
  }

  // Both agree free, no DB price.
  if (obsIsFree && dbIsFree && observed.priceMin === 0 && observed.priceMax === 0 && !dbHasPrice) {
    return "MATCH";
  }

  // DB null but observed has numeric price → DB_MISSING.
  if (!dbHasPrice && obsHasPrice && !(observed.priceMin === 0 && observed.priceMax === 0)) {
    return "DB_MISSING";
  }

  // Both have prices → ±1 SGD compare.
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
          let observed: Observed | null;
          switch (source) {
            case "natgallery":
              observed = await extractNatGallery(event);
              break;
            case "nparks":
              observed = await extractNparks(event);
              break;
            case "gbtb":
              observed = await extractGbtb(event);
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

function takeawaysFor(source: Source, s: SourceSummary, _results: Result[]): string[] {
  const out: string[] = [];
  const denom = s.match + s.dbMissing + s.dbWrong + s.isFreeMismatch;
  const acc = denom > 0 ? s.match / denom : null;

  if (acc !== null) {
    if (acc >= 0.9)
      out.push(`Healthy: ${(acc * 100).toFixed(1)}% accuracy on ${denom} judgable events.`);
    else if (acc >= 0.6)
      out.push(`Mid-tier: ${(acc * 100).toFixed(1)}% accuracy — see issue table.`);
    else out.push(`Weak: ${(acc * 100).toFixed(1)}% accuracy — needs parser work.`);
  } else {
    out.push(`No judgable signal on this run (${s.total} sampled, all UNKNOWN).`);
  }

  if (s.dbMissing >= 3) {
    out.push(`DB_MISSING ${s.dbMissing}/${s.total}: scraper isn't pulling visible $ amounts.`);
  }
  if (s.dbWrong >= 2) {
    out.push(`DB_WRONG ${s.dbWrong}/${s.total}: stored price diverges from page.`);
  }
  if (s.isFreeMismatch >= 2) {
    out.push(`IS_FREE_MISMATCH ${s.isFreeMismatch}/${s.total}: is_free flag drift.`);
  }
  if (s.unknown >= 5) {
    out.push(`UNKNOWN ${s.unknown}/${s.total}: many pages don't expose price clearly.`);
  }

  // Source-specific colour
  if (source === "natgallery") {
    out.push(
      "natgallery has an active price extractor (Ticket Information block); body-grep fallback should rarely trigger.",
    );
  } else if (source === "nparks") {
    out.push(
      "nparks DB stores no price today (only is_free). DB_MISSING here = candidates for a new parser using the event-card-type-cost pill.",
    );
  } else if (source === "gbtb") {
    out.push(
      "gbtb DB stores no price today. DB_MISSING here = candidates for description-text price extraction.",
    );
  }

  return out;
}

function buildReport(perSource: Map<Source, Result[]>): { md: string; text: string } {
  const summaries = Array.from(perSource.entries()).map(([src, rs]) => summarise(src, rs));

  const lines: string[] = [];
  lines.push(`# Price audit slice A — ${TODAY}`);
  lines.push("");
  lines.push(
    `Sampled up to ${SAMPLE_SIZE} upcoming events per source from \`events\` (random selection from a 200-row upcoming window), fetched the live page, and compared DB price fields against what the page reports. Tolerance: ±${PRICE_TOLERANCE} SGD.`,
  );
  lines.push("");
  lines.push(
    "Sources covered: **natgallery** (has price extractor — verifying), **nparks** (DB lacks price column today), **gbtb** (DB lacks price column today).",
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
    "**Legend:** MATCH = DB equals observed within ±$1 and `is_free` agrees, OR both agree no price exists. DB_MISSING = DB null/no price, page shows a numeric price. DB_WRONG = both have prices that differ > $1. FREE_MISMATCH = `is_free` flag disagrees with page. UNKNOWN = page didn't expose price info or fetch failed (excluded from accuracy denominator).",
  );
  lines.push("");

  for (const [source, results] of perSource) {
    lines.push(`## ${source}`);
    lines.push("");
    const interesting = results.filter((r) => r.verdict !== "MATCH" && r.verdict !== "UNKNOWN");
    if (interesting.length === 0) {
      lines.push(
        "_No DB_MISSING / DB_WRONG / FREE_MISMATCH — sampled events all match or were UNKNOWN._",
      );
      lines.push("");
    } else {
      lines.push(
        "| Verdict | Title | DB price | DB is_free | Observed | Observed is_free | Notes | URL |",
      );
      lines.push("|---|---|---|---|---|---|---|---|");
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
          `| ${r.verdict} | ${title} | ${dbPrice || "null"} | ${r.event.is_free ?? "null"} | ${obsPrice || "null"} | ${r.observed?.isFree ?? "null"} | ${notes.replace(/\|/g, "\\|").slice(0, 120)} | ${url} |`,
        );
      }
      lines.push("");
    }

    // Takeaways per source
    const s = summaries.find((x) => x.source === source)!;
    lines.push("### Takeaways");
    lines.push("");
    for (const t of takeawaysFor(source, s, results)) {
      lines.push(`- ${t}`);
    }
    lines.push("");
  }

  // Compact text summary
  const tlines: string[] = [];
  tlines.push(`Price audit slice A ${TODAY}`);
  tlines.push("");
  tlines.push("Source       Sampled  MATCH  MISS  WRONG  FREE_MM  UNK  Acc");
  for (const s of summaries) {
    tlines.push(
      `${s.source.padEnd(12)} ${String(s.total).padStart(7)} ${String(s.match).padStart(6)} ${String(s.dbMissing).padStart(5)} ${String(s.dbWrong).padStart(6)} ${String(s.isFreeMismatch).padStart(8)} ${String(s.unknown).padStart(4)}  ${accuracy(s)}`,
    );
  }
  tlines.push("");
  tlines.push("Takeaways per source:");
  for (const [source] of perSource) {
    const s = summaries.find((x) => x.source === source)!;
    tlines.push(`  ${source}:`);
    for (const t of takeawaysFor(source, s, perSource.get(source) ?? [])) {
      tlines.push(`    - ${t}`);
    }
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
