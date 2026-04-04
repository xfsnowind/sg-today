# SG Today — Data Quality Rules

These rules must be validated after every scraper change or feature update.

## Rule 1: Images

- Every event card MUST display an image OR a branded gradient placeholder
- Image URL must be a valid, accessible URL (HTTP 200)
- Scraper must NOT overwrite existing image_url with null (upsert protection)
- Sports Hub, GBTB, NParks images must be full URLs (prepend base domain if relative)

## Rule 2: Time Accuracy

- Events with specific time must show the correct time in SGT (UTC+8)
- If event has end_time, display as time range: "8:00 am – 11:00 am"
- If event has only start_time, display single time: "2:00 pm"
- Note: midnight UTC = 8:00 AM SGT — this is a VALID time for morning events. Always display it.
- Events stored as midnight UTC may be real 8am events (Meetup, NParks) or date-only events (exhibitions) — both display "8:00 am"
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

## Rule 6: Time Source Per Scraper

Each scraper must extract time from the correct field:

| Scraper | Time Source | Fallback |
|---------|-----------|----------|
| SISTIC | 1st: `event_date` from detail API (e.g. "Sun, 5 Apr 2026, 2pm"), 2nd: `event_date_notes` HTML. NOT `publish_end_date_time` (always 23:59) | midnight UTC |
| NLB | `eventDate.startDateTime` from API response | — (always has time) |
| Eventbrite | `start_date` + `start_time` from Destination Search API | midnight UTC |
| Meetup | `dateTime` from gql2 response (ISO with timezone) | — (always has time) |
| NParks | `event-card-particular` HTML — time after `<br/>` (e.g. "09:00AM") | midnight UTC |
| OnePA | `sessionTime` field (e.g. "2:30 PM - 3:45 PM") | midnight UTC |
| GBTB | `info` field HTML — `gbb-hours` span (e.g. "9.00am - 9.00pm") | midnight UTC |
| Sports Hub | `event-card__time` div text (date range, no daily time) | midnight UTC |
| Esplanade | anchor scan — date only | midnight UTC |
| National Gallery | `date` string from API (e.g. "Now till 23 Aug 2026") | midnight UTC |
| Visit SG | `eventStartDate` (date only, no time) | midnight UTC |

## Validation Checklist

Run after every scraper change:

1. `pnpm --filter @sg-today/scraper start` — all scrapers succeed
2. Check events with non-round minutes — should be 0 (except NLB/Meetup which have real odd-minute times)
3. Check events with null image_url — document which sources genuinely have no images
4. Spot-check 1 URL per source — all return HTTP 200
5. Load http://localhost:3000 — no expired events in main view
6. Click "Past Events" — only shows genuinely expired events
7. No event card shows "8:00 am" (the midnight-UTC-to-SGT artifact)
8. No events with 23:59 or 15:59 UTC times (SISTIC `publish_end_date_time` artifact)
9. Check OnePA for dead URLs (404s) — remove expired events

## Known Limitations

- OnePA: API does not return images — all OnePA events use gradient placeholders
- Esplanade: anchor scan extracts dates only, no specific times
- National Gallery: API returns date strings only, no times
- Sports Hub: exhibition events are all-day, stored as midnight UTC
- Visit SG: long-running events (exhibitions/festivals) have no daily time
- SISTIC: ~200 events have no time in `event_date_notes` and are stored as midnight UTC
