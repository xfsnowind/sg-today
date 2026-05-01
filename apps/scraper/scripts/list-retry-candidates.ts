import { readFileSync, writeFileSync } from "fs";
import { PATHS } from "./audit-paths.js";

const merged = JSON.parse(readFileSync(PATHS.merged, "utf8")) as {
  results: Array<any>;
};

const dt = { unverifiable: 0, fetch_failed: 0 };
const occ = { occurrence_unverifiable: 0, occurrence_empty: 0 };
const px = { price_unverifiable: 0 };

const candidates: any[] = [];

for (const r of merged.results) {
  const dtBad = r.datetime_issue === "unverifiable" || r.datetime_issue === "fetch_failed";
  const occBad =
    r.occurrence_issue === "occurrence_unverifiable" || r.occurrence_issue === "occurrence_empty";
  const pxBad = r.price_issue === "price_unverifiable";

  if (dtBad) dt[r.datetime_issue as "unverifiable" | "fetch_failed"]++;
  if (occBad) occ[r.occurrence_issue as "occurrence_unverifiable" | "occurrence_empty"]++;
  if (pxBad) px.price_unverifiable++;

  if (dtBad || occBad || pxBad) {
    candidates.push({
      event_id: r.event_id,
      title: r.title,
      source: r.source,
      source_url: r.source_url,
      datetime_issue: r.datetime_issue,
      occurrence_issue: r.occurrence_issue,
      price_issue: r.price_issue,
      retry_reasons: [
        dtBad ? `dt:${r.datetime_issue}` : null,
        occBad ? `occ:${r.occurrence_issue}` : null,
        pxBad ? "px:price_unverifiable" : null,
      ].filter(Boolean),
    });
  }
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
