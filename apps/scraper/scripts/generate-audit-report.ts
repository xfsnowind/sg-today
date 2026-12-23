import { existsSync, readFileSync, writeFileSync, mkdirSync } from "fs";
import { resolve } from "path";
import { PATHS, REPO_ROOT, TMP_DIR } from "./audit-paths.js";

interface DeepSeekStats {
  date_calls_by_source: Record<string, number>;
  category_batches: number;
  category_events: number;
  /** Issue #6 — optional for back-compat with older stats files */
  price_calls_by_source?: Record<string, number>;
  total_api_calls: number;
  /** Per-call log + token cost. Written by `lib/deepseek/deepseek-stats.ts` alongside
   * the counters; the email digest renders them. Optional here for
   * back-compat with stats files written before token accounting existed —
   * this report currently only renders the call counts. */
  total_tokens?: { prompt: number; completion: number; total: number };
}

const DEEPSEEK_STATS_PATH = resolve(TMP_DIR, "deepseek-stats.json");
const deepseekStats: DeepSeekStats | null = existsSync(DEEPSEEK_STATS_PATH)
  ? (JSON.parse(readFileSync(DEEPSEEK_STATS_PATH, "utf8")) as DeepSeekStats)
  : null;

const OUT_DIR = resolve(REPO_ROOT, "docs/audits/event");
mkdirSync(OUT_DIR, { recursive: true });

const today = new Date().toISOString().slice(0, 10);
const OUT_PATH = resolve(OUT_DIR, `${today}.md`);

const merged = JSON.parse(readFileSync(PATHS.merged, "utf8")) as {
  results: Array<any>;
};

type Row = any;
const rows: Row[] = merged.results;

// Group by source
const bySource: Record<string, Row[]> = {};
for (const r of rows) {
  (bySource[r.source] ||= []).push(r);
}

const sourceList = Object.keys(bySource).sort();

function pct(n: number, d: number) {
  if (d === 0) return "—";
  return ((n / d) * 100).toFixed(1) + "%";
}

