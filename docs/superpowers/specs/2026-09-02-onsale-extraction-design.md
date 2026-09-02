# thekallang On-Sale Extraction Design

Issue: [#61](https://github.com/xfsnowind/sg-today/issues/61)
Date: 2026-09-02
Status: approved for implementation (after #60)

Extract ticket-release times from thekallang.com.sg concert detail pages, so
the site can alert users **before** the scramble. Sibling spec:
`2026-09-02-concert-section-and-on-sale-design.md` (#60).

---

## 1. Why this is not optional

#60 sources release times from SISTIC. This spec covers thekallang
(source name `sportshub`). Measured overlap — SISTIC crawled in full
(343/343 rows) against thekallang's 34 future shows — **thekallang-unique:
27/34 = 79%**.

These 18 acts exist **only** on thekallang, absent from SISTIC entirely:

`BTS` `Bruno Mars` `Jay Chou` `The Weeknd` `BIGBANG` `Stray Kids` `ENHYPEN`
`NCT 127` `ITZY` `Maroon 5` `Post Malone` `YOASOBI` `Westlife` `BABYMONSTER`
`Guns N' Roses` `LANY` `Wave To Earth` `Avenged Sevenfold`

They are stadium- and indoor-arena-scale shows ticketed through
**Ticketmaster SG**, not SISTIC. SISTIC skews to local theatres and
mid-size venues (SSO concerts, local singers, plays). The two sources
**barely intersect**.

**So #60 alone leaves the original intent unmet for exactly the concerts where
it matters most** — BTS sells out in minutes; an SSO concert does not. Both of
the currently-live future releases (BIGBANG 2026-09-03, Bruno Mars 2026-09-11)
are thekallang-unique.

## 2. Data basis (measured 2026-09-02)

| Metric | Measured |
| --- | --- |
| thekallang future shows | 34 |
| **with a structured ticketing block** | **27 / 34 = 79%** |
| with a **future** release time | 2 / 34 = 6% |
| classified `music` by `categorizeEvent` | 24 / 34 (gate usable; see #63) |

Live future releases, proving this is not a feature that never fires:

- **BIGBANG** (18 Oct show) → opens **2026-09-03 16:00**
- **Bruno Mars** (2027-04-13) → presale **09-11 12:00**, general **09-14 10:00**

The low future-release share (6%) is the **correct steady state** — most shows
opened long ago — not missing data.

Representative block (The Weeknd, 2026-10-02):

```
Artist Presale      Start: 18 May 2026 : 10AM   End: 18 May 2026 : 11PM
VISA Presale        Start: 19 May 2026 : 12PM
Trip.com Presale    Start: 20 May 2026 : 12PM
Live Nation Presale Start: 20 May 2026 : 2PM
General Sale        Start: 21 May 2026 : 12PM
```

## 3. Retrieval: server-side HTML parsing, no browser

Phase 0 probing is **complete**. Conclusion: **no headless rendering and no
internal API — parse the static HTML, but extract text with `textContent`
semantics.**

| Probe | Result |
| --- | --- |
| AEM `.model.json` / `.infinity.json` / `.1.json` / `/jcr:content.json` | all **404** (sealed) |
| page XHR/fetch data requests | **none** — only ads/analytics (GA, TikTok, LinkedIn, Qualtrics) |
| static HTML contains `Start:` | ✅ **8 occurrences** |
| rendered `body.innerText` contains `Start:` | ❌ **0** |
| rendered `body.textContent` contains `Start:` | ✅ **4** |

### 🚨 Root cause: the data lives in a hidden tab panel

The BTS page has six tabs: `About` / **`Booking & Pricing`** /
`Schedule & Seating Plan` / `Event Policies` / `Getting There` /
`Ticket Prices`. Release info sits in **`Booking & Pricing`**, whose panel
carries the `hidden` attribute.

- `innerText` **omits text in hidden elements** → 0 found
- `textContent` returns all DOM text → 4 found

This is why earlier extraction attempts reported "BTS has no ticketing
block". The site had the data all along; the **text-extraction method** was
wrong. (It was not a parsing failure and not a missing block.)

### Consequences for implementation

- ✅ `sources/sports-hub.ts` stays **pure fetch**, honouring the CLAUDE.md
  rule that scrapers are thin
- ✅ no rendering cost, no CI flakiness
- ⚠️ the HTML→text step must **not** skip nodes by `hidden` / `aria-hidden`,
  or it silently drops the entire ticketing panel

## 4. Hazards

### 4.1 🚨 Cross-page bleed — highest risk

The LANY blurb (`Mastercard Presale starts 25 March…`) appears on **13/14**
**unrelated** pages, including a pickleball series and a tennis open. A
"related events" carousel injects the LANY card into every page's DOM and the
shared `externalRedirectModal` blob.

**A naive scraper would stamp LANY's release dates onto dozens of events, with
tests green and the digest green — because the field has a value.** That is
far worse than an empty field.

**Mitigation.** Cut the carousel positionally (own body first, carousel last).
Markers: `You may also like` / `Related Events` / `Other Events` /
`More Events` / `Explore More` / `Similar Events` / `Upcoming Events`.

**Required guard test**: feed a full page including the carousel; assert the
extraction contains **no other event's** release dates.

DeepSeek cannot help here — the text must be clean *before* the model sees it,
or the model simply confirms contaminated input.

### 4.2 Multiple tiers, and per-show releases

BIGBANG's two performances have independent release dates
(`17 October Show` / `18 October Show`). One `on_sale_at` column cannot hold
that.

**Mitigation.** `on_sale_at` stores the **earliest future tier** (the next
moment the user must act); the full ladder goes to `on_sale_tiers jsonb`.

### 4.3 Why DeepSeek rather than regex

Three hand-written regex passes were attempted during research; each leaked:

- missed the comma date form (`Start: 11 September 2026, 12PM` vs
  `Start: 18 May 2026 : 10AM`) — which **under-reported 27 shows as 17**
- tier labels are wildly divergent: `Artist Presale`, `VISA Presale`,
  `Trip.com Presale`, `UOB Visa Cards Presale`, `STAY 6TH GENERATION PRESALE`,
  `KrisFlyer Priority Sale`, `Nightrain Presale`, `ENGENE MEMBERSHIP PRESALE`,
  `Spotify Presale`, `ARMY Membership Presale`
- per-show nesting (`17 October Show:` with tiers beneath) resists regex

Hand the cleaned text to DeepSeek for structured JSON, mirroring the existing
`date-handler.ts` chain (DB rules → shared parsers → per-source handlers →
DeepSeek fallback).

## 5. Cost control

Requirement: an event already processed must not be re-sent to DeepSeek.

```sql
create table if not exists deepseek_onsale_cache (
  source          text not null,
  raw_text_hash   text not null,   -- sha256(source || NUL || onsaleSignature(body))
  raw_text_sample text not null,   -- first 500 chars, for human audit
  on_sale_at      timestamptz,
  on_sale_tiers   jsonb,
  confidence      integer not null,
  created_at      timestamptz not null default now(),
  last_hit_at     timestamptz not null default now(),
  hit_count       integer not null default 1,
  primary key (source, raw_text_hash)
);
```

### 5.1 Content hash, not an event-level "processed" flag

| Approach | Saves money | When upstream adds info |
| --- | --- | --- |
| event-level "processed" mark | ✅ | ❌ **missed permanently** — 7 of the 34 shows currently have no ticketing block, and promoters routinely add one later |
| **content hash (chosen)** | ✅ | ✅ text changes → re-extract automatically |

Unchanged text → cache hit at **zero cost**; a promoter appending a presale
tier changes the hash and triggers re-extraction.

### 5.2 🚨 Hash input = `onsaleSignature(body)` — full-text semantic lines

Not the whole description, and **not a sliced-out ticketing block**. Both
alternatives were measured and rejected.

**Rejected A — hash the whole description.** Two runs the same day showed
**15% churn (5/34)**. The source was the `Give Feedback` widget: lazily
rendered, present on 29 pages in run 1 and 32 in run 2, unrelated to event
content. Over ten thousand characters differing by 14 (` Give Feedback`),
similarity 0.999 — yet a completely different hash. Cost: ~150 concerts × 15%
≈ **22 wasted calls per day**.

**Rejected B — hash a sliced ticketing block.** **6/34 pages sliced to an
empty string**, all sharing hash `e3b0c44298fc1c14` (sha256 of ""). BTS was
among them **while genuinely carrying 4 release times**. Failure chain:

```
extraction fails → empty signature → constant hash → permanent cache hit
                → DeepSeek never called again
                → that event's future release info is never read
```

**Entirely silent** — it presents as "high cache hit rate, great savings",
with the digest green, tests green, and a flattering token bill. Root cause:
**hashing the extraction *result* lets a bug in the extractor masquerade as
"content unchanged"** — strictly worse than double-billing.

**✅ Chosen — `onsaleSignature(body)`.** No block-boundary detection. Extract
fragments matching these keywords from the full body and join them:

`Start:` / `End:` / `Presale` / `Pre-sale` / `General Sale` / `Public Sale` /
`General On-sale` / `Ballot` / `Priority Sale` / `On Sale`

| Check | A (whole) | B (block) | **✅ X** |
| --- | --- | --- | --- |
| ticketing info missed | 0 / 34 | 1 / 34 (BTS lost 4) | **0 / 34** |
| two-run hash churn | 5 / 34 (15%) | 0 / 34 | **0 / 34** |
| empty signature (freezes failure) | 0 / 34 | 6 / 34 | **0 / 34** |

X fixes churn and omission together: `Give Feedback` carries no on-sale
keyword and is **excluded by construction**. Keep a noise filter as a second
line anyway: `Give Feedback` / `opens in a new tab` / `OK, Thanks` /
`Privacy & Cookie`.

### 5.3 Two hard rules

1. 🚨 **Never cache an empty signature.** "Genuinely no ticketing info" and
   "extraction failed" are indistinguishable, and caching freezes the failure
   forever. Empty signature → skip the cache, retry next run.
2. 🚨 **Consistency guard.** Assert that `Start:` occurrences in the raw HTML
   **equal** those in the signature. Any shortfall fails immediately — this is
   precisely the check that caught BTS losing 4.

### 5.4 Two cache invariants (copy from `docs/data-pipeline.md` §3)

1. **Write `created_at` explicitly on every upsert.** The column default fires
   only on INSERT, so a conflicting upsert keeps the original value and an
   expired row can never be revived.
2. **Cache confirming answers too**, not only corrections — caching only
   corrections **is** the bug that re-billed 89% of suspicious events every
   run. A verdict of "this page genuinely has no release info" must be cached.

   ⚠️ Reconciling with rule 1 above: **"confirmed none" is cached; "extraction
   failed" is not.** They must be distinguishable — a non-empty signature whose
   DeepSeek verdict is "no release info" caches; an empty signature (suspected
   parse failure) does not.

### 5.5 TTL

**Do not copy `CACHE_TTL_DAYS = 60`.** Once a release time has passed it is
immutable history. Use `ONSALE_CACHE_TTL_DAYS = 365` (matching the category
cache); at 60 days the system would pointlessly re-extract settled facts.

### 5.6 Additional gates

- Extract only for events whose category includes `music` **and**
  `start_time > now()` (24/34 measured hit rate; see #63 — fixed in `6f5b37c2`)
- Reuse the existing rate budget (`DETAIL_BATCH_SIZE`, `MAX_DETAIL_FETCHES`);
  do not double the detail request volume
- Count DeepSeek calls in `deepseek-stats.ts` so they land in the digest's
  token table

## 6. Implementation phases

### Phase 0 — feasibility ✅ complete
- [x] AEM endpoint probe → all 404
- [x] network analysis → no data API
- [x] **conclusion: parse static HTML server-side; data sits in a hidden tab,
      requiring `textContent` semantics**

### Phase 1 — text retrieval, attribution, signature
- [ ] `lib/kallang-detail.ts`: HTML → text, **without filtering on `hidden`**
- [ ] strip the related-events carousel
- [ ] `onsaleSignature(body)`: full-text on-sale line extraction
- [ ] 🚨 guard: page with carousel → no other event's release dates
- [ ] 🚨 consistency guard: `Start:` count in HTML == count in signature
- [ ] 🚨 idempotence: two fetches of one page → identical hash
- [ ] fixtures: BTS (hidden tab, 4 tiers), The Weeknd (5 tiers), BIGBANG
      (per-show), Bruno Mars (comma form), Jay Chou (KrisFlyer oddity), and a
      page with no ticketing block

### Phase 2 — DeepSeek extraction + cache
- [ ] migration for `deepseek_onsale_cache`
- [ ] `lib/onsale-extract.ts`: cache lookup → miss → DeepSeek → write back
- [ ] empty signature not cached; "confirmed none" cached
- [ ] tests: identical text twice issues **no** second DeepSeek request;
      changed text re-extracts; `created_at` written explicitly each time

### Phase 3 — persistence
- [ ] `events` gains `on_sale_tiers jsonb` (`on_sale_at` comes from #60)
- [ ] `on_sale_at` = earliest **future** tier
- [ ] timezone: `12PM` in prose is SGT; go through `lib/sgt-time.ts`;
      **never** `new Date(str)`

### Phase 4 — presentation and alerting
- [ ] badge extends from "On sale" to "Tickets open <date>"
- [ ] `/concerts` gains an "opening soon" filter
- [ ] digest email gains a "releases in the next 7 days" section
      (**only meaningful once this spec ships** — #60's SISTIC data cannot
      support it)

## 7. Acceptance criteria

- [ ] 🚨 cross-page bleed guard test exists and passes
- [ ] 🚨 **BTS's 4 release tiers captured correctly** (hidden tab; an
      `innerText` approach loses all of them)
- [ ] 🚨 no page produces an empty signature; empty signatures never cached
- [ ] 🚨 consistency guard exists and passes
- [ ] 🚨 two fetches of one page yield an identical hash
- [ ] **live rows with a future `on_sale_at`** (at minimum BIGBANG and
      Bruno Mars are known to qualify)
- [ ] repeat run on unchanged text → **0** DeepSeek calls (verify via the
      digest token table)
- [ ] all four fixture shapes correct: multi-tier, per-show, comma form,
      hidden tab
- [ ] timezone: spot-check 2 shows against the official pages
- [ ] `sources/sports-hub.ts` **still pure fetch** (no renderer introduced)
- [ ] digest shows the "next 7 days" section
- [ ] `/sg-today-precommit-checks` green

## 8. Risks

- 🚨 **Cross-page bleed** (§4.1) — highest risk; writes **wrong** data, not
  absent data
- 🚨 **Silently never updating** (§5.2) — if the hash input depends on
  successful slicing, an extractor bug freezes the hash (measured: 6/34 empty),
  so new release info is never read, disguised as a healthy cache hit rate
- 🚨 **The `innerText` trap** (§3) — release data sits in a `hidden` panel; any
  visibility-filtered text extraction **silently loses all ticketing info**
- **Hash churn** — hashing the whole description makes the cache useless and
  burns tokens daily (measured 15%)
- **Misclassification** — see #63 (fixed in `6f5b37c2`). Without it,
  `Maroon 5 Asia 2027` never passes the `music` gate
- **Legal** — reading extra fields from an **already-onboarded** source needs
  no new review. But introducing Ticketmaster SG / Live Nation SG as **new
  sources** (they alone carry a true "on sale soon" state) **must** first clear
  the §0 HARD GATE in [#12](https://github.com/xfsnowind/sg-today/issues/12)
  (robots.txt, ToS, risk tiering)
- **Polite crawling** — honour the existing rate budget

## 9. Dependencies

- **Requires: [#60](https://github.com/xfsnowind/sg-today/issues/60)** —
  `on_sale_at`, the `/concerts` route, and the badge component all originate
  there
- **Requires: [#63](https://github.com/xfsnowind/sg-today/issues/63)** — fixed
  in `6f5b37c2`; the `music` gate would otherwise skip some headliners

## 10. Open question

Only `on_sale_at` (earliest future tier) is surfaced in the UI. Whether the
full `on_sale_tiers` ladder is *displayed* — "Mastercard presale 25 Mar,
general sale 27 Mar" — or merely stored for auditing is deferred to Phase 4,
once real data is visible in the admin panel.

---

<sub>Research: 2026-09-02. thekallang's 34 future shows rendered individually
with Playwright; two same-day runs compared byte-for-byte for hash stability
(whole description 15% churn; block-slice approach 6/34 empty signatures with
BTS losing 4 tiers; approach X clean on all three checks); AEM endpoints and
network traffic probed to settle the retrieval method.</sub>
