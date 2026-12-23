/**
 * One-shot migration script: drain `events.review_status` rows that still
 * carry the deprecated values `extraction_fallback`, `occurrence_picked`,
 * and `audit_flagged`. Run by an operator once after PR 2 merges.
 *
 * For each row:
 *   1. If `raw_date_text` is non-null, run `processAutoFix(source, raw_date_text)`.
 *   2. On `result.resolved && result.startTime` (DeepSeek confidence ≥ 70):
 *      apply the fix (start_time, end_time when present) AND clear
 *      `review_status` to NULL.
 *   3. Otherwise: clear `review_status` to NULL only. The next scrape will
 *      re-encounter the issue and the inline-autofix path (PR 3-5) will
 *      flag it `auto_resolved` / `needs_review` properly.
 *
 * Why clear to NULL on success rather than `auto_resolved`? This is a
 * one-shot backfill — writing `auto_resolved` to potentially thousands of
 * rows would create admin-review noise for events that have been correct
 * for weeks. The scrape cycle's normal flow handles future events.
 *
 * Invocation:
 *   cd apps/scraper && pnpm tsx --env-file=../../.env scripts/migrate-residual-flags.ts
 */
import { supabase } from "../src/lib/store/supabase.js";
import { processAutoFix } from "../src/lib/autofix/auto-fix.js";

const DEPRECATED_STATUSES = ["extraction_fallback", "occurrence_picked", "audit_flagged"] as const;

interface ResidualRow {
  id: string;
  source: string;
  raw_date_text: string | null;
  review_status: string;
}

interface MigrationSummary {
  total: number;
  fixed: number;
  cleared: number;
  failed: number;
}

export async function migrateResidualFlags(): Promise<MigrationSummary> {
  const { data, error } = await supabase
    .from("events")
    .select("id, source, raw_date_text, review_status")
    .in("review_status", [...DEPRECATED_STATUSES]);

  if (error) {
    throw new Error(`migrate-residual-flags select failed: ${error.message}`);
  }

  const rows = (data ?? []) as ResidualRow[];
  let fixed = 0;
  let cleared = 0;
  let failed = 0;

  for (const ev of rows) {
    let updateFields: Record<string, unknown> = { review_status: null };
    let isFix = false;

    if (ev.raw_date_text) {
      const result = await processAutoFix(ev.source, ev.raw_date_text);
      if (result.resolved && result.startTime) {
        isFix = true;
        updateFields = {
          ...updateFields,
          start_time: result.startTime,
          ...(result.endTime ? { end_time: result.endTime } : {}),
        };
      }
    }

    const { error: updErr } = await supabase.from("events").update(updateFields).eq("id", ev.id);

    if (updErr) {
      failed++;
      console.error(`[migrate-residual-flags] event ${ev.id} update failed: ${updErr.message}`);
      continue;
    }

    if (isFix) fixed++;
    else cleared++;
  }

  return { total: rows.length, fixed, cleared, failed };
}

// Run when invoked directly (not when imported by tests).
const isCli =
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("migrate-residual-flags.ts");
if (isCli) {
  migrateResidualFlags()
    .then(({ total, fixed, cleared, failed }) => {
      console.log(
        `[migrate-residual-flags] total=${total} fixed=${fixed} cleared=${cleared} failed=${failed}`,
      );
    })
    .catch((err: Error) => {
      console.error(`[migrate-residual-flags] error:`, err.message);
      process.exit(1);
    });
}
