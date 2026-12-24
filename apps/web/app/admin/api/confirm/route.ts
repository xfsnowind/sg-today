import { NextResponse } from "next/server";
import { isRuleBodySafe, isRegexPatternSafe } from "@sg-today/rule-safety";
import { getAdminSupabase } from "@/lib/admin/supabase-admin";
import { adminRoute } from "@/lib/admin/admin-route";
import type { ConfirmRequest } from "@/lib/admin/contracts";
import type { ApiOk } from "@/lib/api-answers";
import { readErrorMessage } from "@/lib/read-error";

export const runtime = "edge";

export const POST = adminRoute<ApiOk>(async (request) => {
  const supabase = getAdminSupabase();
  const { eventId, startTime, endTime, saveRule, rule } =
    (await request.json()) as Partial<ConfirmRequest>;

  if (!eventId) return NextResponse.json({ error: "eventId required" }, { status: 400 });

  // Gate the learned rule BEFORE any DB write: the extract_function is executed
  // by the scraper (node:vm sandbox) AND by the admin preview page, and the
  // regex_pattern is run with `.test()` on the scraper main thread. Both must
  // pass the same static reject-lists the scraper applies on persist (H2/H3),
  // so an unsafe body or a ReDoS-prone pattern never reaches date_format_rules.
  if (saveRule && rule) {
    if (!isRuleBodySafe(rule.extract_function)) {
      return NextResponse.json({ error: "unsafe rule body" }, { status: 400 });
    }
    if (!isRegexPatternSafe(rule.regex_pattern)) {
      return NextResponse.json({ error: "unsafe rule regex" }, { status: 400 });
    }
  }

  // Update event with corrected times
  const update: Record<string, unknown> = {
    review_status: "confirmed",
    reviewed_at: new Date().toISOString(),
  };
  if (startTime) update.start_time = startTime;
  if (endTime !== undefined) update.end_time = endTime;

  // A failed write is answered as a failure, naming the step, or the editor
  // reads it as saved (#286). A failed event write stops before the rule, so
  // a retry does not hit the rule's unique keys. An UPDATE that matches no row
  // is no error, so the ids it wrote say whether the event is still there (#510).
  const eventWrite = await supabase.from("events").update(update).eq("id", eventId).select("id");
  if (eventWrite.error) {
    return NextResponse.json(
      { error: `event not updated: ${readErrorMessage(eventWrite.error, eventWrite.status)}` },
      { status: 500 },
    );
  }
  if (!eventWrite.data.length) {
    return NextResponse.json(
      { error: "event not updated: it is no longer in the database" },
      { status: 404 },
    );
  }

  // Optionally save rule
  if (saveRule && rule) {
    const ruleWrite = await supabase.from("date_format_rules").insert({
      source: rule.source,
      pattern_name: rule.pattern_name,
      regex_pattern: rule.regex_pattern,
      extract_logic: rule.extract_function,
      example_input: rule.example_input ?? null,
      priority: 5,
      is_active: true,
      auto_generated: false,
    });
    if (ruleWrite.error) {
      return NextResponse.json(
        {
          error: `event confirmed, but the rule was not saved: ${readErrorMessage(ruleWrite.error, ruleWrite.status)}`,
        },
        { status: 500 },
      );
    }
  }

  return NextResponse.json({ ok: true });
});
