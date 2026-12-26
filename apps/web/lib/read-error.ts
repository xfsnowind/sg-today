export { readErrorMessage } from "@sg-today/supabase-client";

/** For the 503 of a public read that failed: try again soon, and no cache may keep it. */
export const READ_FAILED_HEADERS = { "Retry-After": "60", "Cache-Control": "no-store" };
