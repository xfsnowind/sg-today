# SG Today — Date/Time Audit Report
Generated: 2026-04-08T17:27:25.889Z

## Summary

| Metric | Count |
|--------|-------|
| Total events checked | 1076 |
| Total mismatches | 107 |
| Total fetch errors | 69 |

## Results by Source

| Source | Checked | Mismatches | Mismatch% | Fetch Errors |
|--------|---------|------------|-----------|--------------|
| esplanade | 1 | 1 | 100% | 0 |
| natgallery | 9 | 9 | 100% | 0 |
| zouk | 12 | 12 | 100% | 0 |
| visitsg | 27 | 2 | 7% | 11 |
| sportshub | 23 | 9 | 39% | 0 |
| gbtb | 24 | 15 | 63% | 1 |
| sistic | 308 | 10 | 3% | 3 |
| onepa | 51 | 3 | 6% | 51 |
| nparks | 48 | 13 | 27% | 1 |
| meetup | 127 | 1 | 1% | 0 |
| nlb | 282 | 6 | 2% | 1 |
| eventbrite | 164 | 26 | 16% | 1 |

## Systemic Issues (by severity)

1. **Timezone parsing errors** (eventbrite) — AEST/ADT/UTC+7 times read as SGT, max 11h offset
2. **start_time defaults to scrape date** (natgallery, onepa) — actual exhibition/series start date lost
3. **end_time missing** (eventbrite x19, nlb x5) — pages show clear end times but not stored
4. **Multi-day events use wrong date** (sportshub) — last date stored instead of first
5. **Title truncation** (nparks) — e.g. 'What's in my sky?' stored as 'What'
6. **Hardcoded time** (zouk) — all events default to 22:00 SGT, unverifiable from pages
7. **AM/PM confusion** (nparks) — midnight vs noon mix-up
8. **Zero-duration events** (nparks) — start_time equals end_time for multi-session events

---

## Mismatches Detail

### esplanade (1 mismatches)

#### Roald Dahl's The BFG
- **ID:** b89ba2b6-76e7-4ec8-afaf-831c519ff346
- **URL:** https://www.esplanade.com/whats-on/2026/roald-dahls-the-bfg
- **Stored start:** 2026-04-05T00:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** 22 Apr – 9 May 2026. First performance: 22 Apr 2026 (Wed) 7pm. Last performance: 9 May 2026 (Sat) 3pm. Shows on: 22-26 Apr, 28-30 Apr, 1-3 May, 7-9 May with times at 7pm (weekday evenings), 2:30pm and 7pm (Sat), 2:30pm (Sun), 11am and 3pm (final day). 5 May 7pm cancelled. Duration: approx 1hr 50 mins with 20min intermission.
- **Issue:** Stored start_time is 2026-04-05 (April 5) but actual first performance is 2026-04-22 (April 22) — off by 17 days. Additionally, end_time is null but the event's last performance is 9 May 2026. raw_date_text is also null, so no original date text was preserved for debugging.

### natgallery (9 mismatches)

#### He Xiangning: Ink & Intent | 何香凝：画就丹青凭寄意
- **ID:** 7bd84b27-6fa7-4ed0-8cde-d79d235f8a1b
- **URL:** https://www.nationalgallery.sg/sg/en/exhibitions/He-Xiangning-Ink-Intent.html
- **Stored start:** 2026-04-08T00:00:00+00:00
- **Stored end:** 2026-08-23T00:00:00+00:00
- **Raw date text:** (null)
- **Page date text:** 1 Apr – 23 Aug 2026; structured data startDate: 2026-04-01T08:00:00.000+08:00, endDate: 2026-08-23T23:59:00.000+08:00
- **Issue:** Start date is wrong. Stored as 2026-04-08 (Apr 8) but page shows 1 Apr 2026 (structured data: 2026-04-01). Appears the scraper used today's date instead of the actual exhibition start date. End date (Aug 23) is correct.

#### OUTBOUND
- **ID:** 22a01c31-6d1e-497c-98a4-be34c97f8457
- **URL:** https://www.nationalgallery.sg/sg/en/exhibitions/outbound.html
- **Stored start:** 2026-04-08T00:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** When: Ongoing; no startDate or endDate in structured data
- **Issue:** Start date appears fabricated — set to today's scrape date (2026-04-08) rather than being extracted from the page. The page shows 'Ongoing' with no specific dates. The exhibition was inaugurated in 2018. No dates available in structured data either.

#### Listening to Architecture: The Gallery's Histories and Transformations
- **ID:** d995203c-d756-4c38-8e36-d5e9ba70936b
- **URL:** https://www.nationalgallery.sg/sg/en/exhibitions/listening-to-architecture-the-gallerys-histories-and-transformations.html
- **Stored start:** 2026-04-08T00:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** When: Ongoing; no startDate or endDate in structured data
- **Issue:** Start date appears fabricated — set to today's scrape date (2026-04-08). The page shows 'Ongoing' with no specific dates. This appears to be a permanent exhibition. No dates available in structured data.

#### FRAMED: A Murder Mystery Experience
- **ID:** 7c81e8e2-db7c-47b6-bd47-f0b1c9056ae0
- **URL:** https://www.nationalgallery.sg/sg/en/workshops/framed-a-murder-mystery-at-national-gallery-singapore.html
- **Stored start:** 2026-04-08T00:00:00+00:00
- **Stored end:** 2028-12-31T00:00:00+00:00
- **Raw date text:** (null)
- **Page date text:** When: Ongoing; structured data endDate: 2027-12-31T23:59:59.000+08:00; no startDate in structured data
- **Issue:** Two issues: (1) Start date appears fabricated — set to today's scrape date. Page shows 'Ongoing' with no specific start date. (2) End date is wrong — stored as 2028-12-31 but structured data shows 2027-12-31. Off by exactly one year.

