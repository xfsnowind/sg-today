/**
 * Rules Audit Script
 *
 * For every event with raw_date_text:
 * 1. Re-run extraction via current rule chain (rules → shared parsers → source handler)
 * 2. Compare extracted start/end with stored values
 * 3. For rule failures: use cached deepseek_response if available, else call DeepSeek API
 * 4. Output only mismatches to docs/audits/rules/mismatches.md
 *
 * Kept on purpose (owner decision, #705): nothing runs this file. It is for
 * whoever changes the date rules or a date handler and wants to see, over every
 * stored event, which dates the rule chain now reads differently.
 *
 * DO NOT RUN IT WITH WRITE ACCESS AS IT IS. It has no dry run: when the rule
 * chain finds nothing and DeepSeek answers with a confidence of 80 or more, it
 * writes start_time, end_time and review_status "auto_resolved" over the row.
 * It does not know the rule that a confirmed event keeps its time (PR #808), so
 * it would undo a confirmation. Add that rule first. Before a run, also:
 * - sort `fetchAllEvents` by `id`, because pages without a unique order can
 *   repeat one row and miss another (#466);
 * - ask the owner, because step 3 pays for one DeepSeek call per event.
 */

import path from "path";
import fs from "fs/promises";
import { fileURLToPath } from "url";
import { supabase } from "../lib/store/supabase.js";
import { extractDateTime } from "../lib/dates/date-handler.js";
import { callDeepSeek } from "../lib/deepseek/deepseek.js";
import { clearRuleCache } from "../lib/rules/rule-engine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPORT_PATH = path.resolve(__dirname, "../../../../docs/audits/rules/mismatches.md");
const FULL_REPORT_PATH = path.resolve(__dirname, "../../../../docs/audits/rules/full.md");

// Delay between fresh DeepSeek API calls to avoid rate limits
const DEEPSEEK_DELAY_MS = 800;

interface EventRow {
  id: string;
  title: string;
  source: string;
  raw_date_text: string;
  start_time: string;
  end_time: string | null;
  deepseek_response: Record<string, unknown> | null;
  source_url: string | null;
}

interface AuditEntry {
  id: string;
  title: string;
  source: string;
  raw_date_text: string;
  stored_start: string;
  stored_end: string | null;
  extracted_start: string | null;
  extracted_end: string | null;
  method: "rules" | "deepseek_cached" | "deepseek_new" | "failed";
  deepseek_confidence?: number;
  start_date_match: boolean;
  start_time_match: boolean;
  end_match: boolean;
  source_url: string | null;
}

// ── helpers ──────────────────────────────────────────────────────────────────

function toISO(date: string | null | undefined, time: string | null | undefined): string | null {
  if (!date) return null;
  return time ? `${date}T${time}:00+08:00` : `${date}T00:00:00+08:00`;
}

