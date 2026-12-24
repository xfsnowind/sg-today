/**
 * Audits events from the latest scraper session.
 * Compares API-provided date/time fields against what's actually stored in DB.
 * Outputs JSON to /tmp/latest-run-audit.json
 */
import { supabase } from "../lib/store/supabase.js";

// ── 1. Find the latest scraper session (runs within 30 min of each other) ────
const { data: recentRuns } = await supabase
  .from("scraper_runs")
  .select(
    "id, source, started_at, finished_at, status, events_found, events_created, events_updated, error_message",
  )
  .order("started_at", { ascending: false })
  .limit(100);

if (!recentRuns?.length) throw new Error("No scraper runs found");

// Group into session: runs within 30 min of the latest run
const latestTime = new Date(recentRuns[0].started_at).getTime();
const SESSION_GAP = 30 * 60 * 1000;
const sessionRuns = recentRuns.filter(
  (r) => latestTime - new Date(r.started_at).getTime() < SESSION_GAP,
);

const sessionStart = sessionRuns.map((r) => r.started_at).sort()[0];
const sessionEnd = sessionRuns
  .map((r) => r.finished_at ?? r.started_at)
  .sort()
  .at(-1)!;

console.log(`Session: ${sessionStart} → ${sessionEnd}`);
console.log(`Sources: ${sessionRuns.map((r) => r.source).join(", ")}`);

// ── 2. Fetch events updated during this session ───────────────────────────────
const { data: events, error } = await supabase
  .from("events")
  .select(
    "id, title, source, start_time, end_time, raw_date_text, source_url, review_status, created_at, updated_at",
  )
  .gte("updated_at", sessionStart)
  .lte("updated_at", new Date(new Date(sessionEnd).getTime() + 5 * 60 * 1000).toISOString())
  .order("source", { ascending: true })
  .order("start_time", { ascending: true });

if (error) throw new Error(`Events query failed: ${error.message}`);
console.log(`Events touched in session: ${events?.length ?? 0}`);

// ── 3. Classify each event's date/time quality ───────────────────────────────
const SGT_OFFSET = 8 * 3600 * 1000;

function classifyTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "invalid";
  // Midnight UTC = no time info (date-only)
  if (iso.endsWith("T00:00:00.000Z")) return "midnight_utc";
  // Check if it's midnight SGT (00:00 SGT = 16:00 UTC previous day)
  const sgtHour = new Date(d.getTime() + SGT_OFFSET).getUTCHours();
  if (sgtHour === 0) return "midnight_sgt";
  return "has_time";
}

function isInPast(iso: string): boolean {
  return new Date(iso).getTime() < Date.now();
}

function isFarFuture(iso: string): boolean {
  const oneYear = Date.now() + 365 * 24 * 3600 * 1000;
  return new Date(iso).getTime() > oneYear;
}

const classified = (events ?? []).map((e) => {
  const startClass = classifyTime(e.start_time);
  const endClass = e.end_time ? classifyTime(e.end_time) : "none";
  return {
    id: e.id,
    title: e.title.slice(0, 60),
    source: e.source,
    start_time: e.start_time,
    end_time: e.end_time,
    raw_date_text: e.raw_date_text?.slice(0, 100) ?? null,
    source_url: e.source_url,
    review_status: e.review_status,
    start_class: startClass,
    end_class: endClass,
    start_in_past: isInPast(e.start_time),
    start_far_future: isFarFuture(e.start_time),
    has_end_time: !!e.end_time,
  };
});

// ── 4. Per-source statistics ──────────────────────────────────────────────────
const sources = [...new Set(classified.map((e) => e.source))].sort();
const bySource = sources.map((source) => {
  const evs = classified.filter((e) => e.source === source);
  const run = sessionRuns.find((r) => r.source === source);
  const hasTime = evs.filter((e) => e.start_class === "has_time").length;
  const midnight = evs.filter((e) => e.start_class === "midnight_utc").length;
  const midnightSgt = evs.filter((e) => e.start_class === "midnight_sgt").length;
  const inPast = evs.filter((e) => e.start_in_past).length;
  const farFuture = evs.filter((e) => e.start_far_future).length;
  const withEnd = evs.filter((e) => e.has_end_time).length;
  const needsReview = evs.filter((e) => e.review_status === "needs_review").length;
  return {
    source,
    total: evs.length,
    run_status: run?.status ?? "unknown",
    events_found: run?.events_found ?? 0,
    events_created: run?.events_created ?? 0,
    events_updated: run?.events_updated ?? 0,
    run_error: run?.error_message ?? null,
    has_time: hasTime,
    has_time_pct: evs.length ? Math.round((hasTime / evs.length) * 100) : 0,
    midnight_utc: midnight,
    midnight_sgt: midnightSgt,
    in_past: inPast,
    far_future: farFuture,
    with_end_time: withEnd,
    needs_review: needsReview,
    // Sample of problematic events
    midnight_samples: evs
      .filter((e) => e.start_class === "midnight_utc")
      .slice(0, 3)
      .map((e) => ({ title: e.title, raw: e.raw_date_text, url: e.source_url })),
  };
});

// ── 5. Overall summary ────────────────────────────────────────────────────────
const total = classified.length;
const summary = {
  session_start: sessionStart,
  session_end: sessionEnd,
  sources_in_session: sessionRuns.length,
  failed_sources: sessionRuns.filter((r) => r.status === "failed").map((r) => r.source),
  total_events_touched: total,
  has_time: classified.filter((e) => e.start_class === "has_time").length,
  midnight_utc: classified.filter((e) => e.start_class === "midnight_utc").length,
  midnight_sgt: classified.filter((e) => e.start_class === "midnight_sgt").length,
  in_past: classified.filter((e) => e.start_in_past).length,
  far_future: classified.filter((e) => e.start_far_future).length,
  with_end_time: classified.filter((e) => e.has_end_time).length,
  needs_review: classified.filter((e) => e.review_status === "needs_review").length,
};

const output = { summary, by_source: bySource, events: classified };

const fs = await import("fs");
fs.writeFileSync("/tmp/latest-run-audit.json", JSON.stringify(output, null, 2));
console.log("\n=== SUMMARY ===");
console.log(`Total events touched: ${summary.total_events_touched}`);
console.log(
  `Has specific time: ${summary.has_time} (${Math.round((summary.has_time / total) * 100)}%)`,
);
console.log(
  `Midnight UTC (date-only): ${summary.midnight_utc} (${Math.round((summary.midnight_utc / total) * 100)}%)`,
);
console.log(`Midnight SGT: ${summary.midnight_sgt}`);
console.log(`In past: ${summary.in_past}`);
console.log(`Far future (>1yr): ${summary.far_future}`);
console.log(
  `With end_time: ${summary.with_end_time} (${Math.round((summary.with_end_time / total) * 100)}%)`,
);
console.log(`Needs review: ${summary.needs_review}`);
console.log(`Failed sources: ${summary.failed_sources.join(", ") || "none"}`);
console.log(`\nWrote full report to /tmp/latest-run-audit.json`);