#### Temple by Tuan Andrew Nguyen
- **ID:** b64c68fa-fd78-436f-a83f-eec5a1376f48
- **URL:** https://www.nationalgallery.sg/sg/en/exhibitions/Temple-by-Tuan-Andrew-Nguyen-.html
- **Stored start:** 2026-04-08T00:00:00+00:00
- **Stored end:** 2026-11-10T00:00:00+00:00
- **Raw date text:** (null)
- **Page date text:** When: 25 Oct 2025 – 11 Oct 2026; structured data startDate: 2025-10-25T00:00:00.000+08:00, endDate: 2026-11-10T23:59:00.000+08:00
- **Issue:** Start date is completely wrong. Stored as 2026-04-08 (today's scrape date) but actual start is 25 Oct 2025. The stored end date (Nov 10 2026) matches the structured data endDate but conflicts with the visible page text which says '11 Oct 2026'. Note: the page itself has an internal discrepancy between visible text (11 Oct 2026) and structured data (10 Nov 2026).

#### City Hall: If Walls Could Talk
- **ID:** 6efa729f-3e7b-49ab-8a57-9b110da5ab99
- **URL:** https://www.nationalgallery.sg/sg/en/virtual-activities/city-hall-if-walls-could-talk.html
- **Stored start:** 2026-04-08T00:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** When: Ongoing; no startDate or endDate in structured data
- **Issue:** Start date appears fabricated — set to today's scrape date (2026-04-08). The page shows 'Ongoing' with no specific dates. This is a virtual activity with no defined start/end. No dates available in structured data.

#### Stories in Light: 4 Modern Photographers in Singapore
- **ID:** 246fbfb2-514f-45c5-bfde-d271378bc9bd
- **URL:** https://www.nationalgallery.sg/sg/en/virtual-activities/stories-in-light.html
- **Stored start:** 2026-04-08T00:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** When: Ongoing; no startDate or endDate in structured data
- **Issue:** Start date appears fabricated — set to today's scrape date (2026-04-08). The page shows 'Ongoing' with no specific dates. This is a virtual activity with no defined start/end. No dates available in structured data.

#### Fear No Power: Women Imagining Otherwise
- **ID:** 8c4a534a-d206-4f25-afef-f7e4dd466255
- **URL:** https://www.nationalgallery.sg/sg/en/exhibitions/Fear-no-power.html
- **Stored start:** 2026-04-08T00:00:00+00:00
- **Stored end:** 2026-11-15T00:00:00+00:00
- **Raw date text:** (null)
- **Page date text:** When: 9 Jan – 15 Nov 2026; structured data startDate: 2026-01-09T00:00:00.000+08:00, endDate: 2026-11-15T23:59:00.000+08:00
- **Issue:** Start date is wrong. Stored as 2026-04-08 (Apr 8, today's scrape date) but actual start is 9 Jan 2026 (structured data: 2026-01-09). End date (Nov 15) is correct.

#### Singapore Stories: Pathways and Detours in Art
- **ID:** cf8a4f4b-b787-4003-9eba-098fb49fd34a
- **URL:** https://www.nationalgallery.sg/sg/en/exhibitions/singapore-stories.html
- **Stored start:** 2026-04-08T00:00:00+00:00
- **Stored end:** 2030-04-02T00:00:00+00:00
- **Raw date text:** (null)
- **Page date text:** When: Ongoing; structured data startDate: 2025-04-02T00:00:00.000+08:00, endDate: 2030-04-02T00:00:00.000+08:00
- **Issue:** Start date is wrong. Stored as 2026-04-08 (today's scrape date) but actual start is 2 Apr 2025 (structured data: 2025-04-02). End date (Apr 2 2030) is correct.

### zouk (12 mismatches)

#### Thursday Night Hustle
- **ID:** 8b617035-7608-4835-9dbe-f5accec7d773
- **URL:** https://zoukgroup.com/singapore/capital/event/EVE109749000020260409/thursday-night-hustle
- **Stored start:** 2026-04-09T14:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** Thu, Apr 9 (date only in structured data: startDate '2026-04-09', doorTime '2026-04-09'). Promo text: 'free-flow house pours from 11 PM to 1 AM', 'ladies enjoying free entry before midnight'
- **Issue:** Start time 22:00 SGT is hardcoded (not from page). Page provides only the date, no explicit start time. Promo references to 11 PM suggest venue may open later than 10 PM. No end_time available.

#### 2 Fro
- **ID:** 8f1d01a5-4427-4b7e-ba98-a647a278b016
- **URL:** https://zoukgroup.com/singapore/phuture/event/EVE109749400020260410/2-fro
- **Stored start:** 2026-04-10T14:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** Fri, Apr 10 (date only in structured data: startDate '2026-04-10', doorTime '2026-04-10'). No time mentioned anywhere on page.
- **Issue:** Start time 22:00 SGT is hardcoded (not from page). Page provides only the date, no explicit start time. No end_time available.

#### Capital Presents
- **ID:** c7c1b6e3-b4e6-4bc4-9cde-3ff659d69320
- **URL:** https://zoukgroup.com/singapore/capital/event/EVE109749000020260410/capital-presents
- **Stored start:** 2026-04-10T14:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** Fri, Apr 10 (date only in structured data: startDate '2026-04-10'). No time mentioned anywhere on page.
- **Issue:** Start time 22:00 SGT is hardcoded (not from page). Page provides only the date, no explicit start time. No end_time available.

#### Edition
- **ID:** 14a1a622-bc68-4c35-8fd7-4a5f02f5b36d
- **URL:** https://zoukgroup.com/singapore/capital/event/EVE109749000020260411/edition
- **Stored start:** 2026-04-11T14:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** Sat, Apr 11 (date only in structured data: startDate '2026-04-11', doorTime '2026-04-11'). No time mentioned on page.
- **Issue:** Start time 22:00 SGT is hardcoded (not from page). Page provides only the date, no explicit start time. No end_time available.

#### Mokuy Bi Beat
- **ID:** 3b89a541-8037-4a00-acc8-0ecaf9d7911c
- **URL:** https://zoukgroup.com/singapore/phuture/event/EVE109749400020260411/mokuy-bi-beat
- **Stored start:** 2026-04-11T14:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** Sat, Apr 11 (date only). No time mentioned anywhere on page.
- **Issue:** Start time 22:00 SGT is hardcoded (not from page). Page provides only the date, no explicit start time. No end_time available.

#### Thursday Night Hustle
- **ID:** be6fd7ac-fd4b-45d2-843d-e2e2b8814962
- **URL:** https://zoukgroup.com/singapore/capital/event/EVE109749000020260416/thursday-night-hustle
- **Stored start:** 2026-04-16T14:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** Thu, Apr 16 (date only in structured data). Promo text: 'free-flow house pours from 11 PM to 1 AM', 'ladies enjoying free entry before midnight'
- **Issue:** Start time 22:00 SGT is hardcoded (not from page). Page provides only the date, no explicit start time. Promo references to 11 PM suggest venue may open later than 10 PM. No end_time available.

#### Capital Presents
- **ID:** ba991bb1-e5da-4ff8-9e3e-1f3fd194de24
- **URL:** https://zoukgroup.com/singapore/capital/event/EVE109749000020260417/capital-presents
- **Stored start:** 2026-04-17T14:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** Fri, Apr 17 (date only in structured data: startDate '2026-04-17', endDate '2026-04-17'). No time mentioned on page.
- **Issue:** Start time 22:00 SGT is hardcoded (not from page). Page provides only the date, no explicit start time. No end_time available.

#### Glam
- **ID:** 5dbf6434-0058-4bcb-97f0-be599fc9e5c1
- **URL:** https://zoukgroup.com/singapore/capital/event/EVE109749000020260418/glam
- **Stored start:** 2026-04-18T14:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** Sat, Apr 18 (date only in structured data: startDate '2026-04-18', doorTime '2026-04-18'). Promo text: 'Ladies enjoy complimentary entry and a free drink before midnight'
- **Issue:** Start time 22:00 SGT is hardcoded (not from page). Page provides only the date, no explicit start time. 'Before midnight' reference suggests venue opens before midnight but exact time unknown. No end_time available.

#### Thursday Night Hustle
- **ID:** bbaca7af-fddb-4568-b429-d7f6d0109175
- **URL:** https://zoukgroup.com/singapore/capital/event/EVE109749000020260423/thursday-night-hustle
- **Stored start:** 2026-04-23T14:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** Thu, Apr 23 (date only in structured data: startDate '2026-04-23'). Promo text: 'free-flow house pours from 11 PM to 1 AM', 'ladies enjoying free entry before midnight'
- **Issue:** Start time 22:00 SGT is hardcoded (not from page). Page provides only the date, no explicit start time. Promo references to 11 PM suggest venue may open later than 10 PM. No end_time available.

#### Capital Presents
- **ID:** 6283580b-0879-41e5-bbfa-1da79822354c
- **URL:** https://zoukgroup.com/singapore/capital/event/EVE109749000020260424/capital-presents
- **Stored start:** 2026-04-24T14:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** Fri, Apr 24 (date only in structured data: startDate '2026-04-24', endDate '2026-04-24'). No time mentioned on page.
- **Issue:** Start time 22:00 SGT is hardcoded (not from page). Page provides only the date, no explicit start time. No end_time available.

#### Total Recall
- **ID:** b0c29133-8799-4628-bde2-696551862e8d
- **URL:** https://zoukgroup.com/singapore/capital/event/EVE109749000020260425/total-recall
- **Stored start:** 2026-04-25T14:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** Sat, Apr 25 (date only in structured data: startDate '2026-04-25', doorTime '2026-04-25'). No time mentioned on page.
- **Issue:** Start time 22:00 SGT is hardcoded (not from page). Page provides only the date, no explicit start time. No end_time available.

#### Thursday Night Hustle
- **ID:** fa72de83-1747-4b4b-8f34-b0050bfd2452
- **URL:** https://zoukgroup.com/singapore/capital/event/EVE109749000020260430/thursday-night-hustle
- **Stored start:** 2026-04-30T14:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** Thu, Apr 30 (date only in structured data: startDate '2026-04-30'). Promo text: 'free-flow house pours from 11 PM to 1 AM', 'ladies enjoying free entry before midnight'
- **Issue:** Start time 22:00 SGT is hardcoded (not from page). Page provides only the date, no explicit start time. Promo references to 11 PM suggest venue may open later than 10 PM. No end_time available.

### visitsg (2 mismatches)

#### Classics at Capitol
- **ID:** fb8b0ef9-b79e-4e92-843f-744630600403
- **URL:** https://www.kempinski.com/the-capitol-singapore/meetings-events/upcoming-events/classics-at-capitol
- **Stored start:** 2026-03-18T00:00:00+00:00
- **Stored end:** 2026-04-29T00:00:00+00:00
- **Raw date text:** (null)
- **Page date text:** Screening dates: 8 Apr, 22 Apr, 26 Apr, 28 Apr (April); 3 May, 10 May, 20 May (May); 5 Jul, 19 Jul, 31 Jul (July 2026). Earliest: 8 April 2026, Latest: 31 July 2026.
- **Issue:** START DATE MISMATCH: stored start is 2026-03-18 but earliest screening on page is 8 April 2026. END DATE MISMATCH: stored end is 2026-04-29 but the series extends through 31 July 2026 (3 films across Apr/May/Jul). The stored dates only cover part of the April screenings and miss May and July entirely.

#### BTS World Tour Singapore
- **ID:** db2432a2-ca2e-43cb-8bfb-622120125818
- **URL:** https://www.stb.gov.sg/about-stb/media-publications/media-centre/singapore-to-host-4-night-bts-performance-in-december-2026--the-longest-run-in-asia--outside-of-korea-and-japan/
- **Stored start:** 2026-12-17T00:00:00+00:00
- **Stored end:** 2026-12-22T00:00:00+00:00
- **Raw date text:** (null)
- **Page date text:** Four nights in December 2026 (announced 14 January 2026). No specific dates given in the press release.
- **Issue:** UNVERIFIABLE SPECIFIC DATES: The STB press release only states 'four nights in December' without specifying exact dates. Stored dates (Dec 17-22, spanning 5 nights not 4) cannot be confirmed from this source. The 5-day span (17th to 22nd) also doesn't align with '4 nights' mentioned in the article.

### sportshub (9 mismatches)

#### FIBA 3x3 World Cup Qualifier 2026
- **ID:** f03e099c-3e2d-4ad3-9cc9-269042c13a3d
- **URL:** https://www.thekallang.com.sg/events/fiba3x3-wcq2026
- **Stored start:** 2026-04-12T10:50:00+00:00
- **Stored end:** (null)
- **Raw date text:** 11 &amp; 12 Apr 2026, Saturday &amp; Sunday
- **Page date text:** 11 & 12 Apr 2026, Saturday & Sunday. 11 Apr Session 1: 3:20PM, Session 2: 6:50PM. 12 Apr Session 2: 6PM. Doors open 30 min before each session.
- **Issue:** Wrong start date: stored start_time is Apr 12 6:50PM SGT but event starts Apr 11. The 6:50PM time is Session 2 on Apr 11, not Apr 12. First session is Apr 11 at 3:20PM SGT (07:20 UTC). Also missing end_time for the Apr 12 sessions.

#### Eric Chou《Odyssey · Stars》 - Singapore
- **ID:** ad6b4a02-c880-4460-bc35-32b37b5200d1
- **URL:** https://www.thekallang.com.sg/events/eric-chouodyssey-stars-singapore
- **Stored start:** 2026-04-12T12:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 11 &amp; 12 Apr 2026, Saturday &amp; Sunday
- **Page date text:** 11 & 12 Apr 2026, Saturday & Sunday. Door: 6PM, Show: 8PM.
- **Issue:** Wrong start date: stored start_time is Apr 12 8PM SGT but event runs on both 11 & 12 Apr. Start should be Apr 11 8PM SGT (2026-04-11T12:00:00+00:00). Missing end_time for the 2-day concert.

#### HWA Wheel, Walk or Jog (WWJ 2026)
- **ID:** bc98c158-797c-46fd-b73b-b79f65acfc9b
- **URL:** https://www.thekallang.com.sg/events/hwa-wheel-walk-or-jog-wwj-2026
- **Stored start:** 2026-04-18T00:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** 18 April 2026, Saturday. Start time: 8:00 PM SGT (20:00:00+08:00).
- **Issue:** Wrong time: stored start_time is midnight UTC (8AM SGT) but event is at 8PM SGT. Should be 2026-04-18T12:00:00+00:00. The stored value appears to be a date-only default with no time extracted.

#### KFF Singapore Badminton Open 2026
- **ID:** 274a2296-b67b-43f4-9751-e0864ed93f2f
- **URL:** https://www.thekallang.com.sg/events/kff-singapore-badminton-open-2026
- **Stored start:** 2026-05-26T03:00:00+00:00
- **Stored end:** 2026-05-31T00:00:00+00:00
- **Raw date text:** 26 May 2026, Tuesday - 31 May 2026, Sunday
- **Page date text:** 26 May - 31 May 2026. May 26-28: Doors 9AM, Event 10AM. May 29-30: Doors 11AM, Event 12PM. May 31: Doors 1PM, Event 2PM.
- **Issue:** start_time off by 1 hour: stored is 03:00 UTC (11AM SGT) but Day 1 event starts at 10AM SGT (02:00 UTC). end_time is midnight UTC (8AM SGT May 31) but finals on May 31 start at 2PM SGT — end_time is a date-only placeholder.

#### Unlabelled Run 2026
- **ID:** 77541465-afa0-4ced-b1cc-ffbccdd3f132
- **URL:** https://www.thekallang.com.sg/events/unlabelled-run-2026
- **Stored start:** 2026-06-06T00:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 6 Jun 2026, Saturday
- **Page date text:** 6 Jun 2026, Saturday. Event time: 8:00 PM SGT (20:00:00+08:00).
- **Issue:** Wrong time: stored start_time is midnight UTC (8AM SGT) but event is at 8PM SGT. Should be 2026-06-06T12:00:00+00:00. Time not extracted — date-only default.

#### Ele Yan MOMENTⁿ 2026 World Tour - Singapore
- **ID:** 9b8f40d6-c928-4769-815f-a58cbf22fb98
- **URL:** https://www.thekallang.com.sg/events/ele-yan-momentn-2026-world-tour-singapore
- **Stored start:** 2026-06-06T00:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 06 Jun 2026, Saturday
- **Page date text:** 06 Jun 2026, Saturday. Show time: 8PM. Schema: 2026-06-06T20:00:00+08:00.
- **Issue:** Wrong time: stored start_time is midnight UTC (8AM SGT) but show is at 8PM SGT. Should be 2026-06-06T12:00:00+00:00. Time not extracted — date-only default.

#### Xinyao 44th Reunion Concert
- **ID:** e18d57bf-f4e9-483d-86a9-8b27d2f4c7f5
- **URL:** https://www.thekallang.com.sg/events/xinyao-44th-reunion-concert
- **Stored start:** 2026-07-03T05:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** 3 Jul 2026, Friday
- **Page date text:** 3 Jul 2026 (Fri): Show 7:30PM, Doors 6PM. 5 Jul 2026 (Sun): Show 3PM, Doors 1:30PM.
- **Issue:** Wrong time and missing second show: stored start_time is 1:30PM SGT Jul 3, which matches the Jul 5 doors-open time, not the Jul 3 show at 7:30PM SGT (should be 2026-07-03T11:30:00+00:00). Also entirely missing the second show on Jul 5 at 3PM SGT.

#### Singapore Tennis Open 2026
- **ID:** c028b092-5901-4853-84c4-f1fee9138075
- **URL:** https://www.thekallang.com.sg/events/singapore-tennis-open-2026
- **Stored start:** 2026-09-21T00:00:00+00:00
- **Stored end:** 2026-09-27T00:00:00+00:00
- **Raw date text:** 21 Sep 2026, Monday - 27 Sep 2026, Sunday
- **Page date text:** 21 Sep 2026, Monday - 27 Sep 2026, Sunday. Page schema: startDate 2026-09-21T20:00:00+08:00, endDate 2026-09-27T20:00:00+08:00.
- **Issue:** Times are date-only defaults (midnight UTC = 8AM SGT). Page structured data indicates 8PM SGT but no specific session schedule is published. Dates are correct but times are placeholder values.

#### PGL Major Singapore 2026
- **ID:** e68e9af2-401e-4a3e-86b8-f2ef84f05974
- **URL:** https://www.thekallang.com.sg/events/pgl-major-singapore-2026
- **Stored start:** 2026-12-13T04:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** 10 - 13 Dec 2026, Thursday to Sunday
- **Page date text:** 10 - 13 Dec 2026, Thursday to Sunday. Dec 10-12: Doors 3:30PM, Event 5PM. Dec 13: Doors 12:30PM, Event 2PM. Full tournament: Nov 25 - Dec 13.
- **Issue:** Wrong start date and time: stored start is Dec 13 12:30PM SGT (the last day's doors-open time). Event starts Dec 10 at 5PM SGT (should be 2026-12-10T09:00:00+00:00). Even for Dec 13, the event starts at 2PM not 12:30PM. Missing end_time.

### gbtb (15 mismatches)

#### Quick HIIT
- **ID:** 88def847-e848-4bb4-899b-b49b09721d38
- **URL:** https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/quick-hiit.html
- **Stored start:** 2026-04-08T11:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** Every Thurs   7.30pm - 8.30pm   Waterfront Plaza, Active Garden
- **Page date text:** Every Thurs 7.30pm - 8.30pm
- **Issue:** start_time date is Apr 8 2026 (a Wednesday), but event runs 'Every Thurs' only. Next Thursday is Apr 9. Day-of-week mismatch for recurring event.

#### Borealis
- **ID:** 23f13c6c-3641-4832-ac08-6ea39bc83d29
- **URL:** https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/borealis.html
- **Stored start:** 2026-04-08T12:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Every Sat, Sun & Mon  8.00pm - 8.30pm  Supertree Grove
- **Page date text:** Every Sat, Sun & Mon 8.00pm - 8.30pm
- **Issue:** start_time date is Apr 8 2026 (a Wednesday), but event runs 'Every Sat, Sun & Mon' only. Next qualifying day is Apr 11 (Sat). Day-of-week mismatch for recurring event.

#### Get Crafty! - Felt Art Pouch Bag by AnnabelleTTN
- **ID:** 61157922-b782-4d7e-af46-ae8968aeee44
- **URL:** https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/get-crafty-felt-art-pouch-bag-by-annabellettn.html
- **Stored start:** 2026-04-12T02:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 11 Apr - Sun, 12 Apr 2026  10.00am - 6.00pm  Australian Garden, Flower Dome
- **Page date text:** Sat, 11 Apr - Sun, 12 Apr 2026 10.00am - 6.00pm
- **Issue:** start_time is Apr 12 (the END date of the range). Page shows event starts Sat, 11 Apr 2026. start_time should be 2026-04-11T02:00:00+00:00.

#### Sakura
- **ID:** 335346d5-5e4c-4e60-b4c1-f7d051f24ba3
- **URL:** https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/sakura-2026.html
- **Stored start:** 2026-04-15T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Fri, 13 Mar - Wed, 15 Apr 2026  9.00am - 9.00pm  Flower Dome
- **Page date text:** Fri, 13 Mar - Wed, 15 Apr 2026 9.00am - 9.00pm
- **Issue:** start_time is Apr 15 9am SGT (the END date). Page shows event starts Fri, 13 Mar 2026. start_time should be 2026-03-13T01:00:00+00:00. End date (Apr 15) should be stored as end_time.

#### Get Crafty! - Pressed Flowers with NFC Tag by When Stars Align
- **ID:** 9abc6f51-5bfc-4f58-8e98-11a94893e70f
- **URL:** https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/get-crafty-pressed-flowers-with-nfc-tag-by-when-stars-align.html
- **Stored start:** 2026-04-19T02:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 18 Apr - Sun, 19 Apr 2026  10.00am - 6.00pm  Australian Garden, Flower Dome
- **Page date text:** Sat, 18 Apr - Sun, 19 Apr 2026 10.00am - 6.00pm
- **Issue:** start_time is Apr 19 (the END date of the range). Page shows event starts Sat, 18 Apr 2026. start_time should be 2026-04-18T02:00:00+00:00.

#### World Autism Awareness Month
- **ID:** 0b5aba6a-1414-4d84-be14-89ac24e43161
- **URL:** https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/world-autism-awareness-month.html
- **Stored start:** 2026-04-27T00:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 28 Mar – Mon, 27 Apr 2026  Various timings  Flower Dome & Foyer, Beside The Canopy Ticketing Counter
- **Page date text:** Sat, 28 Mar – Mon, 27 Apr 2026 Various timings
- **Issue:** start_time is Apr 27 (the END date). Page shows event starts Sat, 28 Mar 2026. start_time should be 2026-03-28T00:00:00+00:00. End date (Apr 27) should be stored as end_time.

#### Botero: Garden Grandeur
- **ID:** 7f1739c5-9675-47d7-8890-7df1ffe1a937
- **URL:** https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/botero-garden-grandeur-2026.html
- **Stored start:** 2026-05-15T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sun, 25 Jan - Fri, 15 May 2026  9.00am - 9.00pm  Silver Garden
- **Page date text:** Sun, 25 Jan - Fri, 15 May 2026 9.00am – 9.00pm
- **Issue:** start_time is May 15 9am SGT (the END date). Page shows event starts Sun, 25 Jan 2026. start_time should be 2026-01-25T01:00:00+00:00. End date (May 15) should be stored as end_time.

#### Tulipmania 2026
- **ID:** a2664623-6c02-4956-8183-863f5f346021
- **URL:** https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/tulipmania-2026.html
- **Stored start:** 2026-05-17T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Fri, 24 Apr - Sun, 17 May 2026  9.00am - 9.00pm  Flower Dome
- **Page date text:** Fri, 24 Apr - Sun, 17 May 2026 9.00am - 9.00pm
- **Issue:** start_time is May 17 9am SGT (the END date). Page shows event starts Fri, 24 Apr 2026. start_time should be 2026-04-24T01:00:00+00:00. End date (May 17) should be stored as end_time.

#### Blue Beauties
- **ID:** 86992d5f-379e-4db8-9435-510aaea1f548
- **URL:** https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/blue-beauties-2026.html
- **Stored start:** 2026-06-21T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Tue, 26 May - Sun, 21 Jun 2026  9.00am - 9.00pm  Flower Dome
- **Page date text:** Tue, 26 May - Sun, 21 Jun 2026 9.00am - 9.00pm
- **Issue:** start_time is Jun 21 9am SGT (the END date). Page shows event starts Tue, 26 May 2026. start_time should be 2026-05-26T01:00:00+00:00. End date (Jun 21) should be stored as end_time.

#### David Hockney: Bigger & Closer (not smaller & further away)
- **ID:** 406210b6-ef05-4c17-98d6-9bdf03c6fc23
- **URL:** https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/david-hockney-bigger-and-closer.html
- **Stored start:** 2026-06-30T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Fri, 13 Feb - Tue, 30 Jun 2026  9.00am - 9.00pm  IMBA Theatre (West Lawn, beside Bayfront Plaza)
- **Page date text:** Fri, 13 Feb - Tue, 30 Jun 2026 9.00am - 9.00pm (Last entry 8.00pm)
- **Issue:** start_time is Jun 30 9am SGT (the END date). Page shows event starts Fri, 13 Feb 2026. start_time should be 2026-02-13T01:00:00+00:00. End date (Jun 30) should be stored as end_time.

#### Singapore Garden Festival
- **ID:** 4eed1d0a-c40c-430d-a2ca-55ae23680a11
- **URL:** https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/singapore-garden-festival.html
- **Stored start:** 2026-07-12T02:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 4 Jul - Sun, 12 Jul 2026  10.00am - 10.00pm  Gardens by the Bay
- **Page date text:** Sat, 4 Jul - Sun, 12 Jul 2026 10.00am - 10.00pm (Last admission 9.30pm)
- **Issue:** start_time is Jul 12 10am SGT (the END date). Page shows event starts Sat, 4 Jul 2026. start_time should be 2026-07-04T02:00:00+00:00. End date (Jul 12) should be stored as end_time.

#### Orchid Extravaganza
- **ID:** 7e758e42-89e6-4665-bb4d-d3f6fd653fff
- **URL:** https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/orchid-extravaganza-2026.html
- **Stored start:** 2026-08-10T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Fri, 3 Jul - Mon, 10 Aug 2026  9.00am - 9.00pm  Flower Dome
- **Page date text:** Fri, 3 Jul - Mon, 10 Aug 2026 9.00am - 9.00pm
- **Issue:** start_time is Aug 10 9am SGT (the END date). Page shows event starts Fri, 3 Jul 2026. start_time should be 2026-07-03T01:00:00+00:00. End date (Aug 10) should be stored as end_time.

#### Lilytopia
- **ID:** b8bf4466-153d-4477-adfa-05e7e670f5f5
- **URL:** https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/lilytopia-2026.html
- **Stored start:** 2026-09-27T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Fri, 21 Aug - Sun, 27 Sep 2026  9.00am - 9.00pm  Flower Dome
- **Page date text:** Fri, 21 Aug - Sun, 27 Sep 2026 9.00am - 9.00pm
- **Issue:** start_time is Sep 27 9am SGT (the END date). Page shows event starts Fri, 21 Aug 2026. start_time should be 2026-08-21T01:00:00+00:00. End date (Sep 27) should be stored as end_time.

#### Sunflower Surprise
- **ID:** 36737721-2207-4b3a-a338-6396f04e483a
- **URL:** https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/sunflower-surprise-2026.html
- **Stored start:** 2026-11-09T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Fri, 9 Oct - Mon, 9 Nov 2026  9.00am - 9.00pm  Flower Dome
- **Page date text:** Fri, 9 Oct - Mon, 9 Nov 2026 9.00am - 9.00pm
- **Issue:** start_time is Nov 9 9am SGT (the END date). Page shows event starts Fri, 9 Oct 2026. start_time should be 2026-10-09T01:00:00+00:00. End date (Nov 9) should be stored as end_time.

#### Gardens by the Bay Christmas Train Show
- **ID:** 93f5db57-0cde-460a-b04f-0801fc8ee1e7
- **URL:** https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/gardens-by-the-bay-christmas-train-show-2026.html
- **Stored start:** 2026-12-31T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Fri, 20 Nov - Thu, 31 Dec 2026  9.00am - 9.00pm  Flower Dome
- **Page date text:** Fri, 20 Nov - Thu, 31 Dec 2026 9.00am - 9.00pm
- **Issue:** start_time is Dec 31 9am SGT (the END date). Page shows event starts Fri, 20 Nov 2026. start_time should be 2026-11-20T01:00:00+00:00. End date (Dec 31) should be stored as end_time.

### sistic (10 mismatches)

#### ArtScience Museum at Marina Bay Sands ® - Forms of Life Ticket
- **ID:** b6b45a55-d684-4d59-adb3-80829ae7737f
- **URL:** https://www.sistic.com.sg/events/asmimmnox2026
- **Stored start:** 2026-04-08T02:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sun, 28 Dec - Sun, 28 Dec 2025
- **Page date text:** event_date: Daily, start_date: Sun, 28 Dec 2025, end_date: Sun, 28 Dec 2025, event_date_notes: Sun - Thu: 10am - 7pm (Last Admission: 5pm)  Fri & Sat: 10am - 9pm (Last Admission: 7pm)
- **Issue:** Stored start date 2026-04-08 is AFTER API end_date 2025-12-28

#### MARTY FRIEDMAN Live in Singapore
- **ID:** 0829d1c8-f018-4cda-abb8-4735944bb901
- **URL:** https://www.sistic.com.sg/events/marty0426
- **Stored start:** 2026-04-14T12:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** Tue, 14 Apr - Tue, 14 Apr 2026
- **Page date text:** event_date: Tue, 14 April 2026, 8.30pm, start_date: Tue, 14 Apr 2026, end_date: Tue, 14 Apr 2026, event_date_notes: Doors open at 7.30pm
- **Issue:** Time mismatch: stored=20:30 SGT, API notes times=['19:30']

#### 爱的天地-刘家昌新加坡纪念音乐会2
- **ID:** d9c024f8-52c5-4aaf-8562-4be203705527
- **URL:** https://www.sistic.com.sg/events/concert0426
- **Stored start:** 2026-04-25T11:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 25 Apr - Sat, 25 Apr 2026
- **Page date text:** event_date: Sat, 25 Apr 2026, 7.30pm, start_date: Sat, 25 Apr 2026, end_date: Sat, 25 Apr 2026, event_date_notes: Door open at 6.30pm
- **Issue:** Time mismatch: stored=19:30 SGT, API notes times=['18:30']

#### Daniel Sloss - BITTER
- **ID:** c6db315e-585d-4d66-b5d5-c8aa450a6073
- **URL:** https://www.sistic.com.sg/events/daniel0426
- **Stored start:** 2026-04-30T11:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Thu, 30 Apr - Thu, 30 Apr 2026
- **Page date text:** event_date: Thur, 30 April 2026, 7pm
, start_date: Thu, 30 Apr 2026, end_date: Thu, 30 Apr 2026, event_date_notes: Doors open at 6pm
- **Issue:** Time mismatch: stored=19:00 SGT, API notes times=['18:00']

#### LAMC Presents Daft Funk Live in Singapore
- **ID:** 99b5add9-92b4-4818-b7da-db36cf5adcb3
- **URL:** https://www.sistic.com.sg/events/daft0526
- **Stored start:** 2026-05-02T12:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 02 May - Sat, 02 May 2026
- **Page date text:** event_date: Sat, 2 May 2026, 8pm, start_date: Sat, 02 May 2026, end_date: Sat, 02 May 2026, event_date_notes: Door open at 7pm
- **Issue:** Time mismatch: stored=20:00 SGT, API notes times=['19:00']

#### 我狮城，我街道，我美食 Stories & Flavours of the City: Streets & Places of SG 2
- **ID:** d3b87f9b-2b23-464d-a95c-39d1d7d0d032
- **URL:** https://www.sistic.com.sg/events/lite_flavoursofthecity26
- **Stored start:** 2026-05-17T05:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sun, 17 May - Sun, 24 May 2026
- **Page date text:** event_date: Sun, 17 May - Sun, 24 May 2026, start_date: Sun, 17 May 2026, end_date: Sun, 24 May 2026, event_date_notes: Sun, 17 May 2026 1PM - 3PM  Sun, 24 May 2025 1PM - 3PM
- **Issue:** Missing end_time: API shows range 2026-05-17 to 2026-05-24

#### Thee Sacred Souls Live in Singapore
- **ID:** 3b5c7213-ded9-463c-b394-08250a9ae453
- **URL:** https://www.sistic.com.sg/events/thee0526
- **Stored start:** 2026-05-26T12:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Tue, 26 May - Tue, 26 May 2026
- **Page date text:** event_date: Tue, 26 May 2026, 8pm, start_date: Tue, 26 May 2026, end_date: Tue, 26 May 2026, event_date_notes: Door open at 7pm
- **Issue:** Time mismatch: stored=20:00 SGT, API notes times=['19:00']

#### The Neighbourhood - THE WOURLD TOUR
- **ID:** d2151351-2322-4d03-bb59-dedc0cdfe61f
- **URL:** https://www.sistic.com.sg/events/hood0726
- **Stored start:** 2026-07-14T12:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Tue, 14 Jul - Tue, 14 Jul 2026
- **Page date text:** event_date: Tue, 14 Jul 2026, 8pm
, start_date: Tue, 14 Jul 2026, end_date: Tue, 14 Jul 2026, event_date_notes: Doors open at 7pm
- **Issue:** Time mismatch: stored=20:00 SGT, API notes times=['19:00']

#### Harry Potter and the Philosopher's Stone™ In Concert
- **ID:** 6362f479-96bb-47ae-bd6b-4041dcd29254
- **URL:** https://www.sistic.com.sg/events/harry1026
- **Stored start:** 2026-10-09T11:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** Fri, 09 Oct - Fri, 09 Oct 2026
- **Page date text:** event_date: Fri, 9 Oct 2026 7.30pm, start_date: Fri, 09 Oct 2026, end_date: Fri, 09 Oct 2026, event_date_notes: Door open at 6.30pm
- **Issue:** Time mismatch: stored=19:30 SGT, API notes times=['18:30']

#### NieR:Orchestra Concert 12026 [YoRHa]
- **ID:** f80601ee-1dd7-45b1-b927-93c6adbb72d9
- **URL:** https://www.sistic.com.sg/events/nier1126
- **Stored start:** 2026-11-28T11:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 28 Nov - Sat, 28 Nov 2026
- **Page date text:** event_date: Sat, 28 Nov 2026 7.30pm, start_date: Sat, 28 Nov 2026, end_date: Sat, 28 Nov 2026, event_date_notes: Door open at 5pm
- **Issue:** Time mismatch: stored=19:30 SGT, API notes times=['17:00']

### onepa (3 mismatches)

#### [Yew Tee CC SCEC & Yew Tee AAC] Fitness Square Dance (January 2026 - June 2026)
- **ID:** 99d8c667-79c8-41db-83fd-ba700832a23f
- **URL:** https://www.onepa.gov.sg/events/yew-tee-cc-scec-yew-tee-aac-fitness-square-dance-january-2026-june-2026-64635909
- **Stored start:** 2026-04-08T23:30:00+00:00
- **Stored end:** 2026-06-30T00:30:00+00:00
- **Raw date text:** 01 Jan 2026 - 30 Jun 2026 7:30 AM - 8:30 AM
- **Page date text:** unavailable (site in maintenance)
- **Issue:** start_time mismatch: stored SGT=09 Apr 2026 07:30, raw_date_text implies=01 Jan 2026 07:30

#### [Limbang - CSN] North West FitnessX Club - Limbang CSN (APR - JUN 2026)
- **ID:** 58c8b180-70e9-444c-a5f4-5502a0ee4222
- **URL:** https://www.onepa.gov.sg/events/limbang-csn-north-west-fitnessx-club-limbang-csn-apr-jun-2026-83682681
- **Stored start:** 2026-04-09T11:30:00+00:00
- **Stored end:** 2026-06-25T12:30:00+00:00
- **Raw date text:** 02 Apr 2026 - 25 Jun 2026 7:30 PM - 8:30 PM
- **Page date text:** unavailable (site in maintenance)
- **Issue:** start_time mismatch: stored SGT=09 Apr 2026 19:30, raw_date_text implies=02 Apr 2026 19:30

#### Hougang CV & Zone 4 RN- Chinese Calligraphy Workshops (Mar and Apr 2026)
- **ID:** ece3f632-7bfb-4411-9d9b-944904d40b2f
- **URL:** https://www.onepa.gov.sg/events/hougang-cv-zone-4-rn-chinese-calligraphy-workshops-mar-and-apr-2026-77940630
- **Stored start:** 2026-04-10T02:00:00+00:00
- **Stored end:** 2026-04-24T04:00:00+00:00
- **Raw date text:** 27 Mar 2026 - 24 Apr 2026 10:00 AM - 12:00 PM
- **Page date text:** unavailable (site in maintenance)
- **Issue:** start_time mismatch: stored SGT=10 Apr 2026 10:00, raw_date_text implies=27 Mar 2026 10:00

### nparks (13 mismatches)

#### What
- **ID:** d99812d6-174f-4917-954e-c7875dd47680
- **URL:** https://www.nparks.gov.sg/visit/events/event-detail/SBWRMAN/1685_What-s-in-my-mangrove
- **Stored start:** 2026-04-25T01:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 25 Apr 2026 09:30AM - 11:00AM
- **Page date text:** Sat, 25 Apr 2026 09:30AM - 11:00AM
- **Issue:** Title stored as 'What' — truncated/incorrect title; should be 'What's in my mangrove?'

#### National Orchid Garden Tour
- **ID:** f75a8867-b0de-43e2-bdfc-7e4c36c44d5e
- **URL:** https://www.nparks.gov.sg/visit/events/event-detail/NOG26_/1563_National-Orchid-Garden-Tour
- **Stored start:** 2026-05-16T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 16 May 2026 09:00AM - 09:00AM
- **Page date text:** Sat, 16 May 2026 — multiple sessions: 9am, 10am, 11am (raw_date_text shows 09:00AM-09:00AM)
- **Issue:** raw_date_text has 09:00AM - 09:00AM (zero-duration). Page shows sessions at 9am, 10am, 11am.

#### Race Against Time Tour
- **ID:** 7d8189fa-45e7-4968-9e18-e4c2af04ac09
- **URL:** https://www.nparks.gov.sg/visit/events/event-detail/RAT26/1575_Race-Against-Time-Tour
- **Stored start:** 2026-05-22T16:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 23 May 2026 12:00AM - 10:45AM
- **Page date text:** Sat, 23 May 2026 12:00AM - 10:45AM (as shown on page — likely midnight start is a source data error)
- **Issue:** stored start_sgt is 2026-05-23 00:00 SGT (midnight) which matches raw_date_text '12:00AM'. However, a 45-minute nature tour starting at midnight is clearly wrong. The page also shows 12:00AM start. This is likely a scraping/source data error — the tour is probably 10:00AM based on the sibling event (RAT26/1574 on Apr 25 shows 10:00AM-10:45AM).

#### What
- **ID:** c57f4d83-f957-474c-9258-959edefd5538
- **URL:** https://www.nparks.gov.sg/visit/events/event-detail/SBWRWA1/1738_What-s-in-my-water
- **Stored start:** 2026-05-16T01:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 16 May 2026 09:30AM - 11:00AM
- **Page date text:** Sat, 16 May 2026 09:30AM - 11:00AM
- **Issue:** Title stored as 'What' — truncated/incorrect title; should be 'What's in my water?'

#### Gallop Extension Tour
- **ID:** cabdc6e9-5477-4bed-a2ff-b944036c8f9e
- **URL:** https://www.nparks.gov.sg/visit/events/event-detail/GT26_1/1503_Gallop-Extension-Tour
- **Stored start:** 2026-05-02T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 02 May 2026 09:00AM - 09:00AM
- **Page date text:** Sat, 02 May 2026 09:00AM - 09:00AM (same start/end on page)
- **Issue:** raw_date_text and page both show 09:00AM - 09:00AM (identical start and end — zero duration). Stored start 09:00 SGT matches but end time reflects a source data issue.

#### What
- **ID:** 86370475-892d-4583-a6c7-e7996ee7211f
- **URL:** https://www.nparks.gov.sg/visit/events/event-detail/SBWRSKY0/1747_What-s-in-my-sky
- **Stored start:** 2026-05-09T00:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 09 May 2026 08:30AM - 10:00AM
- **Page date text:** Sat, 09 May 2026 08:30AM - 10:00AM
- **Issue:** Title stored as 'What' — truncated/incorrect title; should be 'What's in my sky?'

#### Nature Sketching in the Gardens
- **ID:** 9aeadd81-ad75-4767-b474-f5f7a8e2f65e
- **URL:** https://www.nparks.gov.sg/visit/events/event-detail/Sketch26/1585_Nature-Sketching-in-the-Gardens
- **Stored start:** 2026-05-02T00:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 02 May 2026 08:30AM - 08:30AM
- **Page date text:** Sat, 02 May 2026 08:30AM - 08:30AM (same start/end shown on page — likely multi-session)
- **Issue:** raw_date_text and page both show 08:30AM - 08:30AM (identical start and end). Stored start 08:30 SGT matches but end time is zero-duration. Likely a source data issue where the tour time is missing.

#### What
- **ID:** 4d79b12c-b6ca-4d5c-b0e9-c8da16996166
- **URL:** https://www.nparks.gov.sg/visit/events/event-detail/SBWRSKY5/1693_What-s-in-my-sky
- **Stored start:** 2026-04-11T00:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 11 Apr 2026 08:30AM - 10:00AM
- **Page date text:** Sat, 11 Apr 2026 08:30AM - 10:00AM
- **Issue:** Title stored as 'What' — truncated/incorrect title; should be 'What's in my sky?'

#### What
- **ID:** f216715d-ed84-4c4b-96b2-441c27a4b191
- **URL:** https://www.nparks.gov.sg/visit/events/event-detail/SBWRWAT3/1686_What-s-in-my-water
- **Stored start:** 2026-04-18T01:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 18 Apr 2026 09:30AM - 11:00AM
- **Page date text:** Sat, 18 Apr 2026 09:30AM - 11:00AM
- **Issue:** Title stored as 'What' — truncated/incorrect title; should be 'What's in my water?'

#### National Orchid Garden Tour
- **ID:** 86840bce-69d8-44dd-8f22-e85fca2be284
- **URL:** https://www.nparks.gov.sg/visit/events/event-detail/NOG26_/1562_National-Orchid-Garden-Tour
- **Stored start:** 2026-04-18T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 18 Apr 2026 09:00AM - 09:00AM
- **Page date text:** Sat, 18 Apr 2026 — multiple sessions: 9am, 10am, 11am (raw_date_text shows 09:00AM-09:00AM which is incorrect)
- **Issue:** raw_date_text has 09:00AM - 09:00AM (zero-duration / same start and end time). Page shows sessions at 9am, 10am, 11am. Stored start 09:00 matches first session but end time is missing and raw is misleading.

#### SSO Mother&#39;s Day Concert
- **ID:** 9b92eec8-5072-471f-8659-b072b2211493
- **URL:** https://www.nparks.gov.sg/visit/events/event-detail/EECSSO/1762_SSO-Mother-s-Day-Concert
- **Stored start:** 2026-05-10T10:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sun, 10 May 2026 06:00PM - 07:00PM
- **Page date text:** Sun, 10 May 2026 06:00PM - 07:00PM
- **Issue:** Duplicate event: same URL as '8540cf71' (SSO Mother's Day Concert 2026). Title differs slightly ('SSO Mother's Day Concert' vs 'SSO Mother's Day Concert 2026'). Both map to same nparks page.

#### What
- **ID:** 7f1a074f-7bef-40b6-98ed-5a6ae27a3dc3
- **URL:** https://www.nparks.gov.sg/visit/events/event-detail/SBWRMAN1/1736_What-s-in-my-mangrove
- **Stored start:** 2026-05-02T01:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 02 May 2026 09:30AM - 11:00AM
- **Page date text:** Sat, 02 May 2026 09:30AM - 11:00AM
- **Issue:** Title stored as 'What' — truncated/incorrect title; should be 'What's in my mangrove?'

#### Rain Forest Tour
- **ID:** 1c9e7cbf-4a08-405e-8740-b59667a84bbd
- **URL:** https://www.nparks.gov.sg/visit/events/event-detail/Rain26/1527_Rain-Forest-Tour
- **Stored start:** 2026-05-02T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** Sat, 02 May 2026 09:00AM - 04:00PM
- **Page date text:** Sat, 02 May 2026 — multiple sessions: 9am, 10am & 4pm (raw_date_text shows 09:00AM-04:00PM)
- **Issue:** raw_date_text says 09:00AM - 04:00PM but this spans the first to last session. Page shows sessions at 9am, 10am, 4pm. Stored start 09:00 SGT matches first session. The end time in raw_date_text (4PM) is actually the start of the last session, not the end of the event.

### meetup (1 mismatches)

#### 🎉 After Work Social – Meet New Friends and Dine and Chill
- **ID:** 38feccf9-2686-4fd6-8a12-ffb39a74e1a1
- **URL:** https://www.meetup.com/socialsingapore/events/313864312/
- **Stored start:** (null)
- **Stored end:** (null)
- **Raw date text:** (null)
- **Page date text:** (not found)
- **Issue:** undefined

### nlb (6 mismatches)

#### Stories Within Us: Where I come from
- **ID:** d95e1ace-ab5d-4d1f-a4cd-1d1db103941b
- **URL:** https://nlb.libcal.com/event/5871834
- **Stored start:** 2026-04-08T03:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08T11:00:00
- **Page date text:** April 8, 2026 11:00 AM - 1:00 PM
- **Issue:** end_time_missing_in_db: page_sgt=1:00 PM

#### Adult Braces and Wisdom Tooth Decisions: Is It Too Late?
- **ID:** de78bc8f-1462-4ea9-9922-79875efa4b3c
- **URL:** https://nlb.libcal.com/event/5887052
- **Stored start:** 2026-04-08T04:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08T12:00:00
- **Page date text:** April 8, 2026 12:00 PM - 1:00 PM
- **Issue:** end_time_missing_in_db: page_sgt=1:00 PM

#### Happy-Go-Healthy
- **ID:** e9ae81a3-85cc-49f5-afd9-92e10cda1adf
- **URL:** https://nlb.libcal.com/event/5889850
- **Stored start:** 2026-04-08T07:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08T15:00:00
- **Page date text:** April 8, 2026 3:00 PM - 4:00 PM
- **Issue:** end_time_missing_in_db: page_sgt=4:00 PM

#### Storytime at Ang Mo Kio Library
- **ID:** 223dc2c5-c44b-4662-a914-301e94d35fed
- **URL:** https://nlb.libcal.com/event/5867686
- **Stored start:** 2026-04-08T07:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08T15:00:00
- **Page date text:** April 8, 2026 3:00 PM - 3:30 PM
- **Issue:** end_time_missing_in_db: page_sgt=3:30 PM

#### Tamil Storytelling: கொக்கரக்கோ (Kokkarakko)
- **ID:** ab94cee7-9549-470d-a4bf-080deed906dd
- **URL:** https://nlb.libcal.com/event/5867768
- **Stored start:** 2026-04-08T11:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08T19:00:00
- **Page date text:** April 8, 2026 7:00 PM - 7:30 PM
- **Issue:** end_time_missing_in_db: page_sgt=7:30 PM

#### #MAYTHE4THSG Star Wars Day
- **ID:** b1cd16dc-4cc0-45a1-8c74-93c346549d86
- **URL:** https://nlb.libcal.com/event/5902993
- **Stored start:** 2026-05-02T03:00:00+00:00
- **Stored end:** 2026-05-03T11:00:00+00:00
- **Raw date text:** 2026-05-02T11:00:00
- **Page date text:** May 2, 2026 11:00 AM - 7:00 PM
- **Issue:** end_time_mismatch: stored=2026-05-03T11:00:00+00:00 page_sgt=7:00 PM (diff=1440min)

### eventbrite (26 mismatches)

#### Wednesday Morning Outdoor Yoga (Beginners)@Botanic Gardens
- **ID:** 13f61d6c-cb6c-4416-bda0-1651e5f6f7d2
- **URL:** https://www.eventbrite.sg/e/1983709367117
- **Stored start:** 2026-04-07T23:45:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 07:45
- **Page date text:** 2026-04-08T07:45+08, end 09:00+08 (SGT)
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 09:00 SGT

#### Business Networking Over Hotel Breakfast with BNi Amazing
- **ID:** 64f890c1-936a-48cf-b9d9-9d6f36719b22
- **URL:** https://www.eventbrite.sg/e/1868820615769
- **Stored start:** 2026-04-08T00:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 08:00
- **Page date text:** 2026-04-08T08:00+08, end 10:30+08 (SGT)
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 10:30 SGT

#### Private Singapore Small Group Walking Tour (5 pax)
- **ID:** 97fdc9e4-019f-46ed-a81e-a12799158488
- **URL:** https://www.eventbrite.sg/e/1985966339783
- **Stored start:** 2026-04-08T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 09:00
- **Page date text:** 2026-04-08T09:00+08, end 11:00+08 (SGT)
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 11:00 SGT

#### Singapore Private Kayaking Tour(Kids & Pets Friendly)
- **ID:** d8447c0e-e75e-4411-83bb-826d19989d2f
- **URL:** https://www.eventbrite.sg/e/1985694348249
- **Stored start:** 2026-04-08T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 09:00
- **Page date text:** 2026-04-08T09:00+08, end 12:00+08 (SGT)
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 12:00 SGT

#### Private Singapore Group Walking Tour (10 pax)
- **ID:** f3d21d0c-83d2-4224-be29-62523efbdcb5
- **URL:** https://www.eventbrite.sg/e/1985566775676
- **Stored start:** 2026-04-08T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 09:00
- **Page date text:** 2026-04-08T09:00+08, end 11:30+08 (SGT)
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 11:30 SGT

#### Function Room Rental Singapore (KOKOMO Beach Club & Sentosa)
- **ID:** 9e835028-a9a2-48ec-926a-089398f56c91
- **URL:** https://www.eventbrite.sg/e/1985696886842
- **Stored start:** 2026-04-08T01:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 09:00
- **Page date text:** 2026-04-08T09:00+08, end 18:00+08 (SGT)
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 18:00 SGT

#### Botanical Postcard Design & Painting with Watercolour Illustration
- **ID:** de18b55a-75a6-408e-beaf-0f0c48bd7e68
- **URL:** https://www.eventbrite.sg/e/1984606155435
- **Stored start:** 2026-04-08T02:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 10:30
- **Page date text:** 2026-04-08T10:30+08, end 12:30+08 (SGT)
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 12:30 SGT

#### Urban Sketching - Singapore Shophouse with Watercolour Painting
- **ID:** d23ffb19-af12-40dd-bba0-70a0f5c2f156
- **URL:** https://www.eventbrite.sg/e/1984605307900
- **Stored start:** 2026-04-08T02:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 10:30
- **Page date text:** 2026-04-08T10:30+08, end 12:30+08 (SGT)
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 12:30 SGT

#### Urban Sketching - Singapore Shophouse w. Watercolour Painting 城市速写
- **ID:** 3333aa01-f94d-41ca-b554-759ac1ad78fb
- **URL:** https://www.eventbrite.sg/e/1984529162146
- **Stored start:** 2026-04-08T02:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 10:30
- **Page date text:** 2026-04-08T10:30+08, end 11:30+08 (SGT)
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 11:30 SGT

#### Urban Sketching - Singapore Shophouse w. Watercolour Painting 城市速写(Wed.周三)
- **ID:** 86ca724b-89ba-4143-bd39-5bd53001d0d4
- **URL:** https://www.eventbrite.sg/e/1984126565970
- **Stored start:** 2026-04-08T02:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 10:30
- **Page date text:** 2026-04-08T10:30+08, end 11:30+08 (SGT)
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 11:30 SGT

#### Botanical Postcard Design & Painting w. Watercolour Illustration
- **ID:** fcce223b-1f33-4ac3-8919-0fd44657779d
- **URL:** https://www.eventbrite.sg/e/1984528412905
- **Stored start:** 2026-04-08T02:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 10:30
- **Page date text:** 2026-04-08T10:30+08, end 11:30+08 (SGT)
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 11:30 SGT

#### Botanical Postcard Design & Painting w. Watercolour Illustration (Wed)
- **ID:** c5c35cf5-ecf9-4b63-9779-29762a437ff1
- **URL:** https://www.eventbrite.sg/e/1984124442619
- **Stored start:** 2026-04-08T02:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 10:30
- **Page date text:** 2026-04-08T10:30+08, end 11:30+08 (SGT)
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 11:30 SGT

#### TAxCPA Lunchtime Webinar: Singapore  Anti-Money Laundering (AML) Essentials
- **ID:** 6844e980-a3cb-4243-b604-f0bbb68166db
- **URL:** https://www.eventbrite.sg/e/1983836441199
- **Stored start:** 2026-04-08T04:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 12:00
- **Page date text:** 2026-04-08T12:00+08, end 13:00+08 (SGT)
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 13:00 SGT

#### Fine Art Classes in Singapore
- **ID:** da9346a6-e9d3-4852-9f39-36d5848567e1
- **URL:** https://www.eventbrite.sg/e/1985254570863
- **Stored start:** 2026-04-08T05:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 13:00
- **Page date text:** 2026-04-08T13:00+08, end 15:00+08 (SGT)
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 15:00 SGT

#### How Founders Use AI : Singapore Edition
- **ID:** 721703ec-2e88-4697-a08c-4844572c6bd8
- **URL:** https://www.eventbrite.sg/e/1986710001094
- **Stored start:** 2026-04-08T10:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 18:30
- **Page date text:** 2026-04-08T18:30+08, end 20:30+08 (SGT) — How Founders Use AI
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 20:30 SGT

#### Singapore Quest: Uncover the City’s Secrets!
- **ID:** 4f78dfdb-5e7d-42ff-b749-20b31139cb88
- **URL:** https://www.eventbrite.sg/e/1970675472387
- **Stored start:** 2026-04-08T11:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 19:00
- **Page date text:** 2026-04-08T19:00+08, end 22:00+08 (SGT) — Singapore Quest
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 22:00 SGT

#### Singapore Pub Crawl
- **ID:** 665a73f2-77c3-41c5-b286-73c2079d461a
- **URL:** https://www.eventbrite.sg/e/1452505475979
- **Stored start:** 2026-04-08T11:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 19:00
- **Page date text:** 2026-04-08T19:00+08, end 23:30+08 (SGT) — Singapore Pub Crawl
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 23:30 SGT

#### 禅坐共修 (08/04)
- **ID:** 605c6ca7-1f90-4321-8426-91665f20688c
- **URL:** https://www.eventbrite.sg/e/1985816850657
- **Stored start:** 2026-04-08T11:30:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-08 19:30
- **Page date text:** 2026-04-08T19:30+08, end 21:30+08 (SGT)
- **Issue:** missing end_time in DB: page shows end at 2026-04-08 21:30 SGT

#### Free Lunchtime Meditation: Simply Meditate (Apr 2026)
- **ID:** fe2dc5ea-b983-4f39-a9fa-810e54b648cb
- **URL:** https://www.eventbrite.sg/e/1983158351013
- **Stored start:** 2026-04-10T04:30:00+00:00
- **Stored end:** 2026-04-24T05:00:00+00:00
- **Raw date text:** 2026-04-07 12:30
- **Page date text:** Series: every Tue/Fri 12:30-13:00 SGT; first session 2026-04-07T12:30+08, end 2026-04-24T13:00+08
- **Issue:** start_time mismatch: stored=2026-04-10 12:30 SGT, page=2026-04-07 12:30 SGT (diff=4320 min)

#### Let's Meditate Singapore:  Free On-line Guided -Energy Awakening Meditation
- **ID:** 6079fe4a-7d78-48b8-af24-6d2baa721857
- **URL:** https://www.eventbrite.sg/e/1977161566469
- **Stored start:** 2026-04-12T02:45:00+00:00
- **Stored end:** 2026-04-12T03:45:00+00:00
- **Raw date text:** 2026-04-12 10:45
- **Page date text:** Page uses AEST (UTC+10): 2026-04-12T10:45+10 = 08:45 SGT, end 11:45+10 = 09:45 SGT
- **Issue:** start_time mismatch: stored=2026-04-12 10:45 SGT, page=2026-04-12 08:45 SGT (diff=120 min); end_time mismatch: stored=2026-04-12 11:45 SGT, page=2026-04-12 09:45 SGT (diff=120 min)

#### Business Networking Over Hotel Breakfast with BNi Amazing
- **ID:** 99f48d20-fd77-41eb-9013-c54a86de1dcc
- **URL:** https://www.eventbrite.sg/e/1868820625799
- **Stored start:** 2026-04-15T00:00:00+00:00
- **Stored end:** (null)
- **Raw date text:** 2026-04-15 08:00
- **Page date text:** 2026-04-15T08:00+08, end 10:30+08 (SGT) — BNI Amazing
- **Issue:** missing end_time in DB: page shows end at 2026-04-15 10:30 SGT

#### Body in Balance: Wellness & Style with the Stars
- **ID:** 344a5594-dd62-46de-b4b3-17634bee3de6
- **URL:** https://www.eventbrite.sg/e/1985881533124
- **Stored start:** 2026-04-18T01:00:00+00:00
- **Stored end:** 2026-04-18T05:00:00+00:00
- **Raw date text:** 2026-04-18 09:00
- **Page date text:** Page uses Asia/Jakarta (UTC+7): 2026-04-18T09:00+07 = 10:00 SGT, end 13:00+07 = 14:00 SGT
- **Issue:** start_time mismatch: stored=2026-04-18 09:00 SGT, page=2026-04-18 10:00 SGT (diff=60 min); end_time mismatch: stored=2026-04-18 13:00 SGT, page=2026-04-18 14:00 SGT (diff=60 min)

#### [Asialink Business Academy] Doing Business Briefing: Singapore
- **ID:** 29ee1add-f51f-4619-8e1c-74a39bb94a93
- **URL:** https://www.eventbrite.sg/e/1981982232210
- **Stored start:** 2026-05-06T05:00:00+00:00
- **Stored end:** 2026-05-06T07:00:00+00:00
- **Raw date text:** 2026-05-06 13:00
- **Page date text:** Page uses AEST (UTC+10): 2026-05-06T13:00+10 = 11:00 SGT, end 15:00+10 = 13:00 SGT
- **Issue:** start_time mismatch: stored=2026-05-06 13:00 SGT, page=2026-05-06 11:00 SGT (diff=120 min); end_time mismatch: stored=2026-05-06 15:00 SGT, page=2026-05-06 13:00 SGT (diff=120 min)

#### Free Lunchtime Meditation: Simply Meditate (May 2026)
- **ID:** c4022cfc-849f-4fef-a7a8-0e8ec189fd55
- **URL:** https://www.eventbrite.sg/e/1985230713505
- **Stored start:** 2026-05-08T04:30:00+00:00
- **Stored end:** 2026-05-22T05:00:00+00:00
- **Raw date text:** 2026-05-05 12:30
- **Page date text:** Series: every Tue/Fri 12:30-13:00 SGT; first session 2026-05-05T12:30+08, end 2026-05-22T13:00+08
- **Issue:** start_time mismatch: stored=2026-05-08 12:30 SGT, page=2026-05-05 12:30 SGT (diff=4320 min)

#### Export Café Series: Singapore
- **ID:** 28684cc7-121c-4a8b-ac46-544f3c22ffa5
- **URL:** https://www.eventbrite.sg/e/1986893716592
- **Stored start:** 2026-06-03T01:00:00+00:00
- **Stored end:** 2026-06-03T02:30:00+00:00
- **Raw date text:** 2026-06-03 09:00
- **Page date text:** Online event: Wed Jun 3, 9:00 am to 10:30 am ADT (UTC-3) = 12:00-13:30 UTC = 20:00-21:30 SGT
- **Issue:** start_time mismatch: stored=2026-06-03 09:00 SGT, page=2026-06-03 20:00 SGT (diff=660 min); end_time mismatch: stored=2026-06-03 10:30 SGT, page=2026-06-03 21:30 SGT (diff=660 min)

#### Tech Week Singapore 2026
- **ID:** dd34ead1-7b46-4c61-a294-f1cbb6ac8883
- **URL:** https://www.eventbrite.sg/e/1984607016009
- **Stored start:** 2026-09-29T01:00:00+00:00
- **Stored end:** 2026-09-29T09:00:00+00:00
- **Raw date text:** 2026-09-29 09:00
- **Page date text:** 2-day event: 2026-09-29T09:00+08 to 2026-09-30T17:00+08 (SGT)
- **Issue:** end_time mismatch: stored=2026-09-29 17:00 SGT, page=2026-09-30 17:00 SGT (diff=1440 min)

---

## Fetch Errors Detail

### visitsg (11 errors)

- **NUS Arts Festival 2026: Crossroads**
  - URL: https://nus.edu/nusartsfestival
  - Error: Page redirected to https://osa.nus.edu.sg/nusartsfestival/ but rendered as mostly CSS/JS with no readable event dates. Could not extract festival period.

- **Eric Chou Tours Singapore**
  - URL: https://ticketmaster.sg/activity/detail/26sg_ericchou
  - Error: HTTP 401 Unauthorized - ticketmaster.sg blocked the request

- **YOYO's Exhibition Journey in Singapore**
  - URL: https://www.instagram.com/minisosingapore/
  - Error: Instagram page rendered as CSS/JS configuration only - no event content accessible. URL points to a general Instagram profile, not a specific event page.

- **Kraftwerk Multimedia Tour 2026**
  - URL: https://ticketmaster.sg/activity/detail/26sg_kraftwerk
  - Error: HTTP 401 Unauthorized - ticketmaster.sg blocked the request

- **Hari Raya Haji**
  - URL: https://www.visitsingapore.com/whats-happening/all-happenings/festivals/hari-raya-haji/
  - Error: visitsingapore.com page rendered as JavaScript-only with no readable date content

- **Vesak Day**
  - URL: https://www.visitsingapore.com/whats-happening/all-happenings/festivals/vesak-day/
  - Error: visitsingapore.com page rendered as JavaScript-only with no readable date content

- **Dragon Boat Festival**
  - URL: https://www.visitsingapore.com/whats-happening/all-happenings/festivals/dragon-boat-festival/
  - Error: visitsingapore.com page rendered as JavaScript-only with no readable date content

- **Princes of the Night – Live in Singapore**
  - URL: https://www.sistic.com.sg/events/princes0626
  - Error: SISTIC page rendered as CSS/JS only with no readable event date content

- **National Day Singapore**
  - URL: https://www.visitsingapore.com/whats-happening/all-happenings/festivals/singapore-national-day/
  - Error: visitsingapore.com page rendered as JavaScript-only with no readable date content

- **Orchard Road Fashion Week**
  - URL: http://www.orfw.asia
  - Error: Wix-built site rendered as technical infrastructure only - no readable event dates

- **Hungry Ghost Festival**
  - URL: https://www.visitsingapore.com/whats-happening/all-happenings/festivals/hungry-ghost-festival/
  - Error: visitsingapore.com page rendered as JavaScript-only with no readable date content

### gbtb (1 errors)

- **Get Crafty! - Sakura Easter Egg by Happy Hands Can**
  - URL: https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/get-crafty-sakura-easter-egg-by-happy-hands-can.html
  - Error: Page returned no event-specific date/time information. Only maintenance notices were visible. The event page content may have been removed or is not rendering its date details.

### sistic (3 errors)

- **Roll with History: A Popiah Journey Through Joo Chiat**
  - URL: https://www.sistic.com.sg/events/lite_joochiatpopiah25
  - Error: The read operation timed out

- **Esplanade Presents | Coffee Morning & Afternoon Tea Songs of the Goddess《女神的歌》 by Jessie Yeong 杨千荭**
  - URL: https://www.sistic.com.sg/events/cmat0426
  - Error: Empty response from detail API

- **Peak Moment – Xiuying Li, Jigang Du & Leiming He A Gala Concert by Three Renowned Vocal Masters**
  - URL: https://www.sistic.com.sg/events/peak0407
  - Error: Empty response from detail API

### onepa (51 errors)

- **Dover Fitness Gym 2026**
  - URL: https://www.onepa.gov.sg/events/dover-fitness-gym-2026-61613915
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **[Yew Tee Zone 10 RC] Yew Tee Zone 10 RC Brick Art IG [Jan 2026 - Dec 2026]**
  - URL: https://www.onepa.gov.sg/events/yew-tee-zone-10-rc-yew-tee-zone-10-rc-brick-art-ig-jan-2026-dec-2026-86172287
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **VETRI Tech House of Sparks & Artificial Intelligence (THOSAI) - Interest Group **
  - URL: https://www.onepa.gov.sg/events/vetri-tech-house-of-sparks-artificial-intelligence-thosai-interest-group-11593501
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Hillview CC Ukulele Kids Club (2026)**
  - URL: https://www.onepa.gov.sg/events/hillview-cc-ukulele-kids-club-2026-21490386
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Bishan Wellness Hub x KCPSS x SGAssist - Intergenerational Event **
  - URL: https://www.onepa.gov.sg/events/bishan-wellness-hub-x-kcpss-x-sgassist-intergenerational-event-21357879
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Jurong Spring-Gek Poh CACC Harmonica Workshop for Beginners**
  - URL: https://www.onepa.gov.sg/events/jurong-spring-gek-poh-cacc-harmonica-workshop-for-beginners-15978012
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **[Yew Tee CC SCEC & Yew Tee AAC] Fitness Square Dance (January 2026 - June 2026)**
  - URL: https://www.onepa.gov.sg/events/yew-tee-cc-scec-yew-tee-aac-fitness-square-dance-january-2026-june-2026-64635909
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **[Limbang - CSN] North West FitnessX Club - Limbang CSN (APR - JUN 2026)**
  - URL: https://www.onepa.gov.sg/events/limbang-csn-north-west-fitnessx-club-limbang-csn-apr-jun-2026-83682681
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Hougang CV & Zone 4 RN- Chinese Calligraphy Workshops (Mar and Apr 2026)**
  - URL: https://www.onepa.gov.sg/events/hougang-cv-zone-4-rn-chinese-calligraphy-workshops-mar-and-apr-2026-77940630
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Tampines EmeraldOpal RN: Fitness Bootcamp (10 April to 8 May 2026)**
  - URL: https://www.onepa.gov.sg/events/tampines-emeraldopal-rn-fitness-bootcamp-10-april-to-8-may-2026-47495889
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **[RCD] Community Care Talk - CPF & Scam Prevention**
  - URL: https://www.onepa.gov.sg/events/rcd-community-care-talk-cpf-scam-prevention-71154805
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **SWRN RESIN ART WORKSHOP 11 APR 26**
  - URL: https://www.onepa.gov.sg/events/swrn-resin-art-workshop-11-apr-26-69669965
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Sengkang North Eco Fest 2026 - Eco Friendly Workshop**
  - URL: https://www.onepa.gov.sg/events/sengkang-north-eco-fest-2026-eco-friendly-workshop-95019791
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Digital SOS Workshop**
  - URL: https://www.onepa.gov.sg/events/digital-sos-workshop-33316470
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **NSE YN - Totem & Canvas Workshop - 11 April 2026, Saturday**
  - URL: https://www.onepa.gov.sg/events/nse-yn-totem-canvas-workshop-11-april-2026-saturday-67103706
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **HGRC Art n Craft for Senior and Children - 11 April'26**
  - URL: https://www.onepa.gov.sg/events/hgrc-art-n-craft-for-senior-and-children-11-april-26-79655543
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Creative Mobile Phone Photography Workshop (Using Handphone to take good pictures)**
  - URL: https://www.onepa.gov.sg/events/creative-mobile-phone-photography-workshop-using-handphone-to-take-good-pictures-87020515
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **BGRN Health & Fitness Stretch Band 11 April 2026**
  - URL: https://www.onepa.gov.sg/events/bgrn-health-fitness-stretch-band-11-april-2026-20035973
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **BGRN - Cardio Dance Health & Fitness 11 April 2026  copy 1**
  - URL: https://www.onepa.gov.sg/events/bgrn-cardio-dance-health-fitness-11-april-2026-copy-1-50424127
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **CASHEW LINE DANCE PARTY JAM - 11 April 2026**
  - URL: https://www.onepa.gov.sg/events/cashew-line-dance-party-jam-11-april-2026-61439598
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Tiong Bahru MAEC Hari Raya Party**
  - URL: https://www.onepa.gov.sg/events/tiong-bahru-maec-hari-raya-party-68309973
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Kebun Baru Youth Network La Kopi Workshop**
  - URL: https://www.onepa.gov.sg/events/kebun-baru-youth-network-la-kopi-workshop-10064649
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Bishan Wellness Hub - Dance Fitness Workout with Crystal (Mar - May 26) **
  - URL: https://www.onepa.gov.sg/events/bishan-wellness-hub-dance-fitness-workout-with-crystal-mar-may-26-12099647
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Friday Fitness - KpopX (Apr/May 2026)**
  - URL: https://www.onepa.gov.sg/events/friday-fitness-kpopx-apr-may-2026-35620807
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Cairnhill Health and Fitness Day 2026**
  - URL: https://www.onepa.gov.sg/events/cairnhill-health-and-fitness-day-2026-58689181
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Sports FUNdamental for Kids (Tennis, Floorball & Football)**
  - URL: https://www.onepa.gov.sg/events/sports-fundamental-for-kids-tennis-floorball-football-62919299
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Bukit Batok Nature Kakis - Therapeutic Horticulture Workshop (18/4/2026)**
  - URL: https://www.onepa.gov.sg/events/bukit-batok-nature-kakis-therapeutic-horticulture-workshop-18-4-2026-47976549
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **[OESLRN] A Smarter Retirement, Starting Now – A Practice Guide to Retirement Confidence – At Any Age**
  - URL: https://www.onepa.gov.sg/events/oeslrn-a-smarter-retirement-starting-now-a-practice-guide-to-retirement-confidence-at-any-age-79676314
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Canberra Day: Walk with Heart,  Drive with Purpose on 18 April 2026**
  - URL: https://www.onepa.gov.sg/events/canberra-day-walk-with-heart-drive-with-purpose-on-18-april-2026-19557778
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Tamil Language Festival 2026 - Event**
  - URL: https://www.onepa.gov.sg/events/tamil-language-festival-2026-event-90731856
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Fernvale CC WEC - Japanese Pastel Nagomi Art Workshop**
  - URL: https://www.onepa.gov.sg/events/fernvale-cc-wec-japanese-pastel-nagomi-art-workshop-35774484
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **BB Z5 RN Block Party April 2026**
  - URL: https://www.onepa.gov.sg/events/bb-z5-rn-block-party-april-2026-78534785
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **PWJLG - Project Blue Wave Ambassador Training for kids (25 Aprl 2026)**
  - URL: https://www.onepa.gov.sg/events/pwjlg-project-blue-wave-ambassador-training-for-kids-25-aprl-2026-14421024
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Woodgrove Zone 6 RN Fitness & Wellness Day 2026**
  - URL: https://www.onepa.gov.sg/events/woodgrove-zone-6-rn-fitness-wellness-day-2026-23066309
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **[WEC] Crochet Workshop (25 Apr2026)**
  - URL: https://www.onepa.gov.sg/events/wec-crochet-workshop-25-apr2026-77713377
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Understanding Grief & Anticipatory Grief - Workshop by Allkin CREST (Apr 2026)**
  - URL: https://www.onepa.gov.sg/events/understanding-grief-anticipatory-grief-workshop-by-allkin-crest-apr-2026-40673906
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **[Punggol Pinnacle RN] Punggol Point Woods Acai Estate Party **
  - URL: https://www.onepa.gov.sg/events/punggol-pinnacle-rn-punggol-point-woods-acai-estate-party-98176478
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Satay Party at Farrer Gardens 2026**
  - URL: https://www.onepa.gov.sg/events/satay-party-at-farrer-gardens-2026-93284571
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Pilates Fitness **
  - URL: https://www.onepa.gov.sg/events/pilates-fitness-62401865
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **[Limbang CACC] Appreciation & Get-Together Party 2026**
  - URL: https://www.onepa.gov.sg/events/limbang-cacc-appreciation-get-together-party-2026-32666844
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Let's Love The Music Concert 白桥欢喜来听歌 on 26 APRIL 2026**
  - URL: https://www.onepa.gov.sg/events/let-s-love-the-music-concert-on-26-april-2026-42071216
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Bishan Wellness Hub x SG Assist - Age-Friendly Ambassador Workshop **
  - URL: https://www.onepa.gov.sg/events/bishan-wellness-hub-x-sg-assist-age-friendly-ambassador-workshop-37991462
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **FLRN Family Outing @ KidsSTOP - 2 May 2026**
  - URL: https://www.onepa.gov.sg/events/flrn-family-outing-kidsstop-2-may-2026-77146028
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **IAEC Bolly Bonanza - a Family Fitness Program - 2.5.2026**
  - URL: https://www.onepa.gov.sg/events/iaec-bolly-bonanza-a-family-fitness-program-2-5-2026-31574464
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **YO - Fire Safety & Crime Prevention - 25 Apr 2026**
  - URL: https://www.onepa.gov.sg/events/yo-fire-safety-crime-prevention-25-apr-2026-73039529
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Project 200=100 Event (10 May 2026) Zone C, Zone H and Glade **
  - URL: https://www.onepa.gov.sg/events/project-200-100-event-10-may-2026-zone-c-zone-h-and-glade-44452160
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Riversound 2026 Read 4 Kids in Mandarin**
  - URL: https://www.onepa.gov.sg/events/riversound-2026-read-4-kids-in-mandarin-88653129
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **Yuhua Chinese Orchestra Concert 2026 - Melodious Yuhua **
  - URL: https://www.onepa.gov.sg/events/yuhua-chinese-orchestra-concert-2026-melodious-yuhua-60116674
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **[BRP CSN] Soccer Clinic for Kids between 8-10yrs old**
  - URL: https://www.onepa.gov.sg/events/brp-csn-soccer-clinic-for-kids-between-8-10yrs-old-81059321
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **CVRN + BVRN Flea Market in conjuction with Wind Down and Chill event**
  - URL: https://www.onepa.gov.sg/events/cvrn-bvrn-flea-market-in-conjuction-with-wind-down-and-chill-event-12039383
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

- **CCK Read & Connect NLB kidsREAD**
  - URL: https://www.onepa.gov.sg/events/cck-read-connect-nlb-kidsread-68099815
  - Error: onePA website under maintenance (returns maintenance page: "Services will be back up on 9 Apr 2026, 09:00am")

### nparks (1 errors)

- **Coco & Friends Programme**
  - URL: https://www.nparks.gov.sg/visit/events/event-detail/CC26_04/1746_Coco-Friends-Programme
  - Error: 404 - page not found / content relocated

### nlb (1 errors)

- **Tamil Storytelling: சுட்டிகளுடன் குட்டிக்கதை / Suttigaludan Kuttikkathai**
  - URL: https://nlb.libcal.com/event/5867921
  - Error: HTTP 400 error

### eventbrite (1 errors)

- **Singapore Cocktail Crossover 2026 - SGCX**
  - URL: https://www.eventbrite.sg/e/1985504880546
  - Error: 404 Not Found
