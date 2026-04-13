# Event Date/Time Accuracy Report — 13 Apr 2026

**Method:** /sg-today-audit skill — scrapers ran full pipeline, 3 subagents

verified each event's source URL against DB stored values.

**Total DB events:** 891 active

**Events verified:** 372 (330 correct, 10 wrong, 32 unverifiable/fetch-failed)

---

## Overall Accuracy

| Source | DB Count | Verified | Correct | Wrong Date | Wrong Time | Unverifiable | Accuracy |
| ------ | -------- | -------- | ------- | ---------- | ---------- | ------------ | -------- |
| **sportshub** | 22 | 22 | 13 | 2 | 4 | 3 (404) | **68.4%** |
| **natgallery** | 9 | 9 | 8 | 1 | 0 | 0 | **88.9%** |
| **sistic** | 143 | 50 | 47 | 3 | 0 | 0 | **94.0%** |
| nlb | 323 | 50 | 48 | 0 | 0 | 2 (400) | 100% |
| eventbrite | 150 | 50 | 50 | 0 | 0 | 0 | 100% |
| meetup | 93 | 40 | 40 | 0 | 0 | 0 | 100% |
| onepa | 45 | 45 | 45 | 0 | 0 | 0 | 100% |
| nparks | 45 | 45 | 45 | 0 | 0 | 0 | 100% |
| visitsg | 31 | 31 | 7 | 0 | 0 | 24 (CSR) | 100%* |
| gbtb | 23 | 23 | 20 | 0 | 0 | 3 (dynamic) | 100% |
| zouk | 7 | 7 | 7 | 0 | 0 | 0 | 100% |

> *visitsg: 24 events unverifiable because visitsingapore.com pages are client-side rendered — no date info in HTML source. All 7 verifiable events were correct.
>
> Accuracy = Correct / (Verified - Unverifiable - Fetch Failed). Total verifiable accuracy: **330/340 = 97.1%**

---

## Issues by Source

---

### Sports Hub — 6 errors (31.6% error rate)

#### Root Cause 1: Multi-day events store last day instead of first — 2 events

The Sports Hub scraper picks up the last date of a multi-day event range as `start_time` instead of the first date.

| Title | DB start | Actual start | Detail |
| ----- | -------- | ------------ | ------ |
| [Dragon Boat Sprint @ The Kallang](https://www.thekallang.com.sg/events/dragon-boat-sprint-kallang) | 2026-05-24 | 2026-05-22 | 3-day event (May 22–24), stored last day |
| [PGL Major Singapore 2026](https://www.thekallang.com.sg/events/pgl-major-singapore-2026) | 2026-12-13 | 2026-12-10 | 4-day event (Dec 10–13), stored last day |

#### Root Cause 2: Midnight UTC placeholder (no time enrichment) — 2 events

Events with no DOORS OPEN time on the detail page get stored with midnight UTC (08:00 SGT), which is a placeholder rather than the actual showtime.

| Title | DB start (SGT) | Actual start (SGT) | Diff |
| ----- | -------------- | ------------------ | ---- |
| [Ele Yan MOMENT 2026 World Tour](https://www.thekallang.com.sg/events/ele-yan-momentn-2026-world-tour-singapore) | 08:00 | 20:00 | 12h off |
| [Unlabelled Run 2026](https://www.thekallang.com.sg/events/unlabelled-run-2026) | 08:00 | 20:00 | 12h off |

#### Root Cause 3: Incorrect time enrichment — 2 events

The enrichment step picked up incorrect times from the detail page.

| Title | DB start (SGT) | Actual start (SGT) | Diff |
| ----- | -------------- | ------------------ | ---- |
| [KFF Singapore Badminton Open 2026](https://www.thekallang.com.sg/events/kff-singapore-badminton-open-2026) | 11:00 | 10:00 | 1h off |
| [Xinyao 44th Reunion Concert](https://www.thekallang.com.sg/events/xinyao-44th-reunion-concert) | 13:30 | 19:30 | 6h off |

---

### SISTIC — 3 errors (6.0% error rate)

All 3 errors involve long-running daily attractions or ticketing edge cases where the API dates don't correspond to actual event dates in the expected way.

| Title | DB start | Actual (API) | Detail |
| ----- | -------- | ------------ | ------ |
| [GEYLANG UNVEILED](https://www.sistic.com.sg/events/lite_geylangheritage001) | end: Jun 28 | end: May 29 | API end date is May 29; raw_date_text incorrectly says Jun 28 |
| [ArtScience Museum - Forms of Life](https://www.sistic.com.sg/events/asmimmnox2026) | Apr 13 2026 | Dec 28 2025 | Daily attraction — API dates are ticketing dates, not event dates |
| [SkyPark Observation Deck](https://www.sistic.com.sg/events/cskypark2018) | Nov 30 2027 | Nov 30 2022 | Long-running attraction — scraper used wrong year |

---

### National Gallery — 1 error (11.1% error rate)

| Title | DB end | Actual end | Detail |
| ----- | ------ | ---------- | ------ |
| [FRAMED: A Murder Mystery Experience](https://www.nationalgallery.sg/sg/en/workshops/framed-a-murder-mystery-at-national-gallery-singapore.html) | Dec 31 2028 | Dec 31 2027 | End date off by 1 year |

---

## Sources with 100% Accuracy

| Source | Verified | Notes |
| ------ | -------- | ----- |
| nlb | 48 (of 50) | 2 events returned HTTP 400; all verifiable events perfect. UTC conversion correct. |
| eventbrite | 50 | All dates and times matched exactly |
| meetup | 40 | JSON-LD structured data matched perfectly |
| onepa | 45 | All events including DeepSeek-enriched multi-day events correct |
| nparks | 45 | All pages verified successfully |
| visitsg | 7 (of 31) | 24 unverifiable (CSR pages); all 7 verifiable correct |
| gbtb | 20 (of 23) | 3 unverifiable (dynamic/coming-soon pages); all 20 verifiable correct |
| zouk | 7 | All dates matched structured data |

---

## Summary Statistics

- Total events in DB: 891
- Verified: 372 (41.8% of DB)
- Correct: 330 (97.1% of verifiable)
- Wrong date: 6
- Wrong time: 4
- Unverifiable: 27 (24 visitsg CSR, 3 gbtb dynamic)
- Fetch failed: 5 (2 nlb 400, 3 sportshub 404)
- Sources with issues: 3/11 (sportshub, sistic, natgallery)
- Sources at 100%: 8/11

### Comparison with Previous Audit (12 Apr 2026)

| Metric | 12 Apr | 13 Apr | Change |
| ------ | ------ | ------ | ------ |
| DB events | 1,302 | 891 | -411 (dedup + cleanup) |
| SISTIC accuracy | 72.8% | 94.0% | +21.2pp (inverted range fix) |
| Sports Hub accuracy | 100% | 68.4% | -31.6pp (more events tested) |
| Overall verifiable accuracy | ~87% | 97.1% | +10.1pp |
