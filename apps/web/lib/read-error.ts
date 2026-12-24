export { readErrorMessage } from "@sg-today/supabase-client";

/** What `.single()` resolves with: a failed read has data null and an error. */
export type SingleRowRead = {
  data: Record<string, unknown> | null;
  error: { message: string } | null;
  status: number;
};

/** For the 503 of a public read that failed: try again soon, and no cache may keep it. */
export const READ_FAILED_HEADERS = { "Retry-After": "60", "Cache-Control": "no-store" };
