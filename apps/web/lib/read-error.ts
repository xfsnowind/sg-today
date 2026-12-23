export { readErrorMessage } from "@sg-today/supabase-client";

/** What `.single()` resolves with: a failed read has data null and an error. */
export type SingleRowRead = {
  data: Record<string, unknown> | null;
  error: { message: string } | null;
  status: number;
};
