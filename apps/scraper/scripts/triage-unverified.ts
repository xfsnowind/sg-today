/**
 * Triage unverified events from tmp/audit-merged.json by source × reason.
 * Output a per-event table classifying each into:
 *   - scraper-bug         (the scraper produced wrong/missing data)
 *   - verifier-gap        (audit pipeline can't reach the truth — fixable in skill)
 *   - source-genuine      (the source itself doesn't commit — accept as permanently unverifiable)
 *
 * Reads audit-merged.json, writes tmp/audit-triage.md with grouped diagnoses.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { sgtDate } from "../src/lib/dates/sgt-time.js";
import { PATHS } from "./audit-paths.js";

interface Result {
  event_id: string;
  title: string;
  source: string;
  source_url: string;
  datetime_issue: string;
  datetime_detail: string | null;
  occurrence_issue: string;
  price_issue: string;
  price_detail: string | null;
  stored_is_free: boolean;
  stored_price_min: number | null;
  stored_price_max: number | null;
}

const merged = JSON.parse(readFileSync(PATHS.merged, "utf8")) as { results: Result[] };

interface UnverifiedItem {
  source: string;
  event_id: string;
  title: string;
  url: string;
  dimension: "datetime" | "price" | "occurrence";
  reason: string;
  ev: Result;
}

/** The verdict that the retry of Phase 4 leaves in any of the three checks. */
const AFTER_RETRY = "permanently_unverifiable";

const items: UnverifiedItem[] = [];
for (const r of merged.results) {
  if (["unverifiable", "fetch_failed", AFTER_RETRY].includes(r.datetime_issue)) {
    items.push({
      source: r.source,
      event_id: r.event_id,
      title: r.title,
      url: r.source_url,
      dimension: "datetime",
      reason: (r.datetime_detail ?? r.datetime_issue).slice(0, 120),
      ev: r,
    });
  }
  if (["price_unverifiable", AFTER_RETRY].includes(r.price_issue)) {
    items.push({
      source: r.source,
      event_id: r.event_id,
      title: r.title,
      url: r.source_url,
      dimension: "price",
      reason: (r.price_detail ?? "no price signal").slice(0, 120),
      ev: r,
    });
  }
  if (["occurrence_unverifiable", AFTER_RETRY].includes(r.occurrence_issue)) {
    items.push({
      source: r.source,
      event_id: r.event_id,
      title: r.title,
      url: r.source_url,
      dimension: "occurrence",
      reason: "no per-session schedule on source page",
      ev: r,
    });
  }
}

// Group by source × dimension × reason-class
type ReasonClass = "scraper-bug" | "verifier-mislabel" | "verifier-gap" | "source-genuine";

function classify(item: UnverifiedItem, ev: Result): ReasonClass {
  const r = item.reason.toLowerCase();

  // Verifier OBSERVED a "free" signal (ticket-block / pill / EB API min=0)
  // but classified as unverifiable instead of using the signal.
  //   - source says free AND DB stored_is_free=false → SCRAPER BUG (is_free_mismatch)
  //   - source says free AND DB stored_is_free=true  → VERIFIER MISLABEL
  //                                                    (should have been price_correct)
  if (item.dimension === "price") {
    const sawFreeSignal =
      r.includes("ticket block (free)") ||
      r.includes("pill (free)") ||
      r.includes("free admission") ||
      r.includes("free, no booking") ||
      r.includes("free, registration") ||
      r.includes("min=0 max=0") ||
      r.includes("free=true");
    if (sawFreeSignal) {
      return ev.stored_is_free === false ? "scraper-bug" : "verifier-mislabel";
    }
  }

  // Source genuinely declares "ongoing" / placeholder / no commit
  if (r.includes("placeholder") || r.includes("≥365") || r.includes("year≥2099"))
    return "source-genuine";
  if (r.includes("daily") || r.includes("ongoing") || r.includes("no specific date"))
    return "source-genuine";
  if (r.includes("running attraction")) return "source-genuine";

  // Verifier gap: audit pipeline can't see the data the scraper does see
  if (r.includes("csr shell") || r.includes("static html")) return "verifier-gap";
  if (r.includes("no json-ld") || r.includes("no jsonld") || r.includes("no schema"))
    return "verifier-gap";
  if (r.includes("cloudflare") || r.includes("cf-mitigated") || r.includes("403"))
    return "verifier-gap";
  if (
    r.includes("fetch_failed") ||
    r.includes("fetch failed") ||
    r.includes("timeout") ||
    r.includes("econnreset")
  )
    return "verifier-gap";
  if (r.includes("spa shell") || r.includes("no observed")) return "verifier-gap";
  if (r.includes("body-text not trusted") || r.includes("no event")) return "verifier-gap";
  if (r.includes("no parseable") || r.includes("not parseable")) return "verifier-gap";

  // Default: verifier-gap (can't tell either way without going to source)
  return "verifier-gap";
}

