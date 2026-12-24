import { createClient } from "@supabase/supabase-js";
import type { Database } from "@sg-today/types";
import { requireEnv } from "./require-env";

export function getServerSupabase() {
  return createClient<Database>(
    requireEnv(process.env.NEXT_PUBLIC_SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, "NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  );
}
