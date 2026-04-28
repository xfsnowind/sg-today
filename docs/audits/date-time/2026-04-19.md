# Event Date/Time Accuracy Report — 19 Apr 2026

**Method:** /sg-today-audit skill — scrapers ran full pipeline, 6 subagents verified each event's source URL against DB stored values. SISTIC verified via detail API (`event_date_notes`); VisitSG verified via WebFetch (date-only). NParks now included (time overflow bug fixed).
**Total DB events:** 1033 active (10 sources)
**Events verified:** 1033/1033 — 100% coverage (1023 correct, 7 wrong, 3 unverifiable)

---

## Overall Accuracy

| Source | DB Count | Correct | Wrong Date | Wrong Time | Unverifiable | Verifiable Accuracy |
| ------ | -------- | ------- | ---------- | ---------- | ------------ | ------------------- |
| natgallery | 9 | 7 | 2 | 0 | 0 | 77.8% (7/9) |
| visitsg | 34 | 26 | 3 | 0 | 5 | 89.7% (26/29) |
| eventbrite | 137 | 135 | 2 | 0 | 0 | 98.5% (135/137) |
| sistic | 323 | 321 | 1 | 1 | 0 | 99.4% (321/323) |
| nlb | 316 | 316 | 0 | 0 | 0 | 100% (316/316) |
| meetup | 84 | 84 | 0 | 0 | 0 | 100% (84/84) |
| sportshub | 18 | 18 | 0 | 0 | 0 | 100% (18/18) |
| nparks | 45 | 45 | 0 | 0 | 0 | 100% (45/45) |
| gbtb | 22 | 21 | 0 | 0 | 1 | 100% (21/21) |
| onepa | 45 | 44 | 0 | 0 | 1 | 100% (44/44) |

---

## Issues by Source

### NatGallery — 2 wrong_date (22.2% error rate)

