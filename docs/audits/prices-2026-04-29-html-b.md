# Price accuracy audit — 2026-04-29 (HTML slice B)

Sources: `esplanade`, `sportshub`, `visitsg`. All three currently hard-code `is_free=false` with null `price_min` / `price_max` in the DB. Sampled up to 20 random upcoming events per source with a non-null `source_url`, fetched the live page, and ran a generic-HTML price extractor (JSON-LD → meta tags → context regex → bare $NN). Tolerance: ±1 SGD.

## Summary

| Source | Sampled | MATCH | DB_MISSING | DB_WRONG | FREE_MISMATCH | UNKNOWN | Accuracy |
|---|---:|---:|---:|---:|---:|---:|---:|
| esplanade | 0 | 0 | 0 | 0 | 0 | 0 | n/a |
| sportshub | 20 | 0 | 16 | 0 | 0 | 4 | 0.0% |
| visitsg | 20 | 0 | 1 | 0 | 0 | 19 | 0.0% |

**Legend:** MATCH = DB equals observed within ±$1 and `is_free` agrees, OR DB null and observed has no signal. DB_MISSING = DB null but page shows a numeric price. DB_WRONG = both have prices but they differ. FREE_MISMATCH = `is_free` flag disagrees with page. UNKNOWN = page didn't return price info or fetch failed (excluded from accuracy denominator).

## esplanade

**Takeaway:** No upcoming events sampled.

_No DB_MISSING / DB_WRONG / FREE_MISMATCH events. All sampled events are MATCH or UNKNOWN._

## sportshub

**Takeaway:** Sample of 20, accuracy 0.0% (denom 16). 16 DB_MISSING — page exposes a numeric price the scraper isn't capturing. 4 UNKNOWN — page didn't surface a clear price signal.

