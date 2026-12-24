/**
 * How the two AI routes leave an event alone that the operator has confirmed (#124).
 * Their events come from a run's report, and the operator may have confirmed one since,
 * even while the route waits for the answer about another.
 */
import { getAdminSupabase } from "@/lib/admin/supabase-admin";
import { readErrorMessage } from "@/lib/read-error";

type AdminClient = ReturnType<typeof getAdminSupabase>;

/** Which of these events are confirmed now, or why that could not be read. */
export async function readConfirmedIds(
  supabase: AdminClient,
  ids: string[],
): Promise<Set<string> | { error: string }> {
  if (ids.length === 0) return new Set();
  const { data, error, status } = await supabase
    .from("events")
    .select("id")
    .in("id", ids)
    .eq("review_status", "confirmed");
  if (error) {
    return {
      error: `Couldn't read which events are confirmed: ${readErrorMessage(error, status)}`,
    };
  }
  return new Set(data.map((row) => row.id));
}

/** `gone`: the event was deleted since the run (#362). `skipped_confirmed`: it is as it was. */
export type UnconfirmedWrite =
  | { status: "written" }
  | { status: "gone" | "skipped_confirmed" }
  | { status: "write_failed"; error: string };

/** Updates an event unless the operator has confirmed it. */
export async function updateUnlessConfirmed(
  supabase: AdminClient,
  id: string,
  update: Record<string, unknown>,
): Promise<UnconfirmedWrite> {
  const write = await supabase
    .from("events")
    .update(update)
    .eq("id", id)
    .or("review_status.is.null,review_status.neq.confirmed")
    .select("id");
  if (write.error) {
    return { status: "write_failed", error: readErrorMessage(write.error, write.status) };
  }
  if (write.data.length > 0) return { status: "written" };

  // An UPDATE that matches no row is no error, and does not say why.
  const confirmed = await readConfirmedIds(supabase, [id]);
  if ("error" in confirmed) return { status: "write_failed", error: confirmed.error };
  return { status: confirmed.has(id) ? "skipped_confirmed" : "gone" };
}
