import { createClient } from "@supabase/supabase-js";
import { writeFileSync } from "fs";

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing env vars");
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { persistSession: false } });

const { data, error } = await supabase
  .from("events")
  .select("id, title, category, source, description, is_free, price_min, price_max")
  .eq("status", "active")
  .order("title");

if (error) {
  console.error(error);
  process.exit(1);
}

writeFileSync("/tmp/sg-today-events-audit.json", JSON.stringify(data, null, 2));
console.log("Total events:", data!.length);

const cats: Record<string, number> = {};
for (const e of data!) {
  for (const c of (e.category as string[]) || []) {
    cats[c] = (cats[c] || 0) + 1;
  }
}
console.log("Category distribution:", JSON.stringify(cats, null, 2));