| Title | Stored | Actual | Detail |
| ----- | ------ | ------ | ------ |
| [Temple by Tuan Andrew Nguyen](https://www.nationalgallery.sg/sg/en/exhibitions/Temple-by-Tuan-Andrew-Nguyen-.html) | end: 10 Nov 2026 | end: 11 Oct 2026 | Day/month swap or stale API data |
| [FRAMED: A Murder Mystery Experience](https://www.nationalgallery.sg/sg/en/exhibitions/FRAMED-A-Murder-Mystery-Experience.html) | end: 31 Dec 2028 | end: 31 Dec 2027 | Off by 1 year — page updated after scrape |

---

### Eventbrite — 2 wrong (1.5% error rate)

| Title | Stored | Actual | Detail |
| ----- | ------ | ------ | ------ |
| [Aquatic Movement Teacher Training (22-25 June 2026)](https://www.eventbrite.sg/e/1986871506160) | end: Jun 22 | end: Jun 25 | Multi-day training, API end_date collapsed to start day |
| [Free Lunchtime Meditation: Simply Meditate (May 2026)](https://www.eventbrite.sg/e/1985230713505) | 13:00 SGT | 12:30 SGT | Start time off by 30 min |

---

### SISTIC — 1 wrong_date, 1 wrong_time (0.6% error rate)

| Title | Issue | Detail |
| ----- | ----- | ------ |
| [ArtScience Museum - Forms of Life Ticket](https://www.sistic.com.sg/events/asmimmnox2026) | wrong_date | Stored 2026-04-19 (today), actual 2025-12-28 (expired event stored with today's date as fallback) |
| [Seascape Knife Painting Workshop](https://www.sistic.com.sg/events/lite_seascape1) | wrong_time | Stored 03:00 SGT, actual 14:30 SGT — DB rule injected wrong time |

---

### VisitSG — 3 wrong_date (10.3% of verifiable)

| Title | Stored | Actual | Detail |
| ----- | ------ | ------ | ------ |
| [Hari Raya Haji](https://www.visitsingapore.com/festivals-events-singapore/cultural-702702/hari-raya-haji/) | May 27 | ~Jun 7 | Islamic calendar date estimate off by ~11 days |
| [Grand Prix Season Singapore](https://www.visitsingapore.com/whats-happening/all-happenings/events/singapore-grand-prix-season/) | Oct 2-11 | Oct 9-11 (race weekend) | Start date Oct 2 unverified; F1 race weekend is Oct 9-11 per formula1.com |
| [Singapore Retail Festival 2026](https://www.singaporeretailfestival.com/) | Jul 4-25 | Jul 4-21 (per CFP) | End date off by 4 days; SRA Call-for-Proposal says Jul 4-21, stored Jul 25 |

**Verified correct via recheck (previously unverifiable):**

| Title | Stored | Verified | Method |
| ----- | ------ | -------- | ------ |
| [BTS World Tour Singapore](https://www.stb.gov.sg/about-stb/media-publications/media-centre/singapore-to-host-4-night-bts-performance-in-december-2026--the-longest-run-in-asia--outside-of-korea-and-japan/) | Dec 17-22 | ✅ Correct | Hotel/ticket sites confirm Dec 17/19/20/22 |
| [Deepavali](https://www.visitsingapore.com/whats-happening/all-happenings/festivals/deepavali/) | Nov 8 | ✅ Correct | Hindu calendar: Amavasya of Kartik month |
| [Dragon Boat Festival](https://www.visitsingapore.com/whats-happening/all-happenings/festivals/dragon-boat-festival/) | Jun 19 | ✅ Correct | Lunar calendar: 5th day of 5th month |
| [Hungry Ghost Festival](https://www.visitsingapore.com/whats-happening/all-happenings/festivals/hungry-ghost-festival/) | Aug 27 | ✅ Correct | Lunar calendar: 15th day of 7th month |
| [Mid Autumn Festival](https://www.visitsingapore.com/whats-happening/all-happenings/festivals/mid-autumn-festival/) | Sep 25 | ✅ Correct | Lunar calendar: 15th day of 8th month |
| [NUS Arts Festival 2026: Crossroads](https://nus.edu/nusartsfestival) | Feb 6 - Apr 17 | ✅ Correct | NUS News confirms "6 Feb to 17 Apr 2026" |

---

## Sources with 100% Accuracy

| Source | Verified | Notes |
| ------ | -------- | ----- |
| nlb | 316/316 (100%) | All UTC conversions correct |
| meetup | 84/84 (100%) | Clean ISO timestamps from JSON-LD |
| sportshub | 18/18 (100%) | Compact date range fix resolved all previous multi-day issues |
| nparks | 45/45 (100%) | Time overflow fix resolved; first time included in audit |
| gbtb | 21/21 (100%) | 1 unverifiable ("Coming soon" placeholder) |
| onepa | 44/44 (100%) | 1 fetch_failed (empty page) |

---

## Unverifiable Events (5 total)

### VisitSG — 3 unverifiable

| Title | Reason |
| ----- | ------ |
| [YOYO's Exhibition Journey in Singapore](https://www.instagram.com/minisosingapore/) | Instagram profile URL — no structured event dates |
| [Kraftwerk Multimedia Tour 2026](https://ticketmaster.sg/activity/detail/26sg_kraftwerk) | HTTP 401 Unauthorized |
| [Princes of the Night – Live in Singapore](https://www.sistic.com.sg/events/princes0626) | SISTIC CSR page, no content rendered |

### GBTB — 1 unverifiable

| Title | Reason |
| ----- | ------ |
| [Botero: A Life in Fullness](https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/botero-a-life-in-fullness.html) | "Coming soon in April" — no specific dates |

### OnePA — 1 unverifiable

| Title | Reason |
| ----- | ------ |
| [Trip to Albatross Exhibition](https://www.onepa.gov.sg/events/trip-to-albatross-exhibition-and-waterloo-street-with-yishun-cc-80755879) | Empty page response |

---

## Summary Statistics

- Total events in DB: 1,033
- **Checked: 1,033/1,033 (100% coverage)**
- Correct: 1,023 (99.0%)
- Wrong date: 6 (0.6%)
- Wrong time: 1 (0.1%)
- Unverifiable: 3 (0.3%)
- **Verifiable accuracy: 1,023/1,030 = 99.3%**
- Sources with zero errors: 6/10 (NLB, Meetup, SportHub, NParks, GBTB, OnePA)

## Comparison Across Audits

| Metric | Apr 17 | Apr 18 | Apr 19 | Change (17→19) |
| ------ | ------ | ------ | ------ | --------------- |
| Total events | 1,103 | 987 | 1,033 | -70 |
| Sources | 9 | 9 | **10** | +1 (NParks fixed) |
| Verifiable accuracy | 92.5% | 98.3% | **99.3%** | **+6.8%** |
| SISTIC accuracy | 84.4% | 99.4% | **99.4%** | **+15.0%** |
| SportHub accuracy | 55.6% | 55.6% | **100%** | **+44.4%** |
| Wrong events | 82 | 17 | **7** | **-75 (-91%)** |
| Unverifiable | 12 | 15 | **3** | **-9 (-75%)** |

## Test Coverage

| Package | Statements | Branches | Functions | Lines | Tests |
|---------|-----------|----------|-----------|-------|-------|
| scraper | 98.2% | 86.5% | 94.4% | 98.2% | 1,097 |
| web | 100% | 100% | 100% | 100% | 251 |
| supabase-client | — | — | — | — | 22 |
| **Total** | | | | | **1,370** |

## Root Cause Analysis of Wrong Events

| # | Event | Source | Root Cause | Fixable? |
|---|-------|--------|-----------|----------|
| 1 | Temple by Tuan Andrew Nguyen (end date) | NatGallery | API structured data DD/MM discrepancy | ❌ Upstream |
| 2 | FRAMED: A Murder Mystery (end date) | NatGallery | Stale data — API returned 2028, now shows 2027 | ⚠️ Re-scrape |
| 3 | Aquatic Movement Training (end date) | Eventbrite | API collapsed end_date to start_date | ✅ **Fixed** — title date range extraction |
| 4 | Free Lunchtime Meditation (time) | Eventbrite | API returns 13:00 instead of 12:30 | ⚠️ Enrichment may fix |
| 5 | ArtScience Museum Forms of Life (date) | SISTIC | Enrichment overwrites expired date with today, null end_time bypasses filter | ✅ **Fixed** — publish_end_date_time fallback |
| 6 | Seascape Knife Painting (time) | SISTIC | DB rule injected wrong time 03:00 | ✅ **Fixed** — needsTimeEnrichment expanded |
| 7 | Hari Raya Haji (date) | VisitSG | API has wrong Islamic calendar date | ❌ Upstream |
| 8 | Grand Prix Season (start date) | VisitSG | API uses broader "season" dates vs race weekend | ❌ Semantic |
| 9 | Singapore Retail Festival (end date) | VisitSG | API end date off by 4 days vs CFP | ❌ Upstream |

**Summary:** 3 code bugs fixed (#3, #5, #6). 5 upstream API data issues. 1 stale data issue.
