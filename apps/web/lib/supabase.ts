import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@sg-today/types";
import { requireEnv } from "./require-env";

let _client: SupabaseClient<Database> | null = null;

/**
 * Synchronous getter — used by admin pages where the supabase-js bundle is
 * not on the LCP critical path. Home page uses {@link loadSupabaseLazy}
 * which dynamic-imports this module to keep ~35 KB off the main chunk.
 */
export function getSupabase(): SupabaseClient<Database> {
  if (!_client) {
    _client = createClient<Database>(
      requireEnv(process.env.NEXT_PUBLIC_SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL"),
      requireEnv(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, "NEXT_PUBLIC_SUPABASE_ANON_KEY"),
    );
  }
  return _client;
}
