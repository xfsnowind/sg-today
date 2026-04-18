# Event Date/Time Accuracy Report — 18 Apr 2026

**Method:** /sg-today-audit skill — scrapers ran full pipeline, 6 subagents verified each event's source URL against DB stored values. SISTIC verified via detail API (`event_date_notes`); VisitSG verified via WebFetch (date-only). Unverifiable events include JS-rendered pages and social media URLs.
**Total DB events:** 987 active (9 sources; NParks, Esplanade, Sentosa, Mandai, ActiveSG had 0 events due to scraper issues)
**Events verified:** 987/987 — 100% coverage (955 correct, 17 wrong, 15 unverifiable)

---

## Overall Accuracy

| Source | DB Count | Correct | Wrong Date | Wrong Time | Unverifiable | Verifiable Accuracy |
| ------ | -------- | ------- | ---------- | ---------- | ------------ | ------------------- |
| sportshub | 18 | 10 | 5 | 3 | 0 | 55.6% (10/18) |
| natgallery | 9 | 7 | 2 | 0 | 0 | 77.8% (7/9) |
| visitsg | 31 | 17 | 1 | 0 | 13 | 94.4% (17/18) |
| eventbrite | 139 | 135 | 1 | 3 | 0 | 97.1% (135/139) |
| sistic | 322 | 320 | 1 | 1 | 0 | 99.4% (320/322) |
| nlb | 316 | 316 | 0 | 0 | 0 | 100% (316/316) |
| meetup | 85 | 85 | 0 | 0 | 0 | 100% (85/85) |
| gbtb | 22 | 21 | 0 | 0 | 1 | 100% (21/21) |
| onepa | 45 | 44 | 0 | 0 | 1 | 100% (44/44) |

---

## Issues by Source

### SportHub — 8 wrong (44.4% error rate)

**Root cause: Multi-day events only capture last day; 12-hour AM/PM errors.**

**Wrong date — multi-day events store only last day:**

