/**
 * POST /admin/api/ai-fix
 * Manually triggers DeepSeek AI analysis for failed events from a scraper run.
 * Body: { run_id: string } — processes failed_events from that run's extraction_report.
 * Processes up to 20 events per call to stay within timeout limits.
 * A call that brings back no answer leaves the event alone and is reported as
 * unavailable, with its reason. A failed event write is reported as
 * write_failed, with its error, and counted apart. An event deleted since the
 * run (the write matched no row) is reported as gone and counted apart too, and
 * so is an event that the operator has confirmed: nothing is asked about it and
 * it is reported as skipped_confirmed (#124).
 * Without DEEPSEEK_API_KEY it does not run (503).
 */

import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/admin/supabase-admin";
import { adminRoute } from "@/lib/admin/admin-route";
import type { AiFixRequest, AiFixResponse, AiFixRow } from "@/lib/admin/contracts";
import {
  collectWork,
  fixFailedEvent,
  type EventFix,
  type ReportedRun,
} from "@/lib/admin/failed-events";
import { readConfirmedIds } from "@/lib/admin/unconfirmed-events";
import { readErrorMessage } from "@/lib/read-error";

export const runtime = "edge";

const BATCH_LIMIT = 20;

export const POST = adminRoute<AiFixResponse>(async (request) => {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "DEEPSEEK_API_KEY is not set, so the AI fix cannot run" },
      { status: 503 },
    );
  }
  const supabase = getAdminSupabase();
  const { run_id } = (await request.json()) as Partial<AiFixRequest>;

  if (!run_id) return NextResponse.json({ error: "run_id required" }, { status: 400 });

  // Load the run and its extraction report
  const {
    data: run,
    error: runErr,
    status,
  } = await supabase
    .from("scraper_runs")
    .select("id, source, extraction_report")
    .eq("id", run_id)
    .maybeSingle();

  // A failed read is not a missing run (#256).
  if (runErr) {
    return NextResponse.json(
      { error: `Couldn't read the run: ${readErrorMessage(runErr, status)}` },
      { status: 500 },
    );
  }
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });

  const { items } = collectWork([run as ReportedRun], BATCH_LIMIT);
  if (items.length === 0) {
    return NextResponse.json({ processed: 0, resolved: 0, message: "No actionable events" });
  }

  const confirmed = await readConfirmedIds(
    supabase,
    items.map(({ event }) => event.id),
  );
  if ("error" in confirmed) return NextResponse.json(confirmed, { status: 500 });

  const results: AiFixRow[] = [];
  for (const item of items) {
    const fix = await fixFailedEvent(supabase, apiKey, item, confirmed);
    results.push(toRow(item.event.id, fix));
  }
  const count = (status: AiFixRow["status"]) =>
    results.filter((row) => row.status === status).length;

  return NextResponse.json({
    processed: items.length,
    resolved: count("resolved"),
    unavailable: count("unavailable"),
    write_failed: count("write_failed"),
    gone: count("gone"),
    skipped_confirmed: count("skipped_confirmed"),
    results,
  });
});

function toRow(id: string, fix: EventFix): AiFixRow {
  switch (fix.status) {
    case "resolved":
    case "failed":
      return { id, status: fix.status, confidence: fix.answer.confidence };
    case "unavailable":
      return { id, status: fix.status, reason: fix.reason };
    case "write_failed":
      return { id, status: fix.status, error: fix.error };
    case "gone":
    case "skipped_confirmed":
      return { id, status: fix.status };
  }
}
