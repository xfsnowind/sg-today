/**
 * Audit prep: copy date_format_rules from prod → local Supabase.
 *
 * Why: the local Supabase started by `supabase start` boots with empty
 * tables. Without rules, the audit would measure the scraper's accuracy
 * "from scratch" rather than against the ~111 rules prod has accumulated.
 * Copying rules each run keeps audit aligned with prod's effective state
 * while still preventing audit traffic from polluting prod.
 *
 * Run via the wrapper at `apps/scraper/scripts/audit-local.sh`, or directly:
 *   pnpm tsx --env-file=../../.env.audit scripts/audit-seed-rules.ts
 */
import { createClient } from "@supabase/supabase-js";

async function main() {
  const prodUrl = process.env.PROD_SUPABASE_URL;
  const prodKey = process.env.PROD_SUPABASE_SERVICE_ROLE_KEY;
  const localUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const localKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!prodUrl || !prodKey) {
    console.error("[audit-seed-rules] PROD_SUPABASE_URL / PROD_SUPABASE_SERVICE_ROLE_KEY missing");
    console.error("Copy these from your .env into .env.audit (see .env.audit.example).");
    process.exit(1);
  }
  if (!localUrl || !localKey) {
    console.error(
      "[audit-seed-rules] NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing — is supabase running?",
    );
    process.exit(1);
  }
  if (!localUrl.startsWith("http://127.0.0.1") && !localUrl.startsWith("http://localhost")) {
    console.error(
      `[audit-seed-rules] NEXT_PUBLIC_SUPABASE_URL is not local (${localUrl}). Refusing to run — this script writes the target.`,
    );
    process.exit(1);
  }

  const prod = createClient(prodUrl, prodKey, { auth: { persistSession: false } });
  const local = createClient(localUrl, localKey, { auth: { persistSession: false } });

  // 1. Read all rules from prod
  const { data: rules, error: readErr } = await prod
    .from("date_format_rules")
    .select(
      "source, pattern_name, regex_pattern, extract_logic, example_input, example_output, priority, is_active, auto_generated",
    );
  if (readErr) {
    console.error("[audit-seed-rules] failed to read prod rules:", readErr.message);
    process.exit(1);
  }

  console.log(`[audit-seed-rules] read ${rules?.length ?? 0} rules from prod`);

  if (!rules || rules.length === 0) {
    console.log("[audit-seed-rules] nothing to copy");
    return;
  }

  // 2. Wipe local rules table for a clean run
  const { error: delErr } = await local
    .from("date_format_rules")
    .delete()
    .neq("id", "00000000-0000-0000-0000-000000000000"); // delete all
  if (delErr) {
    console.error("[audit-seed-rules] failed to wipe local rules:", delErr.message);
    process.exit(1);
  }

  // 3. Insert fresh copy
  const { error: insertErr } = await local.from("date_format_rules").insert(rules);
  if (insertErr) {
    console.error("[audit-seed-rules] failed to insert rules into local:", insertErr.message);
    process.exit(1);
  }

  // 4. Verify
  const { count } = await local
    .from("date_format_rules")
    .select("id", { count: "exact", head: true });
  console.log(`[audit-seed-rules] ✓ local now has ${count} rules`);
}

main().catch((err) => {
  console.error("[audit-seed-rules] fatal:", err);
  process.exit(1);
});
