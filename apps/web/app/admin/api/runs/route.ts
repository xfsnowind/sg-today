import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/supabase-admin";

export const runtime = "edge";

export async function GET() {
  const supabase = getAdminSupabase();

  const { data, error } = await supabase
    .from("scraper_runs")
    .select(
      "id, source, started_at, finished_at, status, events_found, events_created, events_updated, error_message, extraction_report",
    )
    .order("started_at", { ascending: false })
    .limit(200);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ runs: data ?? [] });
}
