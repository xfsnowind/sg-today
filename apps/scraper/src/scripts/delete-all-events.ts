import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !key) {
  console.error("Missing SUPABASE_URL/NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { persistSession: false } });

/** What the tables hold, and what the printed lines call it. */
const TABLES = { event_occurrences: "occurrences", events: "events" } as const;
type Table = keyof typeof TABLES;

async function countRows(table: Table): Promise<number> {
  const { count, error } = await supabase.from(table).select("id", { count: "exact", head: true });
  if (error) throw new Error(`Failed to count ${TABLES[table]}: ${error.message}`);
  return count ?? 0;
}

async function deleteRows(table: Table): Promise<void> {
  const { error } = await supabase
    .from(table)
    .delete()
    .neq("id", "00000000-0000-0000-0000-000000000000");
  if (error) throw new Error(`Failed to delete ${TABLES[table]}: ${error.message}`);
  console.log(`Deleted all ${TABLES[table]}`);
}

/** Throws when a request fails or a row is left: `/sg-today-reset-db` scrapes into empty tables. */
async function deleteAll() {
  const occCount = await countRows("event_occurrences");
  const evtCount = await countRows("events");
  console.log(`Before: ${evtCount} events, ${occCount} occurrences`);

  if (evtCount === 0 && occCount === 0) {
    console.log("Database is already empty. Nothing to delete.");
    return;
  }

  // Occurrences first (FK constraint)
  await deleteRows("event_occurrences");
  await deleteRows("events");

  const evtLeft = await countRows("events");
  const occLeft = await countRows("event_occurrences");
  const left = `${evtLeft} events, ${occLeft} occurrences`;
  if (evtLeft + occLeft > 0) throw new Error(`Failed to empty the tables, left: ${left}`);
  console.log(`After: ${left}`);
}

deleteAll().catch((err: Error) => {
  console.error(err.message);
  process.exitCode = 1;
});
