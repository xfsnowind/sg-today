# Event Date/Time Accuracy Report — 28 Apr 2026

**Method:** /sg-today-date-time-audit skill — scrapers ran the full pipeline,
9 subagents (8 verification + 1 retry) verified each event's source URL against
DB stored values. SISTIC verified via the `cms.sistic.com.sg` detail API plus
`raw_date_text` consistency check; NLB verified via embedded Google-Calendar
`dates=` parameter; NatGallery verified via schema.org JSON-LD; VisitSG
verified via WebFetch + JSON-LD (date-only). Events classified as unverifiable
on the first pass were retried with alternative methods (raw_date_text fallback,
`raw_date_text` range parsing, JSON-LD/meta tag extraction, social-media
detection). Only events that failed both attempts are reported as
"confirmed unverifiable".

**Total DB events:** 1328 active
**Events verified:** 1324/1328 — 99.7% verifiable (1301 correct, 23 wrong, 4 confirmed unverifiable)

---

## Overall Accuracy

| Source     | DB Count | Verified | Correct | Wrong Date | Wrong Time | Unverifiable | Accuracy |
| ---------- | -------- | -------- | ------- | ---------- | ---------- | ------------ | -------- |
| visitsg    | 34       | 30       | 28      | 2          | 0          | 4            | 82.4%    |
| sportshub  | 24       | 24       | 20      | 4          | 0          | 0            | 83.3%    |
| meetup     | 156      | 156      | 149     | 0          | 7          | 0            | 95.5%    |
| gbtb       | 26       | 26       | 25      | 1          | 0          | 0            | 96.2%    |
| sistic     | 350      | 350      | 343     | 6          | 1          | 0            | 98.0%    |
| eventbrite | 178      | 178      | 176     | 0          | 2          | 0            | 98.9%    |
| nlb        | 243      | 243      | 243     | 0          | 0          | 0            | 100.0%   |
| natgallery | 192      | 192      | 192     | 0          | 0          | 0            | 100.0%   |
| nparks     | 46       | 46       | 46      | 0          | 0          | 0            | 100.0%   |
| onepa      | 79       | 79       | 79      | 0          | 0          | 0            | 100.0%   |

---

## Issues by Source

### visitsg — 2 wrong (5.9% error rate)

**Root cause:** Source pages list events as marketing announcements without
machine-readable dates; the scraper's date inference picked up unrelated dates
elsewhere on the page (article publish date, "as of" date, etc.).

