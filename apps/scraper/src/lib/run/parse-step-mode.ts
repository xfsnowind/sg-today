// Argv parsing for `--mode`, split out of `src/index.ts` so it can be unit
// tested. index.ts cannot be imported by a test: its top level initialises
// Supabase (which throws without credentials) and registers `cron.schedule`.

// `all` = scrape → dedup in one process (lib/run/run-daily.ts), what the daily cron
// fires; `scrape` / `dedup` remain for manual single-step dispatch.
export const VALID_MODES = ["all", "scrape", "dedup"] as const;
export type StepMode = (typeof VALID_MODES)[number];

/**
 * Deprecated aliases kept from the 2026-08-15 fast/slow merge. A stale
 * `workflow_dispatch` choice or a bookmarked command line would otherwise exit
 * 1, which reads as a broken scraper rather than a renamed flag.
 */
const DEPRECATED_ALIASES: Record<string, StepMode> = {
  fast: "scrape",
  slow: "scrape",
};

export interface StepModeResult {
  /** Resolved mode, or null when `--mode` was absent. */
  mode: StepMode | null;
  /** Set when a deprecated alias was resolved — the caller warns. */
  deprecatedFrom?: string;
  /** Set when the value was unrecognised — the caller errors and exits 1. */
  invalid?: string;
}

/**
 * Resolve `--mode <value>` from an argv array.
 *
 * Returns `{ mode: null }` when the flag is absent (caller falls back to
 * `--cron` or the default `once`). Never throws or exits — the caller owns
 * process control so this stays testable.
 */
export function parseStepMode(argv: readonly string[]): StepModeResult {
  const idx = argv.indexOf("--mode");
  const raw = idx >= 0 ? argv[idx + 1] : undefined;
  if (raw === undefined) return { mode: null };

  const aliased = DEPRECATED_ALIASES[raw];
  if (aliased) return { mode: aliased, deprecatedFrom: raw };

  if ((VALID_MODES as readonly string[]).includes(raw)) return { mode: raw as StepMode };

  return { mode: null, invalid: raw };
}
