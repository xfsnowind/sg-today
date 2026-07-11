import { createClient } from "@supabase/supabase-js";
import { requireEnv } from "./require-env";

export function getServerSupabase() {
  return createClient(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  );
}
