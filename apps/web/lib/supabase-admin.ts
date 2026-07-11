import { createClient } from "@supabase/supabase-js";
import { requireEnv } from "./require-env";

export function getAdminSupabase() {
  return createClient(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
  );
}
