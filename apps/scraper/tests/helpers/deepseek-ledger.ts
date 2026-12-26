import type {
  DeepSeekCallKind,
  DeepSeekCallRecord,
  DeepSeekStats,
} from "../../src/lib/deepseek/deepseek-stats.js";

/** The run's DeepSeek accounting, read the way the digest and the audit report read it. */
export interface DeepSeekLedger {
  /** `getStats()` now. */
  stats(): DeepSeekStats;
  /** The per-call log ("Calls by event"), of one kind when given. */
  calls(kind?: DeepSeekCallKind): DeepSeekCallRecord[];
}

/**
 * Empty the run's DeepSeek accounting and return a reader over the real
 * `getStats()`, so a test asserts what was billed instead of spying on the
 * record functions.
 *
 * Call it after any `vi.resetModules()`. It imports `deepseek-stats` when
 * called, so it reads the instance the code under test records into; one
 * imported before the reset is a different instance, which reads empty, and an
 * assertion that nothing was billed then passes whatever the code did.
 */
export async function deepseekLedger(): Promise<DeepSeekLedger> {
  const { getStats, resetStats } = await import("../../src/lib/deepseek/deepseek-stats.js");
  resetStats();
  return {
    stats: getStats,
    calls: (kind) => (getStats().calls ?? []).filter((c) => kind === undefined || c.kind === kind),
  };
}
