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
- **Midnight UTC (T00:00:00Z) means "no specific time"** — do NOT display time for these events. They are all-day/date-only events.
- Sources that ALWAYS provide real times: Meetup, NLB, Eventbrite, NParks, GBTB, OnePA (sessionTime). These sources NEVER produce midnight UTC accidentally.
- Sources that often have no time: SISTIC (after detail enrichment still ~200 at midnight), Esplanade, National Gallery, Sports Hub, Visit SG. These are exhibitions/long-running events.
- Scraper must NEVER use `new Date()` (scrape timestamp) as event start_time — only parse from source data
- If the source does not provide a specific time, store as midnight UTC and do NOT display time on the card

## Rule 3: Card Link Accuracy

- Every card link must open the specific event page, NOT a generic listing page
- Eventbrite: use `https://www.eventbrite.sg/e/{event_id}` format (universal)
- Zouk: use individual event URLs parsed from page HTML
- Events without individual URLs may link to the source's listing page — acceptable
- All links must return HTTP 200 (or 301/302 redirect to valid page)
- **Dead links (404/5xx) must be detected and events with dead links must be tagged `status='dead_link'` and hidden from display**

## Rule 4: Past Event Filtering

- Events whose `end_time` has passed (compared to Supabase server time) must NOT appear in Today/Tomorrow/Weekend/Week views
- Events without `end_time` but with specific `start_time`: auto-expire after start_time + 3 hours
- Events without specific time (midnight UTC): do NOT auto-expire within the same day
- Past events appear in the "Past Events" tab only
- Expiry check uses Supabase server time (`rpc("now")`), NOT client browser clock

## Rule 5: No Duplicate Scrape Timestamps

- Scraper output must NEVER contain times like 10:37pm, 11:38pm that are scrape timestamps
- Valid event times have round minutes: :00, :15, :30, :45 (or :59 for closing times)
- Exception: NLB and Meetup may have real odd-minute times (11:10, 8:33)
- If source does not provide specific time, store as midnight UTC (T00:00:00Z)

## Rule 6: Time Source Per Scraper

| Scraper | Time Source | Has Real Time? |
|---------|-----------|----------------|
| SISTIC | 1st: `event_date` from detail API, 2nd: `event_date_notes` | ~100 of 313 have time |
| NLB | `eventDate.startDateTime` | Always |
| Eventbrite | `start_date` + `start_time` | Always |
| Meetup | `dateTime` from gql2 (ISO) | Always |
| NParks | `event-card-particular` after `<br/>` | Always |
| OnePA | `sessionTime` (e.g. "2:30 PM - 3:45 PM") | Usually |
| GBTB | `info` HTML `gbb-hours` span | Always (opening hours) |
| Sports Hub | detail page "DOORS OPEN TIME" section (show time after doors) | Most concerts have time |
| Esplanade | anchor scan | No |
| National Gallery | `date` string | No |
| Visit SG | `eventStartDate` | No |
| Zouk | Fixed 10pm SGT (nightclub) | Always (hardcoded) |

## Rule 7: Sold Out Events

- Sold out events (`is_sold_out = true`) must NOT appear at the top of listings
- Sort order: active events first, sold out events at the bottom within each time section
- Sold out cards display with reduced opacity (40%) and "Sold Out" badge

## Rule 8: Dead Link Detection

- After scraping, validate a sample of URLs (or all OnePA URLs which expire frequently)
- Events returning HTTP 404/5xx should be tagged `status='dead_link'`
- Dead link events are hidden from all views (not displayed)
- OnePA events are most prone to dead links — check every scrape run

## Rule 9: 8:00 AM SGT / Midnight UTC Handling

- Midnight UTC = 8:00 AM SGT. This is a special case.
- Sources that provide real times (Meetup, NLB, NParks, etc.) may have genuine 8am events
- Sources that DON'T provide times (SISTIC unenriched, Esplanade, National Gallery, Sports Hub, Visit SG) store midnight UTC as fallback
- **Frontend rule: if start_time is midnight UTC AND the source is known to not provide times → hide the time display**
- Sources known to NOT provide times: `esplanade`, `natgallery`, `sportshub`, `visitsg`
- Sources known to SOMETIMES not provide times: `sistic` (after enrichment, ~200 still at midnight)
- For SISTIC: if start_time is midnight UTC after enrichment, assume no time available → hide time

