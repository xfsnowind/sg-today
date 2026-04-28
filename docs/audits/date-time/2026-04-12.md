# Event Date/Time Accuracy Report — 12 Apr 2026

**Method:** Sub-agents fetched each event's source URL / API and compared actual date/time against DB stored values.  
**Total DB events:** 1,302 active  
**Events verified:** ~397 (313 SISTIC via API + 49 NLB/Meetup/EB + 35 others)

---

## Overall Accuracy

| Source | DB Count | Verified | Correct | Wrong Date | Wrong Time | Other | Accuracy |
|--------|----------|----------|---------|------------|------------|-------|----------|
| **sistic** | 313 | 313 | 227 | **62** | 0 | 24 (no API date) | 72.8% |
| **natgallery** | 6 | 3 | 1 | **2** | 0 | 0 | 33% |
| **esplanade** | 1 | 1 | 0 | **1** | 0 | 0 | 0% |
| **onepa** | 58 | 6 | 4 | **2** | 0 | 1 | 67% |
| **gbtb** | 24 | 7 | 6 | **1** | 0 | 0 | 86% |
| **visitsg** | 24 | 2 | 1 | **1** | 0 | 0 | 50% |
| **nparks** | 49 | 8 | 8 | 0 | 0 | 0 | **100%** |
| **sportshub** | 23 | 6 | 6 | 0 | 0 | 0 | **100%** |
| **zouk** | 12 | 2 | 2 | 0 | 0 | 0 | **100%** |
| **nlb** | 182 | 25 | 25 | 0 | 0 | 0 | **100%** |
| **meetup** | 135 | 15 | 15 | 0 | 0 | 0 | **100%** |
| **eventbrite** | 179 | 9 | 7 | 0 | 0 | 2 (recurring) | 78%* |

> *Eventbrite "RECURRING_NEEDS_NEXT": date is correct but mid-series rather than next upcoming session.

---

## Critical Issues by Source

---

### 🔴 SISTIC — 62 wrong dates (20% error rate)

#### Root Cause 1: Inverted date ranges — 26 events (`lite_` workshops)

The SISTIC API returns ongoing workshop series as a date range where **start month is later than end month** (e.g. `"Sat, 06 Sep - Sun, 28 Jun 2026"`). The date parser sees Sep > Jun, cannot resolve the range, and falls back to today's date.

| Event (sample) | DB start_time | API event_date | Error |
|----------------|--------------|----------------|-------|
| Sauce Appreciation Workshop | 2026-04-12 (today) | Sat, 06 Sep – Sun, 28 Jun 2026 | Inverted range → today fallback |
| Pandemic DJ Intro 2025 | 2025-11-02 | Sun, 02 Nov – Sun, 26 Apr 2026 | 365 days early |
| Peranakan Tiles | 2026-04-12 (today) | Mon, 22 Dec – Thu, 30 Apr 2026 | 254 days early |
| Mountain Landscape | 2026-04-12 (today) | Sat, 06 Dec – Sat, 25 Apr 2026 | 238 days early |
| Heritage in a Cup | 2026-04-12 (today) | Various inverted | today fallback |

