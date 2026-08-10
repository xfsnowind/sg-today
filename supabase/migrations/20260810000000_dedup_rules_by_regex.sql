-- Deduplicate date_format_rules by REGEX, not by pattern_name.
--
-- Why this is needed a second time: migration 20260409000000 added
-- UNIQUE (source, pattern_name) to stop duplicate rules. That key cannot work.
-- `pattern_name` is chosen freely by the model, so the same format saved under a
-- new label inserts a synonym instead of updating. Four months later production
-- held 312 rules of which 71 (22.8%) were duplicates across 44 groups — meetup
-- alone carrying 12 rows for one byte-identical ISO 8601 pattern
-- (iso_8601_datetime_with_timezone, iso_8601_with_timezone,
-- iso_datetime_with_timezone, iso_datetime_with_offset, iso8601_datetime_with_tz,
-- ... 12 naming variants). A format's identity is its regex.
--
-- KEEP THE OLDEST ROW PER (source, regex_pattern). Verified against production
-- before writing this:
--   * All 44 duplicate groups are internally uniform on is_active and priority,
--     so collapsing them cannot change which rules are live or their order.
--   * Every group has >1 distinct extract_logic, so the choice of survivor
--     matters. Inspecting the largest group shows the oldest row is also the
--     safest: it extracts the literal date/time straight out of the regex match,
--     whereas several later synonyms do timezone arithmetic on an input that
--     already carries +08:00 — `new Date(text).toISOString().slice(0,10)`
--     (iso_8601_sgt) shifts the date across the UTC boundary for early-morning
--     events, and `getUTCHours() + 8*60` (iso_8601_with_tz) double-applies the
--     offset. Those bodies were never actually exercised: tryRules returns on the
--     FIRST matching rule, and priority ties break toward the oldest row, so the
--     survivor is the one that has been doing the work all along.
--
-- Dropping the duplicates is therefore a no-op for extraction behaviour and
-- removes up to 11 redundant regex tests per raw_date_text on meetup.

DELETE FROM date_format_rules
WHERE id NOT IN (
  SELECT DISTINCT ON (source, regex_pattern) id
  FROM date_format_rules
  ORDER BY source, regex_pattern, created_at ASC, id ASC
);

-- The old key stays enforced (a single source should not reuse one name for two
-- formats either), but the regex is now the real conflict target, which is what
-- `saveRule` upserts against.
ALTER TABLE date_format_rules
  ADD CONSTRAINT uq_date_format_rules_source_regex UNIQUE (source, regex_pattern);