## Rule 10: Category Accuracy

- Categories are auto-assigned by multi-layer matching in `categorizeEvent()`:
  1. **Word-boundary keyword regex** (not substring matching) — keywords use `\b` boundaries to avoid false positives (e.g., "art" should not match "start")
  2. **EXTRA_PATTERNS** — complex regex per category for multi-word patterns (e.g., `\btour\b.*\bin singapore\b` for music, `k.?dz` for family)
  3. **TITLE_ONLY_KEYWORDS** — generic words (`walk`, `run`) match only against title to prevent false matches from description phrases like "will walk through a demo"
  4. **FALSE_POSITIVE_PHRASES** — excluded patterns: `storytime`, `singles night`, `jalan jalan`, `cardio dance`, `dance health`, `perfume making`
  5. **Source-aware defaults** — gbtb/natgallery events default to "arts"; sistic/sportshub events with "tour"/"live" in title get "music" added
  6. **Description price detection** — scans description for `$XX`, `SGD XX`, `fee: $XX` patterns to prevent false "free" tagging
  7. **Text normalization** — punctuation inside words stripped before matching (`K!DZ` -> `KDZ`)
- **DeepSeek category fix** (`category-fix.ts`): post-scrape step detects suspicious events ("others" as sole non-free category, sistic/sportshub with only "arts") and sends them in batches of 20 to DeepSeek for reclassification using world knowledge. Reduced "others" category by 48%
- `is_free` field is still set by the categorizer for database queries, but "Free" is not a frontend filter tab
- `conference`, `summit`, `symposium` are NOT workshop keywords (these are large events, categorized as "others")
- `meditation` and `meditate` are workshop keywords (not sports)
- NLB events should NOT be tagged as "food" unless they are genuinely food-related
- Default fallback category is `["others"]` — minimized via DeepSeek category fix
- Esplanade scraper must NOT pick up series/festival overview pages — only individual events matching `/whats-on/YYYY/slug`
- OnePA scraper must filter out non-events: "[NOT EVENT]", "Facility Rental", "Facility Access"
- **Category accuracy: 92.7%** (round 6, 69 issues / 939 events)

## Rule 11: Long-Running Event Display

- Long-running events (exhibitions, festivals with `start_time` > 1 day in the past) must NOT display their original start date
- Example: "My Little Pony" (Dec 11 – Apr 12) should show "10:00 am – 9:00 pm", NOT "Thu, 11 Dec · 10:00 am – 9:00 pm"
- Detection: `start_time` is more than 24 hours before current time → event is "long-running"
- For long-running events with `end_time` still in the future: display in current time-of-day section, show daily time only
- Date prefix (e.g., "Sat, 5 Apr · ") is only shown for future events that start on a different day than today
- This rule applies to all date filter views (Today, Tomorrow, Weekend, Week)

## Validation Checklist

Run after every scraper change:

1. `pnpm --filter @sg-today/scraper start` — all scrapers succeed
2. Check events with non-round minutes — should be 0 (except NLB/Meetup)
3. Check events with null image_url — document which sources genuinely have no images
4. Spot-check 1 URL per source — all return HTTP 200
5. Load http://localhost:3000 — no expired events in main view
6. Click "Past Events" — only shows genuinely expired events
7. Events from no-time sources must NOT show "8:00 am"
8. No events with 23:59 or 15:59 UTC times
9. Check OnePA for dead URLs (404s) — tag as dead_link
10. Sold out events appear at bottom, not top
11. Cross-source dedup: max 5-10 true duplicates per run
12. Long-running events (started > 1 day ago) must NOT show start date prefix on card

## Known Limitations

- OnePA: API does not return images — gradient placeholders used
- Esplanade: anchor scan extracts dates only, no specific times
- National Gallery: API returns date strings only, no times
- Sports Hub: exhibition events are all-day, no daily time
- Visit SG: long-running events have no daily time
- SISTIC: ~200 events have no time after detail API enrichment
- Mandai: Cloudflare blocks automated fetch — requires agent-browser
- Sentosa: APIM API returns 500 — JSS_STATE fallback may also fail
- ActiveSG: HubSpot API requires browser context — no automated scraping
