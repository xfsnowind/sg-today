/**
 * Fail-fast accessor for required environment variables (M12).
 *
 * The Supabase client factories previously used `process.env.X!`, so a missing
 * NEXT_PUBLIC_SUPABASE_* / SUPABASE_SERVICE_ROLE_KEY produced a client pointed
 * at `undefined` and surfaced as an opaque "fetch failed to undefined/..." at
 * request time instead of a clear configuration error. Throwing here turns a
 * misconfigured deploy into an obvious, early failure.
 */
export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}
