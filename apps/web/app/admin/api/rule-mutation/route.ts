/**
 * POST /admin/api/rule-mutation
 *
 * Server-side mutation endpoint for the three "learned rule" admin tables.
 * These tables have RLS `for all using (auth.role() = 'service_role')`, so the
 * client-side anon key the admin pages carry can SELECT but never UPDATE/DELETE
 * — anon writes silently match 0 rows and the optimistic UI lies. This route
 * runs the write with getAdminSupabase() (service role) so it actually lands.
 *
 * Body: { table, action, id, active? }
 *   table:  date_format_rules | category_keywords | price_patterns (allow-listed)
 *   action: "setActive" (needs `active: boolean`) | "delete"
 */

import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/require-admin";

export const runtime = "edge";

const ALLOWED_TABLES = new Set(["date_format_rules", "category_keywords", "price_patterns"]);

export async function POST(request: Request) {
  try {
    await requireAdmin(request);
  } catch (r) {
    return r as Response;
  }

  let body: { table?: string; action?: string; id?: string; active?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const { table, action, id, active } = body;

  if (!table || !ALLOWED_TABLES.has(table)) {
    return NextResponse.json({ error: "unknown table" }, { status: 400 });
  }
  if (action !== "setActive" && action !== "delete") {
    return NextResponse.json({ error: "unknown action" }, { status: 400 });
  }
  if (!id) {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }
  if (action === "setActive" && typeof active !== "boolean") {
    return NextResponse.json({ error: "active boolean required" }, { status: 400 });
  }

  const supabase = getAdminSupabase();
  const { error } =
    action === "setActive"
      ? await supabase.from(table).update({ is_active: active }).eq("id", id)
      : await supabase.from(table).delete().eq("id", id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
