import { NextResponse } from "next/server";
import type { SchedulePattern } from "@sg-today/types";
import { fetchAllPages } from "@sg-today/supabase-client";
import { isRuleBodySafe, isRegexPatternSafe } from "@sg-today/rule-safety";
import { getAdminSupabase } from "@/lib/admin/supabase-admin";
import { adminRoute } from "@/lib/admin/admin-route";
import { dayAndClock, fitSeries } from "@/lib/admin/confirmed-sessions";
import type { ConfirmAsk, ConfirmRequest } from "@/lib/admin/contracts";
import type { ApiError, ApiOk } from "@/lib/api-answers";
import { readErrorMessage } from "@/lib/read-error";

export const runtime = "edge";

export const POST = adminRoute<ApiOk | ConfirmAsk>(async (request) => {
  const supabase = getAdminSupabase();
  const { eventId, startTime, endTime, saveRule, rule, removeSessions } =
    (await request.json()) as Partial<ConfirmRequest>;

  if (!eventId) return NextResponse.json({ error: "eventId required" }, { status: 400 });
  if ([startTime, endTime].some((time) => time && Number.isNaN(Date.parse(time)))) {
    return NextResponse.json(
      { error: "startTime and endTime must be ISO times or null" },
      { status: 400 },
    );
  }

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

  // The form sends null for a time left empty. With both empty nothing was corrected:
  // the operator confirmed the stored time, and no scrape brings a cleared end back (#401).
  let corrected: Record<string, unknown> = {};
  if (startTime || endTime) {
    const fitted = await fitToTime(eventId, { startTime, endTime }, removeSessions);
    if (fitted instanceof NextResponse) return fitted;
    corrected = fitted;
  }
  const update = {
    review_status: "confirmed",
    reviewed_at: new Date().toISOString(),
    ...corrected,
  };

  // A failed write is answered as a failure, naming the step, or the editor
  // reads it as saved (#286). A failed event write stops before the rule, so
  // a retry does not hit the rule's unique keys. An UPDATE that matches no row
  // is no error, so the ids it wrote say whether the event is still there (#510).
  const eventWrite = await supabase.from("events").update(update).eq("id", eventId).select("id");
  if (eventWrite.error) {
    return notUpdated(500, readErrorMessage(eventWrite.error, eventWrite.status));
  }
  if (!eventWrite.data.length) return notUpdated(404, GONE);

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

const GONE = "it is no longer in the database";

const notUpdated = (status: number, why: string) =>
  NextResponse.json<ApiError>({ error: `event not updated: ${why}` }, { status });

/**
 * Makes the stored sessions agree with a corrected time and returns the columns of the
 * event that go with it, or the answer that refuses it.
 *
 * Sessions are lost only when the operator agreed to that number of them: nothing brings
 * them back. They are written before the event, so a save that fails halfway leaves an
 * event that is still to be reviewed, and saving again finishes it.
 */
async function fitToTime(
  eventId: string,
  { startTime, endTime }: Pick<Partial<ConfirmRequest>, "startTime" | "endTime">,
  agreed: number | undefined,
): Promise<NextResponse<ApiError | ConfirmAsk> | Record<string, unknown>> {
  const supabase = getAdminSupabase();
  const read = await supabase
    .from("events")
    .select("start_time, end_time, schedule_pattern")
    .eq("id", eventId)
    .maybeSingle();
  if (read.error) {
    return notUpdated(500, `it could not be read (${readErrorMessage(read.error, read.status)})`);
  }
  if (!read.data) return notUpdated(404, GONE);
  const stored = {
    ...read.data,
    schedule_pattern: read.data.schedule_pattern as SchedulePattern | null,
  };

  const start = startTime || stored.start_time;
  const end = endTime === undefined ? stored.end_time : endTime || null;
  if (end && Date.parse(end) < Date.parse(start)) {
    const hint = dayAndClock(end).clock ? "" : ". An end date without a time means 00:00";
    return notUpdated(400, `its end (${shown(end)}) is before its start (${shown(start)})${hint}`);
  }

  const sessions = await fetchAllPages(async (offset, pageSize) => {
    const { data, error, status } = await supabase
      .from("event_occurrences")
      .select("date, start_time, end_time")
      .eq("event_id", eventId)
      .order("date")
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(readErrorMessage(error, status));
    return { rows: data, total: null };
  }).catch((e: Error) => e);
  if (sessions instanceof Error) {
    return notUpdated(500, `its sessions could not be read (${sessions.message})`);
  }

  const total = sessions.rows.length;
  const series = fitSeries(stored, sessions.rows, start, end);
  if (series.removed > 0 && series.removed !== agreed) {
    return NextResponse.json<ConfirmAsk>(
      {
        error:
          `event not updated: this time removes ${series.removed} of its ${total} ` +
          `session${total === 1 ? "" : "s"}, which cannot be undone`,
        sessionsToRemove: series.removed,
        sessions: total,
      },
      { status: 409 },
    );
  }

  if (series.sessionsChanged) {
    const write = await supabase.rpc("replace_event_occurrences", {
      p_event_id: eventId,
      p_rows: series.sessions,
    });
    if (write.error) {
      return notUpdated(
        500,
        `its sessions could not be changed (${readErrorMessage(write.error, write.status)})`,
      );
    }
  }

  return {
    ...(startTime && { start_time: startTime }),
    ...(endTime !== undefined && { end_time: endTime || null }),
    // The site lists an event without a session by its own time.
    ...(series.sessions.length === 0 && { is_recurring: false }),
    // The text says what the sessions and the pattern said before.
    ...((series.sessionsChanged || series.patternChanged) && {
      recurrence_pattern: null,
      schedule_pattern: series.pattern,
    }),
  };
}

const shown = (iso: string) => {
  const { day, clock } = dayAndClock(iso);
  return `${day} ${clock ?? "00:00"}`;
};
