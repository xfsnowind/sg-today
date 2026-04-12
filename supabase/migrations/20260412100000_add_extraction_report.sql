-- Add extraction_report column to scraper_runs
ALTER TABLE scraper_runs
  ADD COLUMN IF NOT EXISTS extraction_report jsonb;

-- Allow authenticated users (admin) to read scraper_runs
CREATE POLICY "Authenticated read scraper_runs"
  ON scraper_runs FOR SELECT
  USING (auth.role() = 'authenticated');
