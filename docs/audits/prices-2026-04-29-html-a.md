# Price audit slice A — 2026-04-29

Sampled up to 20 upcoming events per source from `events` (random selection from a 200-row upcoming window), fetched the live page, and compared DB price fields against what the page reports. Tolerance: ±1 SGD.

Sources covered: **natgallery** (has price extractor — verifying), **nparks** (DB lacks price column today), **gbtb** (DB lacks price column today).

## Summary

| Source | Sampled | MATCH | DB_MISSING | DB_WRONG | FREE_MISMATCH | UNKNOWN | Accuracy |
|---|---:|---:|---:|---:|---:|---:|---:|
| natgallery | 12 | 1 | 8 | 0 | 0 | 3 | 11.1% |
| nparks | 20 | 18 | 1 | 0 | 0 | 1 | 94.7% |
| gbtb | 16 | 3 | 7 | 0 | 0 | 6 | 30.0% |

**Legend:** MATCH = DB equals observed within ±$1 and `is_free` agrees, OR both agree no price exists. DB_MISSING = DB null/no price, page shows a numeric price. DB_WRONG = both have prices that differ > $1. FREE_MISMATCH = `is_free` flag disagrees with page. UNKNOWN = page didn't expose price info or fetch failed (excluded from accuracy denominator).

## natgallery

