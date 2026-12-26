import { readFileSync, writeFileSync } from "fs";
import type { MergedRow, RetryCandidate, RetryReason } from "../src/lib/audit/audit-retry.js";
import { PATHS } from "./audit-paths.js";

const merged = JSON.parse(readFileSync(PATHS.merged, "utf8")) as { results: MergedRow[] };

const dt = { unverifiable: 0, fetch_failed: 0 };
const occ = { occurrence_unverifiable: 0, occurrence_empty: 0 };
const px = { price_unverifiable: 0 };

const candidates: RetryCandidate[] = [];

for (const r of merged.results) {
  const reasons: RetryReason[] = [];
  if (r.datetime_issue === "unverifiable" || r.datetime_issue === "fetch_failed") {
    dt[r.datetime_issue]++;
    reasons.push(`dt:${r.datetime_issue}`);
  }
  if (
    r.occurrence_issue === "occurrence_unverifiable" ||
    r.occurrence_issue === "occurrence_empty"
  ) {
    occ[r.occurrence_issue]++;
    reasons.push(`occ:${r.occurrence_issue}`);
  }
  if (r.price_issue === "price_unverifiable") {
    px.price_unverifiable++;
    reasons.push("px:price_unverifiable");
  }
  if (reasons.length === 0) continue;

  candidates.push({
    event_id: r.event_id,
    title: r.title,
    source: r.source,
    source_url: r.source_url,
    datetime_issue: r.datetime_issue,
    occurrence_issue: r.occurrence_issue,
    price_issue: r.price_issue,
    retry_reasons: reasons,
  });
}

console.log("datetime:", dt);
console.log("occurrence:", occ);
console.log("price:", px);
console.log("Total retry candidates:", candidates.length);

const bySource: Record<string, number> = {};
for (const c of candidates) bySource[c.source] = (bySource[c.source] || 0) + 1;
console.log("Candidates by source:", JSON.stringify(bySource, null, 2));

writeFileSync(PATHS.retryCandidates, JSON.stringify(candidates, null, 2));
console.log("Wrote", PATHS.retryCandidates);
