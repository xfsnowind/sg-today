-- Self-Healing Date/Time Extraction System
-- New table for dynamic extraction rules + review columns on events

CREATE TABLE date_format_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL,
  pattern_name text NOT NULL,
  regex_pattern text NOT NULL,
  extract_logic text NOT NULL,
  example_input text,
  example_output jsonb,
  priority int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  auto_generated boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_date_format_rules_source ON date_format_rules (source);
CREATE INDEX idx_date_format_rules_active ON date_format_rules (is_active) WHERE is_active = true;

ALTER TABLE events ADD COLUMN IF NOT EXISTS raw_date_text text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS review_status text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS deepseek_response jsonb;
ALTER TABLE events ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

CREATE INDEX idx_events_review_status ON events (review_status) WHERE review_status IS NOT NULL;
