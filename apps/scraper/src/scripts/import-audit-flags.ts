/**
 * Issue #4 Strategy 3 — audit-flagged feedback loop.
 *
 * Reads `tmp/audit-merged.json` (output of `/sg-today-event-audit` Phase 3)
 * and stamps every event with `datetime_issue` in (`wrong_date`, `wrong_time`)
 * with `review_status="audit_flagged"`. The next `runValidationAndAutoFix`
 * cron (5 AM SGT) will pick these up and feed them to DeepSeek so the format
 * gets learned into `date_format_rules`.
 *
 * Invocation:
 *   cd apps/scraper && pnpm tsx --env-file=../../.env src/scripts/import-audit-flags.ts
 *   # or with custom path:
 *   pnpm tsx ... src/scripts/import-audit-flags.ts /path/to/audit-merged.json
 */
import { readFileSync } from "node:fs";
import { supabase } from "../lib/supabase.js";

interface AuditResult {
  event_id: string;
  title: string;
  source: string;
  datetime_issue: string;
  datetime_detail?: string;
}

interface AuditMerged {
  results: AuditResult[];
}

const FLAGGED_ISSUES = new Set(["wrong_date", "wrong_time"]);

export async function importAuditFlags(
  path: string,
): Promise<{ flagged: number; skipped: number }> {
  const raw = readFileSync(path, "utf8");
  const merged = JSON.parse(raw) as AuditMerged;

  const results = merged.results ?? [];
  const wrongIds: string[] = [];
  let skipped = 0;

  for (const r of results) {
    if (FLAGGED_ISSUES.has(r.datetime_issue)) {
      wrongIds.push(r.event_id);
    } else {
      skipped++;
    }
  }

  if (wrongIds.length === 0) {
    return { flagged: 0, skipped };
  }

  const { error } = await supabase
    .from("events")
    .update({ review_status: "audit_flagged" })
    .in("id", wrongIds);

  if (error) {
    throw new Error(`audit-flag update failed: ${error.message}`);
  }

  return { flagged: wrongIds.length, skipped };
}

// Run when invoked directly (not when imported by tests).
const isCli =
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("import-audit-flags.ts");
if (isCli) {
  const path =
    process.argv[2] ?? new URL("../../../../tmp/audit-merged.json", import.meta.url).pathname;
  importAuditFlags(path)
    .then(({ flagged, skipped }) => {
      console.log(
        `[import-audit-flags] flagged ${flagged} events as audit_flagged, ${skipped} skipped`,
      );
    })
    .catch((err) => {
      console.error(`[import-audit-flags] error:`, err.message);
      process.exit(1);
    });
}
