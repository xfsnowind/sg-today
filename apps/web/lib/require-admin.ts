import { createClient } from "@supabase/supabase-js";
import { requireEnv } from "./require-env";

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
 * Mandatory allow-list: ADMIN_EMAILS must be set to a comma-separated list of
 * admin accounts. It is read per-call (not at module load) so deployments can
 * set it without a rebuild and so it is testable.
 *
 * FAIL-CLOSED (H1): an unset/empty ADMIN_EMAILS rejects everyone. Previously an
 * empty list granted admin to ANY authenticated Supabase user — with public
 * signup enabled, an anonymous attacker could self-register and reach the
 * service-role-backed /admin/api/* endpoints. The allow-list is now required.
 *
 * Throws a 401 `Response` on failure so callers can `return` it directly:
 *   try { await requireAdmin(request); } catch (r) { return r as Response; }
 */

function adminAllowlist(): string[] {
  return (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function unauthorized(): Response {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: { "content-type": "application/json" },
  });
}

export async function requireAdmin(request: Request): Promise<{ email: string }> {
  const header = request.headers.get("authorization") ?? "";
  const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, "").trim() : "";
  if (!token) {
    console.warn("[require-admin] rejected: no bearer token on the request");
    throw unauthorized();
  }

  const supabase = createClient(
    requireEnv(process.env.NEXT_PUBLIC_SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, "NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  );

  const { data, error } = await supabase.auth.getUser(token);
  const email = data.user?.email?.toLowerCase();
  if (error || !email) {
    console.warn(
      `[require-admin] rejected: token not accepted by GoTrue (${error?.message ?? "no email on user"})`,
    );
    throw unauthorized();
  }

  const allowlist = adminAllowlist();
  if (allowlist.length === 0) {
    console.warn(
      `[require-admin] rejected: ADMIN_EMAILS is unset or empty, so every request is refused (fail-closed). Signed-in account: ${email}`,
    );
    throw unauthorized();
  }
  if (!allowlist.includes(email)) {
    // The email is logged because it is the one fact that resolves the
    // ambiguity, and the operator already has it in Supabase. The allow-list
    // CONTENTS are never logged — only its size, which answers "is it even
    // configured?" without publishing the roster into deploy logs.
    console.warn(
      `[require-admin] rejected: ${email} is not in ADMIN_EMAILS (${allowlist.length} ${allowlist.length === 1 ? "entry" : "entries"} configured)`,
    );
    throw unauthorized();
  }

  return { email };
}
