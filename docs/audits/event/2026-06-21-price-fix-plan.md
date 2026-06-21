# Price Issues Fix Plan — 2026-06-21 audit re-run

**Scope:** 179 price issues across 11 sources from the 2026-06-21 re-run audit (`docs/audits/event/2026-06-21-rerun.md`). Excludes 305 `permanently_unverifiable` (mostly OnePA Incapsula + meetup Cloudflare — those are reach issues, not price extraction issues).

| Priority | Source | Cluster | Events | Type |
| -------- | ------ | ------- | ------ | ---- |
| **P0** | eventbrite | fee-inclusive vs cost-only divergence | 65 wrong + 1 free | Verifier-side (audit-prices.ts) |
| **P0** | esplanade | scraper missing price extraction | 48 missing + 8 wrong + 1 free | Scraper |
| **P1** | sportshub | multi-tier price tier mismatch | 19 wrong + 1 free | Scraper or verifier (TBD) |
| **P1** | luma | is_free=false on free approval-gated events | 9 free | Scraper |
| **P1** | mandai | page-text price not extracted | 6 missing + 1 wrong + 1 free | Scraper |
| **P1** | visitsg | venue JSON-LD price not extracted | 6 missing + 2 free | Scraper |
| **P2** | nparks | donation events / missed card price | 4 free | Scraper |
| **P2** | sentosa | "free admission" label not detected | 3 free | Scraper |
| **P2** | gbtb / onepa / sistic | small / negligible | 2 + 1 + 1 | Mix |
| **TOTAL** | | | **179 events** | |

**Projected impact**: ~170 / 179 events resolvable. Post-fix price accuracy projection:
- Eventbrite: 52.2% → ~95%+ (if verifier aligned)
- Esplanade: 5.0% → ~85%+
- SportsHub: 0.0% (re-run number) → ~95%
- Composite price: ~70% → ~95%

---

## P0a — Eventbrite fee-inclusive vs cost-only (65 wrong, 1 mismatch)

### Root cause