function parseSGT(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  const loc = d.toLocaleString("en-SG", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  // "09/04/2026, 20:00"
  const [datePart, timePart] = loc.split(", ");
  const [dd, mm, yyyy] = datePart.split("/");
  return { date: `${yyyy}-${mm}-${dd}`, time: timePart };
}

function compareISO(stored: string | null, extracted: string | null): boolean {
  if (!stored && !extracted) return true;
  if (!stored || !extracted) return false;
  try {
    const s = parseSGT(stored);
    const e = parseSGT(extracted);
    return s.date === e.date && s.time === e.time;
  } catch {
    return false;
  }
}

function compareDateOnly(stored: string, extracted: string | null): boolean {
  if (!extracted) return false;
  try {
    return parseSGT(stored).date === parseSGT(extracted).date;
  } catch {
    return false;
  }
}

function compareTimeOnly(stored: string, extracted: string | null): boolean {
  if (!extracted) return false;
  try {
    return parseSGT(stored).time === parseSGT(extracted).time;
  } catch {
    return false;
  }
}

// ── fetch all events ──────────────────────────────────────────────────────────

async function fetchAllEvents(): Promise<EventRow[]> {
  const all: EventRow[] = [];
  let offset = 0;
  const batch = 1000;

  while (true) {
    const { data, error } = await supabase
      .from("events")
      .select(
        "id, title, source, raw_date_text, start_time, end_time, deepseek_response, source_url",
      )
      .not("raw_date_text", "is", null)
      .not("start_time", "is", null)
      .range(offset, offset + batch - 1);

    if (error) throw new Error(`Supabase error: ${error.message}`);
    if (!data || data.length === 0) break;
    all.push(...(data as EventRow[]));
    if (data.length < batch) break;
    offset += batch;
  }

  return all;
}

// ── main ──────────────────────────────────────────────────────────────────────

async function main() {
  clearRuleCache();

  console.log("Fetching all events...");
  const events = await fetchAllEvents();
  console.log(`Found ${events.length} events with raw_date_text\n`);

  const mismatches: AuditEntry[] = [];
  const matches: AuditEntry[] = [];
  const stats = { total: 0, rules: 0, deepseekCached: 0, deepseekNew: 0, failed: 0, matched: 0 };
  let lastDeepSeekCall = 0;
  let deepseekAvailable = true; // set false on first timeout

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    stats.total++;

    if (i % 200 === 0) {
      console.log(`  ${i}/${events.length} (mismatches: ${mismatches.length})`);
    }

    let extractedStart: string | null = null;
    let extractedEnd: string | null = null;
    let method: AuditEntry["method"] = "failed";
    let deepseekConfidence: number | undefined;

    // Layer 1-3: rule chain
    const ruleResult = await extractDateTime(ev.raw_date_text, ev.source);
    if (ruleResult) {
      if (ruleResult.date && !ruleResult.start) {
        // Handler returned date-only (time comes from an external source like a detail API).
        // Borrow stored time so comparison focuses on date correctness.
        const storedTime = parseSGT(ev.start_time).time;
        extractedStart = `${ruleResult.date}T${storedTime}:00+08:00`;
        extractedEnd = ev.end_time; // can't verify end from raw_date_text
      } else {
        extractedStart = toISO(ruleResult.date, ruleResult.start);
        extractedEnd = toISO(ruleResult.endDate, ruleResult.end);
      }
      method = "rules";
      stats.rules++;
    } else {
      // Use cached deepseek_response if available
      const cached = ev.deepseek_response as Record<string, unknown> | null;
      if (cached?.extracted) {
        const ext = cached.extracted as Record<string, string | null>;
        extractedStart = toISO(ext.start_date, ext.start_time);
        extractedEnd = toISO(ext.end_date, ext.end_time);
        method = "deepseek_cached";
        deepseekConfidence = typeof cached.confidence === "number" ? cached.confidence : undefined;
        stats.deepseekCached++;
      } else if (deepseekAvailable) {
        // Fresh DeepSeek call — rate-limit
        const now = Date.now();
        const wait = DEEPSEEK_DELAY_MS - (now - lastDeepSeekCall);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        lastDeepSeekCall = Date.now();

        const dsResult = await Promise.race([
          callDeepSeek(ev.source, ev.raw_date_text),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 5_000)),
        ]);

        if (dsResult === null) {
          // Timeout — DeepSeek unavailable, skip all future API calls
          deepseekAvailable = false;
          console.log("\n  [warn] DeepSeek timed out — skipping fresh API calls for remainder");
          stats.failed++;
        } else if (dsResult.extracted?.start_date) {
          extractedStart = toISO(dsResult.extracted.start_date, dsResult.extracted.start_time);
          extractedEnd = toISO(dsResult.extracted.end_date, dsResult.extracted.end_time);
          method = "deepseek_new";
          deepseekConfidence = dsResult.confidence;
          stats.deepseekNew++;

          // Write AI result back to DB if confident enough
          if (extractedStart && (dsResult.confidence ?? 0) >= 80) {
            await supabase
              .from("events")
              .update({
                start_time: extractedStart,
                ...(extractedEnd ? { end_time: extractedEnd } : {}),
                deepseek_response: dsResult as unknown as Record<string, unknown>,
                review_status: "auto_resolved",
              })
              .eq("id", ev.id);
            console.log(`  [saved] ${ev.title.slice(0, 50)} → ${extractedStart}`);
          }
        } else {
          stats.failed++;
        }
      } else {
        stats.failed++;
      }
    }

    const startDateMatch = compareDateOnly(ev.start_time, extractedStart);
    const startTimeMatch = compareTimeOnly(ev.start_time, extractedStart);
    // End mismatch only when BOTH sides have a value AND they differ.
    // - extractedEnd null → we couldn't extract it → OK
    // - stored end_time null → DB has no end → OK (extracted extra info)
    // - both have values → must match
    const endMatch =
      extractedEnd === null || ev.end_time === null ? true : compareISO(ev.end_time, extractedEnd);
    const fullyMatched = compareISO(ev.start_time, extractedStart) && endMatch;

    const entry: AuditEntry = {
      id: ev.id,
      title: ev.title,
      source: ev.source,
      raw_date_text: ev.raw_date_text,
      stored_start: ev.start_time,
      stored_end: ev.end_time,
      extracted_start: extractedStart,
      extracted_end: extractedEnd,
      method,
      deepseek_confidence: deepseekConfidence,
      start_date_match: startDateMatch,
      start_time_match: startTimeMatch,
      end_match: endMatch,
      source_url: ev.source_url,
    };

    if (fullyMatched) {
      stats.matched++;
      matches.push(entry);
    } else {
      mismatches.push({
        ...entry,
      });
    }
  }

  const t = stats.total;
  console.log("\n=== RESULTS ===");
  console.log(`Total events:        ${t}`);
  console.log(`Rules matched:       ${stats.rules} (${pct(stats.rules, t)})`);
  console.log(`DeepSeek (cached):   ${stats.deepseekCached} (${pct(stats.deepseekCached, t)})`);
  console.log(`DeepSeek (new API):  ${stats.deepseekNew} (${pct(stats.deepseekNew, t)})`);
  console.log(`Extraction failed:   ${stats.failed} (${pct(stats.failed, t)})`);
  console.log(`Stored == Extracted: ${stats.matched} (${pct(stats.matched, t)})`);
  console.log(`Mismatches:          ${mismatches.length} (${pct(mismatches.length, t)})`);

  await writeReport(mismatches, stats);
  await writeFullReport(mismatches, matches, stats);
  console.log(`\nMismatch report: ${REPORT_PATH}`);
  console.log(`Full report:     ${FULL_REPORT_PATH}`);
}

