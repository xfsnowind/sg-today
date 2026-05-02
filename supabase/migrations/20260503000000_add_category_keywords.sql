-- Sticky-learning store for event category classification.
--
-- Background
-- ----------
-- categorizeEvent() in apps/scraper/src/lib/categorize.ts uses a hardcoded
-- keyword table. runCategoryFix() in apps/scraper/src/lib/category-fix.ts
-- calls DeepSeek to reclassify suspicious "others"-only events and writes
-- the result to events.category — but the next cron's upsertEvents
-- recomputes from the same hardcoded keywords and overwrites the
-- correction (issue #7).
--
-- This table is the C-style fix per issue #5 + #7: when DeepSeek learns
-- "title containing X means category Y", we persist that as a row here.
-- categorizeEvent() reads this table at runtime via
-- lib/category-keyword-cache.ts and applies it before the hardcoded
-- fallback. The recompute path itself becomes DB-aware, so there is no
-- "override" semantic to worry about.
--
-- Schema mirrors date_format_rules's audit-friendly shape:
--   - is_active (bool, indexed)        — admin can promote/demote without delete
--   - auto_generated (bool)            — distinguishes DeepSeek learns from manual
--   - source_event_count (int)         — how many DeepSeek corrections back this rule
--   - last_used_at (timestamptz)       — runtime "rule fired" telemetry
--
-- The unique constraint on (keyword, category, source, match_scope) lets
-- runCategoryFix do INSERT ... ON CONFLICT DO UPDATE without dups.
create table if not exists category_keywords (
  id uuid primary key default gen_random_uuid(),
  keyword text not null,
  category text not null
    check (category in ('music', 'arts', 'food', 'sports', 'family', 'workshops', 'others')),
  source text,                                   -- nullable: applies to all sources when null
  match_scope text not null
    check (match_scope in ('title', 'description', 'both'))
    default 'both',
  priority int not null default 0,
  is_active boolean not null default true,
  auto_generated boolean not null default false,
  source_event_count int not null default 1,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  unique (keyword, category, source, match_scope)
);

create index if not exists idx_category_keywords_active
  on category_keywords (is_active)
  where is_active;

create index if not exists idx_category_keywords_source
  on category_keywords (source);

-- RLS — same pattern as date_format_rules:
--   public anon select (admin page reads via the anon-keyed client +
--   Supabase Auth JWT)
--   service_role for everything else.
alter table category_keywords enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename  = 'category_keywords'
      and policyname = 'Public read category_keywords'
  ) then
    create policy "Public read category_keywords"
      on category_keywords for select using (true);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename  = 'category_keywords'
      and policyname = 'Service write category_keywords'
  ) then
    create policy "Service write category_keywords"
      on category_keywords for all using (auth.role() = 'service_role');
  end if;
end $$;
