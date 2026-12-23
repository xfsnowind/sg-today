/** The report of `scripts/audit-prices.ts`: verdicts per source, as markdown and for the terminal. */
import {
  PRICE_TOLERANCE,
  type EventRow,
  type Observed,
  type PriceSource,
  type PriceVerdict,
} from "./price-verify.js";

/** Rows sampled per source. */
export const SAMPLE_SIZE = 20;

export interface PriceResult {
  event: EventRow;
  observed: Observed | null;
  verdict: PriceVerdict;
  fetchedUrl: string | null;
  error?: string;
}

interface SourceSummary {
  source: PriceSource;
  total: number;
  match: number;
  dbMissing: number;
  dbWrong: number;
  isFreeMismatch: number;
  unknown: number;
}

function summarise(source: PriceSource, results: PriceResult[]): SourceSummary {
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

function takeaways(summaries: SourceSummary[]): string[] {
  const out: string[] = [];
  const healthy = summaries.filter((s) => {
    const denom = s.match + s.dbMissing + s.dbWrong + s.isFreeMismatch;
    return denom > 0 && s.match / denom >= 0.9;
  });
  const needsParser = summaries.filter((s) => s.dbMissing >= 5);
  const wrongParser = summaries.filter((s) => s.dbWrong >= 3);
  const freeMismatch = summaries.filter((s) => s.isFreeMismatch >= 2);

  if (healthy.length) {
    out.push(`Healthy sources (>=90% accuracy): ${healthy.map((s) => s.source).join(", ")}`);
  }
  if (needsParser.length) {
    out.push(
      `Needs price parser (DB_MISSING >=5): ${needsParser
        .map((s) => `${s.source} (${s.dbMissing}/${s.total})`)
        .join(", ")}`,
    );
  }
  if (wrongParser.length) {
    out.push(
      `Parser drift (DB_WRONG >=3): ${wrongParser
        .map((s) => `${s.source} (${s.dbWrong}/${s.total})`)
        .join(", ")}`,
    );
  }
  if (freeMismatch.length) {
    out.push(
      `is_free flag drift: ${freeMismatch
        .map((s) => `${s.source} (${s.isFreeMismatch}/${s.total})`)
        .join(", ")}`,
    );
  }
  const allUnknown = summaries.filter((s) => s.unknown === s.total && s.total > 0);
  if (allUnknown.length) {
    out.push(`All UNKNOWN (fetch issues): ${allUnknown.map((s) => s.source).join(", ")}`);
  }
  return out;
}

function sourceDetail(source: PriceSource, results: PriceResult[]): string[] {
  const lines: string[] = [];
  const interesting = results.filter((r) => r.verdict !== "MATCH" && r.verdict !== "UNKNOWN");
  lines.push(`## ${source}`);
  lines.push("");
  if (interesting.length === 0) {
    lines.push(
      "_No DB_MISSING / DB_WRONG / IS_FREE_MISMATCH — all sampled events match or were UNKNOWN._",
    );
    lines.push("");
    return lines;
  }
  lines.push("| Verdict | Title | DB price | DB is_free | Observed price | Observed notes | URL |");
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
  return lines;
}

/** The markdown report and the summary for the terminal. `today` is `YYYY-MM-DD`. */
export function buildPriceReport(
  perSource: Map<PriceSource, PriceResult[]>,
  today: string,
): { md: string; text: string } {
  const summaries = Array.from(perSource.entries()).map(([src, rs]) => summarise(src, rs));

  const lines: string[] = [];
  lines.push(`# Price accuracy audit — ${today}`);
  lines.push("");
  lines.push(
    `Sampled up to ${SAMPLE_SIZE} upcoming events per source from \`events\`, fetched the live page, and compared DB price fields (\`price_min\`, \`price_max\`, \`currency\`, \`is_free\`) against the live values. Tolerance: ±${PRICE_TOLERANCE} SGD.`,
  );
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(
    "| Source | Total | MATCH | DB_MISSING | DB_WRONG | IS_FREE_MISMATCH | UNKNOWN | Accuracy |",
  );
  lines.push("|---|---:|---:|---:|---:|---:|---:|---:|");
  for (const s of summaries) {
    lines.push(
      `| ${s.source} | ${s.total} | ${s.match} | ${s.dbMissing} | ${s.dbWrong} | ${s.isFreeMismatch} | ${s.unknown} | ${accuracy(s)} |`,
    );
  }
  lines.push("");

  // Verdict legend
  lines.push(
    "**Legend:** MATCH = DB equals observed within ±$1 and `is_free` agrees. DB_MISSING = DB has null price but page shows a numeric price. DB_WRONG = both have prices but they differ. IS_FREE_MISMATCH = `is_free` flag disagrees with page. UNKNOWN = page didn't return price info or fetch failed (excluded from accuracy denominator).",
  );
  lines.push("");

  for (const [source, results] of perSource) lines.push(...sourceDetail(source, results));

  // Takeaways
  const tk = takeaways(summaries);
  lines.push("## Top-line takeaways");
  lines.push("");
  if (tk.length === 0) {
    lines.push("- No major issues detected.");
  } else {
    for (const line of tk) lines.push(`- ${line}`);
  }
  lines.push("");

  // Compact text summary
  const tlines: string[] = [];
  tlines.push(`Price audit ${today}`);
  tlines.push("");
  tlines.push("Source       Total  MATCH  MISS  WRONG  FREE_MM  UNK  Acc");
  for (const s of summaries) {
    tlines.push(
      `${s.source.padEnd(12)} ${String(s.total).padStart(5)} ${String(s.match).padStart(6)} ${String(s.dbMissing).padStart(5)} ${String(s.dbWrong).padStart(6)} ${String(s.isFreeMismatch).padStart(8)} ${String(s.unknown).padStart(4)}  ${accuracy(s)}`,
    );
  }
  tlines.push("");
  tlines.push("Takeaways:");
  for (const line of tk) tlines.push(`  - ${line}`);

  return { md: lines.join("\n"), text: tlines.join("\n") };
}
