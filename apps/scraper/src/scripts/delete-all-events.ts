import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !key) {
  console.error("Missing SUPABASE_URL/NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { persistSession: false } });

async function deleteAll() {
  // Count before
  const { count: occCount } = await supabase
    .from("event_occurrences")
    .select("id", { count: "exact", head: true });
  const { count: evtCount } = await supabase
    .from("events")
    .select("id", { count: "exact", head: true });
  console.log(`Before: ${evtCount} events, ${occCount} occurrences`);

  if (evtCount === 0 && occCount === 0) {
    console.log("Database is already empty. Nothing to delete.");
    return;
  }

  // Delete occurrences first (FK constraint)
  const { error: occErr } = await supabase
    .from("event_occurrences")
    .delete()
    .neq("id", "00000000-0000-0000-0000-000000000000");
  if (occErr) {
    console.error("Failed to delete occurrences:", occErr.message);
    return;
  }
  console.log("Deleted all occurrences");

  // Delete events
  const { error: evtErr } = await supabase
    .from("events")
    .delete()
    .neq("id", "00000000-0000-0000-0000-000000000000");
  if (evtErr) {
    console.error("Failed to delete events:", evtErr.message);
    return;
  }
  console.log("Deleted all events");

  // Verify
  const { count: c1 } = await supabase.from("events").select("id", { count: "exact", head: true });
  const { count: c2 } = await supabase
    .from("event_occurrences")
    .select("id", { count: "exact", head: true });
  console.log(`After: ${c1} events, ${c2} occurrences`);
}

deleteAll();
