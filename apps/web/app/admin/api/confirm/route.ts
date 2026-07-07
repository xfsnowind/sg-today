import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/require-admin";

export const runtime = "edge";

export async function POST(request: Request) {
  try {
    await requireAdmin(request);
  } catch (r) {
    return r as Response;
  }
  const supabase = getAdminSupabase();
  const body = await request.json();
  const { eventId, startTime, endTime, saveRule, rule } = body;

  if (!eventId) return NextResponse.json({ error: "eventId required" }, { status: 400 });

  // Update event with corrected times
  const update: Record<string, unknown> = {
    review_status: "confirmed",
    reviewed_at: new Date().toISOString(),
  };
  if (startTime) update.start_time = startTime;
  if (endTime !== undefined) update.end_time = endTime;

  await supabase.from("events").update(update).eq("id", eventId);

  // Optionally save rule
  if (saveRule && rule) {
    await supabase.from("date_format_rules").insert({
      source: rule.source,
      pattern_name: rule.pattern_name,
      regex_pattern: rule.regex_pattern,
      extract_logic: rule.extract_function,
      example_input: rule.example_input ?? null,
      priority: 5,
      is_active: true,
      auto_generated: false,
    });
  }

  return NextResponse.json({ ok: true });
}