function pct(n: number, total: number) {
  return total === 0 ? "0%" : `${((n / total) * 100).toFixed(1)}%`;
}

// ── report ────────────────────────────────────────────────────────────────────

async function writeReport(mismatches: AuditEntry[], stats: Record<string, number>) {
  const t = stats.total;
  const bySource: Record<string, AuditEntry[]> = {};
  for (const m of mismatches) {
    (bySource[m.source] ??= []).push(m);
  }

  let md = `# Rules Audit Report\n\n`;
  md += `_Generated: ${new Date().toISOString()}_\n\n`;

  md += `## Summary\n\n`;
  md += `| Metric | Count | % |\n|---|---:|---:|\n`;
  md += `| Total events audited | ${t} | 100% |\n`;
  md += `| Rule chain extraction | ${stats.rules} | ${pct(stats.rules, t)} |\n`;
  md += `| AI extraction (cached) | ${stats.deepseekCached} | ${pct(stats.deepseekCached, t)} |\n`;
  md += `| AI extraction (new call) | ${stats.deepseekNew} | ${pct(stats.deepseekNew, t)} |\n`;
  md += `| Extraction failed | ${stats.failed} | ${pct(stats.failed, t)} |\n`;
  md += `| **Stored == Extracted** | **${stats.matched}** | **${pct(stats.matched, t)}** |\n`;
  md += `| **Mismatches** | **${mismatches.length}** | **${pct(mismatches.length, t)}** |\n\n`;

  if (mismatches.length === 0) {
    md += `> All stored values match extraction. Rules are in good shape.\n`;
    await fs.writeFile(REPORT_PATH, md, "utf-8");
    return;
  }

  md += `## Mismatches by Source\n\n`;

  for (const [source, entries] of Object.entries(bySource).sort(
    (a, b) => b[1].length - a[1].length,
  )) {
    md += `### ${source} — ${entries.length} mismatch${entries.length > 1 ? "es" : ""}\n\n`;
    md += `| Title | Raw Date Text | Stored Start | Extracted Start | Date ✓ | Time ✓ | End ✓ | Method |\n`;
    md += `|---|---|---|---|:---:|:---:|:---:|---|\n`;

    for (const e of entries) {
      const titleText = e.title.slice(0, 45).replace(/\|/g, "\\|");
      const title = e.source_url ? `[${titleText}](${e.source_url})` : titleText;
      const raw = e.raw_date_text.slice(0, 55).replace(/\|/g, "\\|");
      const storedStart = fmtISO(e.stored_start);
      const extStart = e.extracted_start ? fmtISO(e.extracted_start) : "❌ failed";
      const method =
        e.method === "deepseek_cached"
          ? `AI cached${e.deepseek_confidence != null ? ` (${e.deepseek_confidence}%)` : ""}`
          : e.method === "deepseek_new"
            ? `AI new${e.deepseek_confidence != null ? ` (${e.deepseek_confidence}%)` : ""}`
            : e.method;

      md += `| ${title} | ${raw} | ${storedStart} | ${extStart} | ${tick(e.start_date_match)} | ${tick(e.start_time_match)} | ${tick(e.end_match)} | ${method} |\n`;
    }
    md += "\n";
  }

  await fs.mkdir(path.dirname(REPORT_PATH), { recursive: true });
  await fs.writeFile(REPORT_PATH, md, "utf-8");
}

