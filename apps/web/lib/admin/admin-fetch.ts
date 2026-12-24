import type { RuleMutationRequest } from "@/lib/admin/contracts";
import { getSupabase } from "@/lib/supabase";

/**
 * fetch() wrapper for admin pages that attaches the current Supabase session
 * access token as `Authorization: Bearer <jwt>`, which the /admin/api/* route
 * handlers verify via lib/admin/require-admin.ts.
 *
 * Use this instead of bare fetch() for every /admin/api/* call. Without the
 * header the request is anonymous and the route returns 401.
 */
export async function adminFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const { data } = await getSupabase().auth.getSession();
  const token = data.session?.access_token;
  return fetch(input, {
    ...init,
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
}

/** Sends one change of a learned rule, for the three rule pages. */
export function mutateRule(change: RuleMutationRequest): Promise<Response> {
  return adminFetch("/admin/api/rule-mutation", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(change),
  });
}
