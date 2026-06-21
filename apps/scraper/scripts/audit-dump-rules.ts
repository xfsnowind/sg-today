/**
 * Audit prep: dump `date_format_rules` + `category_keywords` from the local
 * Supabase to tmp/ so they can be inspected AFTER `supabase stop` wipes the
 * Docker volume.
 *
 * Why: when investigating false-positive scraper output we sometimes suspect
 * a poisoned `date_format_rules` row (e.g. 2026-06-21 audit P0c, where 3
 * NParks events landed with midnight start_time despite a real raw_date_text
 * — suspected a rule that mis-derives time but correctly derives date).
 * The local DB has the rules at audit time (seeded from prod via
 * audit-seed-rules), but they vanish on teardown. This script dumps them
 * to durable JSON before the trap fires.
 *
 * Run via the wrapper at `apps/scraper/scripts/audit-local.sh`, or directly:
 *   pnpm tsx --env-file=../../.env.audit scripts/audit-dump-rules.ts
 */
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { PATHS } from "./audit-paths.js";

async function main() {
  const localUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const localKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!localUrl || !localKey) {
    console.error(
      "[audit-dump-rules] NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing — is supabase running?",
    );
    process.exit(1);
  }
  const local = createClient(localUrl, localKey, { auth: { persistSession: false } });

  const { data: rules, error: rulesErr } = await local
    .from("date_format_rules")
    .select("*")
    .order("source", { ascending: true });
  if (rulesErr) {
    console.error("[audit-dump-rules] date_format_rules read failed:", rulesErr.message);
    process.exit(1);
  }

  const rulesPath = PATHS.dateFormatRulesDump;
  writeFileSync(rulesPath, JSON.stringify(rules ?? [], null, 2));
  console.log(`[audit-dump-rules] wrote ${rules?.length ?? 0} rules to ${rulesPath}`);

  // category_keywords is best-effort — the table may not exist in older
  // local migrations. Skip silently when it isn't available.
  const { data: keywords, error: kwErr } = await local
    .from("category_keywords")
    .select("*")
    .order("source", { ascending: true });
  if (kwErr) {
    console.log(
      `[audit-dump-rules] category_keywords skipped (${kwErr.message?.slice(0, 80) ?? "unknown"})`,
    );
  } else {
    const kwPath = PATHS.categoryKeywordsDump;
    writeFileSync(kwPath, JSON.stringify(keywords ?? [], null, 2));
    console.log(`[audit-dump-rules] wrote ${keywords?.length ?? 0} keywords to ${kwPath}`);
  }
}

main().catch((err) => {
  console.error("[audit-dump-rules] error:", err);
  process.exit(1);
});