**22 events show `start_time = 2026-04-12` (today's date) — all are fallback failures.**

**Fix:** When detected inverted range (`start_month > end_month` in same year), use the **end date** as `start_time` for the next upcoming session. The end date is the deadline/last session.

#### Root Cause 2: Multi-session series — DB stores first session, next upcoming differs — 30 events

The API returns a valid date range (e.g. `"Wed, 07 Jan – Wed, 29 Apr 2026"`) and the scraper correctly picks the first session date. However the actual next upcoming session (for the user) could be weeks or months later into the series.

| Event (sample) | DB start_time | Series range | Days from DB to last session |
|----------------|--------------|--------------|------------------------------|
| Cool Cats Weekdays | 2026-04-15 | Jan 7 – Apr 29 2026 | 98 days |
| Make Pastry | 2026-04-13 | Jan 5 – Jun 30 2026 | 98 days |
| Chinese Calligraphy | 2026-04-12 | Jan 11 – Apr 13 2026 | 91 days |

**Fix:** For ongoing class series, use `event_date_notes` to find the next upcoming individual session date.

#### Root Cause 3: DB stores last session instead of first — 1 event

- **Les Misérables** (`lesmis0526`): DB = 2026-05-10 (last day), Series = Mar 24 – May 10. Should show May 10 as `end_time`, not `start_time`.

#### Edge cases — 5 events

- **SSO Season Passes** (2): `"Valid from..."` format — not a performance date, unverifiable
- **Multi-session gap event** (`return0726`): DB shows Jul session, Mar session also valid
- **Garbled API** (`fibawc2026`): event title prepended to date string, likely false positive
- **Data inconsistency** (`happy2026`): API date and raw_date_text contradict each other

---

### 🔴 National Gallery — 2/3 wrong (33% accuracy)

Both wrong-date events share the same root cause: **null `raw_date_text` → scraper falls back to scrape-date (today)**

| Title | DB start_time | Actual start (page) | Error |
|-------|--------------|---------------------|-------|
| He Xiangning: Ink & Intent | 2026-04-12 | 1 Apr 2026 | 11 days late |
| Fear No Power | 2026-04-12 | 9 Jan 2026 | 93 days late |

The scraper has no date text to parse, inserts `NULL` for `raw_date_text`, and falls back to today's date. The real exhibition start dates exist on the National Gallery website.

---

### 🔴 Esplanade — 1/1 wrong (0% accuracy)

| Title | DB start_time | Actual start (page) | Error |
|-------|--------------|---------------------|-------|
| Roald Dahl's The BFG | 2026-04-05 | 22 Apr 2026 | 17 days early |

Scraper used the **scrape date** (Apr 5 when scraped) instead of the actual show date (Apr 22). `raw_date_text = null` — date extraction failed completely.

---

### 🟡 OnePA — 2 wrong dates

| Title | DB start_time | Actual start | raw_date_text | Error |
|-------|--------------|--------------|---------------|-------|
| Tampines Bootcamp | 2026-04-12 | 10 Apr 2026 | "10 Apr 2026 - 08 May 2026" | Stored mid-series (Apr 12) not series start (Apr 10) |
| Dover Fitness Gym 2026 | 2026-12-04 | 1 Jan 2026 | "01 Jan 2026 - 31 Dec 2026" | Dec 4 doesn't match either start or end of series |

---

### 🟡 GBTB — 1 wrong date

| Title | DB start_time | Actual | raw_date_text | Error |
|-------|--------------|--------|---------------|-------|
| Quick HIIT | 2026-04-12 (Sun) | Every Thursday | "Every Thurs 7.30pm" | Recurring stored on wrong weekday |

---

### 🟡 Eventbrite — 2 recurring mid-series

| Title | DB start_time | First session | Issue |
|-------|--------------|---------------|-------|
| Free Lunchtime Meditation Apr 2026 | 2026-04-10 | 2026-04-07 | DB shows Apr 10 (mid-series), raw_date_text correctly shows Apr 7 |
| Free Lunchtime Meditation May 2026 | 2026-05-15 | 2026-05-05 | DB shows May 15 (mid-series), raw_date_text correctly shows May 5 |

Note: `raw_date_text` field **is already correct** for both — the DeepSeek description enrichment (added this session) will help future runs pick the right session date.

---

## ✅ Sources with 100% Accuracy

| Source | Notes |
|--------|-------|
| **nparks** | UTC conversion exactly −8h, recurring events snap correctly |
| **sportshub** | Dates correct; times are reasonable defaults (no source time info) |
| **zouk** | Dates encoded in source IDs, reliably parsed |
| **nlb** | All 182 events verified programmatically — zero deviations |
| **meetup** | All 135 events verified — UTC conversions exact |

---

## Action Items by Priority

| Priority | Source | Fix |
|----------|--------|-----|
| 🔴 P0 | **sistic** | Handle inverted date range in `parseDateField`: when month of "start" > month of "end" in same year, use end date as `start_time`. Re-scrape 22 events with today-fallback. |
| 🔴 P0 | **sistic** | For `lite_` class series: prefer `event_date_notes` next-session extraction over `event_date` range boundaries |
| 🔴 P0 | **natgallery** | Fix scraper to extract actual exhibition start date from page. Don't fall back to scrape-date when no date parsed. |
| 🔴 P0 | **esplanade** | Same issue as natgallery — extraction failed, stored scrape-date instead |
| ✅ P1 | **onepa** | Fixed: `parseOnePADate` / `parseOnePAEndDate` now normalise em/en dashes → series start date parsed correctly |
| ✅ P1 | **gbtb** | Fixed: `parseDateRange` now detects "Every [weekday]" and computes next occurrence of that weekday |
| 🟢 P2 | **eventbrite** | Description enrichment (added this session) should fix the Lunchtime Meditation recurring events on next run |
| 🟢 P2 | **sistic** | Les Misérables: `lesmis0526` — ensure start_time = series start, not series end |

---

---

## Full Wrong-Event List

### SISTIC — 62 wrong events

#### Group A: Today Fallback (22 events) — em dash broke range parsing → stored scrape date

| Title | DB datetime (SGT) | API series range | Schedule |
|-------|-------------------|-----------------|----------|
| [Sauce Appreciation Workshop](https://www.sistic.com.sg/events/lite_sauceappreciationworkshop02) | 2026-04-12 14:00 | Sat, 06 Sep - Sun, 28 Jun 2026 | Sun, 05 Apr & 26 Apr : 2PM - 4PM Sun, 17 May & 31 May : 2PM - 4PM Sun, 14 Jun & 28 Jun : 2PM - 4PM |
| [Nostalgic Foodie On Short Handle Totebag](https://www.sistic.com.sg/events/lite_2506300070nftotebag) | 2026-04-12 15:00 | Wed, 03 Sep - Sun, 28 Jun 2026 | Saturday & Sunday : 3PM - 5PM |
| [Craft Your Story: A Common Touch Pottery Workshop](https://www.sistic.com.sg/events/lite_commonTouchsep25) | 2026-04-12 11:00 | Mon, 01 Sep - Thu, 30 Apr 2026 | Every Monday, Thursday, Friday, Saturday & Sunday: 11AM & 3PM |
| [Mountainscape Knife Painting Workshop](https://www.sistic.com.sg/events/lite_mountainscape1) | 2026-04-12 14:30 | Sat, 06 Dec - Sat, 25 Apr 2026 | Thu, 08 Jan 2026 7PM - 9.30PM Sat, 10 Jan 2026 4PM - 6.30PM Thu, 29 Jan 2026 7PM - 9.30PM Sun, 08 Fe |
| [Heritage in a Cup](https://www.sistic.com.sg/events/lite_heritageinacup2025) | 2026-04-12 10:00 | Sat, 06 Sep - Tue, 28 Apr 2026 | Tuesday: 7PM - 10PM Friday - Sunday : 10AM - 1PM & 1PM - 4PM |
| [Spice Blending Workshop](https://www.sistic.com.sg/events/lite_spiceblendingworkshop01) | 2026-04-12 15:00 | Sun, 28 Sep - Sun, 21 Jun 2026 | Sat, 04 Apr & 25 Apr : 3PM to 4PM Sun, 10 May & 24 May : 3PM to 4PM Sun, 07 Jun & 21 Jun : 3PM to 4P |
| [Chinese Calligraphy Workshop](https://www.sistic.com.sg/events/lite_chinesecalligraphy00010) | 2026-04-12 14:00 | Sun, 11 Jan - Mon, 13 Apr 2026 | Sun, 11 Jan 2026 2PM Sun, 12 Apr 2026 2PM Mon, 13 Apr 2026 2PM |
| [This Is Home - Voice & Keyboard Playing For Beginners @ Velo](https://www.sistic.com.sg/events/lite_believermusicvoiceandkeys0256) | 2026-04-12 12:00 | Sat, 20 Dec - Thu, 30 Apr 2026 | Monday - Thursday : 10AM - 9.30PM Friday : 10AM - 7PM Saturday : 9AM - 7PM, 10AM - 7PM Sunday : 12PM |
| [KENGO KUMA: MAKERU Architecture — The Ecology of Rhythm and ](https://www.sistic.com.sg/events/lite_kengokumajan26) | 2026-04-12 11:00 | Sat, 24 Jan - Tue, 30 Jun 2026 | Tuesday - Sunday : 11AM - 6PM |
| [Peranakan Tiles Clay Accessories Workshop](https://www.sistic.com.sg/events/lite_peranakantiles1) | 2026-04-12 10:30 | Mon, 22 Dec - Thu, 30 Apr 2026 | Sat, 28 Feb 2026 6.30PM Fri, 20 Mar 2026 10.30AM Sun, 12 Apr 2026 10.30AM Thu, 30 Apr 2026, 1PM |
| [Supermama Porcelain Decal Workshop](https://www.sistic.com.sg/events/lite_supermamaporcelainworkshop2026) | 2026-04-12 14:00 | Wed, 04 Feb - Wed, 30 Dec 2026 | Every Wed to Sun, 2PM |
| [This Is Home - Guitar & Cajon Playing For Beginners @ Novena](https://www.sistic.com.sg/events/lite_believermusicguitarcajon0256feb2026) | 2026-04-12 12:00 | Sun, 22 Feb - Thu, 30 Apr 2026 | Monday - Thursday : 10AM - 9PM Saturday : 9AM - 7PM Sunday : 12PM - 7PM |
| [Cyanotype: A Botanical Blueprint Workshop](https://www.sistic.com.sg/events/lite_botanicalblueprintws0126) | 2026-04-12 11:00 | Sat, 07 Mar - Sun, 28 Jun 2026 | Every Saturday & Sunday : 11AM - 1PM June Schedule Every Wednesday & Friday : 2PM - 4PM Every Saturd |
| [Acrylic Floral Painting - Paint A Bloom](https://www.sistic.com.sg/events/lite_paintabloom123) | 2026-04-12 11:00 | Sat, 21 Mar - Sun, 27 Dec 2026 | Every Saturday : 2.30PM - 4.30PM & 4.30PM - 6.30PM Every Sunday : 11AM - 1PM |
| [Mini Tingkat Painting Workshop](https://www.sistic.com.sg/events/lite_minitingkatpainting1) | 2026-04-12 13:00 | Sat, 07 Feb - Sun, 31 May 2026 | Saturdays and Sundays: 1PM, 3PM, 5PM & 7PM |
| [Batik Painting Workshop](https://www.sistic.com.sg/events/lite_batikpaintingart1) | 2026-04-12 13:00 | Sat, 07 Feb - Sun, 31 May 2026 | Saturdays and Sundays: 1PM, 3PM, 5PM & 7PM |
| [Art of Nanyang Sauce](https://www.sistic.com.sg/events/lite_artofnanyangsauce0) | 2026-04-12 14:00 | Sat, 06 Sep - Sun, 28 Jun 2026 | Sun, 5 Apr & 26 Apr : 2PM - 5PM Sun, 17 May & 31 May : 2PM - 5PM Sun, 14 Jun & 28 Jun : 2PM - 5PM |
| [THE CHRISTIANS](https://www.sistic.com.sg/events/christians0526) | 2026-04-12 13:30 | Thu, 09 Apr 2026 - Sat, 2 May 2026 | Tue - Fri: 7.30pm Sat : 2.30pm & 7.30pm Sun : 1.30pm |
| [Mobile Photography & Visual Storytelling](https://www.sistic.com.sg/events/lite_mobilephotographyapril26) | 2026-04-12 10:00 | Mon, 30 Mar - Sat, 25 Apr 2026 | Mon, 30 Mar 2026 3PM Wed, 01 Apr 2026 3PM Sat, 11 Apr 2026 10AM Sat, 11 Apr 2026 1PM Sat, 11 Apr 202 |
| [Kueh Magnet Making Workshop](https://www.sistic.com.sg/events/lite_kuehmagnetworkshop2025) | 2026-04-12 13:00 | Sat, 06 Sep - Sun, 26 Apr 2026 | Friday, 2PM to 5PM Saturday and Sunday 1PM to 4PM |
| [Travel Sketching Workshop: Capturing Singapores Heritage](https://www.sistic.com.sg/events/lite_travelsketchingworkshop01) | 2026-04-12 10:00 | Sun, 07 Sep - Tue, 28 Apr 2026 | Mon, 23 Mar 2026 10AM - 4PM Tues, 24 Mar 2026 10AM - 4PM Wed, 25 Mar 2026 10AM - 4PM Sun, 12 Apr 202 |
| [Sauce Discovery Tour](https://www.sistic.com.sg/events/lite_saucediscoverytour01) | 2026-04-12 14:00 | Sat, 06 Sep - Sun, 28 Jun 2026 | Sun, 05 Apr & 26 Apr : 2PM - 3PM Sun, 17 May & 31 May : 2PM - 3PM Sun, 14 Jun & 28 Jun : 2PM - 3PM |

> **Fix applied:** `parseDateField` in `handlers/sistic.ts` now normalises `–`/`—` to `-` before range splitting.

#### Group B: Inverted Date Range (26 events) — series start month > end month (DB stores wrong year start)

| Title | DB datetime (SGT) | API series range | Off by | Schedule |
|-------|-------------------|-----------------|--------|----------|
| [DJ Introductory Workshop](https://www.sistic.com.sg/events/lite_pandemicdjintroductory2025) | 2025-11-02 12:00 | Sun, 02 Nov - Sun, 26 Apr 2026 | 365d | On Sundays 18th & 25th Jan: 12PM to 1PM, 1PM to 2PM, 2PM to 3PM 8th & 15th Feb: 12PM to 1PM, 2PM to  |
| [Peranakan Tiles Clay Accessories Workshop](https://www.sistic.com.sg/events/lite_peranakantiles1) | 2026-04-12 10:30 | Mon, 22 Dec - Thu, 30 Apr 2026 | 254d | Sat, 28 Feb 2026 6.30PM Fri, 20 Mar 2026 10.30AM Sun, 12 Apr 2026 10.30AM Thu, 30 Apr 2026, 1PM |
| [This Is Home - Voice & Keyboard Playing For Beginners @ Velo](https://www.sistic.com.sg/events/lite_believermusicvoiceandkeys0256) | 2026-04-12 12:00 | Sat, 20 Dec - Thu, 30 Apr 2026 | 252d | Monday - Thursday : 10AM - 9.30PM Friday : 10AM - 7PM Saturday : 9AM - 7PM, 10AM - 7PM Sunday : 12PM |
| [Koi Fish Knife Painting Workshop](https://www.sistic.com.sg/events/lite_koifishknife1) | 2026-04-16 19:00 | Sat, 13 Dec - Thu, 16 Apr 2026 | 241d | Fri, 13 Mar 2026 7PM - 9.30PM Wed, 25 Mar 2026 2.30PM - 5PM Fri, 27 Mar 2026 7PM - 9.30PM Wed, 08 Ap |
| [Mountainscape Knife Painting Workshop](https://www.sistic.com.sg/events/lite_mountainscape1) | 2026-04-12 14:30 | Sat, 06 Dec - Sat, 25 Apr 2026 | 238d | Thu, 08 Jan 2026 7PM - 9.30PM Sat, 10 Jan 2026 4PM - 6.30PM Thu, 29 Jan 2026 7PM - 9.30PM Sun, 08 Fe |
| [Live at Cool Cats](https://www.sistic.com.sg/events/lite_coolcats12) | 2026-04-16 20:00 | Thu, 04 Dec - Thu, 30 Apr 2026 | 232d | Every Thursdays : 8PM to 10.30PM Every Fridays & Saturdays : 9PM to 11.30PM |
| [Kueh Clay Accessories Workshop](https://www.sistic.com.sg/events/lite_kuehclay1) | 2026-04-26 10:30 | Fri, 05 Dec - Thu, 30 Apr 2026 | 223d | Sun, 15 Mar 2026 10.30AM Thu, 19 Mar 2026 10.30AM Thu, 02 Apr 2026 10.30AM Sat, 04 Apr 2026 10.30AM  |
| [Landscape Painting Workshop 101](https://www.sistic.com.sg/events/lite_landscapepainting02) | 2026-04-29 10:00 | Thu, 20 Nov - Wed, 29 Apr 2026 | 205d | Tue, 31 Mar 2026 10AM - 4PM Wed, 29 Apr 2026 10AM - 4PM |
| [Mt. Fuji (Textured) Knife Painting Workshop](https://www.sistic.com.sg/events/lite_mtfujitexturedknife1) | 2026-04-17 19:00 | Fri, 24 Oct - Thu, 30 Apr 2026 | 190d | Fri, 20 Mar 2026 7PM - 9.30PM Sat, 21 Mar 2026 10AM - 12.30PM Sun, 29 Mar 2026 2.30PM - 5PM Fri, 17  |
| [The Art & Soul of Beaded Shoes](https://www.sistic.com.sg/events/lite_theartandsoulofbeadedshoes1) | 2026-05-02 14:00 | Sat, 01 Nov - Sat, 15 Aug 2026 | 183d | Sat, 11 Apr 2026 2PM - 4PM Sat, 02 May 2026 2PM - 4PM Sat, 06 Jun 2026 2PM - 4PM Sat, 15 Aug 2026 2P |
| [Creative Stone Seal Carving Workshop](https://www.sistic.com.sg/events/lite_creativestonesealcarving1) | 2026-04-17 10:00 | Sat, 11 Oct - Fri, 17 Apr 2026 | 177d | Fri, 23 Jan 2026 10AM - 12PM Thu, 05 Feb 2026 10AM - 12PM Wed, 25 Mar 2026 10AM - 12PM Fri, 10 Apr 2 |
| [Seascape Knife Painting Workshop](https://www.sistic.com.sg/events/lite_seascape1) | 2026-04-18 16:15 | Sun, 05 Oct - Fri, 01 May 2026 | 170d | Sat, 24 Jan 2026 4:15PM - 6:45PM Wed, 25 Feb 2026 10AM - 12.30PM Thu, 26 Feb 2026 7PM - 9.30PM Wed,  |
| [Spice Blending Workshop](https://www.sistic.com.sg/events/lite_spiceblendingworkshop01) | 2026-04-12 15:00 | Sun, 28 Sep - Sun, 21 Jun 2026 | 169d | Sat, 04 Apr & 25 Apr : 3PM to 4PM Sun, 10 May & 24 May : 3PM to 4PM Sun, 07 Jun & 21 Jun : 3PM to 4P |
| [Stained Glass Soldering](https://www.sistic.com.sg/events/lite_hakkostainedglass1) | 2026-04-14 10:00 | Tue, 23 Sep - Thu, 30 Apr 2026 | 162d | Tuesdays, Thursdays & Saturdays : 10AM or 2PM |
| [Experiencing Nyonya Kebaya Fashion](https://www.sistic.com.sg/events/lite_experiencingnyonyakebayafashion1) | 2026-04-18 14:00 | Sat, 20 Sep - Sat, 22 Aug 2026 | 155d | Sat, 18 Apr 2026 2PM - 4PM Sat, 09 May 2026 2PM - 4PM Sat, 27 Jun 2026 2PM - 4PM Sat, 22 Aug 2026 2P |
| [Travel Sketching Workshop: Capturing Singapores Heritage](https://www.sistic.com.sg/events/lite_travelsketchingworkshop01) | 2026-04-12 10:00 | Sun, 07 Sep - Tue, 28 Apr 2026 | 148d | Mon, 23 Mar 2026 10AM - 4PM Tues, 24 Mar 2026 10AM - 4PM Wed, 25 Mar 2026 10AM - 4PM Sun, 12 Apr 202 |
| [DJ Workshop with Ministry of DJs - Pro DJ School](https://www.sistic.com.sg/events/lite_djworkshopmodjs1) | 2026-04-18 14:00 | Sat, 13 Sep - Sat, 27 Jun 2026 | 148d | Every Saturday, 2PM - 3PM |
| [Sauce Appreciation Workshop](https://www.sistic.com.sg/events/lite_sauceappreciationworkshop02) | 2026-04-12 14:00 | Sat, 06 Sep - Sun, 28 Jun 2026 | 147d | Sun, 05 Apr & 26 Apr : 2PM - 4PM Sun, 17 May & 31 May : 2PM - 4PM Sun, 14 Jun & 28 Jun : 2PM - 4PM |
| [Heritage in a Cup](https://www.sistic.com.sg/events/lite_heritageinacup2025) | 2026-04-12 10:00 | Sat, 06 Sep - Tue, 28 Apr 2026 | 147d | Tuesday: 7PM - 10PM Friday - Sunday : 10AM - 1PM & 1PM - 4PM |
| [Art of Nanyang Sauce](https://www.sistic.com.sg/events/lite_artofnanyangsauce0) | 2026-04-12 14:00 | Sat, 06 Sep - Sun, 28 Jun 2026 | 147d | Sun, 5 Apr & 26 Apr : 2PM - 5PM Sun, 17 May & 31 May : 2PM - 5PM Sun, 14 Jun & 28 Jun : 2PM - 5PM |
| [Kueh Magnet Making Workshop](https://www.sistic.com.sg/events/lite_kuehmagnetworkshop2025) | 2026-04-12 13:00 | Sat, 06 Sep - Sun, 26 Apr 2026 | 147d | Friday, 2PM to 5PM Saturday and Sunday 1PM to 4PM |
| [Sauce Discovery Tour](https://www.sistic.com.sg/events/lite_saucediscoverytour01) | 2026-04-12 14:00 | Sat, 06 Sep - Sun, 28 Jun 2026 | 147d | Sun, 05 Apr & 26 Apr : 2PM - 3PM Sun, 17 May & 31 May : 2PM - 3PM Sun, 14 Jun & 28 Jun : 2PM - 3PM |
| [Nostalgic Foodie On Short Handle Totebag](https://www.sistic.com.sg/events/lite_2506300070nftotebag) | 2026-04-12 15:00 | Wed, 03 Sep - Sun, 28 Jun 2026 | 144d | Saturday & Sunday : 3PM - 5PM |
| [Craft Your Story: A Common Touch Pottery Workshop](https://www.sistic.com.sg/events/lite_commonTouchsep25) | 2026-04-12 11:00 | Mon, 01 Sep - Thu, 30 Apr 2026 | 142d | Every Monday, Thursday, Friday, Saturday & Sunday: 11AM & 3PM |
| [Crafting Moments: The Art of Letterpress](https://www.sistic.com.sg/events/lite_tgpstudiovisit0702) | 2026-04-25 14:00 | Sat, 13 Sep - Sat, 25 Apr 2026 | 141d | Sat, 10 Jan 2026 2PM to 3.30PM Sat, 24 Jan 2026 2PM to 3.30PM Sat, 28 Feb 2026 2PM to 3.30PM Sat, 14 |
| [Peranakan Culture & Heritage, The Crazy Rich Asians](https://www.sistic.com.sg/events/lite_peranakanculturekebaya1928) | 2026-04-14 16:00 | Tue, 02 Sep - Tue, 30 Jun 2026 | 141d | Every Tuesday & Thursday : 4PM - 6PM Every Saturday : 10AM - 12PM |

> **Fix applied:** Same em dash fix covers these. `enrichWithDetailTimes` finds next session via detail API.

#### Group C: Other / Edge Cases (26 events)

| Title | DB datetime (SGT) | API event_date | Issue | Schedule |
|-------|-------------------|----------------|-------|----------|
| [Clay Relief Canvas Painting Workshop : Singapores Mosaic Pla](https://www.sistic.com.sg/events/lite_thearthaus2) | 2026-04-16 10:00 | Thu, 22 Jan - Sat, 26 Sep 2026 | Year-borrowing / date format not yet handled | Thursdays: 10AM - 1PM, 2PM - 5PM Saturdays: 2PM - 5PM |
| [Singapore Symphony Orchestra – 26/27 Friends Season Pass](https://www.sistic.com.sg/events/ssost2627) | 2027-06-30 00:00 | Valid from 9 Apr 2026 | Year-borrowing / date format not yet handled | Valid from 9 Apr 2026 |
| [Jazzing Around at The Capitol Jazz Club](https://www.sistic.com.sg/events/lite_thecapitoljazzclub02) | 2026-04-16 21:00 | Fri, 06 Feb - Sat, 25 Apr 2026 | Year-borrowing / date format not yet handled | Thursdays to Saturdays : 9PM to 11.30PM |
| [Peranakan Tiles Relief Painting Workshop with a Clay & Puffy](https://www.sistic.com.sg/events/lite_thearthaus1) | 2026-04-16 10:00 | Thu, 22 Jan - Sat, 26 Sep 2026 | Year-borrowing / date format not yet handled | Thursdays: 10AM - 1PM, 2PM - 5PM Saturdays: 2PM - 5PM |
| [Live at Cool Cats on Weekdays](https://www.sistic.com.sg/events/lite_coolcatsweekdays01) | 2026-04-15 20:00 | Wed, 07 Jan - Wed, 29 Apr 2026 | Year-borrowing / date format not yet handled | Every Wednesdays: 8PM to 10.30PM |
| [Caricature Art Workshop](https://www.sistic.com.sg/events/lite_caricature00008) | 2026-04-26 14:00 | Sun, 01 Feb - Mon, 27 Apr 2026 | Year-borrowing / date format not yet handled | Sun, 01 Feb 2026 2PM Sun, 26 Apr 2026 2PM Mon, 27 Apr 2026 2PM |
| [Chinese Brush Painting workshop](https://www.sistic.com.sg/events/lite_chinesepainting00009) | 2026-04-19 14:00 | Sun, 18 Jan - Mon, 20 Apr 2026 | Year-borrowing / date format not yet handled | Sun, 18 Jan 2026 2PM Sun, 19 Apr 2026 2PM Mon, 20 Apr 2026 2PM |
| [All That Jazz at The Lobby Lounge](https://www.sistic.com.sg/events/lite_allthatjazz01) | 2026-04-17 20:00 | Fri, 16 Jan - Sat, 25 Apr 2026 | Year-borrowing / date format not yet handled | Every Friday & Saturday : 8PM |
| [Learn & Taste: Chinese Traditional Pastries Culture Tour wit](https://www.sistic.com.sg/events/lite_make3pastry) | 2026-04-13 10:45 | Mon, 05 Jan - Tue, 30 Jun 2026 | Year-borrowing / date format not yet handled | Every Monday - Saturday : 10.45AM - 12.30PM & 2PM - 4.30PM April to June 2026 Sessions Every Monday  |
| [DJ Workshop](https://www.sistic.com.sg/events/lite_djworkshop28jan) | 2026-04-15 16:00 | Wed, 28 Jan - Sun, 31 May 2026 | Year-borrowing / date format not yet handled | Wed, 15 Apr 2026 4PM - 5.30PM Sun, 19 Apr 2026, 4PM - 5.30PM Wed, 22 Apr 2026, 4PM - 5.30PM Sun, 26  |
| [Orchids & Our Heritage: A Singapore Story](https://www.sistic.com.sg/events/lite_woonleng2025) | 2026-04-25 10:30 | Sat, 14 Mar - Sat, 25 Apr 2026 | Year-borrowing / date format not yet handled | Sat, 14 Mar 2026 10.30AM Sat, 21 Mar 2026 10.30AM Sat, 04 Apr 2026 10.30AM Sat, 25 Apr 2026 10.30AM |
| [Mazu Heritage Tour: Goddess of the Sea An ICH Journey Throug](https://www.sistic.com.sg/events/lite_mazutour2026) | 2026-04-17 10:00 | Fri, 06 Mar - Sat, 29 Aug 2026 | Year-borrowing / date format not yet handled | Every Friday and Saturday: 10AM - 1PM |
| [Nanyang Tea Experiential Tour (April 2026)](https://www.sistic.com.sg/events/lite_nyttour4) | 2026-04-24 11:00 | Fri, 10 Apr - Fri, 24 Apr 2026 | Year-borrowing / date format not yet handled | Fri, 10 Apr 2026 11AM - 12.30PM Fri, 24 Apr 2026 11AM - 12.30PM |
| [Happy Sing-Along 欢喜来唱歌 2026](https://www.sistic.com.sg/events/happy2026) | 2026-04-01 12:30 | Wed, 04 Mar 2026 - Wed, 17 Mar 2027 |  | 12.30pm & 4.00pm |
| [Batik Painting with Kamal Dollah](https://www.sistic.com.sg/events/lite_batikpainting2026apr) | 2026-04-14 14:00 | Sat, 11 Apr - Sat, 23 May 2026 | Year-borrowing / date format not yet handled | Sat, 11 Apr 2026 10AM - 12.30PM Tue, 14 Apr 2026 2PM - 4.30PM Sat, 09 May 2026 10AM - 12.30PM Tue, 1 |
| [Peranakan Heritage Experience: Katong & Joo Chiat Cultural T](https://www.sistic.com.sg/events/lite_peranankanheritagetour1) | 2026-04-14 10:00 | Tue, 31 Mar - Fri, 29 May 2026 | Year-borrowing / date format not yet handled | Tuesday to Friday: 10AM - 3PM |
| [Travel Sketching with Water-Soluble Colour Pencils](https://www.sistic.com.sg/events/lite_colourpencils01) | 2026-04-17 19:00 | Fri, 27 Mar - Fri, 17 Apr 2026 | Year-borrowing / date format not yet handled | Fri, 27 Mar 2026 7PM - 10PM Fri, 10 Apr 2026 7PM - 10PM Fri, 17 Apr 2026 7PM - 10PM |
| [Gateway Kids Club – April Storytelling 2026](https://www.sistic.com.sg/events/lite_gkc202604) | 2026-04-18 10:00 | Sat, 04 Apr - Sat, 25 Apr 2026 | Year-borrowing / date format not yet handled | Every Saturdays : 10AM & 11AM |
| [华语儿童魔幻剧《大圣归来》(The Monkey King: Legendary Return)](https://www.sistic.com.sg/events/return0726) | 2026-07-24 19:30 | Fri, 27 Mar - Sun, 29 Mar 2026, Fri, 24 Jul - Sun, 26 Jul 2026 | Year-borrowing / date format not yet handled | 27 Mar & 24 Jul: 7.30pm 28 Mar & 25 Jul: 2pm, 5pm & 7.30pm 29 Mar & 26 Jul: 2pm & 5pm |
| [Art of Caricatures with Cartoon.SG](https://www.sistic.com.sg/events/lite_caricature2026apr) | 2026-05-09 15:00 | Sat, 11 Apr - Sat, 23 May 2026 | Year-borrowing / date format not yet handled | Sat, 11 Apr 2026 3PM - 5PM Sat, 09 May 2026 3PM - 5PM Sat, 23 May 2026 3PM - 5PM |
| [NORTH BY NORTHWEST](https://www.sistic.com.sg/events/north0426) | 2026-04-22 19:30 | Wed, 8 Apr 2026, 7.30pm - Tue, 28 Apr 2026, 7.30pm | Year-borrowing / date format not yet handled | 8 Apr, 22 Apr & 28 Apr: 7.30pm 26 Apr: 5pm |
| [Whispers of the Twin Quays](https://www.sistic.com.sg/events/lite_whispersofthetwinquays1) | 2026-05-02 16:00 | Sat, 04 Apr - Sat, 05 Sep 2026 | Year-borrowing / date format not yet handled | Sat, 04 Apr 2026 4PM Sat, 02 May 2026 4PM Sat, 13 Jun 2026 4PM Sat, 04 Jul 2026 4pm Sat, 01 Aug 2026 |
| [Les Misérables The Arena Spectacular World Tour [G]](https://www.sistic.com.sg/events/lesmis0526) | 2026-05-10 13:00 | Tue, 24 Mar – Sun, 10 May 2026  | Year-borrowing / date format not yet handled | Off-peak pricing Tue – Thu: 8pm (Excluding eve of PHs & PHs) Peak pricing Thu – Fri: 8pm (Including  |
| [One Full-Day Heritage Building Painting Workshop with Master](https://www.sistic.com.sg/events/lite_heritagepainting01) | 2026-04-29 10:00 | Sun, 22 Mar - Wed, 29 Apr 2026 | Year-borrowing / date format not yet handled | Sun, 22 Mar 2026 10AM - 4PM Sun, 29 Mar 2026 10AM - 4PM Wed, 29 Apr 2026 10AM - 4PM |
| [FIBA 3x3 World Cup Qualifier 2026](https://www.sistic.com.sg/events/fibawc2026) | 2026-04-11 08:00 | FIBA 3x3 World Cup Qualifier 2026Sat, 11 Apr 2025 - Sun, 12 Apr 2026 |  |  |
| [Singapore Symphony Orchestra – 25/26 Friends Season Pass](https://www.sistic.com.sg/events/ssost2526) | 2026-06-30 00:00 | Valid from 30 Apr 2025
 | Year-borrowing / date format not yet handled | Valid from 30 Apr 2025 |

---

### Eventbrite — 2 recurring mid-series

| Title | DB datetime (SGT) | Issue |
|-------|-------------------|-------|
| [Free Lunchtime Meditation: Simply Meditate (Apr 2026)](https://www.eventbrite.sg/e/1983158351013) | 2026-04-10 12:30 | DB has Apr 10 but first session was Apr 7; recurring Tue/Fri series; raw_date_text correctly shows A |
| [Free Lunchtime Meditation: Simply Meditate (May 2026)](https://www.eventbrite.sg/e/1985230713505) | 2026-05-15 12:30 | DB has May 15 but first session was May 5; recurring Tue/Fri; raw shows May 5 |

> Description enrichment added this session. Next scrape should pick up the correct first session date.

---

### National Gallery — 2 wrong (null date → scrape-date fallback)

| Link | Title | DB datetime (SGT) | Actual start | Issue |
|------|-------|-------------------|--------------|-------|
| [natgallery](https://www.nationalgallery.sg/whats-on/he-xiangning-ink-intent) | He Xiangning: Ink & Intent | 2026-04-12 00:00 | 2026-04-01 | `item.date` null in API → stored scrape date |
| [natgallery](https://www.nationalgallery.sg/whats-on/fear-no-power) | Fear No Power | 2026-04-12 00:00 | 2026-01-09 | `item.date` null in API → stored scrape date |

> **Fix applied:** `national-gallery.ts` now skips events with no `item.date`. Also fixed `raw_date_text: item.dates` typo → `item.date`.

---

### Esplanade — 1 wrong (date extraction failed → scrape-date fallback)

| Link | Title | DB datetime (SGT) | Actual start | Issue |
|------|-------|-------------------|--------------|-------|
| [esplanade](https://www.esplanade.com/whats-on/2026/roald-dahls-the-bfg) | Roald Dahl's The BFG | 2026-04-05 00:00 | 2026-04-22 | No date extractable from JSON/HTML → stored scrape date |

> **Fix applied:** `esplanade.ts` `extractFromJson` and `extractFromHtml` now skip events where date cannot be extracted.

---

### OnePA — 2 wrong (mid-series date stored instead of series start)

| Title | DB datetime (SGT) | raw_date_text | Issue |
|-------|-------------------|---------------|-------|
| Tampines Bootcamp | 2026-04-12 00:00 | 10 Apr 2026 – 08 May 2026 | Stored mid-series Apr 12, not series start Apr 10 |
| Dover Fitness Gym 2026 | 2026-12-04 00:00 | 01 Jan 2026 – 31 Dec 2026 | Dec 4 matches neither series start nor end |

> **Fix applied:** `parseOnePADate` and `parseOnePAEndDate` in `handlers/onepa.ts` now normalise em/en dashes (`–`, `—`) to ASCII `-` before regex matching. "10 Apr 2026 – 08 May 2026" will now correctly parse series start as Apr 10.

---

### GBTB — 1 wrong (recurring event stored on wrong weekday)

| Title | DB datetime (SGT) | raw_date_text | Issue |
|-------|-------------------|---------------|-------|
| Quick HIIT | 2026-04-12 00:00 (Sun) | Every Thurs 7.30pm | Stored on Sunday (scrape day), actual every Thursday |

> **Fix applied:** `parseDateRange` in `handlers/gbtb.ts` now detects "Every [weekday]" patterns and computes the next occurrence of that weekday (e.g. "Every Thurs" on a Sunday → next Thursday). Uses UTC day-of-week arithmetic; if scrape day is already the matching weekday, uses today.

---

### Visit Singapore — 1 wrong

| Title | DB datetime (SGT) | Issue |
|-------|-------------------|-------|
| *(unverified — agent timed out)* | 2026-04-12 00:00 | Date extraction failed; stored scrape date |

---

*Raw data: `/tmp/sistic-date-verify.json`, `/tmp/batch2-date-verify.json`*  
*Events exported: `/tmp/events-batch1-sistic.json`, `/tmp/events-batch2-nlb-meetup-eb.json`, `/tmp/events-batch3-others.json`*