// ── full report (mismatches + matches) ───────────────────────────────────────

async function writeFullReport(
  mismatches: AuditEntry[],
  matches: AuditEntry[],
  stats: Record<string, number>,
) {
  const t = stats.total;
  const allEntries = [...mismatches, ...matches];

  // Group all entries by source, preserving mismatch-first order within each group
  const bySource: Record<string, AuditEntry[]> = {};
  for (const e of allEntries) {
    (bySource[e.source] ??= []).push(e);
  }

  let md = `# Rules Audit Full Report\n\n`;
  md += `_Generated: ${new Date().toISOString()}_\n\n`;

  md += `## Summary\n\n`;
  md += `| Metric | Count | % |\n|---|---:|---:|\n`;
  md += `| Total events audited | ${t} | 100% |\n`;
  md += `| Rule chain extraction | ${stats.rules} | ${pct(stats.rules, t)} |\n`;
  md += `| AI extraction (cached) | ${stats.deepseekCached} | ${pct(stats.deepseekCached, t)} |\n`;
  md += `| AI extraction (new call) | ${stats.deepseekNew} | ${pct(stats.deepseekNew, t)} |\n`;
  md += `| Extraction failed | ${stats.failed} | ${pct(stats.failed, t)} |\n`;
  md += `| **Stored == Extracted** | **${stats.matched}** | **${pct(stats.matched, t)}** |\n`;
  md += `| **Mismatches** | **${mismatches.length}** | **${pct(mismatches.length, t)}** |\n\n`;

  md += `## All Events by Source\n\n`;

  // Sort sources by mismatch count descending
  for (const [source, entries] of Object.entries(bySource).sort((a, b) => {
    const aMismatches = a[1].filter(
      (e) => !e.start_date_match || !e.start_time_match || !e.end_match,
    ).length;
    const bMismatches = b[1].filter(
      (e) => !e.start_date_match || !e.start_time_match || !e.end_match,
    ).length;
    return bMismatches - aMismatches || b[1].length - a[1].length;
  })) {
    const sourceMismatches = entries.filter(
      (e) => !e.start_date_match || !e.start_time_match || !e.end_match,
    ).length;
    md += `### ${source} — ${entries.length} event${entries.length > 1 ? "s" : ""} (${sourceMismatches} mismatch${sourceMismatches !== 1 ? "es" : ""})\n\n`;
    md += `| Status | Title | Raw Date Text | Stored Start | Extracted Start | Date ✓ | Time ✓ | End ✓ | Method |\n`;
    md += `|:---:|---|---|---|---|:---:|:---:|:---:|---|\n`;

    // Mismatches first, then matches
    const sorted = [
      ...entries.filter((e) => !e.start_date_match || !e.start_time_match || !e.end_match),
      ...entries.filter((e) => e.start_date_match && e.start_time_match && e.end_match),
    ];

    for (const e of sorted) {
      const isMatch = e.start_date_match && e.start_time_match && e.end_match;
      const status = isMatch ? "✅" : "❌";
      const titleText = e.title.slice(0, 45).replace(/\|/g, "\\|");
      const title = e.source_url ? `[${titleText}](${e.source_url})` : titleText;
      const raw = e.raw_date_text.slice(0, 55).replace(/\|/g, "\\|");
      const storedStart = fmtISO(e.stored_start);
      const extStart = e.extracted_start ? fmtISO(e.extracted_start) : "failed";
      const method =
        e.method === "deepseek_cached"
          ? `AI cached${e.deepseek_confidence != null ? ` (${e.deepseek_confidence}%)` : ""}`
          : e.method === "deepseek_new"
            ? `AI new${e.deepseek_confidence != null ? ` (${e.deepseek_confidence}%)` : ""}`
            : e.method;

      md += `| ${status} | ${title} | ${raw} | ${storedStart} | ${extStart} | ${tick(e.start_date_match)} | ${tick(e.start_time_match)} | ${tick(e.end_match)} | ${method} |\n`;
    }
    md += "\n";
  }

  await fs.mkdir(path.dirname(FULL_REPORT_PATH), { recursive: true });
  await fs.writeFile(FULL_REPORT_PATH, md, "utf-8");
}

function fmtISO(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-SG", {
      timeZone: "Asia/Singapore",
      dateStyle: "short",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

function tick(v: boolean): string {
  return v ? "✓" : "✗";
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