interface Cluster {
  source: string;
  dimension: string;
  class: ReasonClass;
  count: number;
  examples: UnverifiedItem[];
  reasonSample: string;
}

const clusters = new Map<string, Cluster>();
for (const it of items) {
  const cls = classify(it, it.ev);
  const key = `${it.source}|${it.dimension}|${cls}`;
  if (!clusters.has(key)) {
    clusters.set(key, {
      source: it.source,
      dimension: it.dimension,
      class: cls,
      count: 0,
      examples: [],
      reasonSample: it.reason,
    });
  }
  const c = clusters.get(key)!;
  c.count++;
  if (c.examples.length < 3) c.examples.push(it);
}

const sorted = Array.from(clusters.values()).sort((a, b) => b.count - a.count);

const lines: string[] = [];
lines.push(`# Audit unverified triage — ${sgtDate(new Date().toISOString())}\n`);
lines.push(
  `**Total unverified items:** ${items.length} (across ${merged.results.length} events × 3 dimensions)\n`,
);

const byClass = {
  "scraper-bug": 0,
  "verifier-mislabel": 0,
  "verifier-gap": 0,
  "source-genuine": 0,
};
for (const c of sorted) byClass[c.class] += c.count;
lines.push("## By root-cause class\n");
lines.push("| Class | Count | Action |");
lines.push("|---|---:|---|");
lines.push(`| scraper-bug | ${byClass["scraper-bug"]} | fix in \`apps/scraper/src/...\` |`);
lines.push(
  `| verifier-mislabel | ${byClass["verifier-mislabel"]} | fix in skill (Phase-2 classification rules) |`,
);
lines.push(
  `| verifier-gap | ${byClass["verifier-gap"]} | improve verifier strategy (skill / extractors) |`,
);
lines.push(
  `| source-genuine | ${byClass["source-genuine"]} | accept as permanently_unverifiable |`,
);
lines.push("");

lines.push("## Clusters (by count desc)\n");
lines.push("| Source | Dim | Class | Count | Reason sample |");
lines.push("|---|---|---|---:|---|");
for (const c of sorted) {
  lines.push(`| ${c.source} | ${c.dimension} | ${c.class} | ${c.count} | ${c.reasonSample} |`);
}
lines.push("");

lines.push("## Sample events per cluster\n");
for (const c of sorted) {
  if (c.count === 0) continue;
  lines.push(`### ${c.source} · ${c.dimension} · ${c.class} (${c.count})`);
  lines.push("");
  for (const ex of c.examples) {
    lines.push(`- [${ex.title}](${ex.url})`);
    lines.push(`  - reason: ${ex.reason}`);
  }
  lines.push("");
}

const outPath = resolve(PATHS.merged, "..", "audit-triage.md");
writeFileSync(outPath, lines.join("\n"));
console.log(`wrote ${outPath}`);
console.log(
  `scraper-bug=${byClass["scraper-bug"]}, verifier-gap=${byClass["verifier-gap"]}, source-genuine=${byClass["source-genuine"]}`,
);
