-- Deduplicate existing rules: keep the highest-priority row per (source, pattern_name)
DELETE FROM date_format_rules
WHERE id NOT IN (
  SELECT DISTINCT ON (source, pattern_name) id
  FROM date_format_rules
  ORDER BY source, pattern_name, priority DESC, created_at ASC
);

-- Add unique constraint so future inserts cannot create duplicates
ALTER TABLE date_format_rules
  ADD CONSTRAINT uq_date_format_rules_source_pattern UNIQUE (source, pattern_name);
