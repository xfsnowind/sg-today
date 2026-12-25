# SG Today — Data Quality Rules

These rules must be validated after every scraper change or feature update.

## Rule 1: Images

- Every event card MUST display an image OR a branded gradient placeholder
- Image URL must be a valid, accessible URL (HTTP 200)
- Scraper must NOT overwrite existing image_url with null (upsert protection). If the stored-row read that protection depends on fails, `upsertEvents` throws and writes nothing (#89)
- Sports Hub, GBTB, NParks images must be full URLs (prepend base domain if relative)

## Rule 2: Time Accuracy

- Events with specific time must show the correct time in SGT (UTC+8)
- If event has end_time, display as time range: "8:00 am – 11:00 am"
- If event has only start_time, display single time: "2:00 pm"
- **SGT midnight (T00:00:00+08:00) means "no specific time"** — do NOT display time for these events. They are all-day/date-only events. Use `isSGTMidnight()` from `@sg-today/types`; the older `isMidnightUtc()` was wrong because SGT 00:00 = UTC 16:00, so it never fired on actual placeholders. (See commit `f55b8dc`.)
- Sources that ALWAYS provide real times: Meetup, NLB, Eventbrite, NParks, GBTB, OnePA (sessionTime). These sources NEVER produce SGT midnight accidentally.
- Sources that often have no time: SISTIC (after detail enrichment still ~200 with no time), Esplanade, National Gallery, Sports Hub, Visit SG. These are exhibitions/long-running events.
- Scraper must NEVER use `new Date()` (scrape timestamp) as event start_time — only parse from source data
- If the source does not provide a specific time, store as SGT midnight and do NOT display time on the card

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
- Events without specific time (SGT midnight): do NOT auto-expire within the same day
- **An `end_time` at SGT midnight is the last day of the event, without a time.** "9-10 Dec" is stored with 10 Dec 00:00 as its end, and the event stays in every view through 10 Dec (#182). The markdown pages name that day, and the JSON-LD `endDate` is that date alone (#505, #506)
- A midnight less than 24 hours after the start is a clock time instead: a party from 8 pm to 12 am is over at midnight. SISTIC is the exception, because its listing has no end time: 30 Dec 8 pm to 31 Dec 00:00 is two nights. The end of a session (`event_occurrences`) is always a clock time
- Read an end with `eventEndMs()`, `eventLastDay()` or `isEventOver()` from `@sg-today/types`. Do not compare `end_time` with the clock yourself
- A database filter cannot ask those. One that takes events off the site compares `end_time` with `startOfSgtDay()`, the last midnight, and not with the clock: at the 03:00 run, an event whose last day is today has an end that is three hours past
- Past events appear in the "Past Events" tab only
- Expiry check uses Supabase server time (`rpc("now")`), NOT client browser clock

## Rule 5: No Duplicate Scrape Timestamps

- Scraper output must NEVER contain times like 10:37pm, 11:38pm that are scrape timestamps
- Valid event times have round minutes: :00, :15, :30, :45 (or :59 for closing times)
- Exception: NLB and Meetup may have real odd-minute times (11:10, 8:33)
- If source does not provide specific time, store as SGT midnight (T00:00:00+08:00)

## Rule 6: Time Source Per Scraper

| Scraper | Time Source | Has Real Time? |
|---------|-----------|----------------|
| SISTIC | 1st: `event_date` from detail API, 2nd: `event_date_notes` | ~100 of 313 have time |
| NLB | `eventDate.startDateTime` | Always |
| Eventbrite | `start_date` + `start_time` | Always |
| Meetup | `dateTime` from gql-ext (ISO, host offset) | Always |
| NParks | `event-card-particular` after `<br/>` | Always |
| OnePA | `sessionTime` (e.g. "2:30 PM - 3:45 PM") | Usually |
| GBTB | `info` HTML `gbb-hours` span | Always (opening hours) |
| Sports Hub | detail page "DOORS OPEN TIME" section (show time after doors) | Most concerts have time |
| Esplanade | anchor scan | No |
| National Gallery | sitemap + JSON-LD `startDate`/`endDate`; falls back to `<span><b>When:</b>…</span>` prose for guided-tour-style placeholders, and to the "When:" and "Time:" blocks of a festival programme (#864; see `lib/handlers/natgallery-when.ts`) | Sometimes (recurring tours have parsed times after fix `e2b1f42`) |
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

## Rule 9: All-Day / Placeholder Time Handling

The placeholder shapes a NO_TIME_SOURCES event can arrive in have grown beyond the original "midnight UTC" convention. Treat any event matching `isAllDayEvent()` (in `apps/web/lib/events/classify.ts`) as all-day — surface it in the "Exhibitions & Attractions" section and suppress time display on the card.

- **NO_TIME_SOURCES**: `esplanade`, `natgallery`, `sportshub`, `visitsg`, `onepa` (plus `sistic` for the all-day check).
- **Placeholder shapes recognised** (any one is enough to be considered all-day):
  - `start_time` is **SGT** midnight — long-standing convention. Use `isSGTMidnight()` from `@sg-today/types` (`getUTCHours()`-based checks are wrong: SGT 00:00 = UTC 16:00).
  - `end_time` is null — covers shapes the scraper has nulled out (e.g. NatGallery JSON-LD with year ≥ 2099 or `start === end` at 08:00 SGT, see `looksLikePlaceholderEnd`).
  - Span ≥ 2 days AND not recurring — multi-day exhibitions whose CMS stamps a placeholder hour like 08:00 because the real meaning is "open during museum hours" (the visitsg pattern: Tchang Ju Chi, Peacock Power, GARDEN OF SENSES, Pokémon Day-to-Night).
- **A `sportshub` or `visitsg` event of one or two days is not all-day**, though it starts at SGT midnight (#261): it is an event of that day whose time nobody gives. It is listed with the day's events, and its card prints the date alone ("Thu, 31 Dec"). On today's page it stands in the part of the day that is now, because "Early Birds" is called ended from noon on; on the page of another day it stands in "Early Birds".
- **Recurring events are excluded** from the all-day classification: their occurrence rows carry real times. NatGallery's "Highlights of the Gallery", "Building Highlights", "DBS Singapore Gallery Highlights" are recurring weekly tours and must keep their parsed time-of-day. So are the festival programmes whose page gives hours, an installation with opening hours too (#864): it is listed on each day, with the hours of that day.
- For SISTIC: if start_time is SGT midnight after enrichment, assume no time available → hide time.
- **Validation**: NatGallery / VisitSG / Sports Hub multi-day exhibitions must NOT appear in time-bucketed sections like "Early Birds". They belong in "Exhibitions & Attractions". (Regression history: commit 5ca44b6 broke this; commits `f55b8dc` + `e2b1f42` restored it.)

## Rule 10: Category Accuracy

- Categories are auto-assigned by multi-layer matching in `categorizeEvent()`:
  1. **Word-boundary keyword regex** (not substring matching) — keywords use `\b` boundaries to avoid false positives (e.g., "art" should not match "start")
  2. **EXTRA_PATTERNS** — complex regex per category for multi-word patterns (e.g., "tour … in Singapore" for music, unless it reads "in Singapore's" with no venue after it; `k.?dz` for family)
  3. **TITLE_ONLY_KEYWORDS** — generic words (`walk`, `run`) match only against title to prevent false matches from description phrases like "will walk through a demo"
  4. **FALSE_POSITIVE_PHRASES** — excluded patterns: `storytime`, `singles night`, `jalan jalan`, `cardio dance`, `dance health`, `perfume making`
     - `storytime` is stripped so no other table reads it, but family still reads it from the unstripped text (`STRIPPED_KEYWORD_PATTERNS`). Before #348 it sat only in the family table, which runs after the strip, so a storytime-only event fell to `others`
     - `world-class` / `high-class` (any dash, no-break space or run of whitespace between the words) and `top-class` / `first-class` (dash only) are praise, not a class: without the strip, `\bclass\b` filed rugby and concerts under workshops (#260). A spaced "first class" or "top class" stays, because "your first class is free" and "join our top class" are real classes
  5. **Source-aware defaults** — gbtb/natgallery events default to "arts"; sistic/sportshub events with "tour"/"live" in title get "music" added
  6. **Description price detection** — scans description for `$XX`, `SGD XX`, `fee: $XX` patterns to prevent false "free" tagging
     - An event with `is_free: false` or a price above 0 never gets "free", also when its text says "complimentary" or "free admission for children" (#813)
  7. **Text normalization** — punctuation inside words stripped before matching (`K!DZ` -> `KDZ`); an `@` or an HTML entity between two words becomes a space or its apostrophe (`Yoga@Bishan`, `Children&rsquo;s`)
- **DeepSeek category fix** (`category-batch.ts`): post-scrape step detects suspicious events ("others" as sole non-free category, sistic/sportshub with only "arts") and sends them in batches of 20 to DeepSeek for reclassification using world knowledge. Reduced "others" category by 48%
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
- This rule applies to the views of one day (Today, Tomorrow). Weekend, This Week, Next Week and a custom range print the start date on every timed card, because a long-running row sits under the first day of the view, which is not the day it started (ba658a43, #642)

## Validation Checklist

Run after every scraper change:

1. `pnpm --filter @sg-today/scraper start` — all scrapers succeed
2. Check events with non-round minutes — should be 0 (except NLB/Meetup)
3. Check events with null image_url — document which sources genuinely have no images
4. Spot-check 1 URL per source — all return HTTP 200
5. Load http://localhost:3000 — no expired events in main view
6. Click "Past Events" — only shows genuinely expired events
7. Events from no-time sources must NOT show "8:00 am" or "12:00 am" — use `isAllDayEvent` (Rule 9) and verify multi-day exhibitions land in "Exhibitions & Attractions", not in "Early Birds"
8. No events with 23:59 or 15:59 UTC times
9. Check OnePA for dead URLs (404s) — tag as dead_link
10. Sold out events appear at bottom, not top
11. Cross-source dedup: max 5-10 true duplicates per run
12. In the Today and Tomorrow views, long-running events (started > 1 day ago) must NOT show start date prefix on card

## Known Limitations

- OnePA: API does not return images — gradient placeholders used
- Esplanade: anchor scan extracts dates only, no specific times
- National Gallery: switched from `listing.ngs.json` to sitemap + JSON-LD pipeline (commit 5ca44b6) for robots.txt compliance. JSON-LD often carries placeholder timestamps (SGT midnight; year-3000 ends; 08:00 SGT with start === end; 08:00 or 23:59 SGT on both ends of a run). The scraper recovers real schedules for guided-tour-style events from the visible "When:" prose block (`lib/handlers/natgallery-when.ts`), nulls placeholder ends (kept when the "When:" line states the same end date, #429), and caps speculative weekly occurrences at 1 year out (commit e2b1f42).
- Sports Hub: exhibition events are all-day, no daily time
- Visit SG: a card gives days and no time, so its row starts and ends at SGT midnight (#261). Rows last written before that change say 08:00 SGT; the frontend recognises the multi-day ones via `isAllDayEvent` Rule 9. A card of one or two days is an event of that day, not an exhibition (Rule 9)
- SISTIC: ~200 events have no time after detail API enrichment
- Mandai: Cloudflare blocks automated fetch — requires agent-browser
- Sentosa: APIM API refuses unsigned requests (500 in a 200), so events come from the sitemap's event pages. A page has no GUID: a new event is stored under its slug (with a number after it when another row has that id), an older one keeps its GUID
- ActiveSG: HubSpot API requires browser context — no automated scraping
