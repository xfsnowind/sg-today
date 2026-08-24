-- Add a normalised-title fallback key to deepseek_category_cache.
--
-- WHY: the table is keyed (source, source_id), which is correct when an event
-- has a stable identity. Two sources don't:
--
--   * eventbrite re-publishes the same listing daily with a NEW event id
--     ("Function Room Rental Singapore (KOKOMO…)"), so the key never hit and
--     every scrape re-paid DeepSeek for an answer it already had.
--   * onepa stamps the session date into the title (97.8% of its titles are
--     unique), so "WVRN Karaoke IG (29 Jun 2026)" and "… (9 Jul 2026)" — the
--     same weekly programme, same answer — never shared a row.
--
-- Measured on production 2026-08-24: normalising titles collapses 50
-- eventbrite and 187 onepa events into reusable groups, and joining every
-- existing cached answer to its title produced 88 groups with ZERO
-- disagreements, so serving a group-mate's answer returns what DeepSeek
-- itself would have said.
--
-- Nullable on purpose: a title that normalises to nothing meaningful (a bare
-- date, a 2-letter name) gets NULL and simply keeps the old exact-key-only
-- behaviour rather than colliding onto a shared row. The primary key is
-- unchanged, so the exact (source, source_id) lookup still runs first and
-- wins; this column only backs the FALLBACK lookup.
alter table deepseek_category_cache
  add column if not exists title_key text;

-- Fallback lookups filter on (source, title_key) and take the newest row.
create index if not exists idx_deepseek_category_cache_title_key
  on deepseek_category_cache (source, title_key, created_at desc)
  where title_key is not null;