| Verdict | Title | DB price | DB is_free | Observed price | Observed notes | URL |
|---|---|---|---|---|---|---|
| DB_MISSING | KFF Singapore Badminton Open 2026 | null SGD | false | 30–1888 SGD | "Price S$" label: w.ticketmaster.sg only Price S$30 - S$1,888 View Pricing Ticket purchase limit 20 Terms & Conditions T | https://www.thekallang.com.sg/events/kff-singapore-badminton-open-2026?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |
| DB_MISSING | 2026 Jason Zhang FUTURE · LIVE—「Leave For 1982」World Tour – Singapore | null SGD | false | 158–348 SGD | "Price S$" label: via online and hotline Price S$158-S$348 View Pricing Terms & Conditions Terms & Conditions Ticket pur | https://www.thekallang.com.sg/events/2026-jason-zhang-future-live-leave-1982-world-tour-singapore?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |
| DB_MISSING | IVE WORLD TOUR &lt;SHOW WHAT I AM&gt; IN SINGAPORE | null SGD | false | 188–368 SGD | "Price S$" label: via online and hotline Price S$188 - S$368 View Pricing Ticket Purchase Limit Live Nation presale: 4 G | https://www.thekallang.com.sg/events/ive-world-tour-singapore?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |
| DB_MISSING | 2026 i-dle WORLD TOUR [Syncopation] | null SGD | false | 188–348 SGD | "Price S$" label: 5pm! Tickets are priced from $188 to $348. Singapore Indoor Stadium 13 Jun 2026, Saturday Buy Tickets  | https://www.thekallang.com.sg/events/2026-i-dle-world-tour-syncopation?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |
| DB_MISSING | Xinyao 44th Reunion Concert | null SGD | false | 50–90 SGD | "Price S$" label: ards via sistic.com.sg Price S$50 - S$90 View Pricing Terms & Conditions Terms & Conditions Doors Open | https://www.thekallang.com.sg/events/xinyao-44th-reunion-concert?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |
| DB_MISSING | AVENGED SEVENFOLD ASIA TOUR 2026 | null SGD | false | 128–258 SGD | "Price S$" label: 0AM onwards via online Price S$128 - S$258 View Pricing Ticket purchase limit 8 Terms & Conditions Ter | https://www.thekallang.com.sg/events/avenged-sevenfold-asia-tour-2026?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |
| DB_MISSING | LANY: soft world tour | null SGD | false | 10 SGD | Context-priced: for a non-refundable fee of S$10 per item. Please note that starting 1 July 2024, we will only accept VI | https://www.thekallang.com.sg/events/lany-soft-world-tour?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |
| DB_MISSING | Power Station “Life Goes On” World Tour – Singapore | null SGD | false | 178–258 SGD | "Price S$" label: via online and hotline Price S$178 - S$258 View Pricing Terms & Conditions Terms & Conditions Ticket p | https://www.thekallang.com.sg/events/power-station-life-goes-world-tour-singapore?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |
| DB_MISSING | Daniel Caesar - Son of Spergy Tour in Singapore | null SGD | false | 10 SGD | Context-priced: for a non-refundable fee of S$10 per item. Please note that starting 1 July 2024, we will only accept VI | https://www.thekallang.com.sg/events/daniel-caesar-son-spergy-tour-singapore?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |
| DB_MISSING | 2025-26 TREASURE TOUR [PULSE ON] IN SINGAPORE | null SGD | false | 178–368 SGD | "Price S$" label: via online and hotline Price S$178 - S$368 View Pricing Ticket Purchase Limit Weverse Presale: 4 Maste | https://www.thekallang.com.sg/events/2025-26-treasure-tour-pulse-singapore?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |
| DB_MISSING | Simple Plan “The Bigger Than You Think!” Tour | null SGD | false | 98–148 SGD | "Price S$" label: 1AM onwards via online Price S$98 - S$148 View Pricing Ticket purchase limit 6 Terms & Conditions Term | https://www.thekallang.com.sg/events/simple-plan-bigger-you-think-tour?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |
| DB_MISSING | EXO PLANET #6 - EXhOrizon in SINGAPORE | null SGD | false | 248–388 SGD | "Price S$" label: via online and hotline Price S$248 - S$388 View Pricing Ticket Purchase Limit Weverse Presale: 2 Live  | https://www.thekallang.com.sg/events/exo-planet-6-exhorizon-singapore?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |
| DB_MISSING | Laufey: A Matter of Time Tour in Singapore | null SGD | false | 10 SGD | Context-priced: for a non-refundable fee of S$10 per item. Please note that starting 1 July 2024, we will only accept VI | https://www.thekallang.com.sg/events/laufey-matter-time-tour-singapore?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |
| DB_MISSING | Ele Yan MOMENTⁿ 2026 World Tour - Singapore | null SGD | false | 178–338 SGD | "Price S$" label: via online and hotline Price S$178-S$338 View Pricing Terms & Conditions Terms & Conditions Event Time | https://www.thekallang.com.sg/events/ele-yan-momentn-2026-world-tour-singapore?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |
| DB_MISSING | G.E.M. I AM GLORIA World Tour 2.0 — Singapore | null SGD | false | 168–358 SGD | "Price S$" label: 17 March 2026, 11:59PM Price $168 - $358 View Pricing Ticket purchase limit Maybank Presale: 4 General | https://www.thekallang.com.sg/events/gem-i-am-gloria-world-tour-20-singapore?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |
| DB_MISSING | Dragon Boat Sprint @ The Kallang | null SGD | false | 10.9 SGD | Body $ scan: boat tryout and Kayak tryout $10.90 (after gst) Session Timings (24 May) for Dragon boat tryout and Kayak t | https://www.thekallang.com.sg/events/dragon-boat-sprint-kallang?utm_source=sgtoday&utm_medium=event_card&utm_campaign=sportshub |

## visitsg

**Takeaway:** Sample of 20, accuracy 0.0% (denom 1). 1 DB_MISSING — page exposes a numeric price the scraper isn't capturing. 19 UNKNOWN — page didn't surface a clear price signal.

| Verdict | Title | DB price | DB is_free | Observed price | Observed notes | URL |
|---|---|---|---|---|---|---|
| DB_MISSING | Ascent to the Bamboo Forest – A Dance Travelogue | null SGD | false | 17 SGD | Context-priced: brink of imminent loss. From S$17 Date Duration 60 minutes Venue Language(s) Age Rating General; 7 years | https://bookmyshow.sg/en/events/ASCENTBF?utm_source=sgtoday&utm_medium=event_card&utm_campaign=visitsg |
