-- Cross-cron answer cache for DeepSeek date extraction.
--
-- Background
-- ----------
-- Three sources (eventbrite, sistic, onepa) own their own inline
-- DeepSeek call sites in apps/scraper/src/sources/<source>.ts that
-- bypass applyDateAutoFix because their prompts mix correlated
-- context (title + description + event_date_notes) the generic
-- helper can't model. The bypass means saveRule never runs, so
-- learned regexes never persist — every cron tick re-asks DeepSeek
-- the same question for the same row and burns the same tokens.
-- Two consecutive fast scrapes 3h apart showed identical 19-call
-- breakdowns (onepa 10 + sistic 5 + eventbrite 4), confirming the
-- "no decay" pattern.
--
-- This table is a cross-cron memoization layer. Whenever any
-- DeepSeek date call returns a confident answer (≥ ACTIVATE
-- threshold, has start_date), we stash (source, hash(raw_text)) →
-- (start_time, end_time, ...) here. Subsequent scrapes that see
-- identical raw_text on the same source get a cache hit and skip
-- the HTTP call entirely.
--
-- The hash key (vs storing raw_text as the PK) keeps the index
-- small — eventbrite prompts can run ~800 chars after slicing
-- description text. raw_text_sample preserves the first 500 chars
-- for human inspection (admin debugging, audit reports).
--
-- TTL handling: rows older than CACHE_TTL_DAYS (30 by default) are
-- treated as miss by the application layer, so the next scrape
-- refreshes them. We do NOT enforce TTL via DB constraints — a
-- scheduled cleanup job (or manual delete) handles physical purge
-- so the size doesn't grow unbounded. last_hit_at + hit_count let
-- admins identify hot-vs-cold cache rows.
create table if not exists deepseek_date_cache (
  source text not null,
  raw_text_hash text not null,                   -- sha256(source || NUL || raw_text), 64 hex chars
  raw_text_sample text not null,                 -- first 500 chars of raw_text — human-readable
  start_time timestamptz,
  end_time timestamptz,
  confidence integer not null,                   -- 0-100, copied from DeepSeek response
  is_recurring boolean not null default false,
  occurrence_dates date[],                       -- reserved for occurrence backstop reuse
  created_at timestamptz not null default now(),
  last_hit_at timestamptz not null default now(),
  hit_count integer not null default 1,
  primary key (source, raw_text_hash)
);

-- Index for TTL cleanup + admin "coldest entries" sort.
create index if not exists idx_deepseek_date_cache_last_hit
  on deepseek_date_cache (last_hit_at);

-- Index for "what has source X cached" admin queries.
create index if not exists idx_deepseek_date_cache_source_created
  on deepseek_date_cache (source, created_at desc);

-- RLS — same anon-read / service-role-write pattern as the other
-- learning tables (date_format_rules / price_patterns / category_keywords).
alter table deepseek_date_cache enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename  = 'deepseek_date_cache'
      and policyname = 'Public read deepseek_date_cache'
  ) then
    create policy "Public read deepseek_date_cache"
      on deepseek_date_cache for select using (true);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename  = 'deepseek_date_cache'
      and policyname = 'Service write deepseek_date_cache'
  ) then
    create policy "Service write deepseek_date_cache"
      on deepseek_date_cache for all using (auth.role() = 'service_role');
  end if;
end $$;
