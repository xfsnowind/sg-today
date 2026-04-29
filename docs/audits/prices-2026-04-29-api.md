# Price accuracy audit (API slice) — 2026-04-29

Sampled up to 20 upcoming events per source from `events`, fetched the live page (or Eventbrite API when available), and compared DB price fields against observed values. Tolerance: ±1 SGD.

## Summary

| Source | Sampled | MATCH | DB_MISSING | DB_WRONG | FREE_MISMATCH | UNKNOWN | Accuracy |
|---|---:|---:|---:|---:|---:|---:|---:|
| eventbrite | 20 | 0 | 9 | 0 | 0 | 11 | 0.0% |
| meetup | 20 | 7 | 0 | 0 | 0 | 13 | 100.0% |
| sistic | 20 | 0 | 0 | 0 | 0 | 20 | n/a |

**Legend:** MATCH = both null/free, OR DB price within ±$1 of observed AND is_free agrees. DB_MISSING = DB null but observed has a numeric price. DB_WRONG = both have prices but differ >$1. FREE_MISMATCH = is_free flag disagrees. UNKNOWN = fetch failed or no extractable price (excluded from accuracy denominator).

## eventbrite

| Verdict | Title | DB price | DB is_free | Observed price | Observed notes | URL |
|---|---|---|---|---|---|---|
| DB_MISSING | Model Audition: Open Casting Call in Singapore | null SGD | false | 5 SGD | EB API: min=5 max=5 cur=SGD free=false | https://www.eventbrite.sg/e/1985884877126?aff=sgtoday&utm_source=sgtoday&utm_medium=event_card&utm_campaign=eventbrite |
| DB_MISSING | Singles Lunch + Discussion on the Singapore medical insurance landscape. | null SGD | false | 16.82 SGD | EB API: min=16.82 max=16.82 cur=SGD free=false | https://www.eventbrite.sg/e/1988265030228?aff=sgtoday&utm_source=sgtoday&utm_medium=event_card&utm_campaign=eventbrite |
| DB_MISSING | FIF SINGAPORE NATIONAL 2026 | null SGD | false | 35.44–209.88 SGD | EB API: min=35.44 max=209.88 cur=SGD free=false | https://www.eventbrite.sg/e/1985188043879?aff=sgtoday&utm_source=sgtoday&utm_medium=event_card&utm_campaign=eventbrite |
| DB_MISSING | Heritage Stories At The Singapore Botanic Gardens | null SGD | false | 53.49 SGD | EB API: min=53.49 max=53.49 cur=SGD free=false | https://www.eventbrite.sg/e/1986489165569?aff=sgtoday&utm_source=sgtoday&utm_medium=event_card&utm_campaign=eventbrite |
| DB_MISSING | Earth, Wind & Fire Experience by Al McKay: Live in Singapore 2026 | null SGD | false | 154.62–268.74 SGD | EB API: min=154.62 max=268.74 cur=SGD free=false | https://www.eventbrite.sg/e/1983329737635?aff=sgtoday&utm_source=sgtoday&utm_medium=event_card&utm_campaign=eventbrite |
| DB_MISSING | Professional Business Networking Session with BNI Ambitious Singapore | null SGD | false | 67.12 SGD | EB API: min=67.12 max=67.12 cur=SGD free=false | https://www.eventbrite.sg/e/1987796548988?aff=sgtoday&utm_source=sgtoday&utm_medium=event_card&utm_campaign=eventbrite |
| DB_MISSING | Botanical Postcard Design & Painting w. Watercolour Illustration (Sat-Sun) | null SGD | false | 55.59 SGD | EB API: min=55.59 max=55.59 cur=SGD free=false | https://www.eventbrite.sg/e/1984123995281?aff=sgtoday&utm_source=sgtoday&utm_medium=event_card&utm_campaign=eventbrite |
| DB_MISSING | Professional Business Networking Session with BNI Ambitious Singapore | null SGD | false | 67.12 SGD | EB API: min=67.12 max=67.12 cur=SGD free=false | https://www.eventbrite.sg/e/1142164196859?aff=sgtoday&utm_source=sgtoday&utm_medium=event_card&utm_campaign=eventbrite |
| DB_MISSING | Morning Business Networking Event (In-Person) | null SGD | false | 69.22–104.84 SGD | EB API: min=69.22 max=104.84 cur=SGD free=false | https://www.eventbrite.sg/e/784780458477?aff=sgtoday&utm_source=sgtoday&utm_medium=event_card&utm_campaign=eventbrite |

### Takeaways — eventbrite

- 0/9 verifiable rows match: every paid event whose price the per-event Eventbrite API exposes (`ticket_availability.minimum_ticket_price`) has **null** `price_min`/`price_max` in our DB. Concrete impact: events priced $5–$269 SGD all show as priceless in the UI.
- Root cause is structural, not a parsing bug: `apps/scraper/src/sources/eventbrite.ts` calls `https://www.eventbriteapi.com/v3/destination/search/` without `expand=ticket_availability`, so the bulk listing response omits the price block. The per-event extractor at line 148 reads `eb.ticket_availability?.minimum_ticket_price?.major_value`, but that path is always undefined in the search payload.
- Fix: either add `expand: "ticket_availability"` to the search request body, or do a per-event `GET /v3/events/{id}/?expand=ticket_availability` enrichment pass for events with non-trivial prices. The 9 DB_MISSING rows in this sample all became MATCH-eligible the moment the audit hit the per-event API.
- 11 UNKNOWN rows are likely EB API failures during this audit (rate limit, transient 4xx, or events the audit couldn't enrich) — they don't disprove DB correctness, just mean we couldn't verify them in this run.

## meetup

_No DB_MISSING / DB_WRONG / FREE_MISMATCH — all sampled events match or were UNKNOWN._

### Takeaways — meetup

- Healthy: 100.0% accuracy on the 7 verifiable rows. All 7 had `is_free=true` in DB and the audit confirmed the live page had `feeSettings.amount=0` or `offers.price=0` / no fee block + "free" keyword — `is_free` flag and price agree.
- 13 UNKNOWN rows had no JSON-LD `offers`, no inline `feeSettings`, and no clear "free" keyword in HTML — Meetup increasingly renders that data via React state hydration, so the public HTML is opaque. Result is "could not verify", not "wrong".
- Recommended next step: tap the Meetup GraphQL endpoint (used by their own UI) to get authoritative price + currency, similar to what we already do for Eventbrite via per-event API.

## sistic

_No DB_MISSING / DB_WRONG / FREE_MISMATCH — all sampled events match or were UNKNOWN._

### Takeaways — sistic

- All 20 samples returned UNKNOWN — sistic.com.sg is a client-rendered SPA (Next.js/React); the server HTML no longer contains `product:price:amount` meta tags, JSON-LD offers, or "From SGD NN" text. The extractor needs a different signal source (sistic public API endpoint, or headless rendering) to verify prices live.
- This audit cannot judge sistic accuracy from public HTML; trust in the scrape-time API values is the only path until a verification channel is added.
- Note: 100% of sampled rows have non-null `price_min`/`price_max` in DB (sample mean ≈$48–228 SGD), so the scrape-time pipeline is populating prices — only post-hoc verification is the blocker.
