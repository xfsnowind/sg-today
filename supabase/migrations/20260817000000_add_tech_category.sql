-- Add 'tech' to the category_keywords CHECK constraint.
--
-- MANDATORY before the scraper ships tech classification. `events.category` is a
-- free text[] and needs no migration, but `category_keywords` constrains the
-- column to a fixed list. Sticky learning (`runCategoryFix` → `buildKeywordRules`)
-- writes a row per corrected category, so a DeepSeek `tech` correction would
-- violate the CHECK — and a constraint violation fails the WHOLE request, which
-- makes `upsertEvents` throw and lose the entire event batch (same failure mode
-- documented for `events.price_asked_at` in CLAUDE.md).
--
-- Apply this BEFORE deploying the scraper change.

alter table category_keywords
  drop constraint if exists category_keywords_category_check;

alter table category_keywords
  add constraint category_keywords_category_check
  check (category in ('music', 'arts', 'food', 'sports', 'family', 'workshops', 'tech', 'others'));
