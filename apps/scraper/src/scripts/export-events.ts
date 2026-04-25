import { createClient } from "@supabase/supabase-js";
import { writeFileSync } from "fs";

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing env vars");
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { persistSession: false } });

// Paginate to get ALL events (Supabase default limit is 1000)
const PAGE_SIZE = 1000;
const allData: unknown[] = [];
let offset = 0;

while (true) {
  const { data, error } = await supabase
    .from("events")
    .select("id, title, category, source, description, is_free, price_min, price_max")
    .eq("status", "active")
    .order("title")
    .range(offset, offset + PAGE_SIZE - 1);

  if (error) {
    console.error(error);
    process.exit(1);
  }
  if (!data || data.length === 0) break;
  allData.push(...data);
  if (data.length < PAGE_SIZE) break;
  offset += PAGE_SIZE;
}

writeFileSync("/tmp/sg-today-events-audit.json", JSON.stringify(allData, null, 2));
console.log("Total events:", allData.length);

const cats: Record<string, number> = {};
for (const e of allData as Array<{ category: string[] }>) {
  for (const c of e.category || []) {
    cats[c] = (cats[c] || 0) + 1;
  }
}
console.log("Category distribution:", JSON.stringify(cats, null, 2));
