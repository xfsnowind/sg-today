import { createClient } from "@supabase/supabase-js";

/**
 * Server-side admin guard for /admin/api/* route handlers.
 *
 * The admin browser client (lib/supabase.ts) stores its session in
 * localStorage, NOT a cookie, so the edge route handlers cannot read a
 * session cookie. The admin pages therefore send the Supabase access token in
 * an `Authorization: Bearer <jwt>` header (see lib/admin-fetch.ts) and this
 * guard verifies it against GoTrue with `auth.getUser(token)`.
 *
 * Prior to this, the ONLY gate was a client-side useEffect redirect in
 * app/admin/layout.tsx, which does not protect the route handlers at all —
 * any anonymous client could POST to the service-role-backed endpoints.
 *
 * Optional allow-list: set ADMIN_EMAILS to a comma-separated list to restrict
 * to specific accounts. Unset = any authenticated Supabase user is admin
 * (matches the single-operator setup today).
 *
 * Throws a 401 `Response` on failure so callers can `return` it directly:
 *   try { await requireAdmin(request); } catch (r) { return r as Response; }
 */

const ALLOWLIST = (process.env.ADMIN_EMAILS ?? "")
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

function unauthorized(): Response {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: { "content-type": "application/json" },
  });
}

export async function requireAdmin(request: Request): Promise<{ email: string }> {
  const header = request.headers.get("authorization") ?? "";
  const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, "").trim() : "";
  if (!token) throw unauthorized();

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );

  const { data, error } = await supabase.auth.getUser(token);
  const email = data.user?.email?.toLowerCase();
  if (error || !email) throw unauthorized();
  if (ALLOWLIST.length > 0 && !ALLOWLIST.includes(email)) throw unauthorized();

  return { email };
}
