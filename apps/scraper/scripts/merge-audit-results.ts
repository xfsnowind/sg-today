import { readFileSync, readdirSync, writeFileSync } from "fs";
import Database from "better-sqlite3";
import { PATHS, TMP_DIR } from "./audit-paths.js";

const db = new Database(PATHS.auditDb);
const allEvents = db.prepare("SELECT id, source, source_url FROM events").all() as Array<{
  id: string;
  source: string;
  source_url: string | null;
}>;
const idMap = new Map(allEvents.map((e) => [e.id, e]));
db.close();

const files = readdirSync(TMP_DIR)
  .filter(
    (f) =>
      f.startsWith("audit-result-") &&
      f.endsWith(".json") &&
      !f.includes("retry") &&
      !f.includes("merged"),
  )
  .sort();

console.log("Result files:", files.join(", "));

const resultMap = new Map<string, any>();
for (const f of files) {
  const raw = JSON.parse(readFileSync(`${TMP_DIR}/${f}`, "utf8"));
  const results = Array.isArray(raw) ? raw : raw.results || [];
  console.log(`  ${f}: ${results.length} rows`);
  for (const r of results) {
    const ev = idMap.get(r.event_id);
    if (!ev) {
      console.warn("Result for unknown event:", r.event_id);
      continue;
    }
    resultMap.set(r.event_id, {
      ...r,
      source: ev.source,
      source_url: r.source_url || ev.source_url || null,
    });
  }
}

const unchecked = allEvents.filter((e) => !resultMap.has(e.id));
console.log(
  "Total DB:",
  allEvents.length,
  "Checked:",
  resultMap.size,
  "Unchecked:",
  unchecked.length,
);

if (unchecked.length > 0) {
  const bySource: Record<string, number> = {};
  for (const e of unchecked) bySource[e.source] = (bySource[e.source] || 0) + 1;
  console.log("Unchecked by source:", JSON.stringify(bySource, null, 2));
}

writeFileSync(
  PATHS.merged,
  JSON.stringify(
    {
      results: [...resultMap.values()],
      unchecked: unchecked.map((e) => ({ id: e.id, source: e.source })),
    },
    null,
    2,
  ),
);

console.log("Wrote", PATHS.merged);
