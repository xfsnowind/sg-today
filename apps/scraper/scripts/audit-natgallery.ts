/**
 * Audit NatGallery event quality in the production DB.
 *
 * Counts placeholder patterns introduced by commit 5ca44b6 (sitemap + JSON-LD
 * pipeline) where NatGallery's CMS fills schema.org Event with placeholder
 * timestamps for events whose real schedule lives in the visible "When:" prose.
 *
 * Output: docs/audits/natgallery-<date>-<phase>.md
 *
 * Usage:
 *   pnpm tsx apps/scraper/scripts/audit-natgallery.ts before
 *   pnpm tsx apps/scraper/scripts/audit-natgallery.ts after
 */

import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFile } from "node:fs/promises";
import { isSGTMidnight } from "@sg-today/types";
import { supabase } from "../src/lib/supabase.js";

const PHASE = (process.argv[2] ?? "ad-hoc").toLowerCase();
const TODAY = new Date().toISOString().slice(0, 10);
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..", "..", "..");
const OUT_PATH = resolve(REPO_ROOT, `docs/audits/natgallery-${TODAY}-${PHASE}.md`);

interface Row {
  id: string;
  source_id: string;
  title: string;
  start_time: string;
  end_time: string | null;
  raw_date_text: string | null;
  ticket_url: string | null;
  is_recurring: boolean | null;
}

function spanDays(start: string, end: string | null): number | null {
  if (!end) return null;
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms)) return null;
  return ms / 86_400_000;
}

function endYear(end: string | null): number | null {
  if (!end) return null;
  const y = new Date(end).getUTCFullYear();
  return Number.isFinite(y) ? y : null;
}

interface Counters {
  total: number;
  startSGTMidnight: number;
  endYearGte2099: number;
  spanGt365: number;
  startEqEndOrTinySpan: number;
  isRecurring: number;
  withRawDateText: number;
}

function emptyCounters(): Counters {
  return {
    total: 0,
    startSGTMidnight: 0,
    endYearGte2099: 0,
    spanGt365: 0,
    startEqEndOrTinySpan: 0,
    isRecurring: 0,
    withRawDateText: 0,
  };
}

function pct(n: number, total: number): string {
  if (total === 0) return "0.0%";
  return `${((n / total) * 100).toFixed(1)}%`;
}

async function fetchAllRows(): Promise<Row[]> {
  const all: Row[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("events")
      .select("id, source_id, title, start_time, end_time, raw_date_text, ticket_url, is_recurring")
      .eq("source", "natgallery")
      .eq("status", "active")
      .order("start_time", { ascending: true })
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    all.push(...(data as Row[]));
    if (data.length < PAGE) break;
  }
  return all;
}

async function countOccurrences(eventIds: string[]): Promise<number> {
  if (eventIds.length === 0) return 0;
  const { count, error } = await supabase
    .from("event_occurrences")
    .select("event_id", { count: "exact", head: true })
    .in("event_id", eventIds);
  if (error) throw error;
  return count ?? 0;
}

async function main() {
  console.log(`[audit] phase=${PHASE} fetching NatGallery rows…`);
  const rows = await fetchAllRows();

  const c = emptyCounters();
  const placeholderRows: Row[] = [];

  for (const r of rows) {
    c.total++;
    if (isSGTMidnight(r.start_time)) c.startSGTMidnight++;
    const ey = endYear(r.end_time);
    if (ey !== null && ey >= 2099) c.endYearGte2099++;
    const span = spanDays(r.start_time, r.end_time);
    if (span !== null && span > 365) c.spanGt365++;
    if (r.end_time) {
      const ms = new Date(r.end_time).getTime() - new Date(r.start_time).getTime();
      if (ms <= 60_000) c.startEqEndOrTinySpan++;
    }
    if (r.is_recurring) c.isRecurring++;
    if (r.raw_date_text) c.withRawDateText++;

    const placeholderEnd =
      (ey !== null && ey >= 2099) ||
      (isSGTMidnight(r.start_time) && span !== null && span > 365) ||
      (r.end_time !== null &&
        new Date(r.end_time).getTime() - new Date(r.start_time).getTime() <= 60_000);
    if (placeholderEnd) placeholderRows.push(r);
  }

  const occCount = await countOccurrences(rows.map((r) => r.id));
  const placeholderOccCount = await countOccurrences(placeholderRows.map((r) => r.id));

  const sample = placeholderRows.slice(0, 5);

  const lines: string[] = [];
  lines.push(`# NatGallery audit — ${TODAY} (${PHASE})`);
  lines.push("");
  lines.push("Quantifies the regression introduced by commit 5ca44b6 (switch to");
  lines.push("sitemap + JSON-LD pipeline). NatGallery's CMS uses placeholder");
  lines.push("timestamps for events whose real schedule lives in the visible");
  lines.push('"When:" prose, which the new scraper does not parse.');
  lines.push("");
  lines.push("## Counts");
  lines.push("");
  lines.push(`| Metric | Count | Share |`);
  lines.push(`|---|---:|---:|`);
  lines.push(`| Total active rows | ${c.total} | 100.0% |`);
  lines.push(
    `| start_time at SGT midnight | ${c.startSGTMidnight} | ${pct(c.startSGTMidnight, c.total)} |`,
  );
  lines.push(`| end_time year ≥ 2099 | ${c.endYearGte2099} | ${pct(c.endYearGte2099, c.total)} |`);
  lines.push(`| span > 365 days | ${c.spanGt365} | ${pct(c.spanGt365, c.total)} |`);
  lines.push(
    `| end ≤ start + 1 minute | ${c.startEqEndOrTinySpan} | ${pct(c.startEqEndOrTinySpan, c.total)} |`,
  );
  lines.push(`| is_recurring = true | ${c.isRecurring} | ${pct(c.isRecurring, c.total)} |`);
  lines.push(`| has raw_date_text | ${c.withRawDateText} | ${pct(c.withRawDateText, c.total)} |`);
  lines.push("");
  lines.push("## event_occurrences derived from NatGallery");
  lines.push("");
  lines.push(`- Total occurrence rows: **${occCount}**`);
  lines.push(`- Occurrences from placeholder-end events: **${placeholderOccCount}**`);
  lines.push("");
  lines.push("## Sample placeholder events (first 5)");
  lines.push("");
  for (const r of sample) {
    lines.push(`### ${r.title}`);
    lines.push("");
    lines.push(`- id: \`${r.id}\``);
    lines.push(`- start_time: \`${r.start_time}\``);
    lines.push(`- end_time: \`${r.end_time ?? "null"}\``);
    lines.push(`- raw_date_text: \`${r.raw_date_text ?? "null"}\``);
    lines.push(`- ticket_url: ${r.ticket_url ?? "null"}`);
    lines.push("");
  }

  await writeFile(OUT_PATH, lines.join("\n"), "utf8");
  console.log(`[audit] wrote ${OUT_PATH}`);
  console.log(
    `[audit] total=${c.total} sgtMidnightStart=${c.startSGTMidnight} endYearGte2099=${c.endYearGte2099} span>365=${c.spanGt365} occurrences=${occCount}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
