-- Add recurring event columns to events table
ALTER TABLE events ADD COLUMN is_recurring BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE events ADD COLUMN recurrence_pattern TEXT;

-- Create event_occurrences table
CREATE TABLE event_occurrences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  start_time TIME,
  end_time TIME,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(event_id, date)
);

CREATE INDEX idx_occurrences_date ON event_occurrences(date);
CREATE INDEX idx_occurrences_event_id ON event_occurrences(event_id);

-- RLS: public read, service_role write (same as events)
ALTER TABLE event_occurrences ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public read access" ON event_occurrences
  FOR SELECT USING (true);

CREATE POLICY "Service role full access" ON event_occurrences
  FOR ALL USING (auth.role() = 'service_role');
