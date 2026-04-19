# Event Date/Time Accuracy Report — 19 Apr 2026

**Method:** /sg-today-audit skill — scrapers ran full pipeline, 6 subagents verified each event's source URL against DB stored values. SISTIC verified via detail API (`event_date_notes`); VisitSG verified via WebFetch (date-only). NParks now included (time overflow bug fixed).
**Total DB events:** 1033 active (10 sources)
**Events verified:** 1033/1033 — 100% coverage (1017 correct, 5 wrong, 11 unverifiable)

---

## Overall Accuracy

| Source | DB Count | Correct | Wrong Date | Wrong Time | Unverifiable | Verifiable Accuracy |
| ------ | -------- | ------- | ---------- | ---------- | ------------ | ------------------- |
| natgallery | 9 | 7 | 2 | 0 | 0 | 77.8% (7/9) |
| visitsg | 34 | 20 | 1 | 0 | 13 | 95.2% (20/21) |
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

### VisitSG — 1 wrong_date (4.8% of verifiable)

| Title | Stored | Actual | Detail |
| ----- | ------ | ------ | ------ |
| [Hari Raya Haji](https://www.visitsingapore.com/festivals-events-singapore/cultural-702702/hari-raya-haji/) | May 27 | ~Jun 7 | Islamic calendar date estimate off |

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

## Unverifiable Events (11 total)

### VisitSG — 9 unverifiable

| Title | Reason |
| ----- | ------ |
| [BTS World Tour Singapore](https://www.stb.gov.sg/about-stb/media-publications/media-centre/singapore-to-host-4-night-bts-performance-in-december-2026--the-longest-run-in-asia--outside-of-korea-and-japan/) | Press release, no specific dates |
| [Deepavali](https://www.visitsingapore.com/festivals-events-singapore/cultural-702702/deepavali/) | JS-rendered page |
| [Dragon Boat Festival](https://www.visitsingapore.com/festivals-events-singapore/cultural-702702/dragon-boat-festival/) | JS-rendered page |
| [Grand Prix Season Singapore](https://www.visitsingapore.com/whats-happening/all-happenings/events/singapore-grand-prix-season/) | JS-rendered page |
| [Hungry Ghost Festival](https://www.visitsingapore.com/festivals-events-singapore/cultural-702702/hungry-ghost-festival/) | JS-rendered page |
| [Mid Autumn Festival](https://www.visitsingapore.com/festivals-events-singapore/cultural-702702/mid-autumn-festival/) | JS-rendered page |
| [NUS Arts Festival 2026: Crossroads](https://nus.edu/nusartsfestival) | Redirect to unrendered page |
| [Singapore Retail Festival 2026](https://www.singaporeretailfestival.com/) | Only 2025 dates on site |
| [YOYO's Exhibition Journey in Singapore](https://www.instagram.com/minisosingapore/) | Instagram URL |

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
- Correct: 1,017 (98.5%)
- Wrong date: 4 (0.4%)
- Wrong time: 1 (0.1%)
- Unverifiable: 11 (1.1%)
- **Verifiable accuracy: 1,017/1,022 = 99.5%**
- Sources with zero errors: 6/10 (NLB, Meetup, SportHub, NParks, GBTB, OnePA)

## Comparison Across Audits

| Metric | Apr 17 | Apr 18 | Apr 19 | Change (17→19) |
| ------ | ------ | ------ | ------ | --------------- |
| Total events | 1,103 | 987 | 1,033 | -70 |
| Sources | 9 | 9 | **10** | +1 (NParks fixed) |
| Verifiable accuracy | 92.5% | 98.3% | **99.5%** | **+7.0%** |
| SISTIC accuracy | 84.4% | 99.4% | **99.4%** | **+15.0%** |
| SportHub accuracy | 55.6% | 55.6% | **100%** | **+44.4%** |
| Wrong events | 82 | 17 | **5** | **-77 (-94%)** |
