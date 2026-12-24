import { createClient } from "@supabase/supabase-js";
import { writeFileSync } from "fs";
import { PATHS } from "./audit-paths.js";

async function main() {
  const sb = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const recurringMap: Record<string, boolean> = {};
  let from = 0;
  while (true) {
    const { data, error } = await sb
      .from("events")
      .select("id, is_recurring")
      .eq("status", "active")
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    if (!data?.length) break;
    for (const r of data) recurringMap[r.id] = !!r.is_recurring;
    if (data.length < 1000) break;
    from += 1000;
  }
  writeFileSync(PATHS.isRecurring, JSON.stringify(recurringMap));
  const recurringCount = Object.values(recurringMap).filter(Boolean).length;
  console.log(
    "Saved is_recurring for",
    Object.keys(recurringMap).length,
    "events;",
    recurringCount,
    "recurring →",
    PATHS.isRecurring,
  );

  const occByEvent: Record<
    string,
    Array<{ date: string; start_time: string | null; end_time: string | null }>
  > = {};
  from = 0;
  let total = 0;
  while (true) {
    const { data, error } = await sb
      .from("event_occurrences")
      .select("event_id, date, start_time, end_time")
      .order("event_id", { ascending: true })
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    if (!data?.length) break;
    for (const o of data) {
      (occByEvent[o.event_id] ||= []).push({
        date: o.date,
        start_time: o.start_time,
        end_time: o.end_time,
      });
    }
    total += data.length;
    if (data.length < 1000) break;
    from += 1000;
  }
  for (const id of Object.keys(occByEvent)) {
    occByEvent[id].sort((a, b) => a.date.localeCompare(b.date));
  }
  writeFileSync(PATHS.occurrences, JSON.stringify(occByEvent));
  console.log(
    "Saved",
    total,
    "occurrence rows across",
    Object.keys(occByEvent).length,
    "events →",
    PATHS.occurrences,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
