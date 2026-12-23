import { supabase } from "../lib/store/supabase.js";

async function fetchAllEvents() {
  const allEvents: any[] = [];
  let offset = 0;
  const batchSize = 1000;

  while (true) {
    const { data, error } = await supabase
      .from("events")
      .select("id, title, source, source_url, ticket_url, start_time, end_time, raw_date_text")
      .eq("status", "active")
      .order("start_time", { ascending: true })
      .range(offset, offset + batchSize - 1);

    if (error) {
      console.error("Query error:", error.message);
      break;
    }
    if (!data || data.length === 0) break;
    allEvents.push(...data);
    if (data.length < batchSize) break;
    offset += batchSize;
  }

  return allEvents;
}

const events = await fetchAllEvents();
console.log(`Total active events: ${events.length}`);

// Output as JSON for processing
const output = events.map((e) => ({
  id: e.id,
  title: e.title,
  source: e.source,
  url: e.source_url || e.ticket_url,
  start_time: e.start_time,
  end_time: e.end_time,
  raw_date_text: e.raw_date_text,
}));

const fs = await import("fs");
fs.writeFileSync("/tmp/sg-today-events.json", JSON.stringify(output, null, 2));
console.log(`Wrote ${output.length} events to /tmp/sg-today-events.json`);

// Summary by source
const bySource: Record<string, number> = {};
for (const e of output) {
  bySource[e.source] = (bySource[e.source] || 0) + 1;
}
console.log("\nEvents by source:");
for (const [source, count] of Object.entries(bySource).sort((a, b) => b[1] - a[1])) {
  const withUrl = output.filter((e) => e.source === source && e.url).length;
  console.log(`  ${source}: ${count} (${withUrl} with URL)`);
}
