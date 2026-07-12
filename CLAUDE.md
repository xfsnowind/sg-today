# CLAUDE.md

## Language

Always reply in Chinese (中文) when working in this project, regardless of the language of the user's message. Code, identifiers, file paths, commit messages, and shell commands stay in English — only the prose explanation around them is in Chinese.

## Project Overview

SG Today is a Singapore event discovery platform. It scrapes events from 20+ sources and displays them via a Next.js web app. Monorepo managed by Turborepo + pnpm.

**Live:** https://sgtoday.sg

## Commands

```bash
pnpm dev              # Start all apps (web + scraper watch)
pnpm build            # Build all apps
pnpm lint             # oxlint across all apps
pnpm test             # vitest across all apps

# Web app
cd apps/web && pnpm dev           # Next.js dev (Turbopack)
cd apps/web && pnpm build         # Next.js production build
cd apps/web && pnpm test:e2e      # Playwright E2E tests (auto-starts dev server)
cd apps/web && pnpm test:e2e:ui   # Playwright interactive UI mode

# Scraper
cd apps/scraper && pnpm test      # Run scraper tests
cd apps/scraper && pnpm test:coverage  # Run with coverage report
cd apps/scraper && pnpm tsx src/sources/eventbrite.ts  # Run single scraper

# Social media post generation — ALWAYS via skill, never the CLI below.
# Invoke the skill from Claude Code:
#   /sg-today-rednote weekend essentials
#   /sg-today-instagram family
# The skill orchestrates Step 1-6 (query → bespoke P×S SVG render → caption → post.json → self-audit).
```

**Test coverage (3,200+ unit tests):** Scraper 98.2% statements / 86.5% branches / 94.4% functions. Web `lib/` 100% (component/page/route-handler `.tsx` are now included in the coverage report too, but there is no CI threshold gate yet). E2E: 53 Playwright tests across 16 specs (split desktop/mobile via `testMatch`/`testIgnore`; test11 covers markdown content negotiation, test12 the home date-range picker). Date accuracy: 94.6% verifiable (audit 2026-06-06). Category accuracy: 98.9%. Price accuracy: 94.4% verifiable. Composite health: 96.0%.

## Architecture

> **Scraper-specific deep dive:** see `docs/scraper-workflow.md` for the
> end-to-end pipeline diagram, the self-healing rule-learning loop wiring,
> and a per-source playbook (one row per source covering listing endpoint,
> detail enrichment, primary date signal, price signal, and known
> risk-tags). Recommended reading before adding a new source or debugging
> a wrong-date event.

- `apps/web` — Next.js 15 App Router frontend, Tailwind v4, client-side Supabase
- `apps/web/app/admin/` — Admin panel (Supabase Auth): review flagged events, manage rules
- `apps/scraper` — TypeScript scrapers (tsx), one file per source in `src/sources/`
- `apps/scraper/src/lib/` — Shared utilities: date parsing, rule engine, validation, categorization, DeepSeek
- `apps/scraper/src/lib/handlers/` — Source-specific edge case handlers
- `packages/types` — Shared types: `Event`, `Venue`, `EventInsert`, `ScraperEvent`, `OccurrenceInsert`, `DateFormatRule`, `DeepSeekResponse`
- `packages/supabase-client` — `getEvents()` dual-path query (non-recurring + occurrence-based recurring) with date/category/search filters
- `apps/web/e2e/` — Playwright E2E tests (8 spec files, `playwright.config.ts`)
- `packages/analytics` — GA4 tracking abstraction (`trackEvent()`)
- `apps/scraper/src/social/` — Social media post generator: images (sharp + @napi-rs/canvas) + text (Claude API)
- `apps/scraper/output/social/` — Generated social posts (gitignored)

## Code Conventions

- **Package manager:** pnpm only. Never use npm or npx.
- **Linting:** oxlint (not eslint)
- **Formatting:** oxfmt (not prettier)
- **Module type:** `apps/scraper` uses ESM (`"type": "module"`), imports need `.js` extension
- **Commit style:** Conventional commits (`feat:`, `fix:`, `docs:`, `refactor:`)
- **No AI attribution:** Never include Co-Authored-By or Claude/AI mentions in commits
- **TDD always:** Every change — bugfix, feature, refactor — follows test-driven development. Write a failing test first (unit when behavior is in `lib/`/components/route handlers; e2e when behavior is UI-level), watch it fail for the right reason, then implement until green. Never ship code without a test that would have caught the bug or asserted the new behavior. Update existing tests when the spec legitimately changes; don't update them just to make red turn green.
- **Language:** TypeScript throughout, strict mode

### Scraper logic changes — ADD-only by default, modify/remove with care

When changing scraper rules, parsers, allow-lists, regex/keyword tables, source-aware defaults, or any handler dispatch logic in `apps/scraper/`, follow this discipline:

- **ADD is safe by default.** New entries to allow-lists (e.g. `VENUE_PATTERNS` in `stb.ts`, `CATEGORY_KEYWORDS` in `categorize.ts`, new source-specific handlers under `lib/handlers/`, new fall-through branches in date/price extractors) typically only widen coverage without disturbing existing rows. Add the new entry, add a test that asserts the new case, run the full suite — green = ship.
- **MODIFY and REMOVE need a second look.** The current rule almost always exists for a reason — a real-world event tripped over the prior shape and someone wrote the line to handle it. Changing or deleting it can resurrect the original bug or break a sibling case that quietly relied on the same code path. Before touching an existing rule:
  1. `git blame` the line and read the introducing commit's body. If the commit references an audit event, check `docs/audits/event/*.md` for the symptom.
  2. Search `apps/scraper/tests/` for tests that would fail under your change. A regression test exists for most rules.
  3. Ask: "is there a way to ADD a more specific rule that wins ahead of the existing one, instead of editing this one?" Per-source overrides, additional regex alternatives, or earlier-fallback handlers are usually cheaper than rewriting the existing path.
  4. If you must modify or remove, write a test that captures the OLD behaviour you're deliberately changing — explicit "no longer match X" assertions — so a future reader sees the change was intentional.
- **Examples of the failure mode.** "Updated the date regex to be more permissive" landed twice and twice broke a NParks/SISTIC corner case the original tight regex was guarding. "Removed the `is_free` short-circuit because it looked redundant" dropped 4 NParks free-admission events. The pattern: the previous author already considered the obvious simplification and chose not to take it.

The bar is: ADD without ceremony; MODIFY/REMOVE only with the four-step audit above documented in the PR description.

## Key Patterns