| Verdict | Title | DB price | DB is_free | Observed | Observed is_free | Notes | URL |
|---|---|---|---|---|---|---|---|
| DB_MISSING | 'F is for…" Reading Club \| Fear No Power Reading Club with The Motley Kolektif | null SGD | false | 15–20 SGD | false | Ticket block: $20 per pax (Standard), $15 per pax (Concession, use promo code FISFOR ) \| This ticket is for all th… | https://www.nationalgallery.sg/sg/en/workshops/F-is-for-Reading-Club-Fear-No-Power-Reading-Club-with-The-Motley-Kolektif.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=natgallery |
| DB_MISSING | GalleryToddlers! | null SGD | false | 15 SGD | false | Ticket block: $15 (per adult-child pair) \| Suitable for children aged 2-3 years old | https://www.nationalgallery.sg/sg/en/workshops/gallery-toddlers.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=natgallery |
| DB_MISSING | Insider Series \| Panel Discussion: Can a Machine Be an Artist? [Members Exclusi | null SGD | false | 2 SGD | false | Ticket block: $2 (Insiders) | https://www.nationalgallery.sg/sg/en/talks/Insider-Series-Panel-Discussion-Can-a-Machine-Be-an-Artist.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=natgallery |
| DB_MISSING | Members’ Exclusive \| Guided Tour at the Heritage Conservation Centre | null SGD | false | 25 SGD | false | Ticket block: $25 per pax | https://www.nationalgallery.sg/sg/en/guided-tours/Insider-Exclusive-HCC-Tour.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=natgallery |
| DB_MISSING | Curator Tour \| He Xiangning: Ink & Intent | null SGD | false | 50–55 SGD | false | Ticket block: $55 (Standard) and $50 (Concession) | https://www.nationalgallery.sg/sg/en/guided-tours/Curator-Tour-He-Xiangning-Ink-and-Intent.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=natgallery |
| DB_MISSING | Let’s Create! Chinese Ink Workshop | null SGD | false | 20 SGD | false | Body $: or Art Education (Expression Workshop) S$20, per participant. (This is an adult- | https://www.nationalgallery.sg/sg/en/workshops/Lets-create.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=natgallery |
| DB_MISSING | Messy Morning for the Little Ones | null SGD | false | 20 SGD | false | Ticket block: $20 (per parent-child pair) \| Suitable for children below 5 years old | https://www.nationalgallery.sg/sg/en/workshops/Messy-Morning-for-the-Little-Ones.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=natgallery |
| DB_MISSING | Slow Art with Friends (Guided) | null SGD | false | 8 SGD | false | Ticket block: $8 per pax, a General Admission ticket is required for this programme | https://www.nationalgallery.sg/sg/en/guided-tours/Slow-Art-with-Friends-Guided.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=natgallery |

### Takeaways

- Weak: 11.1% accuracy — needs parser work.
- DB_MISSING 8/12: scraper isn't pulling visible $ amounts.
- natgallery has an active price extractor (Ticket Information block); body-grep fallback should rarely trigger.

## nparks

| Verdict | Title | DB price | DB is_free | Observed | Observed is_free | Notes | URL |
|---|---|---|---|---|---|---|---|
| DB_MISSING | Nature Keeper Programme A: Introduction to Rainforests | null SGD | false | 55.05 SGD | false | cost pill: WORKSHOP \| ONE-OFF $55.05 | https://www.nparks.gov.sg/visit/events/event-detail/NKP26_03/1794_Nature-Keeper-Programme-A-Introduction-to-Rainforests?utm_source=sgtoday&utm_medium=event_card&utm_campaign=nparks |

### Takeaways

- Healthy: 94.7% accuracy on 19 judgable events.
- nparks DB stores no price today (only is_free). DB_MISSING here = candidates for a new parser using the event-card-type-cost pill.

## gbtb

| Verdict | Title | DB price | DB is_free | Observed | Observed is_free | Notes | URL |
|---|---|---|---|---|---|---|---|
| DB_MISSING | Singapore Garden Festival | null SGD | false | 12–49 SGD | false | "From $12" pattern; snippet: (Last admission 9.30pm) Admission From $12 Friends of the Gardens enjoy 35% off | https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/singapore-garden-festival.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=gbtb |
| DB_MISSING | Get Crafty! - Tulip Necklace by Happy Hands Can | null SGD | false | 13.5–15 SGD | false | Body $: ion per participant: 15min Activity Fee $15* (Fee is inclusive of activity mater | https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/get-crafty-tulip-necklace-by-happy-hands-can.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=gbtb |
| DB_MISSING | Get Crafty! - Hydrangea Bag Charm by Macramenian | null SGD | false | 13.5–15 SGD | false | Body $: ion per participant: 15min Activity Fee $15* (Fee is inclusive of activity mater | https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/get-crafty-hydrangea-bag-charm-by-macramenian.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=gbtb |
| DB_MISSING | Mindful Growth: Our Family Mental Wellness Workshop | null SGD | false | 3–15 SGD | false | Body $: , 30 May 2026 2.00pm – 4.00pm Admission $15 per pair (1 Parent & 1 Child) $5 per | https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/mindful-growth-our-family-mental-wellness-workshop.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=gbtb |
| DB_MISSING | Get Crafty! – Hydrangea Clay Painting by Tippsyfingers | null SGD | false | 13.5–15 SGD | false | Body $: ion per participant: 15min Activity Fee $15* (Fee is inclusive of activity mater | https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/get-crafty-hydrangea-clay-painting-by-tippsyfingers.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=gbtb |
| DB_MISSING | Get Crafty! - Tulip Lamp by Tippsyfingers | null SGD | false | 13.5–15 SGD | false | Body $: ion per participant: 15min Activity Fee $15* (Fee is inclusive of activity mater | https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/get-crafty-tulip-lamp-by-tippsyfingers.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=gbtb |
| DB_MISSING | Get Crafty! – Tulip Cup Holder by Happy Hands Can | null SGD | false | 13.5–15 SGD | false | Body $: ion per participant: 15min Activity Fee $15* (Fee is inclusive of activity mater | https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/get-crafty-tulip-cup-holder-by-happy-hands-can.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=gbtb |

### Takeaways

- Weak: 30.0% accuracy — needs parser work.
- DB_MISSING 7/16: scraper isn't pulling visible $ amounts.
- UNKNOWN 6/16: many pages don't expose price clearly.
- gbtb DB stores no price today. DB_MISSING here = candidates for description-text price extraction.