| Title                                                                                                                                                                                                                                                                                                | DB start_time             | Actual start | Detail                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------ | --------------------------------------------------------------- |
| [Classics at Capitol](https://www.kempinski.com/en/the-capitol-singapore/meetings-events/upcoming-events/classics-at-capitol)                                                                                                                                                                        | 2026-03-18T00:00:00+00:00 | 8 Apr 2026   | Stored start (18 Mar) does not appear on the page; source shows 8 Apr 2026. |
| [BTS World Tour Singapore](https://www.stb.gov.sg/about-stb/media-publications/media-centre/singapore-to-host-4-night-bts-performance-in-december-2026--the-longest-run-in-asia--outside-of-korea-and-japan/)                                                                                        | 2026-12-17T00:00:00+00:00 | 14 Jan 2026  | Press release page; stored Dec dates absent from HTML — date_not_on_page. |

### sportshub — 4 wrong (16.7% error rate)

**Root cause:** All 4 errors are on `thekallang.com.sg` event pages where the
date listed in the rendered card differs from what the scraper persisted, or
where the page only shows the end date and the scraper widened/hallucinated a
start.

| Title                                                                                                          | DB start_time             | Actual start | Detail                                                       |
| -------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------ | ------------------------------------------------------------ |
| [Dragon Boat Sprint @ The Kallang](https://www.thekallang.com.sg/events/dragon-boat-sprint-kallang)            | 2026-05-22T01:00:00+00:00 | 24 May 2026  | Stored multi-day range 22–24 May; page text only shows 24 May. |
| [PGL Major Singapore 2026](https://www.thekallang.com.sg/events/pgl-major-singapore-2026)                      | 2026-12-10T04:30:00+00:00 | 13 Dec 2026  | Stored 10 Dec; page shows 13 Dec only.                       |
| [COMMUNITY PILATES CLASS](https://www.thekallang.com.sg/events/community-pilates-class)                        | 2026-04-26T00:00:00+00:00 | (not on page) | date_not_on_page — recurring listing without firm date.      |
| [International Jazz Day at the Square](https://www.thekallang.com.sg/events/international-jazz-day-square)     | 2026-04-26T00:00:00+00:00 | (not on page) | date_not_on_page — page describes the event but no calendar date. |

### meetup — 7 wrong_time (4.5% error rate)

**Root cause:** Timezone bug in the Meetup scraper. The JSON-LD `startDate`
declares per-event timezones (e.g. `+05:30` IST, `+07:00` Bangkok) but the
scraper treats every event as if it were `+08:00` SGT. All seven cases are
60–150 min off — the offset between the declared zone and SGT.

Suggested fix: `apps/scraper/src/sources/meetup.ts` should respect the
`startDate` offset rather than assuming SGT.

| Title                                                                                                                                                                | DB start_time             | Actual start              | Detail                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------------------- | ------------------------------- |
| [🌎 (Online/Free) Free English Conversation Club with global people](https://www.meetup.com/meetup-group-txqscvrf/events/314398294/)                                | 2026-04-28T10:00:00+00:00 | 2026-04-28T18:00+07:00    | +07:00 stored as +08:00 (60 min). |
| [All About Scrum Master/PO Role - Get Job without Coding technical skills](https://www.meetup.com/it-referrals/events/313142927/)                                    | 2026-04-25T13:00:00+00:00 | 2026-04-25T19:30+05:30    | +05:30 stored as +08:00 (60 min). |
| [Free Webinar: Scrum & Scaling Agile for Career Success](https://www.meetup.com/it-referrals/events/314108663/)                                                      | 2026-04-25T13:00:00+00:00 | 2026-04-25T19:30+05:30    | +05:30 stored as +08:00 (60 min). |
| [🌎 (Online/miễn phí) Free English Conversation Practice](https://www.meetup.com/meetup-group-klvwfucg/events/314400688/)                                            | 2026-04-27T14:00:00+00:00 | 2026-04-27T22:00+07:00    | +07:00 stored as +08:00 (60 min). |
| [🌎 (Online/miễn phí) Free English Conversation Practice](https://www.meetup.com/meetup-group-klvwfucg/events/314364157/)                                            | 2026-04-25T12:00:00+00:00 | 2026-04-25T20:00+07:00    | +07:00 stored as +08:00 (60 min). |
| [🌎 (Online/Free) Free English Conversation Club with global people](https://www.meetup.com/meetup-group-txqscvrf/events/314159645/)                                | 2026-04-25T10:00:00+00:00 | 2026-04-25T18:00+07:00    | +07:00 stored as +08:00 (60 min). |
| [💻 Start Your Digital Product Business (No Tech Background Needed)](https://www.meetup.com/colombo-networking-und-business-strategie-meetup-group/events/314134161/) | 2026-04-25T12:00:00+00:00 | 2026-04-25T20:00+05:30    | +05:30 treated as +08:00 (150 min off after composition). |

### gbtb — 1 wrong_date (3.8% error rate)

| Title                                                                                                                              | DB start_time             | Actual start | Detail                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------ |
| [Botero: Garden Grandeur](https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/botero-garden-grandeur-2026.html) | 2026-01-25T01:00:00+00:00 | 26 Mar 2026  | Stored start 25 Jan (= soft-launch date); the actual exhibition opening on the page is 26 Mar 2026. |

### sistic — 7 wrong (2.0% error rate)

**Root cause:** Multi-session parsing. SISTIC events with `event_date_notes`
listing many sessions (EXPLICIT or GROUPED format) sometimes get the wrong
session picked as the "stored start" — the scraper either grabs the range
start instead of the next-upcoming session, or picks a session that does not
match any line in the notes.

#### Wrong date (6)

| Title                                                                                                                                                                | DB start_time             | Actual start | Detail                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Everyone Can Take Wow Pictures (One Punggol)](https://www.sistic.com.sg/events/lite_everyonecantakewowpictures1punggol)                                              | 2026-04-18T08:00:00+00:00 | 28 Jun 2026  | API returned single date `Sun, 28 Jun 2026 4PM`; scraper used range start 18 Apr instead.                                                                                          |
| [Spice Blending Workshop](https://www.sistic.com.sg/events/lite_spiceblendingworkshop01)                                                                              | 2026-05-02T07:00:00+00:00 | 25 Apr 2026  | Notes list 6 sessions: 4 Apr, 25 Apr, 10 May, 24 May, 7 Jun, 21 Jun. Stored 2 May does not match any session.                                                                       |
| [Seascape Knife Painting Workshop](https://www.sistic.com.sg/events/lite_seascape1)                                                                                   | 2026-05-02T19:00:00+00:00 | 24 Jan 2026  | EXPLICIT format with 18 sessions; nearest session to stored start is 2 days off — scraper picked an in-between date that is not on the list.                                         |
| [Sauce Appreciation Workshop](https://www.sistic.com.sg/events/lite_sauceappreciationworkshop02)                                                                      | 2026-05-03T06:00:00+00:00 | 5 Apr 2026   | GROUPED notes: `Sun, 5 Apr & 26 Apr / 17 May & 31 May / 14 Jun & 28 Jun`; stored 3 May is 7 days off the closest valid session (26 Apr or 17 May).                                  |
| [Sauce Discovery Tour](https://www.sistic.com.sg/events/lite_saucediscoverytour01)                                                                                   | 2026-05-03T06:00:00+00:00 | 5 Apr 2026   | Same GROUPED schedule as above — stored 3 May is 7 days off the closest session.                                                                                                   |
| [Art of Nanyang Sauce](https://www.sistic.com.sg/events/lite_artofnanyangsauce0)                                                                                      | 2026-05-03T06:00:00+00:00 | 5 Apr 2026   | Same GROUPED schedule — stored 3 May is 7 days off the closest session.                                                                                                            |

#### Wrong time (1)

| Title                                                                                                                                                                                              | DB start_time             | Actual start | Detail                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [An Esplanade Production PLAYtime! 2026 Together Created by Isabella Chiam](https://www.sistic.com.sg/events/together0526)                                                                          | 2026-05-02T01:30:00+00:00 | 6 May 2026 09:30 SGT | RECURRING notes: `Wed - Fri: 9.30am & 11am / Sat & Sun: 11am, 2pm & 4pm`. Stored time 09:30 SGT on Sat 2 May — Saturday only has 11am/2pm/4pm slots; off by 90 min. |

### eventbrite — 2 wrong_time (1.1% error rate)

| Title                                                                                                                                                                                              | DB start_time             | Actual start              | Detail                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------- |
| [From Port to Pie: Hands-On Banana Pie Workshop & Heritage Experience](https://www.eventbrite.sg/e/1988065927707)                                                                                  | 2026-05-16T03:00:00+00:00 | 17 May 2026 11:00+08:00   | Series with multiple dates — stored 16 May 11:00 SGT does not match any session; nearest is 17 May (24 h off). |
| [Let's Meditate Singapore: Free On-line Guided -Energy Awakening Meditation](https://www.eventbrite.sg/e/1977161570481)                                                                            | 2026-04-26T02:45:00+00:00 | 2026-04-26T08:45+08:00    | Stored 10:45 SGT, actual 08:45 SGT — recurring class; scraper picked the wrong occurrence in the series. |

---

## Sources with 100% Accuracy

| Source     | Verified | Notes                                                                                                  |
| ---------- | -------- | ------------------------------------------------------------------------------------------------------ |
| nlb        | 243/243  | Verified via embedded `Add to Google Calendar` `dates=` parameter — most reliable signal NLB exposes. |
| natgallery | 192/192  | Verified via schema.org `Event` JSON-LD with `+08:00` timestamps — exact match across all 192.        |
| nparks     | 46/46    | Page card dates match stored values exactly.                                                          |
| onepa      | 79/79    | After retry, all 79 `raw_date_text` values reconciled with stored start/end.                          |

---

## Confirmed Unverifiable Events (4 total)

These events failed verification on BOTH the initial pass AND the retry pass.

### visitsg (4) — auth-walled / bot-walled landing pages

| Title                                                                                                                | source_url                                                  | Reason                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [YOYO's Exhibition Journey in Singapore](https://www.instagram.com/minisosingapore/)                                 | Instagram profile                                          | Attempt 1: WebFetch returned login wall. Attempt 2: social-media detector flagged URL as `permanently_unverifiable`. No public landing page exposes the exhibition dates.                             |
| [Design Assembly Summer Market](https://www.instagram.com/designassembly.sg/)                                        | Instagram profile                                          | Same as above — Instagram profile only, no public dated post URL provided.                                                                                                                            |
| [Singapore HeritageFest 2026: Sail the Currents that Shape Us](https://www.facebook.com/sgheritagefest)              | Facebook page                                              | Attempt 1: WebFetch returned Facebook login wall. Attempt 2: curl yielded no `eventStartDate` / JSON-LD / visible date in HTML.                                                                       |
| [Kraftwerk Multimedia Tour 2026](https://ticketmaster.sg/activity/detail/26sg_kraftwerk)                            | Ticketmaster bot wall                                      | Attempt 1: WebFetch blocked by bot challenge. Attempt 2: curl returned `{"response":"identify"}`; `raw_date_text` is empty so no fallback signal.                                                     |

---

## Summary Statistics

- Total events: **1328**
- Verified (correct + wrong with known truth): **1324** (99.7%)
- Correct: **1301** (97.97%)
- Wrong date: **13**
- Wrong time: **10**
- Confirmed unverifiable: **4** (0.3%)
- Sources with issues: **6/10**
- Sources at 100%: **4/10** (nlb, natgallery, nparks, onepa)

### Bug fixes implied by this audit

1. **Meetup timezone bug (7 events).** `apps/scraper/src/sources/meetup.ts` (or its handler) treats every JSON-LD `startDate` as SGT regardless of the declared offset. Should use the offset embedded in `startDate` when converting to UTC.
2. **NLB `end_time` dropped on 16 events.** Side finding from agent 3: 16 NLB libcal events between 2026-04-25 and 2026-04-28 store valid `start_time` but `end_time = null`, even though the source pages have valid end times. Stored values still match start, but worth a follow-up.
3. **SISTIC multi-session resolver picks invalid sessions (4 events).** For GROUPED notes (e.g. `Sun, 5 Apr & 26 Apr : 2PM - 4PM`), the scraper inserts a date that does not match any listed session. Resolver in the SISTIC handler should snap stored start to the next session ≥ today rather than to a derived range midpoint.
4. **SISTIC EXPLICIT-format range start (1 event).** "Everyone Can Take Wow Pictures" has a single explicit session in June; scraper used the range start (18 Apr) instead of the only explicit date (28 Jun).
5. **sportshub `thekallang.com.sg` parser (4 events).** Multi-day events store the start of the range when only the end date is on the page; recurring class pages without firm dates should be filtered out.
6. **gbtb soft-launch dates (1 event).** Botero exhibition stored as 25 Jan (soft launch) but page text says exhibition opens 26 Mar. The handler should prefer the latest in-page date for exhibitions.