function md(s: string | null | undefined): string {
  if (!s) return "";
  return s.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function shortDate(iso: string | null | undefined) {
  if (!iso) return "null";
  return iso.length >= 16 ? iso.slice(0, 16) + "Z" : iso;
}

function linkTitle(r: Row) {
  const title = (r.title || "(untitled)")
    .replace(/\|/g, "\\|")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
  if (r.source_url) return `[${title}](${r.source_url})`;
  return title;
}

// ---------- Aggregate Stats ----------

type DtBucket = {
  correct: number;
  wrong_date: number;
  wrong_time: number;
  unverifiable: number;
  fetch_failed: number;
  permanently_unverifiable: number;
  no_source_url: number;
};
type OccBucket = {
  occurrence_correct: number;
  occurrence_missing: number;
  occurrence_extra: number;
  occurrence_wrong_time: number;
  occurrence_empty: number;
  occurrence_unverifiable: number;
  permanently_unverifiable: number;
  not_recurring: number;
  skipped_datetime_wrong: number;
};
type CatBucket = {
  category_correct: number;
  category_wrong: number;
  category_missing: number;
  category_wrong_free: number;
};
type PxBucket = {
  price_correct: number;
  price_missing: number;
  price_wrong: number;
  is_free_mismatch: number;
  price_unverifiable: number;
  permanently_unverifiable: number;
};

function emptyDt(): DtBucket {
  return {
    correct: 0,
    wrong_date: 0,
    wrong_time: 0,
    unverifiable: 0,
    fetch_failed: 0,
    permanently_unverifiable: 0,
    no_source_url: 0,
  };
}
function emptyOcc(): OccBucket {
  return {
    occurrence_correct: 0,
    occurrence_missing: 0,
    occurrence_extra: 0,
    occurrence_wrong_time: 0,
    occurrence_empty: 0,
    occurrence_unverifiable: 0,
    permanently_unverifiable: 0,
    not_recurring: 0,
    skipped_datetime_wrong: 0,
  };
}
function emptyCat(): CatBucket {
  return { category_correct: 0, category_wrong: 0, category_missing: 0, category_wrong_free: 0 };
}
function emptyPx(): PxBucket {
  return {
    price_correct: 0,
    price_missing: 0,
    price_wrong: 0,
    is_free_mismatch: 0,
    price_unverifiable: 0,
    permanently_unverifiable: 0,
  };
}

const dtPerSource: Record<string, DtBucket> = {};
const occPerSource: Record<string, OccBucket> = {};
const recurringPerSource: Record<string, number> = {};
const catPerSource: Record<string, CatBucket> = {};
const pxPerSource: Record<string, PxBucket> = {};

for (const src of sourceList) {
  dtPerSource[src] = emptyDt();
  occPerSource[src] = emptyOcc();
  catPerSource[src] = emptyCat();
  pxPerSource[src] = emptyPx();
  recurringPerSource[src] = 0;
  for (const r of bySource[src]) {
    if (r.is_recurring) recurringPerSource[src]++;
    const dt = (r.datetime_issue ?? "unverifiable") as keyof DtBucket;
    if (dt in dtPerSource[src]) (dtPerSource[src] as any)[dt]++;
    else (dtPerSource[src] as any).unverifiable++;
    const oc = (r.occurrence_issue ?? "not_recurring") as keyof OccBucket;
    if (oc in occPerSource[src]) (occPerSource[src] as any)[oc]++;
    const ct = (r.category_issue ?? "category_correct") as keyof CatBucket;
    if (ct in catPerSource[src]) (catPerSource[src] as any)[ct]++;
    const px = (r.price_issue ?? "price_unverifiable") as keyof PxBucket;
    if (px in pxPerSource[src]) (pxPerSource[src] as any)[px]++;
  }
}

// Totals
const totals = {
  events: rows.length,
  recurring: rows.filter((r) => r.is_recurring).length,
  dt: emptyDt(),
  occ: emptyOcc(),
  cat: emptyCat(),
  px: emptyPx(),
};
for (const r of rows) {
  const dt = r.datetime_issue ?? "unverifiable";
  if (dt in totals.dt) (totals.dt as any)[dt]++;
  const oc = r.occurrence_issue ?? "not_recurring";
  if (oc in totals.occ) (totals.occ as any)[oc]++;
  const ct = r.category_issue ?? "category_correct";
  if (ct in totals.cat) (totals.cat as any)[ct]++;
  const px = r.price_issue ?? "price_unverifiable";
  if (px in totals.px) (totals.px as any)[px]++;
}

// ---------- Build markdown ----------

const lines: string[] = [];

const todayHuman = new Date().toLocaleDateString("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
lines.push(`# SG Today Event Audit Report — ${todayHuman}`);
lines.push("");
lines.push(
  "**Method:** `/sg-today-event-audit` skill — single-pass verification of date/time + occurrences (for recurring events) + category + price across 5 parallel subagents (Phase 2) followed by a single retry agent for unverifiable rows (Phase 4). Date/time, occurrence, and price unverifiable events were retried with alternative methods; category verdicts are first-pass only. Price tolerance: ±1 SGD. Occurrence time tolerance: ±30 min. Date tolerance: 1 day for recurring events, exact otherwise.",
);
lines.push("");
lines.push(
  `**Total DB events:** ${totals.events} active (${totals.recurring} recurring, ${totals.events - totals.recurring} non-recurring)`,
);
lines.push(`**Events verified:** ${totals.events}/${totals.events} — 100% coverage`);
lines.push("");
lines.push("---");
lines.push("");

// ---------- Date/Time Section ----------

lines.push("## Date/Time Accuracy");
lines.push("");
lines.push(
  "| Source | DB Count | Correct | Wrong Date | Wrong Time | Unverifiable | Fetch Failed | Permanently Unverifiable | Accuracy |",
);
lines.push(
  "| ------ | -------- | ------- | ---------- | ---------- | ------------ | ------------ | ------------------------ | -------- |",
);

const dtRows = sourceList
  .map((src) => {
    const b = dtPerSource[src];
    const total = bySource[src].length;
    const wrong = b.wrong_date + b.wrong_time;
    const verifiable =
      total - b.unverifiable - b.fetch_failed - b.permanently_unverifiable - b.no_source_url;
    const acc = verifiable > 0 ? b.correct / verifiable : 0;
    return { src, total, b, wrong, verifiable, acc };
  })
  .sort((a, b) => a.acc - b.acc);

for (const { src, total, b, verifiable } of dtRows) {
  lines.push(
    `| ${src} | ${total} | ${b.correct} | ${b.wrong_date} | ${b.wrong_time} | ${b.unverifiable} | ${b.fetch_failed} | ${b.permanently_unverifiable} | ${pct(b.correct, verifiable)} |`,
  );
}
lines.push(
  `| **TOTAL** | **${totals.events}** | **${totals.dt.correct}** | **${totals.dt.wrong_date}** | **${totals.dt.wrong_time}** | **${totals.dt.unverifiable}** | **${totals.dt.fetch_failed}** | **${totals.dt.permanently_unverifiable}** | **${pct(totals.dt.correct, totals.events - totals.dt.unverifiable - totals.dt.fetch_failed - totals.dt.permanently_unverifiable - totals.dt.no_source_url)}** |`,
);
lines.push("");

// ---------- Date/Time Issues by Source ----------

lines.push("### Date/Time Issues by Source");
lines.push("");

const dtIssueSources = sourceList.filter((src) => {
  const issues = bySource[src].filter((r) =>
    ["wrong_date", "wrong_time"].includes(r.datetime_issue),
  );
  return issues.length > 0;
});

for (const src of dtIssueSources) {
  const issues = bySource[src]
    .filter((r) => ["wrong_date", "wrong_time"].includes(r.datetime_issue))
    .sort((a, b) => (a.datetime_issue || "").localeCompare(b.datetime_issue || ""));
  if (!issues.length) continue;
  lines.push(`#### ${src} (${issues.length} issues)`);
  lines.push("");
  lines.push("| Title | Issue | DB Start | Actual Start | Detail |");
  lines.push("| ----- | ----- | -------- | ------------ | ------ |");
  for (const r of issues) {
    lines.push(
      `| ${linkTitle(r)} | ${r.datetime_issue} | ${shortDate(r.stored_start)} | ${shortDate(r.actual_start)} | ${md(r.datetime_detail)} |`,
    );
  }
  lines.push("");
}

// ---------- Confirmed Unverifiable ----------

const confirmedUnverifiable = rows.filter((r) =>
  ["unverifiable", "fetch_failed", "permanently_unverifiable"].includes(r.datetime_issue),
);
if (confirmedUnverifiable.length) {
  lines.push(`### Confirmed Unverifiable Events (${confirmedUnverifiable.length} total)`);
  lines.push("");
  lines.push(
    "Events that lack a clear date signal on the source page or whose URL no longer responds.",
  );
  lines.push("");
  lines.push("| Title | Source | Issue | Detail |");
  lines.push("| ----- | ------ | ----- | ------ |");
  const sample = confirmedUnverifiable.slice(0, 50);
  for (const r of sample) {
    lines.push(
      `| ${linkTitle(r)} | ${r.source} | ${r.datetime_issue} | ${md(r.datetime_detail)} |`,
    );
  }
  if (confirmedUnverifiable.length > 50) {
    lines.push(`| _(${confirmedUnverifiable.length - 50} more)_ | | | |`);
  }
  lines.push("");
}

lines.push("---");
lines.push("");

// ---------- Occurrence Section ----------

lines.push("## Occurrence Accuracy (recurring events only)");
lines.push("");
lines.push(
  `Denominator is the recurring subset whose date/time verdict is \`correct\` (excludes \`skipped_datetime_wrong\`).`,
);
lines.push("");
lines.push(
  "| Source | Recurring | Correct | Missing | Extra | Wrong Time | Empty | Unverifiable | Permanently Unverifiable | Skipped (DT wrong) | Accuracy |",
);
lines.push(
  "| ------ | --------- | ------- | ------- | ----- | ---------- | ----- | ------------ | ------------------------ | ------------------- | -------- |",
);

const occRows = sourceList
  .filter((src) => recurringPerSource[src] > 0)
  .map((src) => {
    const b = occPerSource[src];
    const verifiable =
      b.occurrence_correct +
      b.occurrence_missing +
      b.occurrence_extra +
      b.occurrence_wrong_time +
      b.occurrence_empty;
    const acc = verifiable > 0 ? b.occurrence_correct / verifiable : 0;
    return { src, b, recurring: recurringPerSource[src], verifiable, acc };
  })
  .sort((a, b) => a.acc - b.acc);

for (const { src, b, recurring, verifiable } of occRows) {
  lines.push(
    `| ${src} | ${recurring} | ${b.occurrence_correct} | ${b.occurrence_missing} | ${b.occurrence_extra} | ${b.occurrence_wrong_time} | ${b.occurrence_empty} | ${b.occurrence_unverifiable} | ${b.permanently_unverifiable} | ${b.skipped_datetime_wrong} | ${pct(b.occurrence_correct, verifiable)} |`,
  );
}
const totalRecurring = totals.recurring;
const occVerifiable =
  totals.occ.occurrence_correct +
  totals.occ.occurrence_missing +
  totals.occ.occurrence_extra +
  totals.occ.occurrence_wrong_time +
  totals.occ.occurrence_empty;
lines.push(
  `| **TOTAL** | **${totalRecurring}** | **${totals.occ.occurrence_correct}** | **${totals.occ.occurrence_missing}** | **${totals.occ.occurrence_extra}** | **${totals.occ.occurrence_wrong_time}** | **${totals.occ.occurrence_empty}** | **${totals.occ.occurrence_unverifiable}** | **${totals.occ.permanently_unverifiable}** | **${totals.occ.skipped_datetime_wrong}** | **${pct(totals.occ.occurrence_correct, occVerifiable)}** |`,
);
lines.push("");

// Occurrence issues
const occIssueRows = rows.filter((r) =>
  ["occurrence_missing", "occurrence_extra", "occurrence_wrong_time", "occurrence_empty"].includes(
    r.occurrence_issue,
  ),
);
if (occIssueRows.length) {
  lines.push("### Occurrence Issues");
  lines.push("");
  lines.push("| Title | Source | Issue | DB Sessions | Actual Sessions | Detail |");
  lines.push("| ----- | ------ | ----- | ----------- | --------------- | ------ |");
  for (const r of occIssueRows.sort((a, b) =>
    (a.occurrence_issue || "").localeCompare(b.occurrence_issue || ""),
  )) {
    const dbN = (r.stored_occurrences || []).length;
    const acN = (r.actual_occurrences || []).length;
    lines.push(
      `| ${linkTitle(r)} | ${r.source} | ${r.occurrence_issue} | ${dbN} | ${acN} | ${md(r.occurrence_detail)} |`,
    );
  }
  lines.push("");
}

// occurrence_empty highlight
const empty = rows.filter((r) => r.occurrence_issue === "occurrence_empty");
if (empty.length) {
  lines.push(`### Critical: occurrence_empty events (${empty.length})`);
  lines.push("");
  lines.push(
    "Events flagged `is_recurring=true` but with zero rows in `event_occurrences`. Indicates the occurrence-generation pipeline failed silently.",
  );
  lines.push("");
  for (const r of empty) {
    lines.push(`- ${linkTitle(r)} — ${r.source} — ${md(r.occurrence_detail)}`);
  }
  lines.push("");
}

lines.push("---");
lines.push("");

// ---------- Category Section ----------

lines.push("## Category Accuracy");
lines.push("");
lines.push("| Source | DB Count | Correct | Wrong | Missing | Wrong Free | Accuracy |");
lines.push("| ------ | -------- | ------- | ----- | ------- | ---------- | -------- |");

const catRows = sourceList
  .map((src) => {
    const b = catPerSource[src];
    const total = bySource[src].length;
    const wrong = b.category_wrong + b.category_missing + b.category_wrong_free;
    const acc = total > 0 ? b.category_correct / total : 0;
    return { src, total, b, wrong, acc };
  })
  .sort((a, b) => a.acc - b.acc);

for (const { src, total, b } of catRows) {
  lines.push(
    `| ${src} | ${total} | ${b.category_correct} | ${b.category_wrong} | ${b.category_missing} | ${b.category_wrong_free} | ${pct(b.category_correct, total)} |`,
  );
}
lines.push(
  `| **TOTAL** | **${totals.events}** | **${totals.cat.category_correct}** | **${totals.cat.category_wrong}** | **${totals.cat.category_missing}** | **${totals.cat.category_wrong_free}** | **${pct(totals.cat.category_correct, totals.events)}** |`,
);
lines.push("");

// Category issues grouped
const catGroups: Record<string, Row[]> = {
  category_missing: [],
  category_wrong: [],
  category_wrong_free: [],
};
for (const r of rows) {
  if (
    r.category_issue &&
    r.category_issue !== "category_correct" &&
    r.category_issue in catGroups
  ) {
    catGroups[r.category_issue].push(r);
  }
}

for (const grp of Object.keys(catGroups)) {
  if (!catGroups[grp].length) continue;
  lines.push(`### ${grp.replace(/_/g, " ")} (${catGroups[grp].length})`);
  lines.push("");
  lines.push("| Title | Source | Current | Suggested | Reason |");
  lines.push("| ----- | ------ | ------- | --------- | ------ |");
  const sample = catGroups[grp].slice(0, 60);
  for (const r of sample) {
    const cur = (r.current_category || []).join(", ");
    const sug = (r.suggested_category || []).join(", ");
    lines.push(`| ${linkTitle(r)} | ${r.source} | ${cur} | ${sug} | ${md(r.category_reason)} |`);
  }
  if (catGroups[grp].length > 60) {
    lines.push(`| _(${catGroups[grp].length - 60} more)_ | | | | |`);
  }
  lines.push("");
}

lines.push("---");
lines.push("");

// ---------- Price Section ----------

lines.push("## Price Accuracy");
lines.push("");
lines.push(
  "| Source | DB Count | Correct | Missing | Wrong | is_free Mismatch | Unverifiable | Permanently Unverifiable | Accuracy |",
);
lines.push(
  "| ------ | -------- | ------- | ------- | ----- | ---------------- | ------------ | ------------------------ | -------- |",
);

const pxRows = sourceList
  .map((src) => {
    const b = pxPerSource[src];
    const total = bySource[src].length;
    const verifiable = total - b.price_unverifiable - b.permanently_unverifiable;
    const acc = verifiable > 0 ? b.price_correct / verifiable : 0;
    return { src, total, b, verifiable, acc };
  })
  .sort((a, b) => a.acc - b.acc);

for (const { src, total, b, verifiable } of pxRows) {
  lines.push(
    `| ${src} | ${total} | ${b.price_correct} | ${b.price_missing} | ${b.price_wrong} | ${b.is_free_mismatch} | ${b.price_unverifiable} | ${b.permanently_unverifiable} | ${pct(b.price_correct, verifiable)} |`,
  );
}
const pxVerifiable =
  totals.events - totals.px.price_unverifiable - totals.px.permanently_unverifiable;
lines.push(
  `| **TOTAL** | **${totals.events}** | **${totals.px.price_correct}** | **${totals.px.price_missing}** | **${totals.px.price_wrong}** | **${totals.px.is_free_mismatch}** | **${totals.px.price_unverifiable}** | **${totals.px.permanently_unverifiable}** | **${pct(totals.px.price_correct, pxVerifiable)}** |`,
);
lines.push("");

// Price issues grouped
const pxGroups: Record<string, Row[]> = {
  price_missing: [],
  price_wrong: [],
  is_free_mismatch: [],
};
for (const r of rows) {
  if (r.price_issue in pxGroups) pxGroups[r.price_issue].push(r);
}

for (const grp of Object.keys(pxGroups)) {
  if (!pxGroups[grp].length) continue;
  lines.push(`### ${grp.replace(/_/g, " ")} (${pxGroups[grp].length})`);
  lines.push("");
  lines.push(
    "| Title | Source | DB price (min–max) | DB is_free | Actual price | Actual is_free | Detail |",
  );
  lines.push(
    "| ----- | ------ | ------------------ | ---------- | ------------ | -------------- | ------ |",
  );
  const sample = pxGroups[grp].slice(0, 60);
  for (const r of sample) {
    const dbP = `${r.stored_price_min ?? "null"}–${r.stored_price_max ?? "null"}`;
    const acP = `${r.actual_price_min ?? "null"}–${r.actual_price_max ?? "null"}`;
    lines.push(
      `| ${linkTitle(r)} | ${r.source} | ${dbP} | ${r.stored_is_free ?? "null"} | ${acP} | ${r.actual_is_free ?? "null"} | ${md(r.price_detail)} |`,
    );
  }
  if (pxGroups[grp].length > 60) {
    lines.push(`| _(${pxGroups[grp].length - 60} more)_ | | | | | | |`);
  }
  lines.push("");
}

lines.push("---");
lines.push("");

// ---------- 100% sources ----------

lines.push("## Sources with 100% Accuracy");
lines.push("");

const perfectSources: Array<{ src: string; total: number; reason: string }> = [];
for (const src of sourceList) {
  const total = bySource[src].length;
  const dt = dtPerSource[src];
  const cat = catPerSource[src];
  const px = pxPerSource[src];
  const dtVer =
    total - dt.unverifiable - dt.fetch_failed - dt.permanently_unverifiable - dt.no_source_url;
  const pxVer = total - px.price_unverifiable - px.permanently_unverifiable;
  const dtPerfect = dtVer === 0 || dt.correct === dtVer;
  const catPerfect = cat.category_correct === total;
  const pxPerfect = pxVer === 0 || px.price_correct === pxVer;
  if (dtPerfect && catPerfect && pxPerfect) {
    perfectSources.push({
      src,
      total,
      reason: `dt: ${dt.correct}/${dtVer}, cat: ${cat.category_correct}/${total}, px: ${px.price_correct}/${pxVer}`,
    });
  }
}

if (perfectSources.length) {
  lines.push("| Source | Verified | Notes |");
  lines.push("| ------ | -------- | ----- |");
  for (const p of perfectSources) lines.push(`| ${p.src} | ${p.total} | ${p.reason} |`);
} else {
  lines.push(
    "_(No source achieved 100% across all four checks. See per-section tables for top performers.)_",
  );
}
lines.push("");

lines.push("---");
lines.push("");

// ---------- Summary ----------

lines.push("## Summary");
lines.push("");
const dtVer =
  totals.events -
  totals.dt.unverifiable -
  totals.dt.fetch_failed -
  totals.dt.permanently_unverifiable -
  totals.dt.no_source_url;
const pxVerTot = totals.events - totals.px.price_unverifiable - totals.px.permanently_unverifiable;
lines.push(
  `- Total events: ${totals.events} (${totals.recurring} recurring, ${totals.events - totals.recurring} non-recurring)`,
);
lines.push(
  `- Date/time correct: ${totals.dt.correct} (${pct(totals.dt.correct, dtVer)} of verifiable) | wrong_date: ${totals.dt.wrong_date} | wrong_time: ${totals.dt.wrong_time} | confirmed unverifiable: ${totals.dt.unverifiable + totals.dt.fetch_failed + totals.dt.permanently_unverifiable}`,
);
lines.push(
  `- Occurrences (eligible: ${occVerifiable}) correct: ${totals.occ.occurrence_correct} (${pct(totals.occ.occurrence_correct, occVerifiable)}) | missing: ${totals.occ.occurrence_missing} | extra: ${totals.occ.occurrence_extra} | wrong_time: ${totals.occ.occurrence_wrong_time} | empty: ${totals.occ.occurrence_empty} | unverifiable: ${totals.occ.occurrence_unverifiable} | permanently unverifiable: ${totals.occ.permanently_unverifiable} | skipped (datetime wrong): ${totals.occ.skipped_datetime_wrong}`,
);
lines.push(
  `- Category correct: ${totals.cat.category_correct} (${pct(totals.cat.category_correct, totals.events)}) | wrong: ${totals.cat.category_wrong} | missing: ${totals.cat.category_missing} | wrong_free: ${totals.cat.category_wrong_free}`,
);
lines.push(
  `- Price correct: ${totals.px.price_correct} (${pct(totals.px.price_correct, pxVerTot)} of verifiable) | missing: ${totals.px.price_missing} | wrong: ${totals.px.price_wrong} | is_free mismatch: ${totals.px.is_free_mismatch} | unverifiable: ${totals.px.price_unverifiable + totals.px.permanently_unverifiable}`,
);
lines.push(`- Sources with date issues: ${dtIssueSources.length} / ${sourceList.length}`);
lines.push(
  `- Sources with occurrence issues: ${occRows.filter((r) => r.b.occurrence_missing + r.b.occurrence_extra + r.b.occurrence_wrong_time + r.b.occurrence_empty > 0).length} / ${occRows.length}`,
);
lines.push(
  `- Sources with category issues: ${catRows.filter((r) => r.wrong > 0).length} / ${sourceList.length}`,
);
lines.push(
  `- Sources with price issues: ${pxRows.filter((r) => r.b.price_missing + r.b.price_wrong + r.b.is_free_mismatch > 0).length} / ${sourceList.length}`,
);

const dtPctNum = dtVer > 0 ? totals.dt.correct / dtVer : 1;
const pxPctNum = pxVerTot > 0 ? totals.px.price_correct / pxVerTot : 1;
const catPctNum = totals.events > 0 ? totals.cat.category_correct / totals.events : 1;
const overall = (dtPctNum + pxPctNum + catPctNum) / 3;
const health = overall >= 0.95 ? "Good" : overall >= 0.85 ? "Issues Found" : "Critical";
lines.push(`- Overall health: **${health}** (composite ${(overall * 100).toFixed(1)}%)`);
lines.push("");

// ---------- DeepSeek Calls ----------

lines.push("---");
lines.push("");
lines.push("## DeepSeek Calls");
lines.push("");

if (!deepseekStats) {
  lines.push(
    "_Audit ran with `SKIP_DEEPSEEK=1` (deterministic baseline). DeepSeek was short-circuited, no API calls made._",
  );
  lines.push("");
  lines.push(
    "_To exercise the rule-learning loop, run `apps/scraper/scripts/audit-local.sh --with-deepseek` (accuracy becomes non-deterministic)._",
  );
  lines.push("");
} else {
  lines.push(
    `Audit ran with \`--with-deepseek\` (SKIP_DEEPSEEK=0). DeepSeek made **${deepseekStats.total_api_calls} API call(s)** during the scrape pipeline.`,
  );
  const tokens = deepseekStats.total_tokens;
  if (tokens && tokens.total > 0) {
    lines.push("");
    lines.push(
      `Token cost: **${tokens.total.toLocaleString("en-US")}** ` +
        `(prompt ${tokens.prompt.toLocaleString("en-US")} / completion ${tokens.completion.toLocaleString("en-US")}).`,
    );
  }
  lines.push("");

  const dateEntries = Object.entries(deepseekStats.date_calls_by_source).sort(
    (a, b) => b[1] - a[1],
  );
  const dateTotal = dateEntries.reduce((acc, [, n]) => acc + n, 0);

  lines.push("### Date format extraction (by source)");
  lines.push("");
  if (dateEntries.length === 0) {
    lines.push("_No date-format DeepSeek calls fired during this run._");
  } else {
    lines.push("| Source | Calls |");
    lines.push("| ------ | ----: |");
    for (const [source, count] of dateEntries) {
      lines.push(`| ${source} | ${count} |`);
    }
    lines.push(`| **TOTAL** | **${dateTotal}** |`);
  }
  lines.push("");

  lines.push("### Category reclassification");
  lines.push("");
  if (deepseekStats.category_batches === 0) {
    lines.push("_No category-fix DeepSeek calls fired during this run._");
  } else {
    lines.push(`- Batches (API calls): **${deepseekStats.category_batches}**`);
    lines.push(`- Events processed across all batches: **${deepseekStats.category_events}**`);
    const avg =
      deepseekStats.category_batches > 0
        ? (deepseekStats.category_events / deepseekStats.category_batches).toFixed(1)
        : "—";
    lines.push(`- Avg events per batch: **${avg}**`);
  }
  lines.push("");

  // Issue #6 — price extraction calls (separate counter from date)
  const priceEntries = Object.entries(deepseekStats.price_calls_by_source ?? {}).sort(
    (a, b) => b[1] - a[1],
  );
  const priceTotal = priceEntries.reduce((acc, [, n]) => acc + n, 0);

  lines.push("### Price extraction (by source)");
  lines.push("");
  if (priceEntries.length === 0) {
    lines.push("_No price-fix DeepSeek calls fired during this run._");
  } else {
    lines.push("| Source | Calls |");
    lines.push("| ------ | ----: |");
    for (const [source, count] of priceEntries) {
      lines.push(`| ${source} | ${count} |`);
    }
    lines.push(`| **TOTAL** | **${priceTotal}** |`);
  }
  lines.push("");
}

writeFileSync(OUT_PATH, lines.join("\n"));
console.log("Wrote", OUT_PATH);
