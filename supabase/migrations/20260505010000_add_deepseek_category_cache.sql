-- Cross-cron answer cache for DeepSeek category reclassification.
--
-- Background
-- ----------
-- `runCategoryFix` (and its inline cousin `processBatch`) sends
-- suspicious-category events to DeepSeek in batches of 20. The
-- corrections are written back to `events.category` AND distilled
-- into `category_keywords` rows so the next scrape's
-- `categorize()` Step 0 can reproduce the answer without another
-- DeepSeek call.
--
-- That sticky-learning loop catches events whose title shares a
-- keyword with a prior fix, but it MISSES the cases where:
--   1. An event with a unique title (no keyword overlap) keeps
--      computing as `["others"]` every scrape, so it re-enters the
--      buffer every cron tick.
--   2. The DeepSeek answer was multi-category (`["music", "free"]`)
--      and only one of those produced a usable keyword.
-- The repeated calls never decay — production digests show 91/91
-- and 10/10 events fixed/keywords saved per scrape, with the same
-- handful of stubborn events appearing in batch after batch.
--
-- This table is a per-event memoization layer keyed by the
-- canonical `(source, source_id)` identity. Whenever
-- `processBatch` writes a confident correction to `events.category`,
-- we stash the (source, source_id) → categories pair here.
-- `upsertEvents` then consults the cache BEFORE enqueueing into
-- `category-fix-buffer` — a hit applies the cached categories
-- directly and skips both the buffer and the subsequent DeepSeek
-- batch.
--
-- TTL handling: rows older than 30 days are treated as miss by the
-- application layer, so the next scrape refreshes them. Physical
-- purge is left to a separate cleanup job (or manual delete).
-- last_hit_at + hit_count let admins identify hot-vs-cold rows.
--
-- Admin override: `events.review_status='confirmed'` causes the
-- application layer to SKIP cache application — manual edits
-- always win over a stale cache. The cache itself is not deleted
-- on confirm; admins who want to wipe a row can run a targeted
-- DELETE (the categories are stale only for events the admin
-- specifically curated, which is a small set in practice).
create table if not exists deepseek_category_cache (
  source text not null,
  source_id text not null,
  categories text[] not null,                    -- DeepSeek-corrected category list
  created_at timestamptz not null default now(),
  last_hit_at timestamptz not null default now(),
  hit_count integer not null default 1,
  primary key (source, source_id)
);

-- Index for TTL cleanup + admin "coldest entries" sort.
create index if not exists idx_deepseek_category_cache_last_hit
  on deepseek_category_cache (last_hit_at);

-- Index for "what has source X cached" admin queries.
create index if not exists idx_deepseek_category_cache_source_created
  on deepseek_category_cache (source, created_at desc);

-- RLS — same anon-read / service-role-write pattern as
-- deepseek_date_cache and the other learning tables.
alter table deepseek_category_cache enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename  = 'deepseek_category_cache'
      and policyname = 'Public read deepseek_category_cache'
  ) then
    create policy "Public read deepseek_category_cache"
      on deepseek_category_cache for select using (true);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename  = 'deepseek_category_cache'
      and policyname = 'Service write deepseek_category_cache'
  ) then
    create policy "Service write deepseek_category_cache"
      on deepseek_category_cache for all using (auth.role() = 'service_role');
  end if;
end $$;
