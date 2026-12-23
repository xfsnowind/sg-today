/**
 * The text to show for a failed Supabase read. postgrest-js uses a non-JSON
 * error body as the message, so a 502/503 with an empty body has message "",
 * and the status is then the only thing to name (#256).
 */
export function readErrorMessage(error: { message: string }, status: number): string {
  return error.message || `HTTP ${status}`;
}
