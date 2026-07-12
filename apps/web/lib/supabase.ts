import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireEnv } from "./require-env";

let _client: SupabaseClient | null = null;

/**
 * Synchronous getter — used by admin pages where the supabase-js bundle is
 * not on the LCP critical path. Home page uses {@link loadSupabaseLazy}
 * which dynamic-imports this module to keep ~35 KB off the main chunk.
 */
export function getSupabase(): SupabaseClient {
  if (!_client) {
    _client = createClient(
      requireEnv(process.env.NEXT_PUBLIC_SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL"),
      requireEnv(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, "NEXT_PUBLIC_SUPABASE_ANON_KEY"),
    );
  }
  return _client;
}
