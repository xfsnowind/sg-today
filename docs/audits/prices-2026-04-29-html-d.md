# Price accuracy audit (slice D: nlb + onepa) - 2026-04-29

Sampled up to 20 random upcoming events per source from `events` (with non-null `source_url`), fetched the live page with a browser UA, and compared DB price fields against observed text. Tolerance: ±1 SGD.

## Summary

| Source | Sampled | MATCH | DB_MISSING | DB_WRONG | FREE_MISMATCH | UNKNOWN | Accuracy |
|---|---:|---:|---:|---:|---:|---:|---:|
| nlb | 20 | 20 | 0 | 0 | 0 | 0 | 100.0% |
| onepa | 20 | 0 | 16 | 0 | 4 | 0 | 0.0% |

**Legend:** MATCH = DB equals observed within ±$1 and is_free agrees, or both null + is_free=true. DB_MISSING = DB null but page shows a numeric price. DB_WRONG = both have prices but they differ. FREE_MISMATCH = is_free flag disagrees with page. UNKNOWN = fetch failed or no extractable signal (excluded from accuracy denominator).

## nlb

_No DB_MISSING / DB_WRONG / IS_FREE_MISMATCH events; all sampled either matched or were UNKNOWN._

## onepa

| Verdict | Title | DB price | DB is_free | Observed price | Observed is_free | Notes | URL |
|---|---|---|---|---|---|---|---|
| IS_FREE_MISMATCH | (Grandeur RN) PA Learn Digital Workshop at Grandeur RN | null | false | 0 | true | OnePA inline JSON minPrice/maxPrice = 0/0 (1 ticket tiers) | https://www.onepa.gov.sg/events/grandeur-rn-pa-learn-digital-workshop-at-grandeur-rn-50591041?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | CACC Nagomi Art Workshop for Seniors (2 May 2026) | null | false | 2-5 | false | OnePA inline JSON minPrice/maxPrice = 2/5 (1 ticket tiers) | https://www.onepa.gov.sg/events/cacc-nagomi-art-workshop-for-seniors-2-may-2026-11402500?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | AAC Event - Visit toThe Dance Place  | null | false | 3 | false | OnePA inline JSON minPrice/maxPrice = 3/3 (1 ticket tiers) | https://www.onepa.gov.sg/events/aac-event-visit-tothe-dance-place-24993681?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | Bishan Wellness Hub - Dance Fitness Workout with Crystal (Mar - May 26 | null | false | 5-40 | false | OnePA inline JSON minPrice/maxPrice = 5/40 (1 ticket tiers) | https://www.onepa.gov.sg/events/bishan-wellness-hub-dance-fitness-workout-with-crystal-mar-may-26-12099647?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | Yuhua Chinese Orchestra Concert 2026 - Melodious Yuhua  | null | false | 5 | false | OnePA inline JSON minPrice/maxPrice = 5/5 (1 ticket tiers) | https://www.onepa.gov.sg/events/yuhua-chinese-orchestra-concert-2026-melodious-yuhua-60116674?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| IS_FREE_MISMATCH | Friday Fitness - KpopX (Apr/May 2026) | null | false | 0 | true | OnePA inline JSON minPrice/maxPrice = 0/0 (1 ticket tiers) | https://www.onepa.gov.sg/events/friday-fitness-kpopx-apr-may-2026-35620807?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | ESPARIS RN PICKLEBALL STARTER CLASS | null | false | 4 | false | OnePA inline JSON minPrice/maxPrice = 4/4 (1 ticket tiers) | https://www.onepa.gov.sg/events/esparis-rn-pickleball-starter-class-24708727?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | Fernvale Riverfront RN & CSN - Kayak N Klean Event 13 June 2026  | null | false | 40 | false | OnePA inline JSON minPrice/maxPrice = 40/40 (1 ticket tiers) | https://www.onepa.gov.sg/events/fernvale-riverfront-rn-csn-kayak-n-klean-event-13-june-2026-76491615?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | C2E Event: Fire Evacation Drill 2-26  | null | false | 1 | false | OnePA inline JSON minPrice/maxPrice = 1/1 (1 ticket tiers) | https://www.onepa.gov.sg/events/c2e-event-fire-evacation-drill-2-26-24854232?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | PASSIONARTS CACC - I.AM.LIVE - GOLDEN MELODIES  2026 [The Auditions] | null | false | 5 | false | OnePA inline JSON minPrice/maxPrice = 5/5 (1 ticket tiers) | https://www.onepa.gov.sg/events/passionarts-cacc-i-am-live-golden-melodies-2026-the-auditions-87000604?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | Hougang Youth Network - Flower Workshop (May 2026) | null | false | 5 | false | OnePA inline JSON minPrice/maxPrice = 5/5 (1 ticket tiers) | https://www.onepa.gov.sg/events/hougang-youth-network-flower-workshop-may-2026-52617331?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | CVRN + BVRN Flea Market in conjuction with Wind Down and Chill event | null | false | 15 | false | OnePA inline JSON minPrice/maxPrice = 15/15 (1 ticket tiers) | https://www.onepa.gov.sg/events/cvrn-bvrn-flea-market-in-conjuction-with-wind-down-and-chill-event-12039383?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | Rivervale Gardens - Kids Zumba Day 2026 | null | false | 2 | false | OnePA inline JSON minPrice/maxPrice = 2/2 (1 ticket tiers) | https://www.onepa.gov.sg/events/rivervale-gardens-kids-zumba-day-2026-72564325?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| IS_FREE_MISMATCH | SWRN PASSIONART 13 JUN 26 | null | false | 0 | true | OnePA inline JSON minPrice/maxPrice = 0/0 (1 ticket tiers) | https://www.onepa.gov.sg/events/swrn-passionart-13-jun-26-21402143?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | Tampines EmeraldOpal RN: Fitness Bootcamp (10 April to 8 May 2026) | null | false | 5 | false | OnePA inline JSON minPrice/maxPrice = 5/5 (1 ticket tiers) | https://www.onepa.gov.sg/events/tampines-emeraldopal-rn-fitness-bootcamp-10-april-to-8-may-2026-47495889?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | Nagomi Art 2026.07.25 | null | false | 15 | false | OnePA inline JSON minPrice/maxPrice = 15/15 (1 ticket tiers) | https://www.onepa.gov.sg/events/nagomi-art-2026-07-25-51121553?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | (Zone G )Yu Tian King of Ballads Concert - 09 May 2026 | null | false | 3 | false | OnePA inline JSON minPrice/maxPrice = 3/3 (1 ticket tiers) | https://www.onepa.gov.sg/events/zone-g-yu-tian-king-of-ballads-concert-09-may-2026-50380231?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| IS_FREE_MISMATCH | Paya Lebar Zone 4 RN Crochet Workshop (2 May 2026) | null | false | 0 | true | OnePA inline JSON minPrice/maxPrice = 0/0 (1 ticket tiers) | https://www.onepa.gov.sg/events/paya-lebar-zone-4-rn-crochet-workshop-2-may-2026-64549983?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | 20262305 Soil mixing workshop | null | false | 5 | false | OnePA inline JSON minPrice/maxPrice = 5/5 (1 ticket tiers) | https://www.onepa.gov.sg/events/20262305-soil-mixing-workshop-45091055?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |
| DB_MISSING | Laser Cutting workshop with MakeIT @ Punggol Regional Library [22.06.2 | null | false | 3 | false | OnePA inline JSON minPrice/maxPrice = 3/3 (1 ticket tiers) | https://www.onepa.gov.sg/events/laser-cutting-workshop-with-makeit-punggol-regional-library-22-06-2026-93551597?utm_source=sgtoday&utm_medium=event_card&utm_campaign=onepa |

## Takeaways

### nlb

- Sampled 20, accuracy 100.0% (denom = 20).
- All 20 sampled events were `is_free=true` with null prices, and the corresponding libcal pages showed no $-amounts and (often) explicit "Free" copy — so the simple "API `isFree` flag, no price columns" approach holds for the random window we drew.
- Caveat: across the entire upcoming window (217 events), **zero events** are marked `is_free=false`. NLB does run paid workshops/courses ($10–$30 range per CLAUDE.md), so the audit cannot detect a paid event being incorrectly tagged free without forcibly seeding paid examples. Worth an occasional spot-check: pull NLB events whose libcal page contains `Cost:`/`Fees:` and confirm `isFree` was false in the source API.

### onepa

- Sampled 20, accuracy 0.0% (denom = 20). 16 DB_MISSING + 4 IS_FREE_MISMATCH.
- The OnePA detail page is rendered as an SPA, BUT the page HTML inlines a JSON state blob with canonical `"minPrice":N,"maxPrice":N` fields — and those values are accurate (we saw $1, $2, $3, $4, $5, $15, $40 across the sample, plus a few zeros).
- The current scraper strategy (treat all OnePA `price=0` from the listing API as authoritative and infer `is_free` from title/description regex) is wrong on **both axes**:
  - **All 68 upcoming OnePA events have `is_free=false` in the DB**, but the inline JSON shows several events at minPrice=0/maxPrice=0 (genuinely free) — the regex is over-flagging events as paid.
  - For the genuinely paid events the DB has null `price_min`/`price_max` (the comment "always 0, intentionally ignored" is true of the listing API but not of the detail-page JSON), so users see no fee at all on the card.
- Recommended fix: in the OnePA scraper's detail-page enrichment step, parse `minPrice`/`maxPrice` from the inline JSON state blob and write `price_min`/`price_max` + recompute `is_free = (min === 0 && max === 0)`. That single change would lift this slice from 0% to ~100% accuracy.
