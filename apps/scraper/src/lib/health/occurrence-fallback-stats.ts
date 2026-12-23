/**
 * Process-wide counter for occurrence-RPC fallback hits (L7).
 *
 * Kept in its own dependency-free module (no supabase import) so the
 * orchestrator can read/reset it for the digest without pulling the
 * service-role Supabase client — which throws at module load when its env is
 * absent — into that import graph.
 */
let hits = 0;

/** Called by upsertOccurrences when it falls back to the non-atomic path. */
export function recordOccurrenceFallback(): void {
  hits += 1;
}

export function getOccurrenceFallbackHits(): number {
  return hits;
}

export function resetOccurrenceFallbackHits(): void {
  hits = 0;
}