- **Learned-rule safety (`packages/rule-safety`):** DeepSeek-learned `extract_logic` bodies and `regex_pattern`s are semi-trusted. `isRuleBodySafe` (host-escape token blacklist + rejects string-literal computed member access like `["con"+"structor"]`) and `isRegexPatternSafe` (rejects catastrophic-backtracking families: nested/counting-on-group, alternation-under-quantifier, adjacent identical starred atoms) gate BOTH the write paths (`auto-fix.ts`, `price-auto-fix.ts`, `/admin/api/confirm`) and execution. The scraper additionally runs bodies inside a `node:vm` sandbox (`runExtractSandboxed`, no host globals + 50ms timeout) — the real isolation. The admin browser preview (`rule-result-preview.tsx`) uses `new Function` (edge forbids server-side eval) gated by the same static checks; a browser-isolated (iframe/Worker) preview is a known follow-up.
- **Public email endpoints** (`/api/{contact,feedback,report-event}`) share `lib/escape-html.ts` (escapes `& < > " '`), `lib/email-validation.ts`, and `lib/rate-limit.ts` (best-effort per-IP in-memory sliding window — a Cloudflare WAF/KV rule is the durable cross-isolate backstop). All fail closed (503) when `ADMIN_EMAIL` is unset.
- Scrapers follow a common pattern: fetch → pass raw data to handler → `upsertEvents()`
- Scrapers are thin — they fetch data only. All date/time parsing is in `lib/`
- `upsertEvents()` in `apps/scraper/src/lib/upsert.ts` handles dedup via `UNIQUE(source, source_id)`; strips transient `_`-prefixed fields from `ScraperEvent` before DB upsert
- **Recurring events pipeline:** `shouldGenerateOccurrences()` → `parseOccurrenceText()` (unified parser for all sources) → `generateOccurrences()` → `upsertOccurrences()`. DeepSeek single-occurrence backstop runs inline during scrape via `applyOccurrenceAutoFix` in `lib/inline-autofix.ts` (called from `upsertEvents`) for `is_recurring=true` events with no parseable sessions. Types: `EventInsert` (DB-only) → `ScraperEvent` (adds transient `_pendingOccurrences`)
- `categorizeEvent()` in `apps/scraper/src/lib/categorize.ts` assigns categories via multi-layer matching. **Step 0 (issue #5):** if `dbKeywords` is passed (loaded from `category_keywords` table via `lib/category-keyword-cache.ts`) and at least one rule matches, those categories win and the hardcoded block is **skipped entirely** — this is what makes DeepSeek corrections survive the recompute (closes #7). **Fallback (no DB match):** word-boundary keyword regex, `EXTRA_PATTERNS` (complex regex per category), `TITLE_ONLY_KEYWORDS` (generic words like `walk`/`run` match title only), `FALSE_POSITIVE_PHRASES` (e.g., `storytime`, `cardio dance`), source-aware defaults (gbtb/natgallery→arts, sistic/sportshub tour/live→music), and description price detection (`$XX`/`SGD XX` prevents false "free"). Text normalization strips in-word punctuation (`K!DZ`→`KDZ`). No-keyword events get "others". Recalculated on every upsert with full price context **and dbKeywords**.
- `runCategoryFix()` in `apps/scraper/src/lib/category-fix.ts` — DeepSeek-powered category correction. Detects suspicious events ("others" as sole non-free category, sistic/sportshub with only "arts") and sends them in batches of 20 to DeepSeek for reclassification using world knowledge (artist names, venue types). Triggered at the end of each scraper-group from `category-fix-buffer.flushAll()` (PR 5) — the buffer accumulates suspicious events as `upsertEvents` recategorizes them, then flushes once per group so all corrections land before the digest is sent. Skipped when `DEEPSEEK_API_KEY` not set. **Issue #5:** every successful correction now also writes one row per category to `category_keywords` via `buildKeywordRules()` + `extractCategoryKeyword()` (strips `@ Venue` and `(May 2026)` suffixes, lowercases) so the next scrape's `categorizeEvent` Step 0 reproduces the correction without re-calling DeepSeek. Cache cleared after persist. Skips `category="others"` rows (fallback noise) and `"free"` (it's a flag, not a category).
- **Price sticky learning (issue #6, MVP — visitsg + mandai only):** scrapers call `tryPricePatterns(source, prose)` from `lib/price-runner.ts` BEFORE their hardcoded extractor; on miss they save a price-relevant snippet (via `lib/price-prose.ts:extractPriceProse`) to `events.raw_price_text`. `applyPriceAutoFix` in `lib/inline-autofix.ts` (invoked inline during scrape via `upsertEvents`) sends those snippets to DeepSeek via `lib/price-auto-fix.ts:processPriceAutoFix` (sharing the issue #8 tiered thresholds), and persists learned regex+JS-extract rules to `price_patterns` table. Cache cleared after each batch. Other sources (gbtb, natgallery, nparks, onepa, sportshub, eventbrite, sistic, meetup) still use their hardcoded extractors and can be migrated incrementally.
- `runScraper()` in `apps/scraper/src/runner.ts` wraps scraper execution with logging and `scraper_runs` tracking
- **DeepSeek call accounting:** `lib/deepseek-stats.ts` keeps process-wide counters (date by source, category batch+events, price by source). `runFastScrapers` and `runSlowScrapers` in `index.ts` each snapshot `getStats()` into the digest before `sendScrapeDigest()` and then call `resetStats()` — so stats reset per-scraper-group rather than once a day, and each per-group email shows the DeepSeek usage attributable to that group. The audit pipeline (`audit.ts`) reads the same counters and writes them to `tmp/deepseek-stats.json` for the audit report's "DeepSeek Calls" section. Counter increments live inside the call sites (`lib/deepseek.ts:callDeepSeek` / `callDeepSeekPrice`, `lib/category-fix.ts`) so every call site is accounted for automatically.
- Web app uses CSS custom properties for theming (defined in `globals.css`)
- Supabase client is initialized client-side with `NEXT_PUBLIC_` env vars

## Date/Time Extraction (Self-Healing System)

Unified entry point: `extractDateTime()` in `date-handler.ts`, called by scrapers with `raw_date_text`.

SGT↔UTC arithmetic in `lib/date-handler.ts`, `sources/sports-hub.ts`, `lib/handlers/sportshub.ts`, and `lib/handlers/heritage-fest-date.ts` goes through the Luxon wrapper at `lib/sgt-time.ts` (`fromSGTWallClock` / `fromISO` / `toUtcIso` / `sgtDateParts`). The previous mix of `new Date(...)`, `getUTCHours()`, manual `+8 * 3600 * 1000` arithmetic, `+08:00` regex, and `Intl.DateTimeFormat("en-CA")` is fully replaced in those files — DB wire format unchanged (events still store UTC ISO with `Z`). Roadmap I1 (2026-06-21) eliminated the SportsHub T+1 / SGT-midnight class by construction. Other files (`date-utils.ts`, `schedule-parser.ts`) still use raw `Date.UTC(...)` for pure millisecond math where no string↔Date zone boundary is crossed.

Handler chain (in priority order):

1. **DB Rules** (`rule-engine.ts`) — dynamic rules in `date_format_rules` table (regex + JS extract logic)
2. **Shared Parsers** (`schedule-parser.ts`, `date-utils.ts`) — recurring schedules, multi-session, grouped dates
3. **Source Handlers** (`lib/handlers/{source}.ts`) — per-source date parsing (GBTB date ranges + multi-weekday recurring, NParks cards, etc.)
4. **Scraper Fallback** — manual parsing in scraper source files when pipeline returns incomplete results
5. **DeepSeek Inline (per-source)** — integrated into SISTIC/Eventbrite/OnePA scrapers for arbitrary formats
6. **DeepSeek Inline (generic, `lib/inline-autofix.ts`)** — `applyDateAutoFix` runs during `upsertEvents` for any event whose `start_time`/`end_time` fails `validateExtraction`; calls `processAutoFix` which writes new rules to `date_format_rules`

Scrapers with `raw_date_text` (GBTB, NParks, SportsHub, SISTIC; Mandai uses its own structured parser `parseMandaiDateLabels` but also persists `raw_date_text`) call `extractDateTime()` first. If the pipeline returns complete date+time, it's used directly. Otherwise, scraper-specific fallback logic applies. Scrapers with structured API dates (NLB, Eventbrite, Meetup, OnePA, Sentosa, STB, Esplanade, NatGallery) use their API fields directly.

STB (visitsg) cards often surface a third-party "feature window" instead of the actual run when the `ctaUrl` points to an external venue. `enrichFromVenueJsonLd()` in `apps/scraper/src/sources/stb.ts` refetches Esplanade detail pages (capped at 50/run, 10s timeout each) and overrides `start_time`/`end_time` with the schema.org Event JSON-LD via `extractEventJsonLd()` + `parseEsplanadeDate()`. Best-effort — failures are silently skipped.

`isVisitSgFree()` in the same file detects free admission per card from three signals (in priority order): (1) `cardPillCategory` containing `Free Programmes` / `Free Events` (case-insensitive, trimmed) — the CMS's official tag; (2) keyword regex on title + stripped description (`/\bfree\b|complimentary|no charge|foc|free admission|free entry|free event/i`); (3) **negative short-circuit** when title or description carries an explicit price expression (`S$XX` / `SGD XX` / `$XX`) → returns `false` to avoid mis-flagging "Free shipping with $50 ticket" type copy. Replaces the previous hard-coded `is_free: false`. Upsert-time price-priority correction in `lib/upsert.ts` still bottoms out: a >0 price always wins over an optimistic free flag.

NatGallery uses a **sitemap + schema.org JSON-LD** pipeline (`lib/sitemap-parser.ts` + `lib/jsonld-extractor.ts`): fetch sitemap.xml → filter `/sg/en/(exhibitions|talks|workshops|festivals|guided-tours)/[slug].html` → parse Event JSON-LD from each detail page → map to EventInsert. ISO dates with `+08:00` come pre-baked, no extraction needed. JSON-LD has no offers/price, so `lib/handlers/natgallery-ticket.ts` lifts numeric prices from the visible "Ticket Information:" block (single amount or range) into `price_min`/`price_max`/`currency=SGD`.

Mandai uses three dedicated handlers in `lib/handlers/`: `mandai-filter.ts` filters non-event cards (PDFs, venue rentals, external brand pages) before insert; `mandai.ts` (`parseMandaiDateLabels`) handles single date / range / discrete `&` / Daily forms in SGT and stores `raw_date_text`; `mandai-price.ts` extracts $ amounts and free-admission keywords from descriptions while skipping fee-context phrases.

Luma (`sources/luma.ts`, fast group) reads `luma.com/singapore`'s Next.js `__NEXT_DATA__` hydration blob (`props.pageProps.initialData.data.events`). `start_at` is an absolute UTC instant — used verbatim, no timezone reconstruction (so the global-platform timezone trap doesn't bite). Series parents (`event_type === "series"`) are dropped, children kept. `enrichFromDetailJsonLd()` is a capped best-effort override (issue #12 "display window vs real start"). Price comes from `ticket_info.price.cents`; most paid events are approval-gated (`price: null`) and left for the backstop. Cross-source dedup priority: `luma > eventbrite > meetup` (in `dedup.ts SOURCE_PRIORITY`).

Heritage (`sources/heritage.ts`) is two sources sharing one file: `scrapeHeritageMuseum` (source `heritage-museum`) scrapes ongoing museum exhibitions from NHB museum sub-sites (changichapelmuseum / reflectionsatbukitchandu / brasbasahbugis) as all-day cards (in `NO_TIME_SOURCES`); `scrapeHeritageFest` (source `heritage-fest`) scrapes Singapore HeritageFest dated programmes (`/sgheritagefest/programmes`, paginated `?page=N`). **Date trap:** festival detail JSON-LD `startDate`/`endDate` are garbage placeholders (`0001-01-01`); `lib/handlers/heritage-fest-date.ts` (`parseHeritageFestDate`) parses the real schedule from visible prose ("9, 16, 23 May • 03:30pm"), infers the year (annual festival, no year in prose), expands comma-lists into occurrences, caps at one year forward, and **handles date ranges natively** as `(start_time, end_time)` pairs with `is_recurring=false` (supports both same-month `"1 - 24 May"` and multi-month `"24 Apr - 24 May"`; end_time is set to SGT 23:59 of the end day so the row stays visible on its last day). Mixed range+list prose (`"15 - 16, 23 May"`) still bails to the DeepSeek backstop. `looksLikeHeritagePlaceholder()` flags the `0001-01-01` / ≥2099 sentinels.

`scheduleToISO()` in `date-handler.ts` converts `ScheduleResult` → ISO timestamp pair for scraper use.

DeepSeek is called inline during scraping (no post-scrape cron) when:

- SISTIC: `event_date_notes` parsers all fail (step 4 in `fetchDetailTime`)
- Eventbrite: search API called with `expand=ticket_availability`, but the response often omits the field anyway, so paid events with null `price_min` get a per-event fallback fetch via `/v3/events/{id}/?expand=ticket_availability` (capped at 250 fetches/run; warns when truncated). Multi-day events (>2 days) with recurring keywords in title also get description enrichment
- OnePA: detail page enrichment for **every event** — extracts price (`price_min`/`price_max`/`currency=SGD`/`is_free`) from inline JSON `"minPrice":N,"maxPrice":N` (the list API returns 0 for everything; detail JSON is the only trustworthy signal). For multi-day events (>7 days span) it also lifts the recurring schedule from "Date & Time:" prose. DeepSeek fallback for unparseable multi-day events
- SportsHub (Kallang): detail page enrichment for **every event** — `lib/handlers/sportshub-price.ts` extracts price from the "Price S$NN - S$MM" panel (also handles "priced from $X to $Y" prose, comma thousands, en-dash). Anchored on the literal "Price" label so the Stadium's standard "non-refundable fee of S$10 per item" credit-card policy is NOT mistaken for a ticket price. Same loop also runs the existing 4-strategy time enrichment when start_time is midnight UTC
- **Generic date / price / occurrence backstops** (`lib/inline-autofix.ts`): `applyDateAutoFix` / `applyPriceAutoFix` / `applyOccurrenceAutoFix` run inside `upsertEvents` so corrections land on first insert — no separate post-scrape cron. `applyDateAutoFix` and `applyPriceAutoFix` persist learned rules to `date_format_rules` / `price_patterns`; `applyOccurrenceAutoFix` is single-shot (no rule save) for the recurring-event single-occurrence backstop
- **Category fix** (per-scraper-group, end-of-run): suspicious events buffered during `upsertEvents` are flushed via `category-fix-buffer.flushAll()` at the end of each scraper-group, sent to DeepSeek for reclassification using world knowledge (artist names, venue types, event series)

Frontend features:

- "Exhibitions & Attractions" home rail (`components/exhibition-rail.tsx`) — horizontal snap-scroll, hard cap of 8 cards (`RAIL_MAX`). Ranked by event lifecycle from `getTimeDisplay()`: future (Opens soon) → urgent (Last chance ≤7d) → new (just opened) → limited → daily; within each bucket sorted by date proximity (soonest opening / soonest closing first). `is_free` is a 0.1 tie-breaker. Wrapper uses `flex items-stretch` + `h-full` on cards so heights stay equal regardless of title wrapping. Header has "See all N →" link to `/exhibitions`; rail end has a redesigned "+N more" overflow card (`exhibition-end-card.tsx`) — gradient image area with big `+N` and 🏛️ decoration, white text area "Browse all exhibitions → Open the full guide". Time line per card uses 5-state priority via `lib/exhibition-time.ts`: urgent (🔥 ≤7d to end) > new (✨ <14d since open; renders "opened today" / "opened yesterday" / "opened Nd ago") > limited (Until DD MMM · Nd left) > daily (permanent) > future (Opens DD MMM). Status pill only shown when `dateFilter==="today"`. "Free" pill always shows.
- `/exhibitions` page — type-grouped index of all all-day exhibitions. Renders its own `<Nav>` (nav search filters in place via `?search=` — see the Search bullet below) + `<Footer>` and inherits the home `bg-white` background so card hover (`var(--color-surface)`) matches `<EventCard>`. **Hero** matches the home `<HeroSummary>`: a small `← Back to all events` link sits above an H1 styled `text-4xl sm:text-5xl font-black leading-[1.1]` ("Exhibitions & Attractions in Singapore", "Singapore" highlighted in `var(--color-orange)`) followed by a green inline `{N} venues` stat tail. 8 types via `lib/exhibition-types.ts` `classify()` (source-first, title fallback, returns `{ type, indoorOutdoor }`): Art & Galleries / Performances & Long Runs / Gardens, Trails & Outdoors / Wildlife & Nature / Heritage & Culture / Light, Sound & Immersive / Family & Theme Parks / Other Experiences. Sparse types (<3 events) auto-fold into "Other Experiences". Top "Last chance" rail (`last-chance-rail.tsx`) reuses the compact rail card and follows the active chip filter (so `?filter=free` narrows the rail too) — hidden when the visit window is purely future (overlap test against `[today, today+7d]`). Bottom `<details>` "Recently ended" archive (`recently-ended.tsx`) hidden when visit-window left edge ≥ today. **Sticky filter bar:** the chip strip + visit-date trigger live in their own `sticky top-14 z-40 bg-white/90 backdrop-blur-md` strip below the nav, identical to the home page. Chip filters (`exhibition-filters.tsx`: Open now / Free / Family / Indoor / Outdoor) — single-select with leading "All · {total}" chip, zero-count chips hidden, syncs to `?filter=` URL; never collapses to flat grid (type sections always render with empty ones auto-hidden via `<TypeSection>`). **Visit-date popover** (`visit-date-picker.tsx`, thin wrapper over the shared `components/date-range-picker.tsx`) — *draft pattern* via portal to `document.body` (escapes the sticky strip's `backdrop-filter` containing-block bug). Selection is the same inline range CALENDAR as the home picker (tap start → tap end, earlier tap restarts, so `from > to` is unrepresentable); calendar taps and preset chips only update local draft; `Apply` commits to URL; `Cancel`/Escape/outside-click discard the draft; `Clear` immediately commits null and closes. Quick presets stay (Today / This weekend / Next 7 days / Next 30 days — this page's only fast path) and reflect straight onto the calendar (view jumps to the range's month). Bounds match home (`disablePast` + `maxAheadDays={30}`): visit dates clamp to `[today, today+30d]` SGT — the Recently ended archive still covers past closures on its own, and stale `?from=`/`?to=` URLs keep filtering (bounds gate the picker UI, not the URL). Shows live range preview ("23 Jun → 30 Jun · 7 nights"). Desktop: `position: fixed` anchored via JS (`getBoundingClientRect`) to trigger button + scroll/resize listeners. Mobile (<640px): full-width fixed bottom sheet with drag handle, `bg-black/40` backdrop, `max-h-[85vh]`. ExhibitionCard `bordered={false}` on this page so cards inherit the page bg with surface hover (matches EventCard). SEO: `CollectionPageJsonLd` + `StaticEventsForCrawlers` for LLM citations; entry in sitemap.ts (priority 0.8) and llms.txt; nav link via `nav.tsx`. SSG (`force-static`, revalidate 3600).
- Note: `isAllDayEvent()` (`lib/event-utils.ts`) treats `NO_TIME_SOURCES` (esplanade, natgallery, sportshub, visitsg, mandai, sentosa, heritage-museum) and SISTIC midnight events as exhibitions, **plus gbtb daily long-runners**: gbtb recurring events with a multi-day series window (`_parent_*` on occurrence rows) and no explicit weekly cadence (`schedule_pattern` null or `P1D`) — Botero / David Hockney / Disney Garden of Wonder / flower-field shows. gbtb can't join `NO_TIME_SOURCES` wholesale because it also lists genuinely timed one-off concerts and fixed-day shows (Borealis `P1W byDay` stays in its time bucket). `heritage-museum` (NHB museum ongoing exhibitions) is all-day; its sibling `heritage-fest` (Singapore HeritageFest dated programmes) is NOT in the set because it carries real dated/timed sessions.
- Sold-out cards shown at 70% opacity with gray badge (not hidden)
- "Ended" badge on past time sections — only shown for "Today" filter, not future dates
- Same-source venue-suffix dedup (e.g., "Workshop @ Tampines" vs "Workshop @ Novena")
- Search is global — bypasses category filter to search across all categories. Scope by page: on `/exhibitions` the nav SearchBar filters IN PLACE (`?search=` on the same path, stacking with chip + visit filters over title/venue/description); everywhere else it routes to the locale-aware home page (the `/zh` prefix is preserved)
- Loading spinner overlay when switching category/date/search filters
- **Sticky filter bar:** Date pills + category tabs stick below nav (top-14, z-40) with glassmorphism (bg-white/90 backdrop-blur-md) on scroll
- **Home date-range picker (issue #45):** shared `components/date-range-picker.tsx` — the exhibitions *draft pattern* popover extracted and parameterized (`i18nNamespace`, `analyticsPrefix`, `mockNow`, `count`); `exhibitions/visit-date-picker.tsx` is now a thin wrapper keeping the `exhibitions.visitDate` copy + `visit_date_*` analytics unchanged (portal hook renamed `data-visit-popover` → `data-date-range-popover`). **Trigger design (frontend-design pass):** on desktop the trigger renders INSIDE the pill row via `DatePills`' `trailing` slot (its live width is reserved in the overflow measurement, so pills collapse into "More" before crowding it — never an orphan at the strip's far edge); `triggerVariant="pill"` renders a dashed "📅 Pick dates…" custom pill when idle and the exact active-preset orange gradient (+ `· {count}` suffix) when a range is applied, so the row always shows exactly one orange pill. Mobile: third pill after the two `<select>`s (bottom sheet). The home popover has **no quick-preset chips** (`showPresets={false}` — the pill row already is the fast path; exhibitions keeps its presets) and uses **an inline Monday-start range calendar** (tap start → tap end; tapping earlier restarts, so `from > to` is unrepresentable; hover previews the band; out-of-bounds days disabled up front; month nav clamps to the window; day buttons carry Intl full-date aria-labels + `aria-pressed` endpoints); the calendar is the component's only selection UI (the legacy two-`<input type="date">` "inputs" mode was deleted once every surface adopted the calendar; a dialog-level Enter fast-commits a dirty valid draft, restoring audit #131). Structure: header (tilted 📅 tile + Outfit heading) → calendar → live preview → gradient Apply, with `picker-pop`/`picker-rise`/`picker-fade` entrance keyframes in `globals.css` behind `motion-safe:`. Apply commits `?from=&to=` (strict YYYY-MM-DD validated shape AND semantics via `isValidIsoDay` — `2026-13-01` and inverted `from>to` pairs are ignored on load, on both surfaces and in `getEvents`). Query layer: `EventFilters.from/to` — when either bound is set the range wins over the `date` preset in `getEvents` (weekend-style overlap branch; from-only caps at an implicit from+30d horizon (matching maxAheadDays — review F3), to-only starts at SGT today; ended events dropped like other non-today filters). Mutual exclusion: applying a range deselects the pills (`DatePills` accepts `active: null`) and resets the preset to today; picking a pill clears the range. Mobile date `<select>` shows a `filters.customRange` ("Custom dates") sentinel while a range is active. Grid switches to day-grouped sections via `TimeSections dateFilter="range"` with a `rangeStartKey` clamp for events that started before the window. Analytics: `date_range_open/apply/clear/cancel` from the picker; `filter_view` reports `filter_date: "range"`. i18n namespace: `dateRange` (en/zh parity). **Bounds:** home passes `disablePast` + `maxAheadDays={30}` — both inputs clamp to `[today, today+30d]` SGT (30d, not a calendar month, so the "Next 30 days" preset stays on-boundary in February); out-of-bounds drafts disable Apply with a `dateRange.errOutOfBounds` message. Exhibitions passes the same bounds (`exhibitions.visitDate.errOutOfBounds` copy). URL params are not clamped — stale links load, and opening the picker surfaces the error. E2E: test12 + test12-mobile (home), test9 + test4-mobile-exhibitions (exhibitions).
- **Mobile filters:** Two compact `<select>` dropdowns in a single row (date: orange gradient, category: dark bg) replace desktop pill/tab strips on <640px. Component: `MobileFilters` in `mobile-filters.tsx`
- **Desktop filters:** Date pills (flex-wrap) + category tabs (flex-wrap) on >=640px
- **Scroll-to-top:** Floating orange button (bottom-right, fixed) appears when scrollY > 500px, smooth scrolls to top. Component: `ScrollToTop` in `scroll-to-top.tsx`
- Categories: All, Music, Arts, Food, Sports, Family, Workshops, Others (no "Free" filter — free events show price as empty, paid events show price badge)
- Event card image validates URL (must start with http or /) to prevent next/image errors
- SEO: 35 SSG pages via dynamic routes `/events/[date]/[category]` with `generateStaticParams()` (5 dates × 7 categories). Each SSG page (and `/`) also renders `<StaticEventsForCrawlers>` (`components/static-events.tsx`) — `aria-hidden + sr-only` server markup of the first 20 events so non-JS LLM crawlers (GPTBot, ClaudeBot, PerplexityBot) can cite event titles and venues without depending on client hydration. `Event` JSON-LD organizer comes from `lib/source-utils.ts` `prettySourceName()` (e.g. `"eventbrite"` → `"Eventbrite"` + `https://www.eventbrite.sg`)
- **Markdown for Agents** — content negotiation on `Accept: text/markdown`. `middleware.ts` checks the header and rewrites supported paths onto `/api/md/{path}` (`app/api/md/[[...path]]/route.ts`, edge runtime), which dispatches to per-page generators in `lib/markdown/` (`format.ts` shared event-card formatter, `static.ts` for about/faq/contact/privacy, `events.ts` for `/` and `/events/[date]/[category]`, `exhibitions.ts` for `/exhibitions`). Response carries `Content-Type: text/markdown; charset=utf-8`, `x-markdown-tokens` (length-based estimate via `lib/markdown/tokens.ts`), and `Cache-Control: public, max-age=3600, s-maxage=3600`. `Vary: Accept` is set on **every** response (HTML and markdown) so caches keep variants separate. Unknown paths fall through to HTML. Cloudflare's zone-level "Markdown for Agents" feature requires Pro/Business; this in-app implementation makes it work on the free plan. Supported-path predicate + rewrite-target live in `lib/markdown/paths.ts` so middleware and route handler stay in sync. E2E: `e2e/test11-markdown-negotiation.spec.ts`. Verify after deploy: `curl -sI https://sgtoday.sg -H "Accept: text/markdown" | grep -iE 'content-type|x-markdown-tokens|vary'`.
- **Content Signals in robots.txt** (contentsignals.org / draft-romm-aipref-contentsignals) — `app/robots.txt/route.ts` (replaces the old `app/robots.ts` Metadata-API export, which couldn't emit non-standard directives) declares `Content-Signal: ai-train=no, search=yes, ai-input=yes` in the `User-agent: *` block AND in every per-bot block (GPTBot / ClaudeBot / PerplexityBot / Google-Extended / Applebot-Extended / CCBot / Bytespider / Amazonbot / etc.). Per-bot duplication is mandatory because robots.txt precedence rules say a UA that matches its own block ignores directives from `*`. Policy aligns with our "drive traffic to publishers" stance documented in `/faq` + `/about`: classic search and live LLM citation are encouraged; one-shot training-corpus ingest (no attribution, no back-traffic) is opted out. Unit test: `tests/robots-txt.test.ts`. E2E smoke: extension to `e2e/test10-link-headers.spec.ts`. Validate via [isitagentready.com](https://isitagentready.com) — expect `checks.botAccessControl.contentSignals.status: "pass"`.
- Canonical home search query param is `?search=` (not `?q=`); `WebsiteJsonLd` SearchAction urlTemplate matches
- Report event issue: flag icon on event cards opens bottom-sheet modal with 7 issue types (wrong date/time/venue/price, cancelled, sold out, other); sends structured email to admin via Resend (`/api/report-event`)
- `/about` — slim mission page; defers data-source list, compliance details, takedown/partnership procedure to `/faq`
- `/faq` — three audience-based sections (visitors / publishers / partners) using native `<details>` accordion. Anchor links per item (e.g. `/faq#takedown`). Source: `app/faq/faq-data.tsx`. Takedown answer deep-links to `/contact?category=data-source`
- `/contact` — general inbox with categorised dropdown (general / bug / **data source / takedown** / partnership / press / other); supports `?category=` querystring to preselect dropdown (e.g. from FAQ deep links). Sends to admin via Resend (`/api/contact`). Issue categories shared between form UI and API validator at `app/contact/issue-categories.ts`

## E2E Testing (Playwright)

- **Config:** `apps/web/playwright.config.ts` — Chromium, desktop (1280x800) + mobile (375x812) projects. Project routing by filename: `testMatch: /test4-mobile/` for mobile, `testIgnore: /test4-mobile/` for desktop. Port + base URL configurable via `PLAYWRIGHT_PORT` / `PLAYWRIGHT_BASE_URL` env vars (when `PLAYWRIGHT_BASE_URL` is set, the auto-managed `webServer` is skipped — useful for parallel git-worktree testing on alternate ports).
- **Spec:** `docs/e2e-test-spec.md` — comprehensive test cases covering all page states
- **Conventions:** `apps/web/e2e/README.md` — required reading before writing/refactoring tests. Covers consolidation rules (one test() per shared setup), `test.step` naming, comment style, async router pitfalls, controlled-input helper, fixture-resilient matchers
- **Test files:** `apps/web/e2e/test{1-12}-*.spec.ts` plus `test4-mobile-exhibitions.spec.ts`, `test10-mobile-i18n.spec.ts`, `test10-link-headers.spec.ts`, `test12-mobile-home-date-range.spec.ts`. Coverage: 1=morning, 2=evening, 3=filters/search/modal, 4=mobile (homepage), 4b=mobile-exhibitions (bottom-sheet popover), 5=SSG routes, 6=about/contact, 7=faq, 8=exhibitions home rail + page, 9=exhibitions popover, 10=i18n + link headers (+ mobile-i18n), 11=markdown content negotiation, 12=home date-range picker (+ mobile bottom sheet). 53 total tests across 16 specs.
- **Dev server:** Auto-started via `webServer` config on port 3000 (or `PLAYWRIGHT_PORT`); skipped when `PLAYWRIGHT_BASE_URL` is set
- **Mock dates:** Tests use `?mockDate=YYYY-MM-DDTHH:mm:ss` to control SGT time (Wed 8am/2pm/8pm, Sat/Sun)
- **Vitest exclusion:** `e2e/` directory excluded from vitest via `vitest.config.ts`
- **Skill:** `/sg-today-precommit-checks` runs the full pre-commit gate (tsc + lint + unit + Playwright) and reports a green/red summary

## Social Media Post Generator

- **ALWAYS use the skills** — `/sg-today-rednote` and `/sg-today-instagram`. They orchestrate Step 1-6 of the bespoke P×S SVG render pipeline (one slide = one self-contained SVG picking from 16 Photo Treatments × 14 Style Examples in `_shared/single-image-templates.md`). **Do NOT call `pnpm generate:social` directly** — the underlying `apps/scraper/src/social/generate.ts` always falls back to the deprecated `LAYOUTS` template path (one-size-fits-all chassis) and produces visibly stale "templated" carousels that the skills are specifically designed to avoid. The script is kept only for legacy reference / scraper-side smoke tests; see Phase 3 in `apps/scraper/src/social/generate.ts` deprecation header.
- **Skills:** `/sg-today-rednote` (Chinese caption + RN audience persona), `/sg-today-instagram` (English caption + general audience), `/sg-today-weekly-batch` (full week — 5 themes × 4 platforms in one shot via **Phase A** main-thread serial event selection → **Phase B** 10 parallel sub-agents (one per `theme × platform`, each renders slides + writes caption + finalises post.json) → **Phase C** main-thread writes 5 FB + 5 Threads captions reusing the IG image set. Each theme writes to its OWN publish-date directory matching `docs/marketing/strategy/overview.md` §2 cadence: week-preview→Mon, family→Wed, weekend-essentials→Fri, weekend-guide→Sat, next-week→Sun. Stops at drafts.).
- **Themes:** `week-preview`, `family`, `weekend-essentials`, `weekend-guide`, `next-week`
- **Cross-theme event dedup:** `loadRecentSelectedUrls(releaseDate, platform)` in `apps/scraper/src/social/query.ts` scans `output/social/{date}/{platform}/*/post.json` across a 7-day rolling window — `offset 0..6`, the release date directory itself plus the 6 prior days. `queryEvents` passes the resulting `Set<source_url>` as `dedupUrls` to `scoreEvent`, which applies a soft **−5 score penalty** when a candidate's `source_url` is already in the set (a genuinely strong marquee can still win). Per-platform isolation: rednote's `post.json` never affects instagram's dedup set and vice versa. For `/sg-today-weekly-batch`, each theme writes to a different publish date (Mon/Wed/Fri/Sat/Sun) and the 6-day rolling window naturally catches the previously-published themes — Wed family sees Mon week-preview, Fri weekend-essentials sees Mon+Wed, etc. The `offset=0` inclusion is defence-in-depth (e.g. a hotfix that re-renders two themes under the same date still dedups against itself).
- **Output:** `apps/scraper/output/social/{date}/{platform}/{theme}/`. **Platform format split:** RedNote → 1080×1440 **carousel** (`cover.jpg`, `event-*.jpg`, `post.json`, `caption.md`) — existing way. Instagram + Facebook → **reel-first (1080×1920)**: the IG skill renders `reel/00-cover.jpg` + `reel/01.jpg`…`reel/NN.jpg` (1080×1920 bespoke P×S slides) and composes `reel.mp4`; NO 4:5 carousel for IG. FB reuses IG's `reel/` set + `reel.mp4` at publish. (Render pipeline emits JPG since 2026-06-03 — sharp `.jpeg({ quality: 85, progressive: true, mozjpeg: true })`. R2 push/pull tolerate both .jpg and legacy .png for backward compatibility.)
- **Asset storage:** Hand-written `caption.md` stays in git (tracked, reviewed). PNG + `post.json` live in Cloudflare R2 (`r2://${R2_BUCKET}/{date}/{platform}/{theme}/`) — large/regeneratable, not worth carrying in repo history. Sync with `pnpm --filter @sg-today/scraper social:r2-push -- --date YYYY-MM-DD [--platform X --theme Y --dry-run]` and `… social:r2-pull -- --date YYYY-MM-DD [--force]`. Env vars: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`. Scripts in `apps/scraper/scripts/social-r2-{push,pull,shared}.ts`.
- **Reels (9:16 video):** `apps/scraper/src/social/reel.ts` + `pnpm --filter @sg-today/scraper social:reel -- --date YYYY-MM-DD --platform <instagram|rednote|facebook> --theme <theme> [--per-frame S --transition S --fps N --max-events N]` assembles a **silent** 1080×1920 H.264 `reel.mp4`. Two-step model: **(1)** the sg-today-instagram skill renders the reel's frames **at reel size (1080×1920)** using the same bespoke P×S design language as the carousel (paper bg, kicker, serif title + italic accent, white-framed zero-crop photo, dark schedule strip, editorial bullets, pull-quote, footer CTA), re-laid-out to fill the taller frame, one cover + one per event, palette derived per photo — written into a `{dir}/reel/` subfolder (`00-cover.jpg`, `01.jpg`, … numeric sort = play order). The canonical render pattern is a one-shot script mirroring the 4:5 render with `H=1920` — e.g. `apps/scraper/scripts/_render-2026-07-05-instagram-next-week-reel.mjs` (gitignored). **(2)** `social:reel` composes: frame source priority is (a) the `{dir}/reel/` set — used verbatim, the canonical path; (b) fallback — pad each finished 4:5 carousel slide (`cover.jpg`/`event-*.jpg`) with edge-sampled colour bars into `{dir}/reel-frames/` (leaves colour bands top/bottom; last resort when no `reel/` set exists). Frames static-crossfade (no Ken Burns). Requires ffmpeg on PATH (sharp for padding). **Silent by design** — trending audio is added in the platform app at publish. **Wired into `/sg-today-instagram` (Step 2.G) and `/sg-today-weekly-batch` (IG/FB are reel-first)** — the IG renderer emits `reel/` slides + `reel.mp4` per run. See Step 2.G in `.agents/skills/sg-today/sg-today-instagram/SKILL.md` and `docs/marketing/playbooks/social-channel-diagnosis-2026-07.md`.
- **Dependencies:** sharp (image composition), @napi-rs/canvas (text rendering), @anthropic-ai/sdk (Claude API), @aws-sdk/client-s3 (R2 sync), ffmpeg (Reels — system binary, not an npm dep)
- **Env vars:** `ANTHROPIC_API_KEY` (optional, falls back to basic text); `R2_*` (required for R2 sync, see above)

## Internationalization (i18n)

- **Library**: `next-intl` v4 with `localePrefix: 'as-needed'` (English at `/`, Chinese at `/zh/...`)
- **Config**: `apps/web/i18n/{routing,navigation,request}.ts` — `localeDetection: false` so `/` always serves English regardless of `Accept-Language` (Decision 2 of the design spec)
- **Messages**: `apps/web/messages/{en,zh}.json` — single-level namespaces, ICU MessageFormat. Both files MUST have identical key sets (parity test in `apps/web/tests/i18n/messages-parity.test.ts`)
- **Switcher**: `<LocaleSwitcher variant="nav" | "footer" />` writes a 1-year `sg-locale` cookie + uses `next-intl/navigation` `useRouter().replace`. Cookie is informational only (consulted by `<Link>` from `@/i18n/navigation`); URL prefix wins for direct visits — no auto-redirect
- **Internal `<Link>`**: import from `@/i18n/navigation`, NOT `next/link`. The `Link` wrapper auto-prefixes the active locale. Verified by `apps/web/scripts/check-link-imports.sh`
- **Admin**: `/zh/admin*` → 308 redirect to `/admin*` (admin not localized; middleware enforces this in `apps/web/middleware.ts`)
- **Events**: scraped event content (title, description, venue) STAYS English regardless of page locale; only chrome (filters, badges, time-line) is translated. `<StaticEventsForCrawlers>` always emits English so LLM crawlers (GPTBot, ClaudeBot, PerplexityBot) cite original content
- **Date/number formatting**: `apps/web/lib/format-date.ts` wraps `Intl.DateTimeFormat`/`NumberFormat` with locale parameter. `lib/exhibition-time.ts` returns a structured `TimeDisplay` discriminated union; rendering happens in `<ExhibitionTimeLine>` via `t()` + `formatMonthDay(date, locale)`
- **SEO**: every `generateMetadata` uses `buildAlternates(path)` from `i18n/routing.ts` to emit `alternates.languages.{en,'zh-Hans','x-default'}`. `app/sitemap.ts` emits one row per (route × locale) with `<xhtml:link>` alternates. `llms.txt` stays English-only — single source for LLM citation
- **Glossary**: `docs/i18n-glossary.md` — term consistency reference; update when introducing new domain terms
- **JSON-LD**: `<WebsiteJsonLd>` and `<EventListJsonLd>` accept optional `locale` prop; `<EventListJsonLd>` page-wrapper uses page locale but individual `Event.inLanguage` stays `"en"` because event data is English
- **Cloudflare next-on-pages**: locale routes `[locale]/about`, `[locale]/faq`, etc. use `export const runtime = "edge"`. Static event pages (`[locale]/events/[date]/...`) use `export const dynamic = "force-static"` + `generateStaticParams` enumerating all locales, so they prerender as pure static HTML rather than Node-runtime ISR functions

## Database

- **Supabase PostgreSQL** with PostGIS extension
- Main tables: `events`, `venues`, `categories`, `scraper_runs`, `date_format_rules`, `event_occurrences`, `deepseek_date_cache`, `deepseek_category_cache`
- `date_format_rules` — dynamic extraction rules per source (regex + JS logic)
- `deepseek_date_cache` — cross-cron memoization layer for DeepSeek date answers, keyed by `(source, sha256(source ‖ raw_text))`. Bypass call sites (eventbrite/sistic/onepa) and `processAutoFix` write here on confidence ≥ 80; subsequent scrapes with identical raw_text skip the HTTP call. TTL 30 days enforced at read time. See `lib/deepseek-cache.ts`.
- `deepseek_category_cache` — cross-cron memoization layer for DeepSeek category corrections, keyed by `(source, source_id)`. `processBatch` writes here on every successful fix; `upsertEvents` consults it before `enqueueSuspicious` and applies cached categories directly when hit, skipping the DeepSeek batch. TTL 30 days enforced at read time. `events.review_status='confirmed'` suppresses cache application so admin edits always win. See `lib/deepseek-category-cache.ts`.
- `events.raw_date_text` — stores original date text for re-processing
- `events.review_status` — null | needs_review | auto_resolved | confirmed
- `events.is_recurring` — boolean flag for periodic events (workshops, tours, recurring shows)
- `event_occurrences` — individual session dates/times for recurring events (DATE + TIME columns, FK to events with CASCADE delete)
- Events deduplicated by `UNIQUE(source, source_id)`; occurrences by `UNIQUE(event_id, date)`
- Migrations in `supabase/migrations/`

## Environment

- `.env` at project root (not committed)
- Required: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (web client factories in `apps/web/lib/` fail-fast via `requireEnv` when any is missing — a misconfigured deploy errors at startup rather than making a client pointed at `undefined`)
- **`ADMIN_EMAILS`** (comma-separated) — **mandatory for admin access.** `requireAdmin` (`apps/web/lib/require-admin.ts`) is **fail-closed**: an unset/empty list rejects EVERY request to `/admin/api/*` (401). A deploy that forgets it locks the admin panel out entirely — that is intentional (an empty list previously granted admin to any authenticated Supabase user). Distinct from `ADMIN_EMAIL` (singular) below, which is only the Resend recipient.
- Optional: `EVENTBRITE_API_KEY`, `NEXT_PUBLIC_GA4_MEASUREMENT_ID`, `DEEPSEEK_API_KEY`, `RESEND_API_KEY`, `ADMIN_EMAIL` (email recipient — the public `/api/{contact,feedback,report-event}` routes fail closed with 503 when unset, no hardcoded fallback), `RESEND_FROM` (verified sender domain; defaults to the Resend sandbox `onboarding@resend.dev`)
- DeepSeek tuning (all optional, default OK): `DEEPSEEK_TIMEOUT_MS` (default 30000), `DEEPSEEK_MAX_RETRIES` (default 2), `DEEPSEEK_RETRY_BASE_MS` (default 1000), `DEEPSEEK_MIN_INTERVAL_MS` (default 1000 — process-wide throttle so concurrent scrapers don't burst past the API's RPM cap; set to 0 in tests / one-off scripts)

## Local audit (shadow Supabase)

To measure audit accuracy without touching prod, run scrapers + audit against an isolated local Supabase. Migrations apply automatically; `date_format_rules` is copied from prod each run; DeepSeek is short-circuited so the run is deterministic.

Setup (once):

```bash
brew install supabase/tap/supabase
cp .env.audit.example .env.audit  # then fill PROD_* keys + paste local keys after first `supabase start`
```

Run an audit:

```bash
apps/scraper/scripts/audit-local.sh
# Flags:
#   --keep                    leave local supabase running after audit
#   --skip-seed               don't re-copy date_format_rules from prod
#   --with-deepseek           run the FULL pipeline incl. DeepSeek learning. Default
#                             is SKIP_DEEPSEEK=1 (deterministic baseline). Use this
#                             only when verifying the rule-learning loop closes.
#                             Accuracy becomes non-deterministic between runs.
#   --source <name1,name2>    scope to specific sources (e.g. --source mandai,nparks).
#                             Skips cross-source dedup. Useful for ~2-min smoke tests
#                             when iterating on a single source's parser.
```

Pipeline: `supabase start` → `audit:seed-rules` (prod → local `date_format_rules`) → `audit:local` (scrape into local DB + snapshot to `tmp/audit.db`, with `--source` filter when set) → `audit:dump-sidecars-local` (export `is_recurring` + `event_occurrences` to JSON sidecars before teardown) → `supabase stop --no-backup` (wipe).

`supabase/config.toml` disables `realtime / inbucket / storage / studio / edge_runtime / analytics` to lower docker resource use; `auth` stays on because RLS policies reference `auth.role()`.

By default `SKIP_DEEPSEEK=1` (set in `.env.audit`) gates `lib/deepseek.ts` and `lib/category-fix.ts`; both return `null` / `[]` when set so existing rules are measured against the live source pages without learning new ones mid-run. Pass `--with-deepseek` to `audit-local.sh` to override (the wrapper exports `SKIP_DEEPSEEK=0`, which takes precedence over `.env.audit` because tsx's `--env-file` doesn't override existing process env). Use the override only when you want to verify the rule-learning loop closes — not for week-over-week accuracy diffs.

Compare two audit reports (per-source × per-dimension Δ table):

```bash
cd apps/scraper && pnpm run audit:diff -- 2026-05-01.md 2026-05-02.md
# resolves filenames under docs/audits/event/ if not absolute
```

## Deployment

- **Web**: Cloudflare Pages — auto-deploys from GitHub `main` branch
  - Live URL: https://sgtoday.sg (custom domain)
  - Build: `pnpm --filter @sg-today/web build:cf`
  - **Vercel CLI is pinned exact** (`vercel` in `apps/web` devDependencies) AND `build:cf` invokes it explicitly. `next-on-pages` used to run its own `vercel build` via `prefer-if-needed`, which on the Cloudflare builder silently fell through to `pnpm dlx vercel build` and picked up the latest CLI **despite the local pin**. vercel 54.21.0 broke the build that way (`Invalid prerender config` became fatal alongside an ENOENT wasm copy with a doubled `apps/web/apps/web/.next` path). Fix (2026-07-12): `build:cf` is now `pnpm exec vercel build && pnpm exec next-on-pages --skip-build` — `pnpm exec` resolves the pinned 54.20.1 for the Vercel build, and `--skip-build` stops next-on-pages from re-running (and `dlx`-floating) its own. `@cloudflare/next-on-pages` must stay in **`dependencies`** (not devDependencies) so the Cloudflare toolchain resolves it reliably — a 2026-07-11 audit "cleanup" that moved it to devDependencies triggered exactly this `dlx` fallback; do not move it back. To bump the pin deliberately, run `pnpm --filter @sg-today/web build:cf` locally and confirm the log shows `pnpm exec vercel build` (never `pnpm dlx`). The four `Invalid prerender config for /[locale]/events/...` lines are a pre-existing non-fatal warning on 54.20.1 — not a regression signal by themselves.
  - Config: `wrangler.toml` at project root
  - Env: `apps/web/.env.production` for `NEXT_PUBLIC_*` (baked at build time)
  - **PR previews** come from the Cloudflare Pages **GitHub integration** (dashboard-side, not in this repo): every branch push builds a preview and the `cloudflare-workers-and-pages` bot comments the URL on the PR. Previews are **subdomains**, not subpaths — `https://<hash>.sg-today.pages.dev` + branch alias `https://<branch-slug>.sg-today.pages.dev`. Whether a branch gets a preview is governed by Dashboard → sg-today → Settings → Builds & deployments → **Preview deployments branch control** (between 2026-06-22 and 2026-06-23 this was narrowed to `feat/*`-only, silently skipping every `fix/*` PR; restored to all non-production branches on 2026-07-06 — check here first when a PR mysteriously has no preview). Cloudflare does NOT stamp `X-Robots-Tag` on previews (verified 2026-07-06, contrary to its docs), so `middleware.ts` noindexes every `*.pages.dev` host itself (also covers the bare `sg-today.pages.dev` production alias — canonical is sgtoday.sg). Production only moves via `deploy.yml` (`--branch=main`, gated on main CI). E2E: host-based noindex asserted in `test10-link-headers.spec.ts`.
- **Scraper**: GitHub Actions — three cron jobs in `Asia/Singapore`
  - Workflow: `.github/workflows/scraper.yml`
  - `00:00 SGT` — `runFastScrapers` (eventbrite / sistic / onepa / luma) — also flushes the category-fix buffer and sends a per-group email digest. Was twice-daily (00:00 + 12:00 SGT); collapsed to once after the 12:00 slot was judged redundant — event listings rarely move enough mid-day to justify a second scrape, and the second run roughly doubled DeepSeek + Supabase write load for marginal freshness gain.
  - `03:00 SGT` — `runSlowScrapers` (visitsg / gbtb / natgallery / sentosa / nparks / sportshub / esplanade / nlb / mandai / activesg / meetup / heritage-museum / heritage-fest) — also flushes the category-fix buffer and sends a per-group email digest
  - `04:00 SGT` — `runDedup` (cross-source title/venue/day collapse)
  - **DeepSeek runs inline during scrape** via `lib/inline-autofix.ts` (`applyDateAutoFix` / `applyPriceAutoFix` / `applyOccurrenceAutoFix`) plus the per-source inline calls in sistic / eventbrite / onepa — no post-scrape DeepSeek cron exists. The previous 5:00 SGT `runValidationAndDigest` and 05:30 SGT `runOccurrenceGeneration` jobs were deleted in PR 6c
  - Email digest fires per scraper-group: 2/day in cron mode (one each from runFastScrapers + runSlowScrapers); 2 per `runOnce` invocation in CI (one fast + one slow)
  - Manual trigger: Actions tab → "Scraper" → "Run workflow"
  - Secrets: set in GitHub repo Settings → Secrets → Actions
  - **SSG freshness**: after each successful scrape, the workflow POSTs to `CLOUDFLARE_DEPLOY_HOOK` (Cloudflare Pages → Settings → Builds & deployments → Deploy Hooks) to trigger a Pages redeploy. SSG snapshots (homepage, `/events/[date]/*`, sitemap, llms.txt, JSON-LD) stay fresh within ~5 min of scrape completion. Cloudflare next-on-pages doesn't support Next.js ISR natively; this is the workaround. Step is a no-op when the secret is unset.
- **Local scraper**: `pnpm --filter @sg-today/scraper start:local` (loads `.env`)
- **Local web**: `pnpm --filter @sg-today/web dev` (Turbopack)
- **Consent Mode v2**: `apps/web/middleware.ts` reads Cloudflare's `cf-ipcountry` header on every page request and writes a `sg-consent-default` cookie (`denied` for EU/UK/EEA, `granted` for SG/RoW). An inline script in `app/layout.tsx`'s `<head>` reads that cookie + `sg-today-cookie-notice` localStorage at parse time and sets `gtag('consent', 'default', …)` before GA4 loads. `cookie-notice.tsx dismiss()` calls `gtag('consent', 'update', { analytics_storage: 'granted' })` so EU/UK visitors who acknowledge the notice get full GA tracking. SG/RoW visitors are granted by default and the cookie notice still tracks the dismiss for symmetry.
