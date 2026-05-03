/**
 * Diagnostic — for every sistic wrong_date / wrong_time event in
 * tmp/audit-merged.json, fetch (a) the SISTIC detail API and (b) the live
 * SPA page via CDP, then compare with what's in DB and what the audit
 * observed. Prints a table for manual triage.
 *
 * Usage:
 *   cd apps/scraper && pnpm tsx --env-file=../../.env.audit scripts/probe-sistic-wrong.ts
 */

import { readFileSync } from "node:fs";
import { PATHS } from "./audit-paths.js";

const PROXY = "http://localhost:3456";
const HYDRATE_MS = 5000;
const SLEEP_MS = 2500;

interface MergedRow {
  event_id: string;
  source: string;
  source_url: string | null;
  title: string;
  stored_start: string;
  actual_start: string | null;
  datetime_issue: string;
}

function toSGT(iso: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  const ymd = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
  const hm = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Singapore",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return `${ymd} ${hm}`;
}

interface SisticApi {
  event_date?: string | null;
  event_date_notes?: string | null;
  start_date?: string | null;
  end_date?: string | null;
}

async function fetchApi(url: string): Promise<SisticApi | null> {
  try {
    const u = new URL(url);
    const alias = u.pathname.replace(/^\/events\//, "").replace(/\/$/, "");
    const r = await fetch(
      `https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code=${encodeURIComponent(alias)}`,
      { headers: { "User-Agent": "Mozilla/5.0" } },
    );
    if (!r.ok) return null;
    return (await r.json()) as SisticApi;
  } catch {
    return null;
  }
}

async function probeCdp(
  url: string,
): Promise<{ dateTimeProse: string[]; firstHits: string[] } | null> {
  let target: string | null = null;
  try {
    const r = await fetch(`${PROXY}/new?url=${encodeURIComponent(url)}`);
    if (!r.ok) return null;
    const j = (await r.json()) as { targetId?: string };
    target = j.targetId ?? null;
    if (!target) return null;
    await new Promise((rr) => setTimeout(rr, HYDRATE_MS));
    const er = await fetch(`${PROXY}/eval?target=${target}`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: `(() => {
  const text = document.body.innerText;
  // "Sat, 30 May 2026 - Sun, 31 May 2026, 7.30pm"
  // "Fri 9 May 2026, 8pm"
  // "Sun, 3 May 2026, 12.30pm - 3pm"
  const dateTime = (text.match(/\\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)?,?\\s*\\d{1,2}\\s+\\w+\\s+\\d{4}[^\\n]{0,120}/gi) || []).slice(0, 12);
  // First view of date+time fragments after "Event Date" label
  const labelled = (text.match(/(?:Event\\s+Date(?:s)?(?:\\s*&?\\s*Tim(?:e|ings))?|Date(?:s)?\\s*&\\s*Tim(?:e|ings)|When)[\\s:]*([^\\n]{0,400})/gi) || []).slice(0, 3);
  return JSON.stringify({dateTimeProse: dateTime, firstHits: labelled});
})()`,
    });
    if (!er.ok) return null;
    const resp = (await er.json()) as { value?: string };
    if (!resp.value) return null;
    return JSON.parse(resp.value);
  } finally {
    if (target) await fetch(`${PROXY}/close?target=${target}`).catch(() => {});
  }
}

async function main() {
  const merged = JSON.parse(readFileSync(PATHS.merged, "utf8")) as { results: MergedRow[] };
  const targets = merged.results.filter(
    (r) =>
      r.source === "sistic" &&
      (r.datetime_issue === "wrong_date" || r.datetime_issue === "wrong_time"),
  );

  console.log(`# Sistic wrong_date/wrong_time triage (${targets.length} events)\n`);

  for (let i = 0; i < targets.length; i++) {
    const r = targets[i];
    const api = await fetchApi(r.source_url!);
    const cdp = await probeCdp(r.source_url!);

    console.log(`---\n## ${i + 1}. ${r.title.slice(0, 70)}`);
    console.log(`URL: ${r.source_url!.split("?")[0]}`);
    console.log(`Issue: ${r.datetime_issue}`);
    console.log(`DB:    ${toSGT(r.stored_start)} SGT`);
    console.log(`Audit: ${toSGT(r.actual_start)} SGT`);
    console.log("API:");
    console.log(`  start_date:  ${api?.start_date ?? "-"}`);
    console.log(`  end_date:    ${api?.end_date ?? "-"}`);
    console.log(`  event_date:       ${(api?.event_date ?? "").slice(0, 200)}`);
    console.log(
      `  event_date_notes: ${(api?.event_date_notes ?? "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .slice(0, 200)}`,
    );
    if (cdp) {
      console.log("CDP body (first 6 dateTime hits):");
      for (const t of cdp.dateTimeProse.slice(0, 6)) console.log(`  · ${t.slice(0, 120)}`);
    }
    await new Promise((rr) => setTimeout(rr, SLEEP_MS));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
