/**
 * Fail-fast check for a required environment variable (M12).
 *
 * The Supabase client factories previously used `process.env.X!`, so a missing
 * NEXT_PUBLIC_SUPABASE_* / SUPABASE_SERVICE_ROLE_KEY produced a client pointed
 * at `undefined` and surfaced as an opaque "fetch failed to undefined/..." at
 * request time instead of a clear configuration error. Throwing here turns a
 * misconfigured deploy into an obvious, early failure.
 *
 * IMPORTANT: pass the VALUE (`process.env.NEXT_PUBLIC_FOO`), not the name.
 * Next.js only inlines a *static* `process.env.NEXT_PUBLIC_*` member expression
 * into the client bundle — a dynamic `process.env[name]` lookup is NOT replaced
 * and reads back `undefined` in the browser. An earlier version took the name
 * and did `process.env[name]`, which threw on every client-side getSupabase()
 * call and broke search / filter / load-more site-wide.
 */
export function requireEnv(value: string | undefined, name: string): string {
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}
