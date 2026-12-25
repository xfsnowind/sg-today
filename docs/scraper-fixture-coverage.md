# Scraper golden-fixture coverage

**Why this exists:** the live audit (`apps/scraper/src/audit.ts`) runs once a
day against the actual web and catches venue-template drift only after it
breaks production. Golden fixtures pin each parser's output against a frozen
HTML/JSON snippet so the same drift fails CI in seconds (~3.7 s for the
full suite of 601 source tests).

**When to refresh a fixture:** after a live-audit finding that the venue
rewrote their template. Capture the new shape into the same filename — do
NOT relax the test assertions. The whole point of the fixture is to make
template drift visible.

**Anonymisation policy** (applied at capture time):

- Singapore phone numbers (`\d{8}`) → `+65 XXXX XXXX`
- Email addresses → `redacted@example.com`
- Real organiser / contact-person names → `[organiser name]`
- Inline `<script>` / `<style>` stripped when fixture would exceed ~100 KB

## Implemented coverage (Roadmap I7 — first cut)

Tests live under `apps/scraper/tests/sources/*-fixture.test.ts`; fixtures
under `apps/scraper/tests/fixtures/<source>/`. The shared loader is
`tests/fixtures/_helpers/load.ts`.

| Source | Fixtures | Parser entry-points pinned | Notable edge cases |
| ------ | -------: | -------------------------- | ------------------ |
| `gbtb` (Gardens by the Bay) | 3 JSON | `scrapeGBTB` end-to-end via mocked fetch | Multi-weekday recurring (`Every Friday to Sunday`), `Until DD Mon YYYY` collapse, single-date free show |
| `sportshub` (The Kallang) | 20 HTML, and 9 in `kallang/` | `scrapeSportsHub` on every one of them, with its log and digest lines (`sports-hub-pages.test.ts`), and without the AEM blob, `extractKallangJsonLdInstant`, `extractKallangPrice` | 3 cards of the old listing, named and not written, JSON-LD T00:00:00 SGT-midnight (Luxon migration preserves it verbatim, no T+1 shift), S$88-S$288 range with credit-card S$10 fee noise filter, five pages of 2026-12-25 with ENHYPEN's "$168 to $388" among the cards of other events (`sports-hub-own-part.test.ts`, #836) |
| `sistic` | 2 JSON | `parseSisticDate`, `parseDateField` | Year-boundary "30 Dec - 14 Feb 2027" prevYear correction, audit-2026-06-21 year+1 bug fix (structured start_date wins), yearless `event_date` with time tail |
| `mandai` | 1 HTML + 1 JSON | `parseDataProps`, `parseMandaiDateLabels`, `extractMandaiPrice`, `isLikelyMandaiEvent` | `data-props` entity-decoding, `Daily` → 30-day occurrence expansion, `&`-separated discrete dates, sponsorship-PDF rejection |
| `visitsg` (STB) | 2 HTML | `extractCards`, `isVisitSgFree`, `toSourceId`, `extractEventJsonLd` (venue lift) | "Free Programmes" pill marker, "S$25" price short-circuit, "complimentary" prose, "Free shipping with $80 ticket" decoy, Esplanade venue JSON-LD lift |
| `natgallery` (National Gallery) | 3 HTML | `extractEventJsonLd`, `extractTicketBlock`, `parseTicketPrice`, `computeIsFree`, `looksLikePlaceholderEnd`, `looksLikePlaceholderStart` | Standard $20 exhibition, free talk with "Free admission" prose, year-3000 endDate sentinel |
| `nparks` | 3 HTML | `parseEventCards` | "Free" pill → is_free=true, "Donation of $300 per tree" → paid (#511), regular paid workshop |
| `heritage-fest` | 2 HTML | `parseFestCards`, `parseHeritageFestDate`, `maxFestPage` | Multi-month comma list "21 May, 28 May, 4, 11 Jun" (cluster year-inference fix), bare "17 May" no-time, date-range BAIL → DeepSeek backstop |

**Per-commit summary:**

- 8 sources × 2-3 fixtures each = 19 fixture files.
- 4 test files added in the JSON-LD / sitemap group + 3 in the HTML-card
  group + 2 in the API group = 9 new test files, ~46 new tests on top of
  the existing 601-test suite.
- Shared helper at `tests/fixtures/_helpers/load.ts` (`loadFixture` for
  text, `loadJsonFixture<T>` for parsed JSON).

## Recorded pages (one per source, #140 T5)

A recorded-page test runs a whole source (`scrapeX()`) against the responses its
site gave on one day and pins every row it hands to `upsertEvents`, the requests
it made, and the fetch failures and structure warnings the digest would list, in
`tests/sources/__golden__/<source>.json`. The real date, price, category and
occurrence code runs; only the database (the in-memory fake) and the write
(`tests/helpers/upsert-capture.ts`) are stood in for, and DeepSeek is off.

- Replay: `tests/helpers/recorded-pages.ts` (`replayRecording`). The clock is the
  recording's time; a request the recording lacks answers 404 and is listed in
  `unrecorded`.
- Recordings: `tests/fixtures/recorded/<source>/manifest.json` plus one file per
  response. `manifest.json`'s `note` says how the listing was cut down.
- Recording again: `RECORD_SOURCE=<source> RECORD_CACHE=<scratch dir> pnpm test:record`
  in `apps/scraper` (`tests/recorder/`). It calls the source the way the daily
  run does, trims each listing to a few events with the source's recipe
  (`tests/recorder/recipes.ts`), redacts emails and phone numbers, and refuses
  any host outside the recipe. Eventbrite needs `EVENTBRITE_API_KEY` in the
  environment; the recorder drops `token` from every URL it keeps, the raw
  cache included, and fails if the key appears in anything it saves. A new recording changes the golden: review the
  diff as a change in the site, not in the code.

| Source | Test | Recorded |
| ------ | ---- | -------- |
| `nlb` | `nlb-recorded.test.ts` | 2026-12-22: this month's and next month's first EventFilter page, 4 events each |
| `nparks` | `nparks-recorded.test.ts` | 2026-12-22: EventList pages 1-5, 2 cards each, and their 9 detail pages |
| `visitsg` | `visitsg-recorded.test.ts` | 2026-12-22: the all-happenings page cut to 10 of 43 cards, and the 5 venue pages they link to |
| `onepa` | `onepa-recorded.test.ts` | 2026-12-22: the anonymous token (value replaced) and listing pages 1-6, 2 items each |
| `sentosa` | `sentosa-recorded.test.ts` | 2026-12-25: the sitemap cut to 9 entries (7 event pages, one of an event of 2025, the events page, an attraction), the 7 event pages, and the events page for its count |
| `sentosa-fallback` | `sentosa-recorded.test.ts` | 2026-12-22: both API month requests refused (success:false), and the events page the run falls back to (9 events). The recorder makes no such run while the sitemap answers, so this one stays as it is |
| `luma` | `luma-recorded.test.ts` | 2026-12-22: luma.com/singapore and the 12 category pages cut to 16 events, and their 16 detail pages (JSON-LD only) |
| `sistic` | `sistic-recorded.test.ts` | 2026-12-22: the events API's first page cut to 8 entries (total_records set to 8), and their 8 event details |
| `eventbrite` | `eventbrite-recorded.test.ts` | 2026-12-22: both searches' first page cut to 10 results, and their media and ticket-class responses (key stripped from every URL) |
| `natgallery` | `natgallery-recorded.test.ts` | 2026-12-22: the sitemap cut to 8 entries (6 event pages, a room sheet, the home page) and the 6 event pages |
| `esplanade` | `esplanade-recorded.test.ts` | 2026-12-22: the sitemap cut to 8 entries (6 event pages, a 2025 page, the Visit page) and the 6 event pages, `__NEXT_DATA__` cut to its content nodes |
| `meetup` | `meetup-recorded.test.ts` | 2026-12-22: the recommendedEvents first page cut to 6 nodes, and the online event's page (JSON-LD only) |
| `mandai` | `mandai-recorded.test.ts` | 2026-12-22: the events listing (`<li class="card-item">` template) cut to 9 of its 16 cards |

## TODO — deferred sources (next pass)

These sources are NOT yet covered by golden fixtures. The audit catches them
on the live web; add fixtures when they accrue a documented regression.

| Source | Why deferred | Suggested first fixture |
| ------ | ------------ | ----------------------- |
| `eventbrite` | API-shaped; existing detail-API mock tests already pin most edge cases | Single ticket-availability-expanded event JSON + one search-API JSON with `expand=ticket_availability` omitted (the per-event fallback path) |
| `meetup` | GraphQL API; existing tests use synthetic shapes | Raw GraphQL response JSON for a Singapore group event |
| `onepa` | Detail-page JSON enrichment; existing tests cover the price-lift code path | Detail-page HTML with `"minPrice":N,"maxPrice":N` inline JSON + a multi-day prose schedule |
| `nlb` | Library calendar API; clean JSON, low drift risk | Listing JSON + one event with no end_time (drop-in workshop) |
| `luma` | `__NEXT_DATA__` hydration blob; existing tests already pin the absolute-UTC `start_at` contract | Trimmed `__NEXT_DATA__` script blob with one series parent + two child events (series-drop behaviour) |
| `esplanade` | Sitemap + JSON-LD; recently added | Sitemap XML excerpt + one detail-page JSON-LD with `subEvent[]` |
| `sentosa` | Sitemap + JSON-LD; recently added | Detail page HTML with JSON-LD + the venue-strip behaviour |
| `heritage-museum` | Ongoing exhibitions, no dated sessions, low audit signal | One museum listing page per sub-site (changichapel / reflectionsatbukitchandu / brasbasahbugis) |

## Patterns established

For future fixture work, follow what the first cut did:

1. **Prefer the smallest pure parser.** Test `parseEventCards` or
   `extractCards` directly when possible — they're synchronous, take a
   single string, and need no mocks.
2. **Mock only when the source file transitively imports supabase / upsert
   / an autofix backstop.** Three lines of `vi.mock(...)` at the top of the
   test file are enough; never wrap the parser in a runner.
3. **Frozen `Date` for time-dependent parsers** (e.g. `parseHeritageFestDate`).
   The "year inference" path drifts with the system clock; pass a frozen
   `now` rather than relying on `new Date()`.
4. **Use UTC ISO comparisons** for date assertions where the parser writes
   UTC strings. `2026-05-17 SGT midnight === 2026-05-16T16:00:00.000Z UTC`
   — the canonical form is what lands in the DB.
5. **Pin negative-shape contracts** too. "parser returns null on
   this input" (e.g. heritage-fest date range, JSON-LD placeholder
   sentinel) is just as important as the happy path — the DeepSeek
   backstop only fires when the parser correctly bails.
