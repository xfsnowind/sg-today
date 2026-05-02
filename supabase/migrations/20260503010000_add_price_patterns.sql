-- Sticky-learning store for event price extraction.
--
-- Background
-- ----------
-- Each source has a hardcoded price extractor in
-- apps/scraper/src/lib/handlers/{source}-price.ts (or inline in the
-- source scraper). The 2026-05-02 audit shows price accuracy at 97.3%,
-- but the remaining gaps cluster on a few sources (visitsg 8 missing,
-- mandai 8 missing) where the source page emits a price format the
-- hardcoded extractor doesn't recognize.
--
-- This table mirrors the date_format_rules pattern: when DeepSeek
-- learns "regex X applied via JS function Y produces {min, max, currency}",
-- we persist it here. Scrapers (currently visitsg + mandai; others to be
-- migrated incrementally) call tryPricePatterns BEFORE their hardcoded
-- extractor, so a learned regex hits first and the source-specific
-- hardcoded path is the fallback.
--
-- Schema mirrors date_format_rules's audit-friendly shape:
--   - is_active (bool, indexed)        — admin can promote/demote without delete
--   - auto_generated (bool)            — distinguishes DeepSeek learns from manual
--   - match_count (int)                — accumulated runtime hits
--   - last_matched_at (timestamptz)    — last hit telemetry
--
-- Difference from category_keywords: source is NOT NULL. Price formats
-- vary heavily per source page structure; a regex that lifts "Tickets
-- from $X" on visitsg shouldn't accidentally match on Sistic. The
-- unique constraint on (source, pattern_name) lets price-auto-fix do
-- INSERT ... ON CONFLICT DO UPDATE without dups.
create table if not exists price_patterns (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  pattern_name text not null,
  regex_pattern text not null,
  extract_logic text not null,                   -- JS body: (text) => { min, max, currency, isFree? } | null
  example_input text,
  example_output jsonb,                          -- e.g. {"min": 25, "max": 50, "currency": "SGD"}
  priority int not null default 0,
  is_active boolean not null default true,
  auto_generated boolean not null default false,
  match_count int not null default 0,
  last_matched_at timestamptz,
  created_at timestamptz not null default now(),
  unique (source, pattern_name)
);

create index if not exists idx_price_patterns_active
  on price_patterns (is_active)
  where is_active;

create index if not exists idx_price_patterns_source
  on price_patterns (source);

-- RLS — same anon-read / service-role-write pattern as date_format_rules.
alter table price_patterns enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename  = 'price_patterns'
      and policyname = 'Public read price_patterns'
  ) then
    create policy "Public read price_patterns"
      on price_patterns for select using (true);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename  = 'price_patterns'
      and policyname = 'Service write price_patterns'
  ) then
    create policy "Service write price_patterns"
      on price_patterns for all using (auth.role() = 'service_role');
  end if;
end $$;

-- events.raw_price_text — scraper saves price-relevant prose here when
-- its hardcoded extractor failed to parse a number. price-auto-fix reads
-- this column to learn new regexes via DeepSeek without re-fetching the
-- source page (saves HTTP cost).
alter table events add column if not exists raw_price_text text;
