-- Restore the "Public read date_format_rules" RLS policy on prod.
--
-- Background
-- ----------
-- Migration 20260412200000_enable_rls_missing_tables.sql declared two
-- policies on date_format_rules:
--
--   1. "Public read date_format_rules"  — for select using (true)
--   2. "Service write date_format_rules" — for all using (auth.role() = 'service_role')
--
-- On 2026-05-02 the prod database was found to have RLS enabled and the
-- write policy in place, but the read policy missing. Symptom:
-- /admin/rules rendered "No rules yet" while the table actually held 111
-- rows — the admin page uses the anon-keyed client + Supabase Auth JWT,
-- and without a permissive SELECT policy RLS silently filters every row
-- out (count returns 0, no error).
--
-- Diagnosis (from PR #11 thread):
--   - service_role count: 111
--   - anon count:           0  ← the bug
--   - anon insert:          denied with code 42501 (write policy live)
--
-- We don't know whether the read policy was never created in 2026-04-12
-- or was dropped manually some time after; either way prod state has
-- drifted from the migration file. This migration re-creates the policy
-- idempotently so:
--   - on prod it is a no-op now that the policy was hand-applied via the
--     Supabase SQL editor on 2026-05-02
--   - any fresh database (dev / staging / clone) replaying migrations in
--     order ends up with the same final state (the original migration
--     already creates this policy; this one just guards against future
--     drift on existing instances)
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename  = 'date_format_rules'
      and policyname = 'Public read date_format_rules'
  ) then
    create policy "Public read date_format_rules"
      on date_format_rules for select using (true);
  end if;
end $$;