| Title | Stored start | Actual start | Detail |
| ----- | ------------ | ------------ | ------ |
| [Dragon Boat Sprint @ The Kallang](https://www.thekallang.com.sg/events/dragon-boat-sprint-kallang) | 2026-05-24 | 2026-05-22 | 3-day event, only last day captured |
| [Daniel Caesar - Son of Spergy Tour](https://www.thekallang.com.sg/events/daniel-caesar-son-of-spergy-tour-in-singapore) | 2026-05-17 | 2026-05-16 | 2-day event, first day missing |
| [MY CHEMICAL ROMANCE](https://www.thekallang.com.sg/events/my-chemical-romance-live-in-singapore-2026) | 2026-11-11 | 2026-11-10 | 2-day event, first day missing |
| [PGL Major Singapore 2026](https://www.thekallang.com.sg/events/pgl-major-singapore-2026) | 2026-12-13 12:30 SGT | 2026-12-10 | 4-day event, stored last day doors time |

**Wrong time — AM/PM and cross-show errors:**

| Title | Stored time | Actual time | Detail |
| ----- | ----------- | ----------- | ------ |
| [Ele Yan MOMENTn World Tour](https://www.thekallang.com.sg/events/ele-yan-momentn-2026-world-tour-singapore) | 08:00 SGT | 20:00 SGT | 12-hour error — "Event Time: 8PM" not parsed |
| [Unlabelled Run 2026](https://www.thekallang.com.sg/events/unlabelled-run-2026) | 08:00 SGT | 20:00 SGT | 12-hour error — structured data shows 8PM |
| [Xinyao 44th Reunion Concert](https://www.thekallang.com.sg/events/xinyao-44th-reunion-concert) | 13:30 SGT (Jul 3) | 19:30 SGT (Jul 3) | Cross-show contamination: Jul 5 doors time mapped to Jul 3 |
| [KFF Singapore Badminton Open 2026](https://www.thekallang.com.sg/events/kff-singapore-badminton-open-2026) | 11:00 SGT | 10:00 SGT | 6-day event, wrong time from interleaved sections |

---

### NatGallery — 2 wrong_date (22.2% error rate)

| Title | Stored | Actual | Detail |
| ----- | ------ | ------ | ------ |
| [FRAMED: A Murder Mystery Experience](https://www.nationalgallery.sg/sg/en/exhibitions/FRAMED-A-Murder-Mystery-Experience.html) | end: 31 Dec 2028 | end: 31 Dec 2027 | Page schema shows 2027; raw_date_text captured 2028 — page may have been updated |
| [Temple by Tuan Andrew Nguyen](https://www.nationalgallery.sg/sg/en/exhibitions/Temple-by-Tuan-Andrew-Nguyen-.html) | end: 10 Nov 2026 | end: 11 Oct 2026 | Likely DD/MM swap: "10 Nov" vs "11 Oct" |

---

### Eventbrite — 1 wrong_date, 3 wrong_time (2.9% error rate)

**Wrong time — timezone mismatch (events on non-SGT Eventbrite domains):**

| Title | Stored time | Actual time | Detail |
| ----- | ----------- | ----------- | ------ |
| [Asialink Business Academy: Doing Business Briefing](https://www.eventbrite.com.au/e/asialink-business-academy-doing-business-briefing-singapore-tickets-1262122889499) | 13:00 SGT | 11:00 SGT | AEST event stored as SGT (+2h offset) |
| [Export Cafe Series: Singapore](https://www.eventbrite.ca/e/export-cafe-series-singapore-tickets-1242741766489) | 09:00 SGT | 20:00 SGT | ADT event stored as SGT (+11h offset) |
| [Let's Meditate Singapore](https://www.eventbrite.com.au/e/lets-meditate-singapore-free-on-line-guided-energy-awakening-meditation-tickets-692163079527) | 10:45 SGT | 08:45 SGT | AEST event stored as SGT (+2h offset) |

**Wrong date — recurring series:**

| Title | Stored start | Actual start | Detail |
| ----- | ------------ | ------------ | ------ |
| [Free Lunchtime Meditation: Simply Meditate (May 2026)](https://www.eventbrite.sg/e/1985230713505) | 2026-04-21 | 2026-05-05 | May 2026 series, stored April scrape date |

---

### SISTIC — 1 wrong_date, 1 wrong_time (0.6% error rate)

| Title | Issue | Detail |
| ----- | ----- | ------ |
| [Seascape Knife Painting Workshop](https://www.sistic.com.sg/events/lite_seascape1) | wrong_time | Stored 03:00 SGT doesn't match any time in event_date_notes |
| [ArtScience Museum - Forms of Life Ticket](https://www.sistic.com.sg/events/asmimmnox2026) | wrong_date | Stored 2026-04-18, raw_date_text is "Sun, 28 Dec - Sun, 28 Dec 2025" (expired event) |

---

### VisitSG — 1 wrong_date (5.6% of verifiable)

| Title | Stored | Actual | Detail |
| ----- | ------ | ------ | ------ |
| [Classics at Capitol](https://www.thekapitolkempinski.com/en/life-at-kapitol/dining/classics-at-capitol) | Mar 18 - Apr 29 | Apr 8 - Jul 31 | Film screening series; stored range narrower than actual |

---

## Sources with 100% Accuracy

| Source | Verified | Notes |
| ------ | -------- | ----- |
| nlb | 316/316 (100%) | All UTC conversions correct |
| meetup | 85/85 (100%) | Clean ISO timestamps from JSON-LD |
| gbtb | 21/21 (100%) | 1 unverifiable ("Coming soon" placeholder) |
| onepa | 44/44 (100%) | 1 fetch_failed (empty page) |

---

## Unverifiable Events (15 total)

### VisitSG — 13 unverifiable

| Title | Reason |
| ----- | ------ |
| [BTS World Tour Singapore](https://www.stb.gov.sg/about-stb/media-publications/media-centre/singapore-to-host-4-night-bts-performance-in-december-2026--the-longest-run-in-asia--outside-of-korea-and-japan/) | Press release says "December 2026" — no specific dates |
| [Deepavali](https://www.visitsingapore.com/festivals-events-singapore/cultural-702702/deepavali/) | JS-rendered page, no content extracted |
| [Dragon Boat Festival](https://www.visitsingapore.com/festivals-events-singapore/cultural-702702/dragon-boat-festival/) | JS-rendered page |
| [Grand Prix Season Singapore](https://www.visitsingapore.com/whats-happening/all-happenings/events/singapore-grand-prix-season/) | JS-rendered page |
| [Hari Raya Haji](https://www.visitsingapore.com/festivals-events-singapore/cultural-702702/hari-raya-haji/) | JS-rendered page |
| [Hungry Ghost Festival](https://www.visitsingapore.com/festivals-events-singapore/cultural-702702/hungry-ghost-festival/) | JS-rendered page |
| [Kraftwerk Multimedia Tour 2026](https://ticketmaster.sg/activity/detail/26sg_kraftwerk) | HTTP 401 Unauthorized |
| [Mid Autumn Festival](https://www.visitsingapore.com/festivals-events-singapore/cultural-702702/mid-autumn-festival/) | JS-rendered page |
| [NUS Arts Festival 2026: Crossroads](https://nus.edu/nusartsfestival) | Redirect to unrendered page |
| [Princes of the Night - Live in Singapore](https://www.sistic.com.sg/events/princes0626) | SISTIC CSR page, no content |
| [Singapore Retail Festival 2026](https://www.singaporeretailfestival.com/) | Shows only 2025 dates |
| [Vesak Day](https://www.visitsingapore.com/festivals-events-singapore/cultural-702702/vesak-day/) | JS-rendered page |
| [YOYO's Exhibition Journey in Singapore](https://www.instagram.com/minisosingapore/) | Instagram URL — no dates |

### GBTB — 1 unverifiable

| Title | Reason |
| ----- | ------ |
| [Botero: A Life in Fullness](https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/botero-a-life-in-fullness.html) | Page says "Coming soon in April" — no specific dates |

### OnePA — 1 fetch_failed

| Title | Reason |
| ----- | ------ |
| [Trip to Albatross Exhibition and Waterloo Street](https://www.onepa.gov.sg/events/trip-to-albatross-exhibition-and-waterloo-street-with-yishun-cc-80755879) | Empty page response |

---

## Summary Statistics

- Total events in DB: 987
- **Checked: 987/987 (100% coverage)**
- Correct: 955 (96.8%)
- Wrong date: 10 (1.0%)
- Wrong time: 7 (0.7%)
- Unverifiable: 15 (1.5%)
- **Verifiable accuracy: 955/972 = 98.3%**
- Sources with issues: 5/9 (sportshub, natgallery, visitsg, eventbrite, sistic)
- Sources with zero errors: NLB (316), Meetup (85), GBTB (21), OnePA (44)
- Sources not scraped: NParks (time overflow bug), Esplanade, Sentosa, Mandai, ActiveSG

## Comparison with Previous Audit (17 Apr 2026)

| Metric | Apr 17 | Apr 18 | Change |
| ------ | ------ | ------ | ------ |
| Total events | 1,103 | 987 | -116 (5 sources missing) |
| Verifiable accuracy | 92.5% | **98.3%** | **+5.8%** |
| SISTIC accuracy | 84.4% | **99.4%** | **+15.0%** |
| Wrong events | 82 | **17** | **-65 (-79%)** |
