import { createClient } from "@supabase/supabase-js";
import type { Database } from "@sg-today/types";
import { requireEnv } from "@/lib/require-env";

export function getAdminSupabase() {
  return createClient<Database>(
    requireEnv(process.env.NEXT_PUBLIC_SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv(process.env.SUPABASE_SERVICE_ROLE_KEY, "SUPABASE_SERVICE_ROLE_KEY"),
  );
}
