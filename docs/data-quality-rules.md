# SG Today — Data Quality Rules

These rules must be validated after every scraper change or feature update.

## Rule 1: Images

- Every event card MUST display an image OR a branded gradient placeholder
- Image URL must be a valid, accessible URL (HTTP 200)
- Scraper must NOT overwrite existing image_url with null (upsert protection)
- Sports Hub, GBTB, NParks images must be full URLs (prepend base domain if relative)

## Rule 2: Time Accuracy

- Events with specific time must show the correct time in SGT (UTC+8)
- Events WITHOUT specific time must NOT display a time — show nothing instead
- "Midnight UTC" (T00:00:00Z) means "no specific time" — these are all-day/date-only events
- Scraper must NEVER use `new Date()` (scrape timestamp) as event start_time — only parse from source data
- GBTB times come from `info` field (gbb-hours span), NOT from `detail` field
- SISTIC times come from detail API `event_date_notes` field
- NParks times come from `event-card-particular` HTML (after `<br/>`)

## Rule 3: Card Link Accuracy

- Every card link must open the specific event page, NOT a generic listing page
- Eventbrite: use `https://www.eventbrite.sg/e/{event_id}` format (universal)
- Zouk: use individual event URLs from `zoukgroup.com/singapore/{venue}/event/{id}/{slug}/`
- Events without individual URLs (e.g., some Mandai, ActiveSG) may link to the source's events listing page — this is acceptable
- All links must return HTTP 200 (or 301/302 redirect to valid page)

## Rule 4: Past Event Filtering

- Events whose `end_time` has passed (compared to Supabase server time) must NOT appear in Today/Tomorrow/Weekend/Week views
- Events without `end_time` but with specific `start_time`: auto-expire after start_time + 3 hours
- Events without specific time (midnight UTC): do NOT auto-expire within the same day
- Past events appear in the "Past Events" tab only
- Expiry check uses Supabase server time (`rpc("now")`), NOT client browser clock

## Rule 5: No Duplicate Scrape Timestamps

- Scraper output must NEVER contain times like 10:37pm, 11:38pm, 2:49pm that are clearly scrape timestamps
- Valid event times have round minutes: :00, :15, :30, :45 (or :59 for closing times)
- If source does not provide specific time, store as midnight UTC (T00:00:00Z)

## Validation Checklist

Run after every scraper change:

1. `pnpm --filter @sg-today/scraper start` — all scrapers succeed
2. Check events with non-round minutes — should be 0 (except NLB which has real odd-minute times)
3. Check events with null image_url — document which sources genuinely have no images
4. Spot-check 1 URL per source — all return HTTP 200
5. Load http://localhost:3000 — no expired events in main view
6. Click "Past Events" — only shows genuinely expired events
7. No event card shows "8:00 am" (the midnight-UTC-to-SGT artifact)
