-- Cross-run answer cache for thekallang ticket-release extraction (#61).
--
-- Keyed on `onsaleSignature(body)` — the on-sale-bearing fragments pulled out
-- of the full detail-page text — NOT on the raw description and NOT on a
-- sliced-out ticketing block. Both alternatives were measured and rejected:
--
--   * whole description  -> 15% churn between two runs of the same day, from a
--     lazily-rendered feedback widget. ~10 000 characters differing by 14,
--     similarity 0.999, a completely different hash, ~22 wasted calls a day.
--     (Measured against a rendered DOM; the served HTML is byte-stable, so on
--     this static path the churn does not arise — see lib/kallang-detail.ts.)
--   * sliced block       -> 6/34 pages sliced to "" and all sharing
--     sha256(""), BTS among them while genuinely carrying real tiers. An empty
--     signature gives a CONSTANT hash, which is a permanent cache hit, which
--     means that event's future release info is never read again — while the
--     digest reports a healthy cache-hit rate and the bill looks great.
--     Hashing the extraction RESULT lets a bug in the extractor masquerade as
--     "content unchanged".
--
-- Content-hash keying rather than an event-level "already processed" flag: 7 of
-- 34 live pages carry no ticketing block TODAY, and a promoter adding a presale
-- tier later must re-trigger extraction. Unchanged copy -> cache hit, zero
-- cost; a new tier changes the signature and re-asks automatically.
--
-- TTL is 365 days, deliberately NOT the 60 of deepseek_date_cache: a release
-- time that has passed is immutable history, so a 60-day window would
-- re-purchase settled facts every two months. Same reasoning as
-- CATEGORY_CACHE_TTL_DAYS. Enforced in the application layer; physical purge
-- is a separate cleanup concern.
--
-- Two hard rules live in lib/deepseek-onsale-cache.ts, not here, because the
-- distinction is semantic:
--   1. an EMPTY signature is never cached — it cannot be distinguished from a
--      text-extraction failure, and caching it freezes that failure forever.
--   2. a CONFIRMED "this page genuinely has no release info" IS cached —
--      caching only positive answers is the exact bug that re-billed 89% of
--      suspicious events every run (docs/data-pipeline.md §3).
create table if not exists deepseek_onsale_cache (
  source          text not null,
  raw_text_hash   text not null,   -- sha256(source || NUL || onsaleSignature(body)), 64 hex chars
  raw_text_sample text not null,   -- first 500 chars of the signature — human-readable audit trail
  on_sale_at      timestamptz,     -- earliest FUTURE tier at extraction time; null = none upcoming
  on_sale_tiers   jsonb,           -- every tier, including past ones
  confidence      integer not null,
  created_at      timestamptz not null default now(),
  last_hit_at     timestamptz not null default now(),
  hit_count       integer not null default 1,
  primary key (source, raw_text_hash)
);

-- TTL cleanup + admin "coldest entries" sort.
create index if not exists idx_deepseek_onsale_cache_last_hit
  on deepseek_onsale_cache (last_hit_at);

-- "What has source X cached" admin queries.
create index if not exists idx_deepseek_onsale_cache_source_created
  on deepseek_onsale_cache (source, created_at desc);

-- RLS — same anon-read / service-role-write pattern as the sibling caches.
alter table deepseek_onsale_cache enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename  = 'deepseek_onsale_cache'
      and policyname = 'Public read deepseek_onsale_cache'
  ) then
    create policy "Public read deepseek_onsale_cache"
      on deepseek_onsale_cache for select using (true);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename  = 'deepseek_onsale_cache'
      and policyname = 'Service write deepseek_onsale_cache'
  ) then
    create policy "Service write deepseek_onsale_cache"
      on deepseek_onsale_cache for all using (auth.role() = 'service_role');
  end if;
end $$;