The scraper stores **cost-only** prices (from `ticket_classes[].cost.value` — the base ticket price the buyer sees). The audit verifier (`apps/scraper/scripts/audit-prices.ts:extractEventbrite()`) reads **fee-inclusive** prices (from `ticket_availability.minimum_ticket_price` — which includes Eventbrite's ~5-10% service fee). The diff is consistently the EB service fee.

**Per-event verification:**

| Event | DB (cost-only) | Verifier (fee-inclusive) | Diff |
| ----- | -------------- | ------------------------ | ---- |
| BUSINESS NETWORKING Singapore 2026 | 10-19 | 12.16-21.49 | +2.16/+2.49 (~10% fee) |
| Singapore Card Show June 2026 | 24.99-69.99 | 27.27-74.44 | +2.28/+4.45 (~10% fee) |
| TECHSPO Singapore 2026 | 27-997 | 0-1022.92 | min=0 from a free tier, max=+2.6% fee |

The scraper convention is correct — users see the cost on Eventbrite's listing card; the fee is added at checkout. The verifier is reading the wrong field.

**Outliers**: a few events ("Port to Pie" — DB 10.4-44.76 vs page 48-48) have wider gaps that look like genuine tier-mismatch (scraper may have grabbed a discontinued tier). These ~5 events need individual investigation but are not the dominant pattern.

### Fix (S, ~20 lines, audit-prices.ts only)

`apps/scraper/scripts/audit-prices.ts` `extractEventbrite()`:

```diff
- // Prefer ticket_availability (includes service fee — matches what users see at checkout)
- if (ta?.minimum_ticket_price?.value != null) {
-   return { min: ta.minimum_ticket_price.value / 100, max: ta.maximum_ticket_price.value / 100, ... }
- }
+ // Prefer ticket_classes[].cost.value (cost-only — what users see on the listing card,
+ // matching the scraper's convention at apps/scraper/src/sources/eventbrite.ts).
+ // ticket_availability includes EB service fee (~5-10%) which we treat as ENV/buyer-side
+ // markup, not part of "event price".
+ if (Array.isArray(ev?.ticket_classes) && ev.ticket_classes.length > 0) {
+   const costs = ev.ticket_classes
+     .map((tc: any) => tc.cost?.value ?? null)
+     .filter((v: number | null) => v != null) as number[];
+   if (costs.length > 0) {
+     return { min: Math.min(...costs) / 100, max: Math.max(...costs) / 100, ... };
+   }
+ }
+ // Fallback: ticket_availability when ticket_classes empty / unavailable.
+ if (ta?.minimum_ticket_price?.value != null) { ... }
```

### Tests

Add to `apps/scraper/tests/scripts/audit-prices.test.ts` (or create if missing):
- Eventbrite event with `ticket_classes: [{cost: {value: 1000}}, {cost: {value: 5000}}]` AND `ticket_availability: {minimum_ticket_price: {value: 1216}, maximum_ticket_price: {value: 5449}}` → extractor returns `min=10 max=50` (cost-only, NOT 12.16-54.49).
- Eventbrite event with only `ticket_availability` (no `ticket_classes`) → falls back to fee-inclusive.

### Complexity: S (~20 lines + 2 tests)

---

## P0b — Esplanade scraper price extraction (48 missing + 8 wrong + 1 free = 57)

### Root cause

The esplanade scraper (`apps/scraper/src/sources/esplanade.ts`) does not extract price from the source pages. Verifier finds prices via JSON-LD offers or "Tickets from $X" prose on every page. DB has `price_min = null` for 48 of 134 esplanade events.

**Per-event verification:**
- `LACUNA COIL Live in Singapore`: DB null, page `$8`
- `Time Out with Friends`: DB null, page `$5`
- `In The Lion City`: DB null, page `$4`
- 8 events have wrong prices — DB has higher tier (`Dracula 69`, `PLAY 25`, `UNDERTALE 78`) but page shows concession `Dracula 35, PLAY 5, UNDERTALE 38`. Scraper might be grabbing first-line price prose; page shows discounted member tier.

### Fix (M, ~80 lines, esplanade.ts + handler)

`apps/scraper/src/sources/esplanade.ts` — currently scrapes from JSS payload. Need to add price extraction:

1. **Phase 1: JSON-LD offers** — many esplanade pages emit `<script type="application/ld+json">` with `offers.lowPrice` / `highPrice`. Lift these into `price_min` / `price_max`.
2. **Phase 2: Labelled prose** — "Tickets from $X", "From SGD X", "$X - $Y". Match labelled prose with priority on first-occurring price after a "Price" / "Tickets" anchor.
3. **Phase 3: is_free detection** — "Free admission" / "Complimentary" / "Free Admission with Registration" → `is_free=true`.

Add `apps/scraper/src/lib/handlers/esplanade-price.ts` mirroring `sportshub-price.ts`:

```ts
export function extractEsplanadePrice(html: string): { min: number; max: number; currency: string; isFree: boolean } | null {
  // 1. JSON-LD offers
  const ld = extractJsonLdOffers(html);
  if (ld) return ld;
  // 2. "Price:" anchor or "Tickets from $X"
  const labelled = extractLabelledPrice(html);
  if (labelled) return labelled;
  // 3. Free admission marker
  if (/\b(?:free\s+admission|complimentary|no\s+charge)\b/i.test(stripped))
    return { min: 0, max: 0, currency: "SGD", isFree: true };
  return null;
}
```

For the 8 wrong-price events, the fix is likely picking the correct tier — investigate the JSON-LD structure of one ("Dracula" / "PLAY") to confirm whether page emits multi-tier offers.

### Tests

3-4 new tests in `apps/scraper/tests/sources/esplanade.test.ts`:
- Page with `<script ld+json> offers.lowPrice=8 highPrice=8` → DB price_min/max = 8.
- Page with "Tickets from $5" prose → 5-5.
- Page with "Free admission" → is_free=true.
- Multi-tier JSON-LD with $4.20 / $34.20 → both tiers captured.

### Complexity: M (~80 lines + 4 tests + integration)

---

## P1a — SportsHub price tier mismatch (19 wrong + 1 free = 20)

### Root cause (need confirmation)

Two sub-patterns observed:

**A. DB has wider range than page:**
- `MY CHEMICAL ROMANCE`: DB 148-408, page 8-408 (page has cheaper tier than DB top)
- `EXO PLANET #6`: DB 248-388, page 8-388 (page has cheaper tier than DB top)
- Looks like page now offers a `$8` "fan zone" / SRO tier that DB doesn't have.

**B. DB has range, page has only top tier:**
- `F-FOREVER 1st World Tour`: DB 178-398, page 398-398
- `Xinyao 44th Reunion Concert`: DB 50-90, page 90-90
- `MAMAMOO 2026`: DB 178-358, page 358-358
- Looks like cheaper tiers sold out / are hidden on the page, but DB has the original range.

### Investigation needed

Open 2-3 of these via CDP and compare:
1. Live JSON-LD `offers` vs scraper's `extractKallangPrice()` output
2. Is the verifier reading the same JSON-LD as the scraper, or different DOM?

Likely findings:
- Pattern A: scraper missed the $8 tier — extend extraction regex
- Pattern B: scraper stored ORIGINAL range; page now shows only top — DB is "correct" (event hasn't restocked tiers), but verifier sees current state. Out of scope for scraper fix; accept the divergence.

### Fix (TBD pending investigation)

If A is the pattern: extend `apps/scraper/src/lib/handlers/sportshub-price.ts` extraction regex to capture lower-tier prices (`$8`, `$10` — currently might filter as noise).

If B is the pattern: accept as "stale-but-correct" and update verifier to honour DB when DB range envelopes page's current visible tier.

### Complexity: S-M (depends on investigation outcome; ~30 lines fix + tests if A, no code change if B)

---

## P1b — Luma is_free for free approval-gated events (9 mismatch)

### Root cause

Luma stores `ticket_info.price = null` for approval-gated events (per CLAUDE.md). The scraper currently writes `is_free=false` for these. But for community meetups (Google I/O Extended, Hermes AI Agent Night, AWS Workshop, Codex Community Meetup, etc.), the events ARE free — the approval gate is for capacity / RSVP management, not payment.

Verifier (CDP) correctly identifies these as free; DB is wrong.

### Fix (XS, ~10 lines)

`apps/scraper/src/sources/luma.ts` price branch:

```diff
- if (ev.ticket_info?.price?.cents != null) {
-   price_min = ev.ticket_info.price.cents / 100;
-   price_max = price_min;
-   is_free = price_min === 0;
- }
+ if (ev.ticket_info?.price?.cents != null) {
+   price_min = ev.ticket_info.price.cents / 100;
+   price_max = price_min;
+   is_free = price_min === 0;
+ } else if (ev.ticket_info?.price === null && !ev.ticket_info?.requires_purchase) {
+   // Approval-gated event with no price → community meetup / free RSVP.
+   // Distinct from `requires_purchase=true` which means "approval needed,
+   // then pay" (genuinely paid; leave is_free=false).
+   is_free = true;
+ }
```

The exact field name (`requires_purchase` / `is_paid` / etc.) needs to be confirmed from luma's `__NEXT_DATA__` shape — read 2-3 raw event objects from the live page.

### Tests

`apps/scraper/tests/sources/luma.test.ts` — add:
- Event with `ticket_info: {price: null, requires_purchase: false}` → `is_free=true`.
- Event with `ticket_info: {price: null, requires_purchase: true}` → `is_free=false` (existing behaviour).
- Event with `ticket_info: {price: {cents: 0}}` → `is_free=true` (existing).
- Event with `ticket_info: {price: {cents: 1000}}` → `is_free=false`, price=10 (existing).

### Complexity: XS (~10 lines + 4 tests)

---

## P1c — Mandai page-text price extraction (6 missing + 1 wrong + 1 free = 8)

### Root cause

Mandai pages have prices in description body text: `"$50"`, `"$40-$46"`, `"$520"`. Current scraper (`apps/scraper/src/sources/mandai.ts`) doesn't extract these. `apps/scraper/src/lib/handlers/mandai-price.ts` exists but doesn't fire for these patterns.

The one wrong event (`Go Green SG: Mandai Boardwalk Digital Trail`: DB 10-10 vs page 50-50) suggests the scraper grabbed a $10 amount from somewhere (likely a "$10 voucher" mention) and the price_min is incorrect.

### Fix (S, ~40 lines)

Extend `apps/scraper/src/lib/handlers/mandai-price.ts` to:
1. Match labelled prose: "Price: $X", "From $X", "Admission: $X".
2. Match `$X - $Y` ranges.
3. Skip noise context: "voucher", "donation", "spend $", "minimum".

Reuse the `extractGenericFromHtml()` approach in `audit-prices.ts` which already handles these cases.

### Complexity: S (~40 lines + 4 tests)

---

## P1d — VisitSG venue JSON-LD price (6 missing + 2 free = 8)

### Root cause

VisitSG (STB) is a metadata aggregator. STB API doesn't carry prices reliably. The `enrichFromVenueJsonLd()` allow-list (`apps/scraper/src/sources/stb.ts`) currently lifts date+time from venue pages but not price.

**Per-event:**
- Peacock Power (NHB Peranakan Museum): page has `"$25/participant"` → DB null
- Minecraft Experience (Mandai): page has `"From $46"` → DB null
- Hiroshi Sugimoto (SAM): page has `"$15 / $20"` → DB null
- Dracula (Esplanade): page JSON-LD has `offers.lowPrice=50, highPrice=59.78 USD` → DB null

### Fix (S, ~30 lines)

Extend `enrichFromVenueJsonLd()` in `apps/scraper/src/sources/stb.ts`:

1. When the venue is in the allow-list (esplanade, gbtb, natgallery, sentosa, mandai, NHB), additionally extract `Event.offers` from JSON-LD and lift `lowPrice` / `highPrice` into `price_min` / `price_max`.
2. Currency conversion: when JSON-LD offers are USD (like Dracula), convert to SGD via a fixed rate (or flag as `currency='USD'` for downstream conversion).

Note: this fix depends on the per-venue scrapers also extracting price (P0b for esplanade, P1c for mandai), so visitsg's JSON-LD lift is a fallback.

### Complexity: S (~30 lines + tests)

---

## P2a — NParks donation events + missed card prices (4 mismatch)

### Two distinct patterns

**A. Donation event tagged as paid (2 events):**
- `Donation of $300 per tree: Plant-A-Tree Programme` — DB has `price_min=300, price_max=300, is_free=false`. Page tags as `Free Admission` because the $300 is a donation, not a fee.

**Fix**: detect "donation" / "per tree" / "contribution" prose in title or description → set `is_free=true`, but preserve `price_min/max` for display ("Donate $X").

**B. Card missed paid event (2 events):**
- `June School Holiday Programmes`: DB free, page 60-72
- `Cyanotype Printing`: DB free, page 300-300

**Fix**: NParks scraper missed the price on the listing card. The `event-card-type-cost` pill should be parsed — current logic at `apps/scraper/src/sources/nparks.ts:175-189` does try to extract but apparently misses these. Confirm by reading the card HTML for these 2 events and patching the regex.

### Complexity: S (~30 lines + 2 tests for each pattern)

---

## P2b — Sentosa "Free admission" detection (3 mismatch)

### Root cause

All 3 events are free outdoor festival activities ("Movies by the Beach", "Coastes Fun on the Beach"). DB `is_free=false, price_min=null`. Verifier (CDP retry) found via festival-range marker. Source page likely has "Free admission" / "No tickets required" prose that the scraper isn't detecting.

### Fix (XS, ~10 lines)

Sentosa scraper — add free-text detection to `apps/scraper/src/sources/sentosa.ts`:

```ts
const isFree = /\b(?:free\s+admission|no\s+(?:ticket|charge)|complimentary|free\s+to\s+attend)\b/i.test(
  (ev.description ?? "") + " " + (ev.eventName ?? "")
);
```

Currently the scraper has a `descLower.includes("free")` check at line ~347, but it's too loose (matches "free shipping" / "feel free") — tighten with the regex above.

### Complexity: XS (~10 lines + 3 tests)

---

## P2c — Small / negligible (gbtb 2 free, onepa 1 free, sistic 1 wrong)

Each is 1-2 events. Worth investigating individually but low impact on overall accuracy. Defer until P0 / P1 ship and audit re-runs to confirm these aren't side-effects of upstream fixes.

---

## Execution order recommendation

1. **P0a — Eventbrite verifier alignment** (S, 1 file change in `audit-prices.ts`). 65 events resolved.
2. **P0b — Esplanade scraper price** (M, new handler). 56 events resolved.
3. **P1b — Luma is_free** (XS, 1 line). 9 events resolved.
4. **P1c — Mandai price extraction** (S). 8 events resolved.
5. **P1d — VisitSG venue JSON-LD** (S, fold into existing `enrichFromVenueJsonLd`). 8 events resolved.
6. **P1a — SportsHub investigation** (TBD). 20 events.
7. **P2a — NParks donation + cards** (S). 4 events resolved.
8. **P2b — Sentosa free admission** (XS). 3 events.
9. **P2c — odds and ends** (XS). 4 events.

**Estimated PR breakdown:** 1 verifier-only PR (P0a) + 6-7 source-fix PRs (P0b / P1b-d / P1a / P2a / P2b) + 1 catch-up PR.

**Total addressable**: ~170 / 179 events. Post-fix price accuracy projection: ~70% → ~95%+.
