import { readFileSync, writeFileSync } from "fs";
import { PATHS } from "./audit-paths.js";

const merged = JSON.parse(readFileSync(PATHS.merged, "utf8")) as {
  results: Array<any>;
  unchecked: Array<any>;
};
const retry = JSON.parse(readFileSync(PATHS.retryResult, "utf8")) as {
  results: Array<any>;
};

const retryMap = new Map<string, any>();
for (const r of retry.results || []) retryMap.set(r.event_id, r);

let dtUpgraded = 0;
let dtChanged = 0;
let occUpgraded = 0;
let pxUpgraded = 0;

for (const row of merged.results) {
  const r = retryMap.get(row.event_id);
  if (!r) continue;
  const out = r.retry_outcome || {};

  if (out.datetime_issue && out.datetime_issue !== row.datetime_issue) {
    if (out.datetime_issue === "correct") dtUpgraded++;
    else dtChanged++;
    row.datetime_issue = out.datetime_issue;
    if (r.actual_start) row.actual_start = r.actual_start;
    if (r.actual_end) row.actual_end = r.actual_end;
    if (r.notes) row.datetime_detail = (row.datetime_detail || "") + " [retry: " + r.notes + "]";
  }

  if (out.occurrence_issue && out.occurrence_issue !== row.occurrence_issue) {
    occUpgraded++;
    row.occurrence_issue = out.occurrence_issue;
    if (r.actual_occurrences) row.actual_occurrences = r.actual_occurrences;
  }

  if (out.price_issue && out.price_issue !== row.price_issue) {
    if (out.price_issue === "price_correct") pxUpgraded++;
    row.price_issue = out.price_issue;
    if (r.actual_price_min !== undefined) row.actual_price_min = r.actual_price_min;
    if (r.actual_price_max !== undefined) row.actual_price_max = r.actual_price_max;
    if (r.actual_is_free !== undefined) row.actual_is_free = r.actual_is_free;
    if (r.notes) row.price_detail = (row.price_detail || "") + " [retry: " + r.notes + "]";
  }
}

console.log("Datetime upgraded to correct:", dtUpgraded);
console.log("Datetime changed (newly wrong/permanent):", dtChanged);
console.log("Occurrence upgraded:", occUpgraded);
console.log("Price upgraded to correct:", pxUpgraded);

writeFileSync(PATHS.merged, JSON.stringify(merged, null, 2));
console.log("Updated", PATHS.merged);
