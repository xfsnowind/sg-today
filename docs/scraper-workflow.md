# Scraper Workflow

> **Companion docs:** `data-pipeline.md` (learned-rule safety, DeepSeek cost model,
> DB/cache invariants, env vars), `web-architecture.md` (Next.js app),
> `deployment-and-ops.md` (CI, cron, local audit). `CLAUDE.md` is the summary index.


## 1. Overview

### 1.1 The big picture

```
                       Scheduling (§2.1)
                       GitHub Actions cron — scrape / dedup
                                │
       ┌────────────────────────┴────────────────────────┐
       ▼                                                 ▼
   scrape group                                  Cross-source Dedup
   (15 sources, ×1/day)                          (§2.9, ×1/day)
       │                                                 │
       │           Per-source Pipeline (§2.2)            │
       │   fetch → parse → enrich → inline autofix       │
       │           → upsertEvents → recategorize         │
       │                                                 │
       │   ─── inside the pipeline, four resolvers ───   │
       │   Date Resolution        (§2.3)                 │
       │   Price Resolution       (§2.4)                 │
       │   Category Tagging       (§2.5)                 │
       │   Occurrence Expansion   (§2.6)                 │
       │                                                 │
       │   ─── shared safety nets ───                    │
       │   LLM Backstop           (§2.7) ← DeepSeek      │
       │   Rule Learning          (§2.8) ← persists      │
       │                                  learned rules  │
       │                                                 │
       ▼                        ▼                        │
       └─── Run Report (§2.10) — one digest email ───────┘
                                  + reset stats
                                                         │
                                                         ▼
                              Supabase: events / event_occurrences
                                      + learned rule tables
                                                         │
                                                         ▼
                              Cloudflare Pages → SSG refresh
```

**One sentence.** Every cron tick fetches a group of sources, runs
each item through four resolvers (date / price / category /
occurrence), uses an LLM backstop when a resolver misses, persists the
LLM's answer as a reusable rule so the next scrape doesn't need to
ask, upserts to Supabase, sends a run report, and triggers a Pages
redeploy.

### 1.2 Module index

| Module | Responsibility | Section |
|--------|----------------|---------|
| **Scheduling** | Translate a cron tick (or manual trigger) into "run this group of scrapers, then send the report" | §2.1 |
| **Per-source Pipeline** | For one source: fetch listing → normalize → enrich → upsert | §2.2 |
| **Date Resolution** | Turn `raw_date_text` (or API fields) into ISO `start_time` / `end_time` | §2.3 |
| **Price Resolution** | Set `price_min` / `price_max` / `currency` / `is_free` | §2.4 |
| **Category Tagging** | Assign category labels using DB rules + keyword fallback | §2.5 |
| **Occurrence Expansion** | Materialize one row per session for `is_recurring=true` events | §2.6 |
| **LLM Backstop** | Inline DeepSeek call when any resolver misses; throttled, deduped, counted; cross-cron answer caches for date + category memoize prior answers so subsequent scrapes skip the HTTP call | §2.7 |
| **Rule Learning** | Persist confident LLM answers to DB rule tables (`date_format_rules` / `price_patterns` / `category_keywords`) so next scrape's primary path matches without DeepSeek | §2.8 |
| **Cross-source Dedup** | Collapse `(title, venue, day)` duplicates across sources | §2.9 |
| **Run Report** | One digest email per scrape — corrections + DeepSeek calls + rule-save failures | §2.10 |
| **Operator Console** | Admin pages — review queue + rule browsers + per-source manual triggers | §2.11 |
| **Shadow Audit** | Run the full pipeline against an isolated local Supabase for accuracy measurement | §2.12 |

### 1.3 At-a-glance facts

| Aspect | Value |
|--------|-------|
| Active sources | 15 |
| Active events at any time | ~1,200 across 8 categories |
| Where it runs | `.github/workflows/scraper.yml`, dispatched daily by the Cloudflare worker `workers/scraper-trigger` (the workflow's own cron is a guarded backup) |
| Local one-shot | `pnpm --filter @sg-today/scraper start:local` (= `--mode` unset → scrape → dedup) |
| Single source | `cd apps/scraper && pnpm tsx src/sources/<source>.ts` |
| DB output | `events` + `event_occurrences` (recurring sessions) |
| Learned-rule output | `date_format_rules`, `price_patterns`, `category_keywords` |
| LLM answer caches | `deepseek_date_cache`, `deepseek_category_cache` |
| Config | `.env` (prod), `.env.audit` (local audit) |

> **Switching a source off.** A source that cannot be fetched at all leaves
> `ALL_SOURCES` and is marked `group: "disabled"` in `SCHEDULES`, with the reason
> for /admin/scrapers. It does NOT go into `KNOWN_EMPTY_SOURCES`: that set is for
> sources we still request, and its guard test keeps a live 403 out. The two
> heritage.sg sources were off this way from 2026-08-26, because the site answers
> datacenter IPs with HTTP 403. They were deleted on 2026-12-25 together with
> reddit, which was off for its content. Their stored events stay in the
> database. The only two that were still to come had the wrong year, and
> `supabase/maintenance/20261225-heritage-fest-wrong-year.sql` takes them off.


### 1.4 Cron schedule

GitHub Actions workflow (`.github/workflows/scraper.yml`) runs once a
day — started since 2026-12-08 by the Cloudflare worker
`workers/scraper-trigger`, not by its own cron (see the note below the
table). It calls the scraper with `--mode all`;
`apps/scraper/src/index.ts` routes that to the `runScrapeThenDedup`
sequencer in `lib/run/run-daily.ts`, which runs both steps in one process.

| SGT (Asia/Singapore) | UTC | `--mode` | What runs | Sources |
|----------------------|-----|----------|-----------|---------|
| `03:00` | `0 19 * * *` | `all` | `runScrapers()` → `runDedup()` | eventbrite, sistic, onepa, luma, visitsg, gbtb, natgallery, sentosa, nparks, sportshub, esplanade, nlb, mandai, activesg, meetup; then cross-source `(title, venue, day)` collapse |

> **2026-12-08: the trigger left Actions.** In the week before, Actions
> started the `0 19 * * *` schedule 5–20 h late every day and dropped it
> on 12-03 and 12-08; on 12-08 nothing was scraped, no digest went out,
> and nothing said so. The Cloudflare worker `workers/scraper-trigger` now
> dispatches the workflow at 03:00 SGT and checks again at 05:00 SGT — no
> run → re-dispatch + email; only the backup's run (no dispatch) → email,
> because the worker's own dispatch is broken. The workflow keeps `41 19 * * *` (03:41 SGT)
> as a backup whose `guard` job skips the scrape when today's run already
> exists (`scripts/scraper-run-guard.mjs`). Details:
> `docs/deployment-and-ops.md` → Scraper.

> **History of the cadence.** Scrapers used to be split into a `fast`
> group (eventbrite / sistic / onepa / luma) and a `slow` group (the
> rest), because `fast` fired twice daily (00:00 + 12:00 SGT) while
> `slow` ran once. The 12:00 slot was retired — once-daily proved
> enough for the listing cadence and roughly halved DeepSeek +
> Supabase write traffic — which left two once-daily groups with no
> reason to be apart. They merged on 2026-08-15 into a single
> `scrape` group, and the merged pair then moved an hour earlier
> to 03:00 / 04:00 SGT.
>
> **2026-08-28: dedup's separate 04:00 slot merged in as well.** It had kept its
> own cron because it must follow every source and because a separate job gave it
> an independent failure domain. The first reason survives; the second moved into
> code. What broke the design was the assumption underneath: Actions makes **no
> punctuality guarantee**. That morning GitHub delayed the 19:00 UTC scrape
> trigger by **7h26m** (starting 02:26 UTC = 10:26 SGT) and then **dropped the
> 20:00 UTC dedup trigger** — it discards backed-up schedule events — so dedup
> never ran and the digest said nothing. Sequencing in-process makes ordering
> structural and removes the reverse race too. `lib/run/run-daily.ts` still runs
> dedup when scrape throws, and exits 1 so the job goes red
> (`tests/run-daily.test.ts`). Saves a job's checkout + `pnpm install`.
>
> One thing none of the merges changed: **meetup stays once-daily** for
> the compliance reason in `docs/legal-compliance-audit.md` (ToS §5.4
> forbids commercial scraping, robots.txt blocks `/gql*`) — if this
> group's cadence is ever raised, meetup must be split back out rather
> than carried along.
>
> The old `fast`/`slow` names had also inverted against reality. Measured
> on production, the 4-source "fast" group took 5–7 min (eventbrite's
> per-event detail fetches plus sistic/onepa inline DeepSeek) while the
> 13-source "slow" group took 2–3.5 min.

Manual trigger: GitHub UI → Actions → Scraper → Run workflow. The
`step` input has three values: `all` (default, and what the trigger worker dispatches —
scrape → dedup sequentially in one process), `scrape`, `dedup`. The two
single-step values remain for manual use, e.g. re-running dedup alone. `--mode fast` and `--mode
slow` are still accepted as deprecated aliases for `scrape` (they warn
and continue) so a stale bookmark or dispatch choice doesn't exit 1 and
read as a broken scraper.

> **Note.** `apps/scraper/src/index.ts` also has a `--cron` mode using
> `node-cron` — that path keeps a long-running process alive with its
> own internal scheduler. It is not used in production; the scheduling
> happens in the Cloudflare trigger worker, which dispatches the GitHub
> Actions workflow. `--cron` is only relevant for
> local long-lived processes. It runs once at startup and again at each
> 03:00 SGT tick. A tick that fires while a run is still going is skipped
> and logged at error level (`startDailyCron` in `lib/run/run-daily.ts`, #90).
> A run still going at the next day's tick is treated as hung: the process
> logs it at error level and exits 1, so a restart begins with a fresh run.

### 1.5 Run cadence summary

- **One digest email a day in production**, sent by the 03:00 SGT
  scrape. The dedup step after it sends none. Each manual `all` or
  `scrape` run sends one more. Details in §2.10 Run Report.
- **No post-scrape cron.** Date / price / category / occurrence
  backstops all run inline during the scrape (§2.7 LLM Backstop).
- **DeepSeek calls decay over time.** Cross-cron answer caches
  (date + category, §2.7) memoize confident LLM answers; a row that
  triggered DeepSeek on its first scrape is served from cache on
  every subsequent run with the same input. Digest emails surface
  per-source cache-hit counts so the operator sees decay in real
  time.

---

## 2. Sub-modules

### 2.1 Scheduling — entry & orchestration

**Responsibility.** Translate a CLI invocation into "run these
scrapers in this order, then send the digest."

**Files.**
- `apps/scraper/src/index.ts` — argv parser; dispatches to one of:
  `--source <name>` (single source, no post-steps), `--mode
  all|scrape|dedup` (GitHub Actions runs `all`, which is scrape →
  dedup; the other two are one step; `fast`/`slow` still accepted as deprecated aliases for
  `scrape`). The `--mode` parsing lives in
  `lib/run/parse-step-mode.ts` as a pure function — index.ts itself can't
  be imported by a test (its top level initialises Supabase and
  registers `cron.schedule`), so the alias behaviour would otherwise
  have had no coverage. Also `--cron` (long-running with internal `node-cron`),
  default = `once` (scrape → dedup, used by `start:local`).
- `apps/scraper/src/lib/run/orchestrator.ts` — `runScrapers()`, plus the
  `ALL_SOURCES` inventory it hands to `runSources()`
  (`lib/run/run-sources.ts`). That one function holds the run and decides
  when each in-process store is emptied. In order:
  1. Empty what served only the last run: the DeepSeek call dedup map
     (`clearScrapeSessionDedup()`, closes R7), the occurrence-fallback
     counter and the caches of the three learned-rule tables.
  2. `Promise.allSettled(...)` over every `runScraper(name, fn)`.
  3. `runPostScrape()` (`lib/run/post-scrape.ts`) —
     `purgePastEventbriteEvents()`, then
     `pruneCancelledEventbriteEvents()`: Eventbrite ToS §3.1 + soft
     cancel for 404'd URLs. Runs once per scrape, before the digest so
     its counts reach the email (`No action needed`) and a failed
     delete, read or cancel write reaches `Needs action` (#116).
  4. `flushAll()` from `category-fix-buffer.ts` — drain residual
     suspicious-category events to DeepSeek (batch < 20 leftovers);
     see Category Tagging §2.5 for the buffer protocol.
  5. Empty the failure and autofix stores into one `RunSignals` value,
     then `sendScrapeDigest(buildScrapeDigest(...), ...)` — send email
     (Run Report §2.10) + `resetStats()` for DeepSeek counters. One
     email per scrape, and its DeepSeek stats now cover the whole run
     rather than being split into two half-views by `resetStats()`.

  `--source` and `src/audit.ts` call `runSources()` with
  `report: null`, which leaves only step 2: no store is emptied, nothing
  is purged or sent. `--source` also runs its sources one after the
  other (`inTurn`). A new store needs its line in `run-sources.ts`:
  `tests/lib/run-lifecycle.test.ts` fails on a file with module state
  that `run-sources.ts` does not import.

  `ALL_SOURCES` is exported so `lib/run/scraper-schedule.ts` (the inventory
  behind /admin/scrapers) and `src/audit.ts` can both read from it
  instead of re-listing sources. All three had already drifted: the
  schedule list was missing luma / heritage-museum / heritage-fest, so
  the admin page reported 14 of 17 sources, and `audit.ts` had meetup in
  its `fast` group while production scraped it in `slow`. A test pins
  the schedule list against `ALL_SOURCES`.
- `apps/scraper/src/runner.ts` — `runScraper(name, fn)` wrapper:
  logs, records to `scraper_runs` table, swallows per-source errors so
  the other sources still run.

**Invariants.**
- Every scrape empties the in-process stores (steps 1 and 5 above),
  so a digest reports its own scrape. The exception is a scrape that
  threw before its digest: the next digest of that process has what
  it found.
- `Promise.allSettled` (not `Promise.all`) — one source's failure
  must not abort the others.
- Digest goes out even when a scraper errored; `runScraper` records
  the failure on `scraper_runs`.

### 2.2 Per-source Pipeline — fetch / enrich / upsert

**Responsibility.** For one source, fetch the listing, normalize each
item to `ScraperEvent`, enrich with detail-page calls if needed, and
write the rows.

**Common shape.** Every source under `apps/scraper/src/sources/<source>.ts`
exports `scrape<Source>`, which `defineSource` (`lib/run/source-run.ts`)
makes from the source's key, its `listing` (`"complete"` or `"partial"`)
and its `collect` function. `collect` does A to C and returns the events.
`defineSource` does D to F for every source and returns
`{ found, created, updated }`:

```
A. fetch listing                 → normalize cards → ScraperEvent[]
B. detail-page enrichment        → mutate inserts in-place
C. per-source inline autofix     → applyDateAutoFix / applyPriceAutoFix
                                   for rows the primary path missed
D. upsertEvents(events)          → DB write + recategorize +
                                   applyOccurrenceAutoFix +
                                   buffer suspicious categories
E. persistPendingOccurrences     → sessions of the rows that were written
F. reportAbandonedRows           → only for a complete listing: active
                                   rows that it no longer names
```

**EventInsert** (`packages/types/src/event.ts`) — DB write contract;
required fields: `title`, `start_time`, `is_free`, `category`,
`source`, `source_id` (unique within the source). Set `raw_date_text`
whenever you have one — it's the input DeepSeek sees when the date
pipeline misses.

**ScraperEvent** — what a source builds: the same fields without
`category`, which `upsertEvents` fills from `categorizeEvent()`, plus
transient `_`-prefixed fields (e.g. `_pendingOccurrences`,
`_meetupOnline`, `_categoryHint`). `upsertEvents` strips these before
DB write.

**One `source_id` twice in a batch.** `upsertEvents` writes the first
event and drops the later one, since one request cannot write a row
twice. Until 2026-12-23 it did so without a word, and `afterWrite` still
got both, so the dropped event's sessions replaced the kept one's (#451;
mandai's id is the title's slug, which is the likely reason that one
"Rhino Discovery Booth" had another's sessions). Now `afterWrite` gets only the events written, and
every drop is logged with its source and id. A drop with another title,
start, end or sessions is also a Watch line in the digest
(`kind: "unwritten"`), which does not escalate. An identical repeat is
only logged: meetup's paging returns some almost daily.

**An event the operator confirmed.** Its time is the operator's (owner
decision 2026-12-24, #401). `upsertEvents` keeps the stored `start_time`,
`end_time` and `review_status` of a `confirmed` row, whatever this run
read and whatever its verdict is, `needs_review` included. The title,
price, image, category, sold-out and cancelled still follow the source.
The stored sessions stay too, unless this run read the confirmed time.
A real change of date upstream therefore reaches the site only when the
operator confirms the event again, and the digest says so under Watch,
with its count of days: one line for each event whose listing has
another date text than before, and one line per source for the events
that we read otherwise from the same text, or from a source that gives
no date text. None of them escalates. A line ends once this run reads the
confirmed time, and an event that is over gets none. The rules are in
`lib/store/confirmed-row.ts`.

The stored rows are read after every wait for DeepSeek, so an event
confirmed during one counts as confirmed. A few seconds are left between
that read and the write, because PostgREST puts no condition on an
upsert. An event confirmed in them goes back to `needs_review`, with a
Watch line that asks to confirm it again: its time is ours by then, and
must not pass for the operator's.

**What a confirm does to the sessions.** The site lists a recurring event
by its sessions, and its card and JSON-LD go by `schedule_pattern`, so
both have to agree with the confirmed time
(`apps/web/lib/admin/confirmed-sessions.ts`). A corrected clock moves the
sessions that had the old one. Another start day leaves out the sessions
before it, or all of them when none is on it. Another end day leaves out
those after it. The form names how many go, and nothing is saved until the
operator agrees to that number. The weekly pattern takes the new clock,
and goes when its weekdays no longer fit or when only some sessions took
the new clock. A time saved unchanged leaves
the sessions and their pattern as they are; a pattern without sessions has
to agree with it all the same. An end before the start is refused.

### 2.3 Date Resolution

**Responsibility.** Convert `raw_date_text` (or structured API
fields) into a `start_time` / `end_time` ISO timestamp pair.

**Entry point.** `lib/dates/date-handler.ts:extractDateTime(rawText, source)`
returns the first successful `ScheduleResult` or `null`. DeepSeek is
**not** called here; the caller decides whether to escalate.

**Layered chain (priority order).**

| Layer | What it tries | When it fires |
|-------|---------------|---------------|
| 0 | `parseISODateTime` — fast path for `YYYY-MM-DDTHH:MM` / `YYYY-MM-DD HH:MM` | Always first |
| 1 | `loadRules(source)` + `tryRules` — DB rules from `date_format_rules` (regex + JS extract logic) | Always. A failed read skips the rules for that text and is reported in the digest (#134). It is retried on later texts up to `MAX_RULE_READS` (3) failures per source per run, then not read again that run |
| 2 | `parseMultiSessionNotes` — recurring / multi-session / grouped dates | Skipped when `rawText` already contains an explicit calendar date — let the source handler own those |
| 3 | Source-specific handler at `lib/handlers/{source}.ts` | When the source has a registered handler. A handler that throws is logged and reported in the digest as a parser break, one line per source with a count, and the text carries on to Layer 3.5 (#292). A handler module that fails to import is reported once per run under its own line and not imported again that run |
| 3.5 | `parseMultiSessionNotes` retry — only for explicit-date text the source handler couldn't parse | When Layer 2 was skipped due to explicit date AND Layer 3 returned `null` |
| — | Returns `null` | Every layer missed — caller decides whether to escalate to DeepSeek |

A `null` return is the gate that unlocks DeepSeek (see §2.7).

**A day the calendar does not have is no date (#269, #594, #598).**
`parseEventDateExplicit`, `parseMultiSessionNotes`, `parseOccurrenceText`,
visitsg's card dates and the date readers of mandai, gbtb, nparks, sistic,
esplanade, sentosa and sportshub's cards answer `null` for 29 Feb of
a common year, 31 Apr, or a month past 12 (`date-utils.ts:ymdIfReal`). The two ways of
building a day were wrong differently: a hand-built string kept
`2027-02-29`, which Postgres refuses on `event_occurrences.date` — one
such session loses the whole event's session set — while `Date.UTC`
rolled it over without a word, to 1 Mar, and visitsg's `15-04-2026`
(a DD-MM-YYYY card that fits the MM-DD-YYYY regex) to 4 Mar 2027. The
other sessions of the text stay, and the digest names the dropped day
under Watch (`"29 Feb 2027" is not on the calendar`). When it is the
FIRST day of an `event_date`, that text gives no date and the listing's
own stands. A line whose only day was dropped is no weekly rule either:
"Saturday (31 Apr) : 11AM" is not every Saturday.

The LAST day of a range is the last day of its month instead
(`rangeEndOrReport`, or `isoEndOrReport` for an ISO text): "1 Mar - 31 Apr
2027" ends on 30 Apr, since without an end a run of months is on the site
on its first day only. "32 Jun" is in no month and stays unread, and the
range with it. A range whose FIRST day does not exist is not read at all:
its last day is no start. The gbtb and nparks handlers say so with
`NO_DATE`, a result that holds nothing. After a `null`, Layer 3.5 took
"Wed, 31 Feb 2027 09:00AM" for every Wednesday, and the last day of such a
range for its start.

**A range writes its year once (#599).** `readRange` in
`schedule-parser.ts` reads the "28 Dec - 3 Jan 2027" of gbtb and mandai: the
first day takes the year of the last, or the year before when it would lie
after it (`yearOfFirstDay`, also sistic's). It took the last day's year as
it was, so the event started almost a year after it had ended. Both sites
write the year in every such label seen so far. This rule does not ask the
weekday, as `yearBesideDay` does: gbtb misspells them ("Sat, 26 Dec - Sun,
27 Dec 2027" has the weekdays of 2026).

**A text that is only schedule gives its own dates (#265, #420, #426).**
`parseMultiSessionNotes` takes "Sun, 05 Apr & 26 Apr: 2PM" for every Sunday
and "19 Dec 2026 - 31 Jan 2027, 10am - 6pm" for its last day. When the WHOLE
text fits the grammar of §2.6, its dates replace that reading: the next of a
list, the first to the last day of a run. One word more ("closed", "from")
can turn a line round, so such a text keeps the old reading. So does one that
can mean two things: a weekday that is not its date's; a run that begins and
ends on one weekday, or names a weekday at one end only (a weekly course); a
list with a year left out that neither `event_date` nor its other dates settle
("27 Dec 8pm, 10 Jan 2027 8pm"). A list can write its months in full ("Fri, 02
April 2027 8PM - 9PM"); the older reading put the first show's 9pm on the last
day (#834). An event ends with the last session of its last day (#845): a day of
"2PM - 4PM & 6PM - 8PM" was over at 4pm. A text that is only weekdays and times has
every day it names ("Tue – Sun 10.30AM - 6PM"). A run whose ends are the two
days of a course ("Tue, 5 Jan 2027 - Thu, 28 Jan 2027: 7pm - 9pm", or Saturday
to Sunday) is read as every day: nothing in the text tells the two apart, and
the many-day cards of nparks are written so. Eventbrite descriptions are not
read this way (§ eventbrite).

> **Layer 1 was silently DEAD until 2026-08-10.** `runExtractSandboxed` wrapped
> every learned body as `(function(text){BODY})(text)`, which only works for a
> STATEMENT LIST — but DeepSeek overwhelmingly stores a complete function
> expression, and embedding one as a statement makes it an anonymous function
> **declaration** (`SyntaxError: Function statements require a function name`).
> An arrow body is quieter and worse: it parses, evaluates to a function value,
> and is discarded → `undefined`. Across all 244 active production rules:
> `function(text){…}` 150, `function name(text){…}` 55, arrow 2, bare statements
> 37 — so **0 of 244 could parse their own `example_input`**.
>
> Nobody noticed because `tryRules` held a bare `catch { /* Skip broken rules */ }`
> that swallowed all 244 failures: `/admin/rules` reported "244 active", every
> scrape re-paid DeepSeek for formats it had "learned", date accuracy stayed at
> 94.6% (Layers 2/3 were carrying it), and no test failed. Failures now go through
> `recordRuleFailure`, one record per rule, logged once per rule per run. Until
> #91 (2026-12-20) nothing read the count, so the digest still said nothing:
> the orchestrator now drains it (`drainRuleFailures()`) into the health
> section's `⛔ Needs action` tier, one line per source naming the rule, and the
> subject escalates. A rule the validator is still judging (`candidate`) is
> logged but not counted: it is not in `date_format_rules` to deactivate.
> A non-match, and a rule that runs but yields no date, are NOT failures —
> counting normal skips would bury the signal.
>
> Cleanup: `(source, regex_pattern)` dedups on the literal regex STRING, so
> equivalent spellings (`^…$`, `\s+` vs a space, extra parens) each inserted a
> row — 244 rules covered ~45 real formats, esplanade holding **27 for ONE
> format**. 5 esplanade clones read US `M/D` as `D/M`, and with every rule at
> `priority: 5` and `tryRules` returning the FIRST match, which answer won was
> row-order roulette. See `supabase/maintenance/20260810-deactivate-redundant-date-rules.sql`.

**Key files.**
- `lib/dates/date-handler.ts` — chain dispatcher + `scheduleToISO()`.
- `lib/rules/learned-rules.ts` — the runner, the table read and the save gate the learned-rule tables share
- `lib/rules/rule-engine.ts` — `loadRules` (caches only a read that worked), `tryRules`, `saveRule`
  (throws on Supabase error).
- `lib/dates/schedule-parser.ts`, `lib/dates/date-utils.ts` — shared parsers.
- `lib/handlers/{source}.ts` — per-source parsers. Layer 3 has gbtb,
  nparks, sistic and sportshub. The mandai, sentosa and visitsg (`stb.ts`)
  ones are called by their source, outside the chain.

### 2.4 Price Resolution

**Responsibility.** Set `price_min`, `price_max`, `currency`,
`is_free` on each event.

**Two flavours of source.**

| Flavour | Sources | Price extraction |
|---------|---------|------------------|
| Hardcoded extractors | gbtb, natgallery, nparks, onepa, sportshub, eventbrite, sistic, meetup, sentosa, esplanade, nlb, activesg | Per-source code path; varies (API field, JSON-LD `offers`, scraped prose, inline JSON) |
| Sticky-learning | visitsg, mandai | Try learned regex first via `tryPricePatterns(source, prose)` from `price-runner.ts`; on miss, save snippet to `events.raw_price_text` for `applyPriceAutoFix` to handle (LLM Backstop §2.7 → Rule Learning §2.8) |

**Key files.**
- `lib/price/price-runner.ts` — `loadPricePatterns` (cached) +
  `tryPricePatterns` + `savePricePattern` for the sticky-learning
  loop. A learned price rule whose `extract_logic` throws goes through
  the date rules' `recordRuleFailure` with `kind: "price"` (#130), so it
  reaches the digest's `⛔ Needs action` tier naming the rule and
  `/admin/price-patterns`. It used to be a bare `catch { return null }`,
  identical to "no rule matched".
- `lib/price/price-prose.ts` — `extractPriceProse` lifts $/SGD/free
  snippet from event description.
- `lib/price/price-enrichment.ts` — `enrichPriceFromProse`, the whole
  path for visitsg and mandai: snippet, stored ask-state, learned
  pattern, then DeepSeek.
- `lib/price/price-auto-fix.ts` — `processPriceAutoFix` calls DeepSeek
  via `callDeepSeekPrice`; tiered confidence thresholds (RESOLVE=70 /
  ACTIVATE=80) decide whether to persist a learned `price_patterns`
  row.

  **Rule save is independent of price usability** (fixed 2026-08-11).
  It used to sit inside `if (confidence >= 70 && (usable || isFree))`
  with `usable = min != null && max != null`, so a one-sided answer
  discarded a good regex along with the price — which is why
  `price_patterns` held **0 rows** after months of scrapes. The real
  call, replayed: prose `"…all priced below S$15,000."` → confidence
  90, `is_reusable: true`, `extracted { min: null, max: 15000 }`, plus
  a valid `priced_below_amount` rule, all thrown away. A regex's
  reusability does not depend on this event's price being complete,
  and once the rule lands `tryPricePatterns` intercepts the prose
  BEFORE DeepSeek — that is what actually stops the repeat billing.
  All three safety gates still apply unchanged; widening WHEN a rule
  is saved must not widen WHAT is accepted.

  **Applying a one-sided price is still refused, deliberately.** Both
  real production snippets would record a wrong ticket price:
  `"priced below S$15,000"` is the ARTWORK price and `"$10 minimum
  spend"` is an F&B condition — neither is admission. Telling a ticket
  price from an incidental amount is a separate problem from
  extracting a number, so do NOT "fix" this by relaxing `usable`.

  **Known consequence: a learned one-sided rule still cannot fire.**
  `price-runner.ts:parsePriceResult` carries the same both-bounds assumption
  in a SECOND implementation — `const min = typeof raw.min ===
  "number" ? raw.min : NaN; if (!Number.isFinite(min) ||
  !Number.isFinite(max)) return null`. Traced on production
  2026-08-11: `isRegexPatternSafe` ✅ → `safeRegexTest` ✅ (the regex
  really does match) → sandbox returns `{min: null, max: 15000,
  currency: "SGD", isFree: false}` ✅ → `parsePriceResult` discards it
  because `min` is null. So the rule persists, matches, computes the
  right number, and is thrown away. Left as-is deliberately: relaxing
  it would write `price_max = 15000` for a card whose 15,000 is the
  ARTWORK price. Suppression therefore rests on `price_asked_at`, not
  on the rule. (`runExtractSandboxed` itself is fine — an earlier
  diagnosis blaming the 2026-08-10 dead-rule-layer bug was wrong; that
  `SyntaxError` came from a diagnostic using `new Function` instead of
  the real sandbox.)

  **`events.price_asked_at` records that we asked** (added
  2026-08-11). `applyPriceAutoFix` recorded nothing unless the answer
  produced a usable price, and had stopped writing `raw_price_text`
  when the post-scrape cron was deleted — so a low-confidence or
  one-sided answer left the event byte-identical and the next scrape
  re-paid. Measured: the same visitsg card was answered at confidence
  90 on **two consecutive slow runs** (2,903 then 2,851 tokens) with
  nothing persisted. Now the stamp AND the snippet are written on any
  answer received, also one that was cut off or is in the wrong form
  (`"from 20"`, #674) (mutated in place, so the pending `upsertEvents`
  carries them). Suppression is finite — `PRICE_ASK_TTL_DAYS` = 30,
  exported from this module so the scrape and audit paths share one
  value — because a venue can reprice; a changed snippet re-asks
  immediately, and an unparseable stamp is ignored rather than
  suppressing forever. Nothing is stamped when DeepSeek was
  short-circuited (`SKIP_DEEPSEEK` / no API key): nothing was learned,
  so nothing should be silenced.

  **The scraper path must HYDRATE the stamp first**
  (`lib/price/price-ask-state.ts`) — without it the whole fix is inert, as
  production proved. `enrichPriceFromProse`
  (`lib/price/price-enrichment.ts`) runs in the SCRAPER, before
  `upsertEvents`, on `ScraperEvent` objects just built from the source
  page, so `event.price_asked_at` is ALWAYS undefined there and the
  skip can never fire. The stamp was landing in the DB and
  `price_patterns` had grown 0 → 2 rows, yet two consecutive slow runs
  each still paid 2,293 tokens: the write direction worked (object →
  `upsertEvents` → DB) and the read direction simply did not exist.
  `applyDateAutoFix` gets away with the same pattern only because it
  runs INSIDE `upsertEvents`, which has already read the stored rows.
  `hydratePriceAskState(source, events)` does ONE batched read per
  scrape (same shape as that query), never clobbers a
  `raw_price_text` the current run derived, and swallows failures —
  losing suppression only re-asks.

  Why the unit tests passed anyway: they hand-constructed events
  carrying a stamp, a state production could not produce.
  `tests/lib/price-enrich-hydrates.test.ts` now asserts the WIRING
  (both call sites import the hydrator and call it BEFORE
  `applyPriceAutoFix`), because a call site that stops hydrating kills
  the suppression silently with no other failing test. Verified
  end-to-end against the real production row: `before hydrate:
  undefined` → `after hydrate: 2026-08-11T07:28:17Z` → 0 DeepSeek
  calls.

  `runPriceFix` filters on it too, **in the query**: that audit-time
  fixer selects exactly `is_free=false AND price_min IS NULL AND
  raw_price_text IS NOT NULL`, which — now that the snippet is written
  back — is precisely the set just recorded as unanswerable. Without
  the filter the repeat billing would simply move out of the scrape
  and into every audit run.

  **Deployment order matters** (verified against production, not
  assumed): an upsert or filter naming a column the deployed schema
  lacks fails the WHOLE request rather than degrading, and
  `upsertEvents` throws on that error — losing the entire batch. Apply
  the migration of a new column before the code that names it scrapes.

  A full `deepseek_price_cache` table (keyed on the snippet hash,
  allowing cross-event reuse) was built and **reverted**: only 2 of
  10,732 active events reach this path, so per-snippet sharing buys
  nothing today. Revisit if the price path extends past
  visitsg/mandai to the eight sources still on hardcoded extractors,
  where duplicate prose across events becomes likely.
- `lib/handlers/{source}-price.ts` — non-trivial per-source price
  parsers (mandai-price.ts, gbtb-price.ts, natgallery-ticket.ts,
  nparks-price.ts, sportshub-price.ts, meetup-price.ts).

**Upsert-time price-priority correction.** A non-zero `price_min`
always wins over an optimistic `is_free=true` flag — see
`lib/store/upsert-plan.ts`.

**An amount to donate is a fee** (#511, the owner's decision of 2026-12-24).
"Donation of $300 per tree" and "Free admission. Donation of $10 welcome."
are paid. `readDonation` in `_price-base.ts` reads the amount from the title
and the description, and `upsertEvents` stores it as the price of an event
that its source called free. So the rule holds for every source, and
`categorizeEvent` keeps such an event out of `free`. "Donations are welcome"
names no amount and changes nothing, and nor does a donation of blood, or
what somebody else gives: "raised donations of $4,000", "the sponsor makes a
donation of $5", "$2 from every book sold". An amount "for every
participant" counts only as a minimum, suggested or recommended one: else
nothing tells who pays it. For an event that its source did not call free,
the amount is not taken for the ticket price.

### 2.5 Category Tagging

**Responsibility.** Assign one or more category labels to each event.

**`categorizeEvent()` in `lib/category/categorize.ts`.** Multi-layer matching:

1. **Step 0 (DB rules)** — if `learnedRules` is passed (loaded from
   `category_keywords` via `lib/category/category-keyword-cache.ts`) and at
   least one rule matches, those categories win. The rest of the
   matching block is **skipped entirely** — this is what makes
   DeepSeek corrections survive a recompute. A failed read of the table
   is not "no rules" (#253): that batch is categorised without them, the
   next batch reads the table again, and the digest names the read.

   Matching requires a **word boundary at each ASCII-alphanumeric edge**
   of the keyword, and reads the scraped title and description through
   `anchorText()` (whitespace collapsed, lower-cased), the function
   `extractCategoryKeyword` and `chooseAnchor` cut the anchor with. The
   phrase strip and the punctuation fold of steps 2 and 3 do not apply
   here: until #406 the title was read after both, so 52 of 3,837 rules
   (`"board games b.f.f."`, `"resistance band"`, `"spark!lab"`) could
   not match their own title. The boundary and the whitespace were fixed
   on 2026-08-10: a bare
   `includes()` let `"chit"` (learned from "Zone 7 Chit Chat") fire on 29
   events, 24 with a different stored category, and `"wec"` on 193 / 165 —
   and because Step 0 short-circuits, those **replaced** a correct
   hardcoded answer rather than adding a tag. Separately, the anchor was
   whitespace-collapsed but the haystack was not, so 13 events with a
   double space in the title had an anchor that could not match their
   **own** title, silently breaking the loop's core guarantee. CJK
   keywords keep substring behaviour (no word boundaries exist there), as
   do punctuation-edged anchors like `"[limbang"`.

   The loader **pages** (`db-max-rows` clamps every PostgREST response at
   1000): un-paged, 445 of 1,445 production rules (30.8%) were never
   loaded at all — concentrated in the highest-volume sources — so the
   sticky loop had silently stopped closing for a third of its rules.

   **Firing telemetry** (2026-08-11): `categorizeEvent` reports every
   anchor that fired as `fired` (it stays a pure function — its rule
   shape is re-declared inline precisely to avoid a supabase
   dependency), and `upsertEvents` stamps `last_used_at` once per batch via
   `touchCategoryKeywords()`. The column had existed since the table was
   created and `/admin/category-keywords` rendered a "last used …" line
   from it, but **nothing ever wrote it**: all 1,506 production rows were
   null and that line had never once displayed. This matters beyond the
   label — "never fired across N scrapes" is the only sound basis for
   retiring an anchor, since a title-match snapshot cannot distinguish a
   dead one-off from a series with a single edition currently listed.
   Best-effort: a failed stamp is logged and swallowed, never failing a
   scrape whose categories are already committed.
2. **Fallback:** word-boundary keyword regex →
   `EXTRA_PATTERNS` (per-category complex regex) →
   `TITLE_ONLY_KEYWORDS` (generic words like `walk`/`run`/`sports`
   match title only) →
   `FALSE_POSITIVE_PHRASES` (e.g., "storytime", "cardio dance";
   family still reads "storytime" from the unstripped text, #348) →
   source-aware defaults (gbtb/natgallery → arts;
   sistic/sportshub tour/live → music) →
   description price detection (`$XX` / `SGD XX` prevents false
   "free").
   A paid event (`is_free: false`, or a price above 0) never gets `free`,
   whatever the keywords or a learned rule say: a game night for $12 was in
   that category for its "complimentary welcome drink" (#813).
3. Text normalization strips in-word punctuation (`K!DZ` → `KDZ`). An `@` or an HTML
   entity stands between two words, so it becomes a space, or an apostrophe for `&rsquo;`
   (`Yoga@Bishan`, `Children&rsquo;s`). The `@` of an email address is stripped (#468).
4. No-keyword events get `["others"]`.

`upsertEvents` categorizes every event with full price context **and**
the learned rules, and a source sets no `category` of its own. Only
sportshub does, to choose the events whose ticket releases it reads. A
source that classifies by its own label (a CMS tag, genre, pill
category or event type) hands it over as `_categoryHint`; upsert
categorizes `${hint} ${title}`. Before #86 it read the bare
title and every such label was lost: the Kallang `Sport` tag never
reached HSBC SVNS, and the `Entertainment`-at-an-arena rule never wrote
a row. That rule reads the venue at the end of the description, so
sportshub cuts a long text to make room for it (#259). A venue name alone is not a label: `Esplanade Theatre` matches
`theatre` and `Expression Workshop` matches `workshop`, so esplanade
and natgallery pass no hint. A row whose bare title is suspicious but
whose hint is not still reads `deepseek_category_cache`, and a hit is
merged with the hint's category rather than overwritten by it.

**Sticky-learning loop** (LLM Backstop §2.7 → Rule Learning §2.8).
Suspicious categorizations (only `"others"`, or sistic/sportshub
with only `["arts"]`) get pushed into the `category-fix-buffer.ts`
per-process buffer during `upsertEvents`. When every source has finished,
`flushAll()` drains it into `processBatch()` from
`lib/category/category-batch.ts`, which:

1. Batches in groups of 20, in arrival order (`chunkCategoryBatches()`,
   shared with `category-fix-buffer.ts`). A batch asks for anchors when
   any of its events needs one, and a batch where none does omits the
   anchor task. Until 2026-11-14 the two kinds went out as separate
   lanes — see the anchor-cost note below.
2. Calls `callDeepSeekCategory()` (one HTTP call per batch).
3. Updates `events.category[]`.
4. `buildKeywordRules()` picks the anchor via `chooseAnchor()` and
   inserts into `category_keywords` so the next scrape's Step 0
   reproduces the correction without re-calling DeepSeek. An answer that
   also says `others` saves no rule, and a stored rule is never
   overwritten, so one switched off in the admin panel stays off (#467).
   **The anchor comes from DeepSeek itself** (2026-08-11): the batch
   prompt asks for an `"anchor"` per event — the shortest title phrase
   justifying the category, excluding dates/venues/names, or `null` for
   a one-off. The mechanical `extractCategoryKeyword()` (strip
   `@ Venue` / ` - Venue` / `(May 2026)`, lowercase) remains the fallback
   and the anchor of a short title, but it had no way to judge WHICH words
   carry the signal, so measured over 1,506 production rows 671 (44.6%)
   were 6+ words — effectively a whole title — and 945 anchors (73.2%)
   matched exactly one event, i.e. saved nothing on the next scrape.

   **Cost, measured against the real API — NOT "a few tokens/event".**
   Asking for anchors on a 20-event batch costs **+40% total tokens**, and
   `completion_tokens_details` shows ~95% of that is **reasoning**, not
   output: BASE `completion 4,054 = reasoning 3,238 + JSON ~478` versus
   `8,234 = 7,264 + ~625` with anchors. The anchor strings are only ~150
   tokens; the rest is the model deliberating about which words are
   reusable, which is also why latency goes 24s → 36s. Reasoning is
   likewise why a bare baseline swings 2,555–4,939 run to run, so single-run
   comparisons here are noise.

   **Why there were two lanes until 2026-11-14.** With thinking on, the
   cost was per-CALL, so a mixed batch paid the full reasoning bill for all
   20 events even if one needed an anchor — and 0 of 30 production batches
   were homogeneous by luck. Asking inside one prompt for a subset (`"only
   these ids need an anchor"`) measured **worse** than asking for all of
   them (+120%/+75% vs +53%/+88%) and returned FEWER anchors (12-13 vs
   16-17): the exemption list was one more thing to reason about. Only a
   batch that never mentioned anchors avoided the cost. So events whose
   mechanical anchor was already ≤ `ANCHOR_WORD_LIMIT` (3) words
   (`needsAnchorSuggestion()`) went into a short lane whose prompt omitted
   the anchor task **and** the schema field entirely. 27.7% of the 581
   suspicious production events qualified. Verified: a short-lane batch cost
   **26.6% / 46.7% less** than the always-ask code before it paid for the
   same 20 events (reasoning 6,234 → 3,930 and 6,895 → 2,711). Softening the
   wording was not an alternative — merely mentioning anchors triggered the
   reasoning.

   🚨 **The date path routes thinking per TEXT SHAPE (2026-09-06).** Category
   disables reasoning outright; date could not, because it is several jobs.
   Measured against the inputs that actually reach DeepSeek — found by running
   `extractDateTime` over all 11,998 rows with `raw_date_text` and keeping the
   ones every layer failed — thinking-off gave 12/12 on a single date, 12/12 on
   a plain range, but 8/12 on a comma list (`3, 9, 23 May`) and 0/6 on a
   list-of-ranges. The wrong answers carried confidence 90-95, ABOVE the 80
   apply threshold, so they would have been written and filed the event on the
   wrong day. `lib/deepseek/date-thinking-policy.ts` therefore grants the cheap mode
   per shape and fails safe on anything unrecognised; `occurrence` and `learn`
   always think. Current corpus splits 52 cheap / 43 thinking of 95 calls.
   `reasoning_effort: "low"` is not a middle tier — DeepSeek maps `low -> low`
   and it cannot combine with disabled thinking.

   🚨 **Superseded 2026-09-06 — the batch now disables thinking entirely.**
   Everything above describes the cost while thinking mode was ON, and that
   cost turned out to be unchaseable: per-event output moved ~727 → ~1,274 →
   ~1,382 across 08-31 / 09-05 / 09-06 with **no prompt change**, and the
   plain lane — which never mentions anchors — moved with it (292 → 663) and
   truncated an 8-event batch. The reasoning budget shifted server-side
   behind the floating `deepseek-v4-flash` tag, so no ceiling calibrated
   against it stayed correct.

   The batch therefore sends `thinking: {type: "disabled"}`. Measured
   against the real `SYSTEM_PROMPT` and the production `CATEGORY_IDS`
   filter: anchor lane **889 → 31** out/event (−96.5%, 10/10 valid), plain
   lane **394 → 19** (−95.2%, 6/6 valid), zero illegal categories and zero
   non-verbatim anchors in both. Quality held or improved. Ceilings dropped
   to **190 plain / 310 anchor** per event (~10× measured).

   What this changes above: the "+40% / ~95% reasoning" figures and the
   ±40% run-to-run variance are now HISTORY, and the lane gap is ~1.6×
   rather than ~4.5×, about 12 tokens per event. **So the split went on
   2026-11-14** (owner's call): it only added calls, such as a 1-event batch
   next to a 14-event one. An event with a short anchor keeps its mechanical
   one inside a mixed batch, so what is learned did not change.
   `reasoning_effort: "low"` is not a substitute (DeepSeek maps
   `low → low`; measured 699 out/event against a 700 baseline, and it
   cannot combine with disabled thinking). `temperature: 0.1` was inert
   while thinking was on and starts taking effect now.

   `chooseAnchor()` keeps the model's anchor **only if it is a real
   substring of the title** (whitespace-collapsed, case-insensitive) and
   otherwise falls back to `extractCategoryKeyword()`: a paraphrase such
   as `"fitness class"` for `"Morning Exercise"` would be unreachable by
   construction — the same failure as the inline date rules trained on
   the prompt instead of the trigger text, which matched 0 of 6. A bad
   anchor therefore costs only the reusable rule, never the correction.
   Note this cannot help onepa's new-event stream regardless of anchor
   quality: 97.8% of its titles are unique (date stamped in), so that
   needs activity-type words added to the hardcoded `CATEGORY_KEYWORDS`.
   `isUsableCategoryKeyword()` gates the write: an anchor with
   no category signal is withheld (the correction to `events.category`
   still stands). Rejected are pure digit runs (`"2026"`, `"20260606"`),
   bare month/weekday tokens with an optional year, a word that says only
   that somebody holds the event (`"presents"`: learned from one club
   night, it made port management courses `music`, #895), and ASCII-only
   anchors under 4 alphanumerics (`"wec"`, `"m3"`, `"co"`). Production on
   2026-08-10 held 14 such rows mislabelling 3,783 (rule, event) pairs —
   `"2026" → sports` alone matched 3,247 events by title. Word-boundary
   matching cannot catch that (`"2026"` **is** a whole word), so the guard
   has to sit on the write side. A year *inside* a longer anchor stays
   (`"coldplay world tour 2026"`), and short CJK anchors are measured by
   codepoint so `"陪你看报纸"` survives.

   `buildKeywordRules()` also withholds an anchor that is only the
   organiser of a onePA event (#796). Most onePA titles open with it
   ("Punggol Gems RN - Egg Boiling Activity"), and a rule for it puts one
   event's category on everything that club does: `"nee soon" → workshops`
   decided 400 stored events and took `music` away from the karaoke
   sessions. The organiser is the name in brackets that ends the event's
   own description, so there is no list to keep. Every word of the anchor
   must be in that name, in full or by its initials: `"bgrn"` is
   "Blangah Garden RN", `"bbz11"` is "Bukit Batok Zone 11 RN". On a 📍 line
   the last brackets can be a room ("Zhenghua CC MPH (Level 2)"), so the
   whole line is read unless they end in CC, RN, RC or NC. An anchor that is
   a label cut at its dash is refused too: `"[limbang"` from "[Limbang -
   SMP] …", held by Stagmont Park RN. Not seen: a committee of the club
   (`"fernvale cc wec"`), or an organiser whose name the event writes in
   another way (`"hgrc"`). The run's log counts and names what was refused:
   `keyword(s) not saved, only the name of the organiser`.

   **The suffix strip requires whitespace around a dash** (fixed
   2026-08-11). It used to be `/\s*[@—–\-—]\s*[^()]*$/u`, and the optional
   `\s*` made it strip from the FIRST hyphen to end of string whether or
   not that hyphen was a separator — cutting joint compound words. Measured
   over 10,726 active events: 867 titles carry a joint hyphenated word and
   **573 anchors were truncated** (`"K-bridge Social Mix"` → `"k"`,
   `"Building Multi-Agent AI Systems"` → `"building multi"`,
   `"Off-the-Beaten-Track Hike"` → `"off"`,
   `"爱的天地-刘家昌新加坡纪念音乐会2"` → `"爱的天地"`). A truncated anchor
   is worse than a long one: `"k"` is then vetoed by
   `isUsableCategoryKeyword` as under 4 alphanumerics, so the event learns
   **nothing at all** despite a paid-for correction. `@` keeps optional
   whitespace (never part of a word); the 2,688 titles with a genuine
   spaced `" - Venue"` suffix are unaffected. This also changes which
   events need an anchor for the better — `"Off-the-Beaten-Track Hike"`
   is now a 2-word anchor because it is genuinely specific, not because it
   was cut.
5. `clearCategoryKeywordCache()` so the new rules are picked up
   immediately by any in-flight scrapers in the same process.

Skips `category="others"` and `"free"` rows (the former is fallback
noise, the latter is a flag not a category).

### 2.6 Occurrence Expansion — recurring events

**Responsibility.** Materialize one row per session for events with
`is_recurring=true`.

**Pipeline.** Inside `upsertEvents`:

```
shouldGenerateOccurrences(event)
    │
    ▼ true
parseOccurrenceText(raw_date_text)  ← unified parser, all sources
    │
    ├── parses → generateOccurrences() → upsertOccurrences()
    │
    └── empty → applyOccurrenceAutoFix(event)  ← DeepSeek single-shot
                  inline backstop (LLM Backstop §2.7), NO rule save
                  (one occurrence isn't enough signal to learn a regex)
```

**Tables.**
- `events.is_recurring` — boolean flag.
- `event_occurrences` — `{event_id, date, start_time?, end_time?}`,
  `UNIQUE(event_id, date, start_time)`, so a day can hold several
  sessions; FK to events with `ON DELETE CASCADE`.

**What the parser returns.**
- *Dated text* ("8 Apr, 22 Apr & 28 Apr: 7.30pm", "Sun, 24 Jan 2027 10AM -
  1PM & 2.30PM - 5.30PM") → `occurrences`, one per date and time.
- *One time for the week* ("Tue - Fri: 7.30pm") → `weekdays` + `startTime` /
  `endTime` + `schedulePattern`.
- *More than one time in the week* → also `slots`, one `{weekday, nth?,
  start_time, end_time}` per session. **A caller must pass `slots` to
  `generateOccurrences`**, or every day gets the first time (#336).
  `schedulePattern` then has the days and **no time**, and the event card prints
  the session's own. A week open all seven days has no pattern: `isAllDayEvent`
  tells a gbtb show on fixed days from an exhibition by it.

**What it reads.** The patterns take the first time of the week and the last date
of a list, from any text. The rest (other times, earlier dates, a day range right
before its time) comes only from **lines that are schedule and nothing else**: days,
dates, times, what joins them, `every`, `1st`-`4th`, `of the month`, `PH`, and four
phrases of our sources (`Ongoing`, `(Last Admission: 5pm)`, `January 2027
Sessions`, `English:` and the other tour languages). The first line with any other
word ends it, as it can be the heading of the lines below. There is no list of
exceptions: to read more, add what a real text needs to that grammar.
- *A text of dated shows alone* may also write the month in full ("Fri, 02 April 2027
  8PM - 9PM"), and two days in a row with one time are a show on each ("Fri, 8 Jan -
  Sat 9 Jan 2027, 8pm", #531). A longer run gives no session, like `Daily`: the days
  between its ends are not named. Two days that can be one night give none either:
  the end is after midnight, the start is 9pm or later or before 6am, or it is New
  Year's Eve.
- *Days in a row on a line of a list* are a show on each: "27 - 29 Jan 2027, 8pm" above
  "30 Jan 2027, 3pm & 8pm" (#669). The lines together say which days have a show. They
  can begin with "- ", and have the month in full. Not when another line has a date in that run, or the text says
  "every", "weekly" or "Saturdays": the line can then be the whole run.
- *A closed day* closes nothing here (#334). A line with "closed" is not schedule
  alone, so only the patterns read it: "Closed Mon, Tue - Sun: 10am - 6pm" opens
  Monday too.
- *Weekdays and dates in one text* give `occurrences` for both (#667). Under a heading
  with months and a year ("January 2027 Schedule", "January to March 2027 Schedule") the
  weekdays hold for those months, within the run. Without such a heading they hold for
  the run, and then the whole text has to be schedule. A date has only the times of its
  own line.
- *Other forms of the same lines* are read too (#845). A heading can have two months in a row
  ("November & December 2026 Sessions"), or no year ("December Schedule"), when the run has
  these months exactly once. Weekdays can stand alone above their times, also with an empty
  line between. A star before a line of schedule and "(Preview)" behind a dated show say nothing
  of when it is.
  A month that cannot be placed leaves the weekdays on the whole run, and the digest says so.
- *"Daily" under a heading with months* is every day of those months (#833). "December 2026
  Sessions", then "Daily: 11AM & 3PM", has two shows on each of the 31 days. So has "Every
  day" or "11AM & 3PM daily". It counts only as the first line under the heading and with no
  weekdays below it.
- *A week of shows under their prices* is read in full or not at all (#849). "Off-peak
  pricing", "Tues – Wed: 8pm (excluding PH)", "Peak pricing", "Sat: 2pm & 8pm" is how the big
  musicals write it. The prices and the brackets on public holidays are passed over: a show that
  costs more on a holiday stands there twice, and is one show. When a line of such a week cannot
  be read, the event has no session and is on for its run, and the digest names the line.
- *Another line under a month that has its shows* is a note, "Bookings close at 5pm the day
  before", and the months below it are read (#833). The digest names it under Watch when it has
  a day, a time or a word like "closed". A line that takes days out in clear words does so:
  "Closed on Mondays" in the month above it, "No sessions on 25 Dec 2026" on that day. When the
  line is about more shows ("Sundays (Beginner) : 1PM - 4PM", a period, another month), or its
  month has no show that was read, the headings are not used at all, because half of the months
  is worse than the older reading: weekdays then hold for the whole run, or are left out beside
  dates. The digest names that line too.
- *A remark below that schedule* is passed over (#797) when each word of it is in a short
  list of remarks that never move a show (`REMARKS`): when the doors open, the length, an
  interval, ages, a rating, latecomers, ticket prices, the language, photography. "Doors open
  an hour before" is one. Any other line leaves the weekdays out, so that only the dates give
  shows: "Excluding CNY", "Closed on Mondays", "Term time only", "Doors open at 2pm", "Box
  office". So does a remark above the schedule or in it, where it can be a heading, and more
  words on the line of the weekdays itself. The digest then names the weekdays and the line
  that was not read under Watch. The list is of harmless words on purpose: a list of words
  that take shows away is never whole, and a wrong show is worse than a missing one.
- *Hours without a weekday* on the first line, beside dates alone, are those of every day of
  the run (#797) when the line says so ("Opening hours: 10am - 6pm", "Daily: 8pm") or is one
  range of four hours or more ("10am - 6pm"). A single clock, two clocks, a shorter range
  ("7.30pm - 9.30pm") or one past midnight ("8pm - 1am") can be the time of the dates below
  it, so only the dates give shows, and the digest names the line. Below a date, hours are
  often those of the venue: they are not read, and the digest names those that say "daily" or
  "opening hours".
- *The run of a sistic event* is that of `event_date`. An end that it does not say with a
  weekday name ("Daily", "1 Jan - 28 Mar 2027") is that of the listing, for every line of
  the notes (#787). A run of more than 14 days gets sessions until it ends, however few days
  are left (#788). **Known limit:** a shorter run without weekday names gets none, so the
  site has it on every day.
- *A range of dates in brackets* says when its weekdays hold (#751): "Tue - Fri (21 Apr -
  24 Apr 2026): 8pm" is a show on each of the four days, within the run. The line can
  stand below other schedule lines, and not below any other text, which can be its
  heading. When the whole text is schedule, "Sat: 4pm & 8pm" beside it holds for the run.
  The hours of the row are those of the next of these sessions that is in the run. Its day
  is the next one too once the run has begun, and the first day of the listing before that.
  The row goes on to the last day of the run: a range that is over does not end the event.
  When a line was not read ("Sat: 4pm" beside "Doors open at 2pm"), the sessions are those
  that were read, and the older patterns say when the row starts and ends. In a run of more
  than a year, a range without a year is left to the older patterns.
  A range that names none of its weekdays, or ends before it starts, still gives its first
  day alone. The digest names a range with a slip in it, such as "Wed & Fri (15 Apr -
  16 Apr 2027)" from a Thursday: it has no Wednesday, and that show is missing.
- *Dates in brackets without a range* are read like the dates of any other line when the
  whole text is schedule (#764). "Sun (18 Apr 2027): 3pm & 8pm" has both shows, in the year
  that is written, and "Sat: 4pm" beside it holds for the run. The row goes on to the last
  day of the run here too. Beside a line that is not passed over ("Doors open at 2pm"), only
  the older pattern reads it: the first time alone, and the year that the run gives. In a run
  of more than a year that pattern also reads the dates without a year.
- **Known limits.** A time whose label stands on the line below it ("Sat: 8pm, 7pm",
  then "doors open") is a session. A line that takes a day out of a range or of weekdays
  ("No show on Sat, 17 Apr 2027") is not read, so that day keeps its session. Four more,
  with examples in #797: "Opening hours: 10am - 6pm" with "Sat: 9am - 8pm" gives the Saturdays
  alone; "7.30pm" above dates without a clock is on every day of a run that is longer than those
  dates; a daily show without a closing hour ("8pm") gets no row on its last day; and beside a
  date with another hour, a daily show can start at that hour.

**Key files.**
- `lib/occurrences/occurrence-text-parser.ts` — `parseOccurrenceText` (the
  unified parser).
- `lib/occurrences/occurrence-classifier.ts` — `shouldGenerateOccurrences`.
- `lib/occurrences/pending-occurrences.ts` — `attachPendingOccurrences` (the
  pipeline above up to `generateOccurrences`, for luma, meetup, esplanade,
  sportshub and eventbrite) and `buildPendingOccurrences` (its last step: the
  row's own days and times stand in for what the text leaves out). An eventbrite
  event whose description lists its sessions has them already and skips the
  pipeline.
- `lib/occurrences/occurrence-generator.ts` — `generateOccurrences` (expands a
  schedule descriptor to dated rows). At most 366 days of them: a longer
  run gets the days from today on, not its first 366, or a run that began
  last December has no session ahead and is nowhere on the site (#267).
  `scheduleDays` gives it the first and last day, for sistic too: its rows write
  a day without a time as 00:00 UTC, so it reads their times itself.

### 2.7 LLM Backstop — DeepSeek subsystem

**Responsibility.** LLM-backed fallback that closes every
self-healing loop. Same model, four purposes (date / category /
price / occurrence), invoked entirely inline during scraping — no
post-scrape cron.

#### Call-site map

```
┌──────────────────────────────────────────────────────────────┐
│ INLINE — per-source (in source files, before upsert).        │
│ Carries correlated context (event_date + event_date_notes,   │
│ multi-day midnight signal, etc.) that the generic helpers    │
│ can't model.                                                 │
│                                                              │
│  sources/sistic.ts:fetchDetailTime()                         │
│   trigger: parseMultiSessionNotes + parseEventDateExplicit   │
│            both fail AND event_date_notes isScheduleText     │
│   call:    callDeepSeek("sistic", event_date + notes)        │
│                                                              │
│  sources/eventbrite.ts (per-event description fetch)         │
│   trigger: daysDiff > 2 + recurring keyword in title/desc,   │
│            OR start_time is midnight UTC                     │
│   call:    callDeepSeek("eventbrite", title + desc)          │
│   cap:     MAX_DESC_FETCHES = 50/run, first start first      │
└──────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│ INLINE — generic backstops, one module each.                 │
│ Triggered on a per-row "primary path missed" signal.         │
│                                                              │
│  applyDateAutoFix(event, source)                             │
│   in:         lib/autofix/date-backstop.ts                   │
│   called by:  gbtb, nparks, sportshub, sistic                │
│   trigger:    extractDateTime returned null (gbtb/nparks/    │
│               sportshub) OR per-run needsAutoFix Set         │
│               (sistic — populated at insertion, pruned       │
│                after detail-page recovery)                   │
│   short-circuits when raw_date_text is empty                 │
│   → processAutoFix → callDeepSeek                            │
│   → persists confident rules to date_format_rules            │
│                                                              │
│  applyPriceAutoFix(event, source, snippet)                   │
│   in:         lib/price/price-backstop.ts                    │
│   called by:  stb (visitsg), mandai                          │
│   trigger:    hardcoded extractor + tryPricePatterns both    │
│               miss; snippet from extractPriceProse           │
│   short-circuits when snippet is empty                       │
│   → processPriceAutoFix → callDeepSeekPrice                  │
│   → persists confident rules to price_patterns               │
│                                                              │
│  applyOccurrenceAutoFix(event, source)                       │
│   in:          lib/occurrences/occurrence-backstop.ts        │
│   called from: upsertEvents (lib/store/upsert.ts)                  │
│   trigger:     is_recurring=true AND _pendingOccurrences     │
│                array is empty                                │
│   → callDeepSeek single-shot, NO rule save                   │
└──────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│ END OF THE SCRAPE — category fix.                            │
│ Runs once, after all sources finish, BEFORE the digest.      │
│                                                              │
│  lib/category/category-fix-buffer.ts:flushAll()                       │
│   ← runScrapers                                              │
│   → lib/category/category-batch.ts:processBatch()                     │
│   → batches of 20 → 1 callDeepSeekCategory() per batch       │
└──────────────────────────────────────────────────────────────┘
```

#### Why some sources call DeepSeek directly instead of via `applyDateAutoFix`

Two sources (sistic / eventbrite) own their own inline
DeepSeek call sites in `sources/<source>.ts` rather than routing
through `applyDateAutoFix`. Both styles are inline; the difference is
context shape:

1. **Different context.** `applyDateAutoFix` only carries `(source,
   event.raw_date_text)` (a single string keyed for dedup). Per-source
   call sites pass *correlated* context the helper can't carry —
   sistic glues `event_date` ("Mon, 22 Dec - Thu, 30 Apr 2026") with
   `event_date_notes` ("every second Saturday at 8pm"); eventbrite
   passes a per-event description fetch.
2. **Different trigger.** Per-source call sites fire on business
   signals (`isScheduleText(event_date_notes)`, `daysDiff > 2 +
   RECURRING_PATTERN`). `applyDateAutoFix`'s only
   gate is `!!event.raw_date_text` — it's a generic "we have raw
   text, try DeepSeek" fallback.

`sistic` uses BOTH styles: a per-source call site for its primary
failure mode, plus `applyDateAutoFix` (via a
`needsAutoFix` Set) for rows the primary path didn't recover.

Eventbrite is the one source that owns its inline DeepSeek call site
end-to-end (sets `review_status="auto_resolved"` directly, never
routes through `applyDateAutoFix`).

#### `fetchDeepSeekJsonWithUsage` — single sink

Every entry point (`callDeepSeek` / `callDeepSeekPrice` /
`callDeepSeekCategory` / `extractOnSale`) describes its call as a
`DeepSeekCallSpec` and hands it to `askDeepSeek` in
`lib/deepseek/deepseek-call.ts`, which ultimately calls `fetchDeepSeekJsonWithUsage`
in `lib/deepseek/deepseek.ts`. That function is where the cross-cutting
concerns live:

```
fetchDeepSeekJsonWithUsage(body, apiKey, tag)
  for attempt in 0..maxRetries:
    ① acquireThrottleSlot(minIntervalMs)         ─── ★ throttle
    ② AbortController(timeoutMs).fetch(API_URL)  ─── timeout
    ③ if 408 / 425 / 429 / 5xx → exp backoff,    ─── retry
       sleep(retryBaseMs · 2^attempt), continue
    ④ otherwise return parsed JSON or null, and the tokens
```

The throttle gates request **starts**, not completions: `acquireThrottleSlot`
awaits a spacing turn and the fetch then runs outside the gate. That is what
makes the bounded-parallel autofix loops below both possible and safe.

#### Bounded-parallel autofix loops

Every backstop call site used to be a `for await` loop, so event N+1's
DeepSeek call did not start until event N's returned. With a 300s deadline and
timeouts never retried, a group with 9 fully-timed-out calls burned **45
minutes** of wall clock and emitted **no log output** meanwhile (2026-08-09
runs). The calls are independent per event, so the ordering bought nothing.

`mapWithConcurrency(items, DEEPSEEK_CONCURRENCY, worker)` in
`lib/fetch/map-with-concurrency.ts` now drives all seven sites:

| Site | Helper |
|------|--------|
| `lib/store/upsert.ts` | `applyOccurrenceAutoFix` (largest fan-out — every recurring event) |
| `sources/sistic.ts`, `sports-hub.ts`, `nparks.ts`, `gardens-by-the-bay.ts` | `applyDateAutoFix` |
| `sources/stb.ts`, `mandai.ts` | `applyPriceAutoFix` |

Rejections are **returned, not thrown** — one bad event must never drop its
siblings (same reasoning as the per-event try/catch in `upsert.ts`). Results
come back in input order.

**Why bounded, not `Promise.all`:** unbounded fan-out would hold dozens of
simultaneous 5-minute AbortController/fetch pairs and re-create the 429 cascade
the throttle exists to stop (the 2026-05-02 `--with-deepseek` audit stalled that
way: every batch hit 429 → 7s backoff → next batch repeats).

**Why the worst case is nevertheless safe.** Sources already run under
`Promise.allSettled`. Each of the 15 can reach a DeepSeek loop, because the
occurrence backstop is in `upsertEvents`, and a source runs its loops one after
the other. So the worst case is 15 × 5 = 75 in flight. Those are 75 sockets
*waiting*, not 75 RPM of pressure: because starts are serialized 1s apart, **effective RPM stays capped
at 60 by `DEEPSEEK_MIN_INTERVAL_MS` regardless of fan-out**. Steady-state
in-flight is `min(callers, ceil(fetch / interval))` — measured on a probe
reproducing the chain, 25 queued callers at a 100ms interval with 500ms calls
self-limited to a peak of 5. **Do NOT raise `DEEPSEEK_CONCURRENCY` and lower
`DEEPSEEK_MIN_INTERVAL_MS` together**: once the loops fan out, the spacing is
the only thing bounding RPM. A guard test pins that `acquireThrottleSlot` is
still awaited and that the chain still assigns `throttleChain = slot.catch(...)`.

**gbtb differs:** its call sat mid-loop before `inserts.push(event)` — so a
blocking call there stalled the remaining *pages*, not just the remaining
events. Events needing autofix are collected into `autoFixTargets` during
pagination and fanned out after, still before detail enrichment and upsert, so
the same-tick ordering the in-loop call guaranteed is preserved.

#### Scrape-session DeepSeek dedup

`lib/run/scrape-session-dedup.ts` dedups in-flight DeepSeek calls within
one scrape. Sistic's `Promise.all(batch=5)` and back-to-back
sources both burn duplicate DeepSeek HTTP requests for events that
share `raw_date_text`. The dedup map is keyed `(source ‖ rawText)`;
the first caller's promise is shared with all subsequent callers in
the same session. Reset at the top of `runScrapers` via
`clearScrapeSessionDedup()`.

Dedup is **per-session, not persistent** — `date_format_rules`
covers cross-tick caching. Within a session, rejected promises are
shared (no in-session retry — the throttle's exponential backoff
already handled transient errors).

#### Env knobs

Read at every call so tests can override:

| Env | Default | What it does |
|-----|---------|--------------|
| `DEEPSEEK_API_KEY` | (none) | When unset, all entry points return `null` immediately — no fetch, no counter increment |
| `SKIP_DEEPSEEK` | unset | When `=1`, all entry points short-circuit return `null` / `[]` BEFORE counting, so stats stay zero |
| `DEEPSEEK_TIMEOUT_MS` | `300000` | Per-attempt fetch deadline (`AbortController`) for extraction / price / category calls. Raised from `30000` on 2026-08-10: heritage-fest prose (`"9, 16, 23 May • 03:30pm"`) timed out even with rule generation off, so the event got **no date at all** — and extraction is the call that decides whether an event is dated. Paid for by dropping the timeout retry (see `DEEPSEEK_MAX_RETRIES`), so the worst case for a hung call went 60s → 300s rather than 600s |
| `DEEPSEEK_LEARN_TIMEOUT_MS` | `300000` | Deadline for rule-learning (phase-2) calls only |
| `DEEPSEEK_MAX_RETRIES` | `2` | Extra retries beyond first try on 408/425/429/5xx. **Timeouts are never retried** (`TIMEOUT_MAX_RETRIES = 0`) regardless of this value: a timeout re-sends a byte-identical request, so it is a deterministic failure. Actions logs showed retries rescuing only 2 of 9 timed-out calls while burning 14 extra billed requests — and at a 300s deadline a retry also costs another 5 minutes inside a 90-minute job cap |
| `DEEPSEEK_RETRY_BASE_MS` | `1000` | Exponential backoff base (1s → 2s → 4s) |
| `DEEPSEEK_MIN_INTERVAL_MS` | `1000` | **Process-wide throttle** — chained-promise gate forcing ≥ N ms between successive DeepSeek request *starts*. ≈ 60 RPM at default, comfortably under DeepSeek's free-tier ceiling, and the **only** bound on RPM now that the autofix loops fan out (see Bounded-parallel autofix loops). `vitest.config.ts` pins to `0` for unit tests |

`SKIP_DEEPSEEK=1` is enforced in **one** place, `askDeepSeek()`, which makes
every call (for `extractOnSale()` that is its model fallback only; the free
regex pass still runs). `fetchDeepSeekJsonWithUsage` itself does **not** check it —
`tests/lib/deepseek-call-spec.test.ts` fails when any other module calls it.

#### Counting + reporting

`lib/deepseek/deepseek-stats.ts` keeps four in-process counters
(`recordDateCall`, `recordPriceCall`, `recordCategoryCall`, plus
`recordDateCacheHit`). Two consumers read them:

- **Email digest.** `runScrapers` snapshots
  `getStats()` before sending the email, then `resetStats()`. Cache
  hits surface as a separate "Date cache hits (saved): N" line so
  the operator can see what the cache prevented.
- **Audit report.** `audit.ts` writes `dumpStats(tmp/deepseek-stats.json)`
  on every termination path; Phase 5 of the audit skill renders the
  "DeepSeek Calls" section from that file.

##### Phase-2 rule learning is accounted for separately

A `learnRule: true` call shares the date endpoint but is a different
job at a very different price, so it is logged under its own
`kind: "learn"` and judged by its own success condition.

The 2026-08-14 fast digest is why. It listed sistic `dollar0926` and
`love0926` twice each as `date → resolved` (889 / 9,888 tok and
1,151 / 5,514 tok) — 2 extractions plus 2 rule generations, reported
as 4 date calls. 15,402 of sistic's 17,442 tokens (88% of the source's
spend, over half the whole run's) were attributed to extraction, which
had actually cost 2,040.

Three coupled parts:

1. **`kind: "learn"`** in `logCall`, so `token_usage_by_source` and the
   per-call log separate the phases. `date_calls_by_source` deliberately
   still counts a learn call — `total_api_calls` reads it and a learn
   call IS a billed request, so removing it would trade one
   under-reporting bug for another. The digest's "Date (N calls)" line
   names the learn share inline instead.
2. **`learnOutcomeFor` instead of `outcomeFor`** for those rows.
   `confidence` is the model's confidence in the DATE and says nothing
   about whether a rule was produced; a `rule: null` response used to
   print `resolved` purely because the date it re-derived happened to be
   confident. A returned rule counts as `resolved` here even if the
   safety gates later reject it — that is a separate fact about the
   rule, not about the call.
3. **`recordLearnOutcome` → `learn_outcomes[]`**, rendered as the
   digest's "Rule learning: N of M saved" section. Rejection reasons are
   listed individually, never tallied into one "rejected" count:
   `failed-validation` / `no-rule` on sistic prose is the EXPECTED steady
   state (that prose is largely one-off), whereas `unsafe-body` /
   `unsafe-regex` means generated JS or a regex tried to escape its
   sandbox. A combined counter buries the second among the first.

**Every learn call must report.** The one place that makes them is
`learnDateRule` (`lib/rules/date-rule-learning.ts`, reached via
`applyDateAutoFix`), and it maps its gates onto the `reason` vocabulary.
The "incl. N rule-learning" label counts learn calls off `kind`, which
`callDeepSeek` stamps, while the section counts `learn_outcomes`. While only
one of two call sites reported, one run printed two numbers that disagreed.

**A null response means no request was issued.** `callDeepSeek`
short-circuits before fetching under `SKIP_DEEPSEEK=1` (the
`audit-local.sh` default) or a missing API key, so no verdict may be reported
for it — `learnDateRule` checks the response before its rule instead of
collapsing it through `?.rule ?? null`, because a phantom `no-rule` row
would seed `tmp/deepseek-stats.json` with rejections for a deterministic
audit run that made zero calls. A call that WAS spent and produced nothing
returns a response object whose `rule` is null; that one does report.

The recorder is wrapped in try/catch because telemetry must not cost the
event its date. The catch logs a `console.warn` rather than being bare: a
silent drop would mean learning stops being reported with no signal
anywhere, which is the blindness this section exists to remove. The gates
before the call (confidence, `rule_feasible`, an active rule that already
reads the text) report nothing: no call was spent, and logging free skips
would bury the rows that cost money.

**Known limit — the null return is overloaded.** `callDeepSeek` returns
null for two unrelated situations: no request was issued (the
short-circuits above), and a request came back without a usable answer: a
failed or cut-off call, no `extracted`, or a `rule` that lacks a field or
has one of the wrong type. `learnDateRule` reads null as "nothing was
spent", so the second case gets no `learn_outcomes` row and is missing from the
"Rule learning: N of M" count. It is not lost: `askDeepSeek` logs every
call that was made, so its row in the digest's call log says `failed`,
with its tokens.

That is the lesser of the two errors available: the alternative (reporting
every null as `no-rule`) puts phantom rejections into
`tmp/deepseek-stats.json` for `SKIP_DEEPSEEK` audit runs that made zero
calls. The checks on the date fields and the confidence (see
`docs/data-pipeline.md` §2) skip phase-2 calls: only their `rule` is read.

Without part 3 a rejected rule was visible only as a `console.warn` in
the Actions log — the same failure shape as the bare `catch {}` that let
`/admin/rules` report 244 active rules none of which could execute.

Tests: `deepseek-learn-accounting.test.ts`, `auto-fix.test.ts`,
`email-learn-section.test.ts`.

#### Where phase 2 may run, and what gates it

Two independent conditions must hold before a rule-learning call is worth
making. Both were violated in production, in opposite ways.

**(1) Reachability — structural.** A rule must be trained on the same text
stream `tryRules` will later be handed for that source, or it is
unreachable by construction and the call is pure spend however confident
the model was. Only four sources execute rules at all (`extractDateTime`),
and all four read the value stored in `raw_date_text`:

| source | passed to `extractDateTime` | stored as `raw_date_text` |
|---|---|---|
| nparks | `event.raw_date_text` | same |
| sportshub | `event.raw_date_text` | same |
| gbtb | `infoText` | `raw_date_text: infoText` |
| sistic | `ev.event_date` | `raw_date_text: ev.event_date` |

`processAutoFix` always trains on `event.raw_date_text`, so routing
learning through `applyDateAutoFix` makes reachability structural instead
of something each call site must independently get right. The other
sources execute no rules, so they must learn none.

sistic and eventbrite also call DeepSeek directly, and those calls learn
**no** rule, on purpose. They did in August 2026, through a helper that is
gone. `inline-rule-learning-text.test.ts` keeps them from starting again:

- **eventbrite** mines a per-event free-text description, and its
  `raw_date_text` (`"YYYY-MM-DD HH:MM"`) is resolved by date-handler
  **Layer 0** before rules run — unreachable by construction.
- **sistic's inline call** mines a *time* out of `event_date_notes` prose
  (the date already came from `event_date`; the `isScheduleText` gate is
  a cost gate, not a correctness one). Rules execute on `event_date`,
  which carried no clock time in 0 of 16 measured live events. So the
  prose is unreachable and `event_date` is reachable but cannot supply
  what this site wants. sistic still learns via `applyDateAutoFix`.

The four-commit history — including an intermediate fix that swapped a
reachable field for an unreachable one, and a same-day maintenance script
that deactivated all three rules the final version learned — is in that
test file's header.

**(2) Feasibility — the only pre-payment gate.** Phase 2 is gated on
phase 1's `rule_feasible`, not `is_reusable`. TASK 3 of the phase-1 prompt
asks whether a mechanical text parser could recover date **and** time from
the raw text alone for other events sharing the format. `is_reusable`
answers a different question — "is this format consistent" — and a format
can be perfectly consistent yet inexpressible (date in an adjacent field,
year implied by context, a weekday named with no date). Those answer
`true`, then return no rule or one that dies in
`validateRuleBeforePersist` — after the call is paid for.

Every other gate (`isRuleBodySafe`, `isRegexPatternSafe`,
`validateRuleBeforePersist`) runs on a response already bought, so
`rule_feasible` is the only one that can decline before spending. It is
the model's own optimistic self-assessment: it reduces waste, it does not
eliminate it, and the three post-call safety gates stay mandatory and
unchanged because a learned `extract_function` is executed by `tryRules`
on every subsequent scrape.

Two constraints on the prompt itself:

- **Absent falls back to `is_reusable`.** A response from an older
  deployed prompt has no such field; treating absent as false would stop
  all rule learning for as long as that prompt were live, with nothing
  failing to say so. Only an explicit `false` blocks.
- **Phase 1 must not name a regex or a function body.** Merely requesting
  generated code turns the call into a reasoning task — the measured cause
  of real prose timing out and costing events their date.
  `deepseek-split-rule-learning.test.ts` pins this, which is why TASK 3
  says "mechanical text parser". Nor may phase 1 ask for fields nothing
  reads: a `rule_blocker` field was drafted and dropped for that reason —
  output tokens bought and discarded on every call is the same defect as
  an unreachable rule, only cheaper.

Tests: `auto-fix.test.ts` (the `rule_feasible` gate),
`deepseek-split-rule-learning.test.ts` (the phase-1 prompt),
`inline-rule-learning-text.test.ts`.

#### Cross-cron answer cache (date)

`lib/deepseek/deepseek-cache.ts` + `deepseek_date_cache` table — a
memoization layer that survives across cron invocations. Without it,
the bypass call sites (eventbrite and sistic, and onepa's until it was
removed on 2026-05-20) re-asked DeepSeek the same question every scrape
because their prompts mix
correlated context (title + description) and `is_reusable` came back
`false` → no rule saved → no Layer 1 hit next time. Two consecutive
fast scrapes 3h apart logged identical 19-call breakdowns
(onepa 10 + sistic 5 + eventbrite 4) — the "no decay" pattern.

Mechanism:

```
caller (2 bypass sites + askDate, which serves both backstops)
    │
    ▼ getCachedDeepSeekDate(source, rawText)
    │     SELECT … WHERE (source, sha256(source‖NUL‖raw_text))
    │     ├─ row + age ≤ 60 days → return cached answer
    │     │   (recordDateCacheHit, last_hit_at++ telemetry)
    │     └─ miss / stale → null
    │
    ▼ on null, callDeepSeek(source, rawText)
    │
    ▼ on confidence ≥ 80, putCachedDeepSeekDate(source, rawText, answer)
          UPSERT ON CONFLICT (source, raw_text_hash) → first scrape
          to see this raw_text learns the answer; second scrape skips
          the HTTP call entirely.
```

Key properties:

- **Hash key, not raw_text PK.** `eventbrite` prompts can run
  ~800 chars after slicing the description; hashing keeps the index
  small. `raw_text_sample` (first 500 chars) is preserved for
  human inspection during admin debugging.
- **TTL = 60 days, enforced at read.** Stale rows are treated as
  miss so the next scrape refreshes; a separate cleanup job (or
  manual SQL) handles physical purge.
  Raised from 30 on 2026-08-14. This cache is currently the only
  mechanism reliably preventing repeat DeepSeek spend — the 08-14
  fast run served 19 answers from it (sistic 11, eventbrite 8) and
  made 1 real call, against 9 calls / 27,302 tokens the run before,
  while sistic's phase-2 rule learning returned 0 saved rules for
  15,402 tokens. Kept finite because an event's date CAN move: a
  changed `raw_text` re-asks immediately (it is hashed into the key),
  but an unchanged string whose real answer shifted would otherwise
  be served stale forever. Shorter than the category cache's 365
  days on purpose — a genre doesn't change, a date does.
- **`created_at` is written explicitly on every put**, so a re-answer
  restarts the TTL clock. Fixed 2026-08-10 — the same defect
  previously fixed in `deepseek_category_cache` and not checked here
  at the time. The upsert set only `last_hit_at`, and a column
  default applies solely on INSERT, so a conflicting upsert kept the
  first-ever `created_at`. Because reads expire on `created_at`, an
  expired row could **never** be revived however often DeepSeek
  re-answered it: 88/101 rows (87.1%) sat past TTL, and two fast runs
  **10 minutes apart** both re-paid for the same 9 sistic events.
  A backfill (`created_at := last_hit_at`) took live rows 13 → 27.
- **Why the cache — not a rule — is what stops the sistic
  repeat-offenders.** Their `raw_date_text`
  (`"Sat, 29 Aug - Sun, 30 Aug 2026"`) is already resolved by 24
  active rules, but the DeepSeek call is gated on `event_date_notes`
  prose and exists to mine a *time* the date text does not carry. No
  amount of date-range rule learning can remove those calls.
- **Cache ≠ rule.** This is a per-input answer cache, not a learned
  regex. `applyDateAutoFix` continues to call `saveRule` when
  DeepSeek returns a reusable rule — see §2.8 Rule Learning.
- **Confidence ≥ 80 gate on write.** 70-79 borderline answers are
  applied to the event but not cached, so noisy answers don't
  poison the cache. **Exception — call sites that apply only at 80**
  (the occurrence backstop, and since 2026-12-04 sistic
  `fetchDetailTime` and eventbrite's description enrichment): there a 70-79 answer is applied nowhere, so not caching
  it meant paying for the same rejection every run (`cskypark2018`,
  ~2,100 tokens × 3 runs). They write with `floor: 0` and apply the 80
  bar to the cached copy exactly as to a fresh one.
- **Errors are non-fatal, and in the digest.** Cache read/write errors
  fall through to a fresh DeepSeek call, now or on the next run. Each is
  a "Database step failed" line, one per source and step
  (`recordAnswerCacheFailure`, #702). The digest's "⚠️ Rule Save
  Failures" section still surfaces issues separately when `saveRule`
  itself fails.

#### Cross-cron answer cache (category)

`lib/deepseek/deepseek-category-cache.ts` + `deepseek_category_cache` table —
a per-event memoization layer that complements the keyword
sticky-learning loop described in §2.5 Category Tagging and §2.8
Rule Learning. Keyword learning catches events whose **title**
shares a token with a prior fix; the cache catches the long tail
where (a) the title has no overlap with any learned keyword, or
(b) the DeepSeek answer was multi-category but only one category
yielded a usable keyword. Production digests showed 91/91 and
10/10 events fixed/keywords saved per scrape with the same handful
of stubborn rows re-entering the batch every cron — the same "no
decay" pattern as date.

Cache shape and wiring:

```
key   : (source, source_id)         ← event identity
value : categories[] + telemetry

upsertEvents recompute → suspicious row?
    │
    ▼ getCachedDeepSeekCategory(source, source_id)
    │     ├─ row + age ≤ TTL → UPDATE events.category, recordCategoryCacheHit, skip enqueue
    │     │    └─ UPDATE failed? → "Database step failed" digest line, still skip enqueue
    │     └─ miss / stale / error → enqueueSuspicious as before
    │
    ▼ end of the scrape: flushAll → processBatch
    │
    ├─ answer CHANGES the categories?
    │     ├─ events.category UPDATE
    │     ├─ category_keywords UPSERT (existing sticky learning)
    │     ├─ deepseek_category_cache UPSERT
    │     └─ UPDATE failed? → both writes above still run; logged +
    │        "Database step failed" digest line, not counted as a fix
    │
    └─ answer CONFIRMS the categories?
          ├─ no events UPDATE (nothing changed), not counted as a fix
          └─ deepseek_category_cache UPSERT  ← still cached; see below
```

Key properties:

- **A confirming answer is cached too.** Until 2026-08-10 `processBatch`
  returned early when DeepSeek's answer equalled the current category,
  dropping the cache write along with the (correctly skipped) UPDATE. The
  event therefore stayed suspicious and was re-sent on **every** scrape —
  247 of 278 suspicious fast-group events (89%) had no cache row, roughly
  13 repeat batches per run, twice a day. That is precisely the "no decay"
  pattern this cache exists to kill: the stubborn rows are the ones
  DeepSeek keeps confirming as already-correct. Both paths now write the
  cache through a shared `cacheAnswer` helper. Caching only *changes* is
  the bug, not an optimization.

- **Per-event key, not per-batch.** The DeepSeek prompt for category
  fixes mixes a batch of up to 20 events; batch composition changes
  every scrape so a batch-prompt hash would never hit. The natural
  cache key is the event identity `(source, source_id)`, which is
  stable.
- **A `confirmed` event takes part like any other (#402).** The operator
  confirms the time of an event, never its category. Until 2026-12-24
  such an event was skipped here and kept `others` for good.
- **TTL = 365 days, enforced at read.** Stale rows are treated as
  miss so the next scrape refreshes; physical purge is a separate
  cleanup concern. `putCachedDeepSeekCategory` writes `created_at`
  explicitly so a re-correction restarts the clock (the column defaults
  on insert only). Raised from 30 days on 2026-08-10: production held
  857/1,150 rows (74.5%) expired, median age 58 days, 763 of them
  fast-group — so a fast run re-paid for batches it had already
  answered (7 batches / 140 events flushed against only 26 genuinely
  suspicious fast events). An event's GENRE doesn't change, so unlike
  the date cache the 30-day clock protected no correctness. Kept finite
  so an unnoticed bad classification still ages out.
- **Cache ≠ keyword rule.** The two layers are complementary —
  `category_keywords` generalizes per-title-token, the cache is
  per-event identity. Both are written by the same `processBatch`
  call; on next scrape, `categorize()` Step 0 (keywords) runs FIRST
  and may already produce a healthy category, in which case the row
  isn't suspicious and the cache is never consulted.
- **Errors are non-fatal.** A cache read error falls through to
  the buffer; the digest's existing rule-save-failure surfacing
  still reports keyword save errors separately.
- **A cache hit whose `events` UPDATE fails is not asked again
  (#409).** Until 2026-12-23 it fell through to the buffer, so a
  failing database meant paying again for every cached answer, with
  only a console line. Now the event keeps its computed category, the
  failure is a `kind: "database"` warning, and the next run applies the
  cached answer.
- **A failed `events` UPDATE keeps the answer (#282).** Until
  2026-12-23 `processBatch` did a bare `continue` on it: no log, no
  digest line, and the paid answer was neither cached nor learned, so
  the next run sent the event again and paid again. Now the cache and
  the keyword rule are still written (neither is keyed on the row, and
  the cache-hit path in `upsertEvents` never learns a rule), and the
  failure reaches the digest as a `kind: "database"` warning, one line
  per source with a count. A keyword rule that failed with it gets its
  own line, since there is no fix item to carry its error.

### 2.8 Rule Learning — self-healing loop

The loop closes inline during the scrape — no post-scrape cron
involved. Three guarantees frame the system:

- `saveRule` throws on Supabase error, so persistence failures
  surface loudly (not silently lost).
- A date rule is saved active or not at all (since 2026-08-10): an unsure
  answer asks for none, and a refused rule is reported in the digest and
  not stored. Only a price pattern from an unsure or one-off answer
  persists with `is_active=false`, for promotion in the admin UI.
- Active-rule counts are exported as an observability metric on
  every digest.

#### The loop, end-to-end (date)

```
source page text
    │
    ▼  ① per-source scraper runs — primary path
    │     ├─ pipeline succeeds → review_status = null, skip ②
    │     └─ pipeline misses   → ② applyDateAutoFix
    │
    ▼  ② applyDateAutoFix (lib/autofix/date-backstop.ts)
    │     short-circuits when raw_date_text is empty; otherwise:
    │
    ▼  ③ processAutoFix (lib/autofix/auto-fix.ts)
    │     askDate(DATE_POLICY, source, raw_date_text)
    │     ├─ no date, or confidence < 70         → review_status = "needs_review"
    │     ├─ confidence 70-79, or a one-off      → resolve event, ask for no rule
    │     ├─ confidence ≥ 80 and rule_feasible   → resolve event, then ④
    │     └─ no answer (SKIP_DEEPSEEK, no key, or a failed call)
    │                                            → no-op, review_status stays null
    │
    ▼  ④ learnDateRule (lib/rules/date-rule-learning.ts)
    │     a second call, unless an active rule already reads the text
    │     ├─ the rule passes every gate          → saveRule({ is_active: true })
    │     ├─ no rule, or a gate refuses it       → nothing stored, "rejected (reason)"
    │     │                                        in the digest's "Rule learning"
    │     └─ the call failed, or its rule is malformed
    │                                            → nothing stored, `failed` in the call log
    │     A refused rule and a failed save are also listed under
    │     "⚠️ Rule Save Failures"
    │
    ▼  ⑤ next scrape — extractDateTime Layer 1 hits the new rule
    │
    └─ Loop closes. Format is now native to the parser.
```

The price loop has the same shape (`processPriceAutoFix` →
`savePricePattern` → `price_patterns` table → `tryPricePatterns`
hits on next scrape).

The category loop has the same shape (`runCategoryFix` →
`buildKeywordRules` → `category_keywords` table → `categorize`
Step 0 hits on next scrape).

#### `review_status` values

`events.review_status` accepts only four values:

| Value | Meaning | Set by | Handled by |
|-------|---------|--------|------------|
| `null` | Default — happy path or successfully resolved without admin attention | scraper happy path / inline autofix | passes inline autofix on next scrape if anything regresses |
| `auto_resolved` | DeepSeek successfully fixed the event | `auto-fix.ts` (called by `applyDateAutoFix`) / `eventbrite.ts` direct | Skipped — no further fix needed |
| `needs_review` | DeepSeek couldn't fix; admin attention needed | `auto-fix.ts` | Surface in `/admin/review` |
| `confirmed` | Admin validated the time | admin UI | The time stays, everything else follows the source (§2.2). The AI fix and the AI audit skip it (#124) |

#### Per-process autofix buffer

`lib/autofix/autofix-buffer.ts` — process-wide buffer of autofix
outputs, drained once per scrape so the email reflects what actually
happened during it. Each helper
records on success (`recordDateAutoResolved`,
`recordDateNeedsReview`, `recordCategoryFix`, `recordPriceFix`,
`recordTotalProcessed`); `runSources()` calls `drainAutoFix()`
which atomically snapshots and resets state.

Why a buffer instead of return values: `applyDateAutoFix` /
`applyPriceAutoFix` / `runCategoryFix` are called from many sites
(per-source scrapers, `upsertEvents`, end-of-scrape flush). Threading
return values through every call site would touch > 10 files; a
per-process buffer keeps each helper's signature stable.

The buffer also captures `ruleSaveError` per item, so the digest's
"⚠️ Rule Save Failures" section fires when any DB upsert
(`date_format_rules` / `category_keywords` / `price_patterns`)
silently fails. Without this, the operator gets no signal and the
next scrape pays a fresh DeepSeek call to learn the same rule again.

### 2.9 Cross-source Dedup

**Responsibility.** Collapse duplicate events that appear in multiple
sources (e.g., a Sistic-listed concert that's also on Eventbrite).

**File.** `apps/scraper/src/dedup.ts` — `dedup()` function called by
`runDedup()` after the scrape, in the same process (separate from
per-source dedup inside `upsertEvents`). It reads the rows and writes the
statuses. `planDedup()` in `lib/dedup/plan.ts` decides from the rows and
the last runs in `scraper_runs`, without I/O.

**Strategy.** Two rows of different sources are one event when they
share a canonical URL (on any day), or when `areDuplicates` accepts
their titles on one SGT day (#183) and `whyApart` finds no
reason against it (both in `lib/dedup/dedup-utils.ts`). There are two
reasons (#728):

1. **Different places.** `venue_id` is NULL in every row, so dedup knows a
   place from the end of the title (`@ X`, `at X`) or from the source: a
   venue's own site (`VENUE_PLACE`). Against such a venue, a onePA event
   is at a community centre. When both places are known and no name of one
   fits the other, both rows stay. A title without a place, from a source
   that lists any place, fits all of them. Most descriptions name the
   place too, but this comparison does not read them.
2. **A community event with its own start.** onePA lists neighbourhood
   parties and bus trips to other people's festivals. A onePA row is
   another source's event only when both start at the same moment.

`areDuplicates` compares the Latin letters of two titles, without accents.
When both have other letters as well, such as Chinese or Tamil, those must
agree too (#781): `Read Chinese` can be all that two book talks of the
National Library share. A title in English only is still one event with a
title in both languages. One event whose Chinese is written in two ways,
such as simplified and traditional, stays on the site twice.

The log has one line for every pair it decides: `Duplicate` with the row
that is hidden, or `Kept both` with the reason. A pair with a row that
another pair has hidden already is skipped without a line. The digest
names none of them, because it is sent before dedup runs.

Two rows of ONE source are a different question, answered by a pass
of its own (`sameSource`), which runs between the shared URLs and the
titles. It hides one of two rows when their titles differ only in how
they name one place ("Workshop @ Novena Square" and "Workshop @ Velocity
Novena Square"), or when an organiser published an event twice. They are compared
within a UTC date, which runs from 08:00 to 08:00 SGT. An SGT day would
hide more separate sessions, such as a 9am screening behind a 5am one.
A row that this pass has hidden is not compared again, so it hides no
other of its source (#768): "Mid-Autumn Festival" in Sembawang Park is
like the party of every neighbourhood, but these are not like each other.

**What two places hold is two events, and the site shows both** (#852). The
owner decided on 2026-12-25 that a storytime in five libraries is five cards. In
one source, two rows stay apart, whatever their titles share, when:

- their titles name two places, behind "@" or "at": "Workshop @ Tampines" and
  "Workshop @ Novena". The place ends at a bracket, a bar or a dash, and dates are
  no part of it. A club's own name counts too: "PAssion Wave @ Sembawang".
- or two libraries hold them (nlb). Most titles do not name the library, so it is read
  from the front of the text: "📍 Yishun Library — …". When that says "Others" or
  "N/A", the title counts, also behind a bar. The names must be the same: Jurong and
  Jurong West are two libraries.
- or two communities run them (onepa). Those are one event only when both pages
  have one text: at least 30 words in common, 80% of all, and no difference that
  names either community. Of the 14 pages of the Family Sports & Health Fiesta of
  October 2026, 13 are one card so. Two mid-autumn parties, or two outings to Universal Studios whose pages
  have no text, are two.
- or the 📍 lines of two onePA pages both have numbers, of a block or a bus stop, and
  share none. Two barbecue pits with one text stand at "Blk 75 and Blk 76" and "Blk 121
  and 124", and two coaches of one club leave from two places. "Void Deck of Blk 841" and
  "Void Deck Blk 841" are one. The number of a room does not count: "Level 4" and
  "#04-01" of one club can be the same room.

When in doubt, both show: a card too many can be seen, a hidden event cannot.

Similar titles that name different languages are two events, also at one
start (#837): the National Orchid Garden has a `Tour` and a `Japanese Tour`
at 09:00, each with its own page. A title that names no language differs
from one that does. Between two sources the word does not count: the
library's `PlayNow Tabletop Games Club 桌游活动 | Read Chinese` is on Meetup
without the last part. Nor does it in "Chinese New Year".

Two rows with one full title and two starts are two sessions, and both stay
(#789): the National Library has `原来我也很厉害！` at 12:00 and at 15:00 of
one day. But a source that changes its ids also leaves two such rows, and
the old one must stay hidden (#60). They are two sessions when the source
has listed both in one run, and has dropped neither for more than a day and
a half. A row that replaces an old one is stored only after the old one was
last listed. For a hidden row, `updated_at` is the time of its last listing
only if that lies within a run of the source, because the write that hides
a row moves it too. So dedup reads the last 100 runs of `scraper_runs`.

**One card for one event under different titles** (#742). The rules in
`lib/dedup/one-event.ts` find what `areDuplicates` misses. Each names the sources it was checked on, because a
wrong answer hides an event and nobody is told.

| Rule | Sources | Two rows are one event when |
| --- | --- | --- |
| Several sign-up pages | onepa | One community, or several with one text (see above). The titles say the same without the community, the date and words such as "celebration". The two overlap, the starts are at most an hour apart, the ends at most two days |
| Sign-up beside an event | onepa | One community, one start, and one title only adds "Photobooth", "Flea Market", "For Vendors Only" and the like. The event stays, unless its page is cancelled, sold out or gone while the sign-up is open |
| Tickets of a conference | eventbrite | The same start, end and text, and the same name in front of `\|` or `(`. The cheapest stays |
| Ticket of a show | esplanade with sistic | The same start, and one title has every word of the other. For a later day of a run (#876), see below |
| Ticket of a museum | sistic, visitsg | The ticket is for exhibitions of ArtScience Museum that all have a card: the one of VisitSG, or for a ticket for several their own ticket pages |
| One evening that two sell | sistic | The same start, end, hall and lowest price. Both titles name the hall, and they say the same without words such as "live", "night" and "social" (#896) |
| A meetup that Eventbrite sells too | meetup with eventbrite | The same start and end. All meetups that we know of the group have one title, on two days at least. The Eventbrite title has the name of the group and says nothing that the meetup does not, and its text is the text of the meetup in short (#896) |

- A onePA description ends with the community that runs the event. In ONE
  community, another start is another session.
- Two titles with different numbers are two events ("Z1 National Day Decoration" and
  "Z4 …"), and so are two with different days. One day can be written in several ways
  ("20270116", "16 January 2027", "16 Jan 27"). A title without a day stands for the
  day it starts: "Christmas Party" from the 18th is not "Christmas Party (19 Dec)".
- Two titles whose Chinese words differ are two events.
- Some differences keep two rows apart, however long the titles are: a word
  for whom the event is ("Seniors", "Beginner", "Mandarin"), and a number that
  is no date.
- SISTIC writes the museum in front of an exhibition: "ArtScience Museum at Marina Bay Sands ® -
  Es Devlin: A Memory Palace" (#849). It is taken off before two titles are compared, because it
  read as the place that ends a title, and all exhibitions that start on one day were one event.
  The card of VisitSG stays, on any day: it has the first and the last day, and the ticket page
  has neither. A card that was over when the ticket was last listed hides nothing.
- A show of the Esplanade that is on for several days keeps its first start, and SISTIC moves
  the start to the next show. So from the second day on the two start on different days, and
  the site had a card for each (#876). A ticket that starts on a later day of the run and ends
  on its last day is compared with the show, by `areDuplicates` or by the rule above. One that
  ends before is for a part of it, such as the pass for a festival. For the rule above, a title
  of one or two words must then be named as such: it is a part of SISTIC's title between `:` or
  `\|`, or SISTIC's title begins with "Esplanade Presents" and has no "with", "by" or
  "featuring" in front of the name. "Jazz Insights with Gabrielle Cavassa" is a talk, and not
  her concert.
- The hotel and the organiser of one jazz evening each have a page at SISTIC, "The Lobby
  Lounge: Live Jazz Night" and "The Jazz Social at The Lobby Lounge" (#896). A studio has
  several workshops at one time and one price ("Mini Tingkat Painting Workshop", "Batik
  Painting Workshop"), so nothing less than one name is enough. Nor is a price that is not known.
  The words of the hall count too: "Studio 1: Jazz Night" is not "Studio 2: Live Jazz".
- The name of a Meetup group is in the address of its events: `meetup.com/loungeasia/…`
  is "Lounge Asia" in the title at Eventbrite (#896). Three in five words of the shorter
  text must be in the other one, ten at least. The prices are not compared: Meetup has no
  field for what a host asks for in the text. The page at Eventbrite stays.
- A group can have one text for all that it holds, and the title of the group in every one
  of its pages. "Beginner Badminton @ Bedok" and "Intermediate Badminton @ Bedok" at one
  time are two events, and nothing tells which of the two a page is for. So the rule takes
  a group whose known meetups are all of one kind only (`holdsOneKind`), as the 26 of Lounge
  Asia are. The two titles must also agree on the number, the level, for whom it is and the
  place (`isItsPage`). When one of these is missing, the event shows twice.
- One walk with a page on Meetup and one on Eventbrite that does not name the group has
  two texts, so no rule can tell it from two walks. It shows twice.
- Two rows of one source are compared by a pass of its own
  (`oneEventOfSource`), on one SGT day. It takes the rows in the order of
  preference: what a reader can go to, listed last, shown now, first. So a
  row hides only behind one that is shown, and a second run changes nothing.
  A row that was cancelled, is sold out or that the source took off its site
  comes last, and one for the residents of an estate or the members of a club
  before it (`unfitness`).
  `sameSource` has the same order while the source lists both rows.
- Of the tickets of one conference, the cheapest shows (#866): the visitor's
  costs less than the vendor's. The Clinical Trials Festival showed 4,895, the
  price for a solution provider, and a visitor pays 2,595. A free ticket costs
  0. A ticket that is sold out or that the source dropped still comes last. When
  a price is not known, or the two are in different currencies, the order above
  stays. Only the prices of these rows are read, by id, and those of the pages that can
  be for one evening: 16 of 27,206 on 2026-12-25, 0.4 KB. A price column for every row
  would transfer 45 KB more each run.
- Two sources are compared together with the titles, and `whyApart` can
  still keep both.
- The descriptions are a second read, for `DESCRIBED` (onepa, nlb, eventbrite, sistic)
  only. The other sources have 2 MB of text that no rule needs. A meetup whose time and
  group are those of a page at Eventbrite is read by its id (one on 2026-12-25).

### 2.10 Run Report — email digest

**Responsibility.** One email per scrape with: events
processed, date/category/price corrections, DeepSeek call breakdown,
active-rule baseline, rule-save failures.

**File.** `lib/digest/send.ts` — `sendScrapeDigest(digest, label)` via
Resend HTTPS POST.

**Sections.**
- Subject line: `Sg Today scrape digest — {label} — N events, M
  DeepSeek calls`.
- Date corrections — auto-resolved / needs-review counts + sample
  rows.
- Category corrections — fixed counts + sample rows.
- Price corrections — fixed counts + sample rows (old → new).
- DeepSeek API — total + per-source date + category batches/events
  + per-source price.
- Active rules in DB: N across M sources (observability baseline). When
  `date_format_rules` cannot be read, the line says so and gives the error,
  instead of 0 across 0 sources (#275). The count pages past PostgREST's
  1,000-row clamp, so it does not stop at 1,000 rules (#343).
- ⚠️ Rule Save Failures — surfaces any captured `ruleSaveError`.
- ⚠️ Scraper Health — failed and dry sources (with dry-day streaks),
  parser breaks, listing truncations, refused fetches, 404s, expected
  empties, and (since 2026-12-20) learned date and price rules that threw (#91,
  #130), learned date and price rules and category keywords that could not be read
  (#134, #243, #253), a failed
  read of the dry-day counts (#238), runs that `scraper_runs` did not
  record (#156), and the
  Eventbrite cleanup's counts and failed database calls (#116). Since 2026-12-08 every warning line also carries its
  history (`lib/health/health-history.ts`, stored in
  `scrape_health_snapshots`): `NEW since the last run` or `N days
  running` (since 2026-12-16 a signal back after a clear run says
  `RECURRING: reported on N of the last M days` instead of NEW, so an
  intermittent block no longer reads as a first sighting), the url changes of a fetch failure (new urls listed
  first, tagged `[new]`), and a "Cleared since the last run" block.
  Nothing is filtered; a history that cannot be read or saved is said
  in the digest. Since 2026-12-15 the section opens with a summary:
  one plain-language line per signal (what broke, what it saw, how
  long, and the fix) under `⛔ Needs action` / `⚠️ Watch` /
  `✅ No action needed`, then the selectors, samples and urls under
  "Details". `Needs action` is exactly the set that makes the subject
  ACTION REQUIRED. See `docs/data-pipeline.md` §2.
- `hasContent` gate skips silent runs so empty inboxes don't get
  spam.

### 2.11 Operator Console — admin UI

Read-only browsers + manual triggers in `apps/web/app/admin/`:

| Page | Purpose |
|------|---------|
| `/admin/scrapers` | Per-source last-run timestamps + manual trigger |
| `/admin/rules` | `date_format_rules` browser — split counts, status filter, "needs review" badge for `is_active=false` |
| `/admin/category-keywords` | `category_keywords` browser — same shape; shows `source_event_count` + `created_at` + `last_used_at` (or an explicit "never used") per row |
| `/admin/price-patterns` | `price_patterns` browser — same shape; shows `match_count` + `last_matched_at` per row |
| `/admin/review` | Events flagged `needs_review` — promote to `confirmed` or fix manually. The form starts from the stored time; "Use these times" takes the ones DeepSeek read. A time that costs stored sessions asks first (§2.2) |

### 2.12 Shadow Audit — isolated local Supabase

**Wrapper.** `apps/scraper/scripts/audit-local.sh`.

**What it does.** Boots a Docker-isolated Supabase, copies
`date_format_rules` from prod, runs the full scrape pipeline against
the local DB, snapshots events to `tmp/audit.db`, dumps recurring +
occurrence sidecars, then tears down (or `--keep`).

**Invariants.** Zero prod writes; reproducible baseline (default
`SKIP_DEEPSEEK=1`); branch-aware (audit runs on the
currently-checked-out branch).

**Useful flags.**
- `--with-deepseek` — exports `SKIP_DEEPSEEK=0` so DeepSeek runs;
  use only when verifying the rule-learning loop closes.
- `--source mandai,nparks` — scope to specific sources for ~3-min
  smoke tests.
- `--keep` — leave local Supabase running after audit.
- `--skip-seed` — don't re-copy `date_format_rules` from prod.

**Output.** `docs/audits/event/YYYY-MM-DD.md` after Phase 5 of the
audit skill (`/sg-today-event-audit`).

**Diff two reports.** `cd apps/scraper && pnpm run audit:diff
2026-05-01.md 2026-05-02.md` (resolves filenames under
`docs/audits/event/` if not absolute).

---

## 3. Notes & quirks (per source)

The 15 sources fall into 4 ergonomic groups:

1. **API-first, deterministic** — sources with structured JSON APIs
   that give canonical `start_date` + `start_time` + `timezone`.
2. **API-first, multi-session** — sources whose API returns a
   series-start instead of the next upcoming session. Needs
   detail-page enrichment.
3. **HTML + JSON-LD** — sources that ship schema.org `Event`
   JSON-LD on detail pages.
4. **HTML + scraped prose** — sources where date/time/price are
   only in visible body text. Hardest to keep correct.

### Reference table

| Source | Group | Listing endpoint | Detail enrichment | Primary date signal | Price signal | Notable risk-tags |
|--------|-------|------------------|-------------------|---------------------|--------------|-------------------|
| **eventbrite** | API-first multi-session | POST `eventbriteapi.com/v3/destination/search/` twice — `places: ["85632605"]` (Singapore) then `q: "Singapore"`, 5 pages × 50 each (`MAX_PAGES`, a **chosen** truncation, reported every run, #807), merged by id; body `"expand.destination_event": ["primary_venue"]` — then `isSingaporeEvent` drops non-Singapore rows | `GET /v3/events/{id}/?expand=ticket_classes` for the price and "sold out" of every paid event (#865); the description of 08:00 starts and multi-day recurring, first start first (`MAX_DESC_FETCHES` = 50/run, more = **budget** truncation, #819), which comes with the price and is fetched only for a free event (#827) | `start.utc` + `start.local` + `timezone` | `ticket_classes[].cost.value` of the tickets on sale | Per-event inline `callDeepSeek` for multi-day midnight-UTC rows; sets `review_status="auto_resolved"` directly. Does NOT route through `applyDateAutoFix`. Confident answers memoized to `deepseek_date_cache` so repeat scrapes skip the HTTP call. |
| **sistic** | API-first multi-session | `cms.sistic.com.sg/sistic/docroot/api/events` | `cms.sistic.com.sg/.../api/event-detail?code={alias}` for `event_date_notes` schedule + `ticket_pricing` tier list (cap `MAX_DETAIL_FETCHES=1250`, `MAX_PAGES=40`). A detail with neither `alias` nor `event_date` is a structure warning (#575); `{"data":[],"header":[]}` is SISTIC's answer for an event it no longer has, counted with the 404s that need no action. Once more than half of a run's details, and at least 5, answer 404 or that, the API has moved and the subject escalates (#601); any other failure escalates by itself | `event_date_notes` (EXPLICIT/RECURRING/GROUPED) → DeepSeek inline → `event_date` time-only fallback | Listing `min_price` / `max_price`; `price_min` raised past wheelchair-only tiers via the detail `ticket_pricing` (`publicPriceFloor` in `src/lib/handlers/sistic-price.ts`, raise-only, never above `price_max`) | `applyDateAutoFix` inline (via per-run `needsAutoFix` Set, after `enrichWithDetailTimes` + expired filter) when extractDateTime AND parseDateField BOTH bottom out and the detail page does not give both a date and a time. Per-source DeepSeek answers memoized to `deepseek_date_cache`. |
| **onepa** | API-first multi-session | `onepa.gov.sg/-api/carousels/recommendation-commerce-tile` (anonymous token, pages of 48 up to `Meta.TotalPages`, at most `MAX_PAGES` = 20: a **chosen** truncation, reported every run, #733). A `TotalPages` that is too small is a structure warning. A token answer without `access_token` or a page without an `Items` list is a structure warning, unless the page is past `Meta.TotalPages` (#575) | None | `xp.StartDate` / `xp.EndDate` (SGT wall clock sent as `+00:00`) | `xp.MinPrice` / `xp.MaxPrice`, both 0 = free. A `MinPrice` of 0 below a higher `MaxPrice` is stored as unknown (`price_min: null`): it is the rate of toddlers, seniors or residents, or has no reason at all, and the listing does not say which (#869) | None for dates. No row is marked recurring. |
| **visitsg** (STB) | HTML + JSON-LD with venue redirect | `visitsingapore.com/whats-happening/all-happenings/` | `enrichFromVenueJsonLd` allow-listed for 7 venues (Esplanade, GBTB, NatGallery, Sentosa, Kempinski, Mandai, MalayHeritage); `ENRICH_FETCH_LIMIT=50`; a venue page that fails to load → `recordSweepFailures` under `visitsg` (`scattered` unless a block, #126) | STB API `eventStartDate` → venue JSON-LD → labelled "Date:" prose (last resort) | `cardPillCategory` "Free*" → keyword regex → negative-short-circuit on `S$X` in copy | `applyPriceAutoFix` inline when hardcoded extractor + tryPricePatterns both miss. Suspicious categories also memoized to `deepseek_category_cache` end-of-batch. |
| **gbtb** | API-first deterministic | `gardensbythebay.com.sg/.../row_listing_multi.model.tag.../page.p{N}.json`. A page with neither an `items` nor a `searchResults` list is a structure warning and ends the walk, unless page 1 states a total of zero (#575). With `searchResults` alone it reads those and says so (#710). More than `MAX_PAGES` = 5 pages = **budget** truncation (#262) | Detail page for "Admission From $X" / "Activity Fee $X" prose; a page that fails to load → `recordSweepFailures`, and the row keeps its stored price (#574) | `info` HTML span (date range) → `parseDateRangeDetailed` | Detail-page prose | `applyDateAutoFix` inline when extractDateTime returns null |
| **natgallery** | Sitemap + JSON-LD | `nationalgallery.sg/sitemap.xml` filtered to event/exhibition paths | Per-detail-page Event JSON-LD parsing + ticket-information block for prices | JSON-LD `Event.startDate` (already SGT) | `lib/handlers/natgallery-ticket.ts` lifts numeric prices from "Ticket Information:" block | Long-running placeholder ranges (`endDate − startDate ≥ 365d`) treated as `unverifiable` |
| **sentosa** | Sitemap + event pages; API and events page as fallback | `sitemap.xml` → every `/en/things-to-do/events/<slug>/` page (74 on 2026-12-25, 51 of them current), 3 at a time with 3 seconds between two batches (one request a second on average, `legal-compliance-audit.md`), one request each. The page's own event is at `__JSS_STATE__` `sitecore.context.pageData.dataSourceFields` (`lib/handlers/sentosa-page.ts`); `associatedEvents` in the same state are OTHER events. A 403 / 429, or a batch in which nothing loads, stops the crawl; failed pages go through `recordSweepFailures`. The events page's `resultCount` is compared with the pages every run: a listing that counts more is a structure warning, and the abandoned-row check is skipped. A page has no GUID, so it finds its stored row by address (`loadStoredRows`; an unreadable read fails the run) and a new event is stored under its slug. An event whose page moved keeps its row (`followMovedPages`, #858). **Fallback**, for a run in which no event page gives an event: the API `apim.sentosa.com.sg/event/v1/eventlisting` POST, current + next month, 9 a page, paged until `resultCount` (at most `MAX_PAGES_PER_MONTH` = 10; more = **budget** truncation), which answers HTTP 200 `{code: 500, success: false}` to every unsigned request since at least 2026-09-27; then the events page, which embeds only the first 9 of `eventsResults.resultCount` (a **budget** truncation, #97). Every `success: false` answer, page 1 or later, is a fetch failure (`error`, no HTTP status); a month whose pages stop short of `resultCount`, a page with no events list, a missing/non-numeric `resultCount` (API or JSS), or a fallback page without its state script, its `EventListing` or its list (#710) is a structure warning | none | Page `startDate`, `endDate` (`parseSentosaDate`, `parseSentosaEnd`, the day only); an end before 6am is that of the night before. An event that is over is written only to end a row the site still shows. Fallback: API / JSS `startDate`, `endDate`, read by the same two functions; a date without a zone, as the API gives it, is a midnight placeholder and keeps its day | "Free entry" / "Free admission" / "No ticket required", or a paragraph or list item of `hoursDetails` that says only "Free" when the page names no price, on a page that sells no ticket; fallback: `SENTOSA_FREE_ADMISSION_REGEX` | A page that gives no name or no start is not written and is named by `reportMissingFields`. One without an end is written and named, and its stored row keeps its end. Stale-row sweep runs after an API scrape only; a failed sweep UPDATE is a structure warning of `kind: "database"`, filed under "Database step failed" (#237) |
| **nparks** | HTML form-encoded | `nparks.gov.sg/visit/events/EventList/` (POST form), 9 a page up to the pager's last page, at most `MAX_PAGES` = 30; more = **budget** truncation (#262) | Price only: the detail page of every card that says "Free" or shows no amount, at most `MAX_DETAIL_FETCHES` = 300 a run (more = **budget** truncation); a page that fails to load → `recordSweepFailures` (`scattered` unless a block, #346), and a 403 or 429 ends the sweep | `event-card-particular` block + `parseDateRange` | `event-card-type-cost` pill (`$X` amount or "Free"), then the detail page's ticket panel (`extractNparksDetailPrice`) | `applyDateAutoFix` inline when card has no parseable date |
| **sportshub** (Kallang) | HTML | `thekallang.com.sg/en/things-to-do/events.html`, the `cardListing` JSON blob; without it the run writes nothing (#293) | Every detail page, for its days and hours, its price and its release text | Blob `dates[]` → the detail page's Dates panel → its labelled time | `extractKallangPrice` (anchored on "Price" label) → `extractKallangPriceTable` | `applyDateAutoFix` inline when pipeline fails |
| **esplanade** | Sitemap + `__NEXT_DATA__` (JSON-LD fallback) | `esplanade.com` sitemap → `selectDetailUrls`: rows ended >7d ago (and written in the last 30d) skipped, later years first, `MAX_DETAIL_FETCHES` = 1200; more eligible = **budget** truncation (escalates). Until 2026-12-06 the cap was 200 in sitemap order and silently dropped every `/whats-on/2027/` and festival page (6 live rows in December) | Per-detail-page | `__NEXT_DATA__` `DateScheduleByDays` / `DateAndTimeItems` (ISO instant); legacy JSON-LD `Event.startDate` | Per-page (blob tier prices → HTML table) | none. A loaded page with no event → structure warning (`explainEsplanadeMiss`), except a `[CANCELLED]`/`[POSTPONED]` page with no sessions (logged) |
| **nlb** | API + JSON-LD | `nlb.gov.sg/main/api/Event/EventFilter` (POST). An answer without a `Results` list is a structure warning, unless its `Total` is 0; so is an answer without events whose `Message` is not `API call success` (#575), and a page without `hasNextPage` while `Total` counts more (#710). At most `MAX_PAGES` = 40 pages of 20 a month; more = **budget** truncation (#262). After a 403 or 429 the next month is not asked for | None — API gives canonical fields | API `eventDate.startDateTime` | `eventCharges` numeric | none |
| **mandai** | HTML + structured | `mandai.com/en/discover-mandai/events.html` | Per-detail-page enrichment for prices via `lib/handlers/mandai-price.ts` | `parseMandaiDateLabels` (single date / range / discrete `&` / Daily); stores `raw_date_text` | Detail-page $ amounts (skipping fee-context phrases) | `applyPriceAutoFix` inline when hardcoded extractor + tryPricePatterns both miss. Suspicious categories memoized to `deepseek_category_cache`. |
| **activesg** | HTML | activesg.gov.sg sitemap-style | Per-page | Per-page | Per-page | none |
| **meetup** | GraphQL | `api.meetup.com/gql-ext` (POST) — `recommendedEvents`, 20 a page, at most `MAX_PAGES` = 5: a **chosen** truncation, reported every run, #807 (was `www.meetup.com/gql2` until it began 403ing on 2026-11-28) | The page of an online event for its timezone, and of an event without a venue for its country (#893) | API `dateTime` (gql-ext carries the offset of the group; gql2 stamped `+08:00`): the instant for an online event, which its page's JSON-LD overrides when they differ by 30 min or more, and the clock on the wall for one in Singapore (#893) | `feeSettings`, else the description text | Cloudflare 403/503 → `permanently_unverifiable` |
| **luma** | Hydration JSON, HTML only | `luma.com/singapore` → `__NEXT_DATA__` `props.pageProps.initialData.data.events` (curated popular events, first 20 only) + the 12 `CATEGORY_SLUGS` pages `luma.com/discover/singapore/<category>` → `props.pageProps.initialEvents` (first 25 each; place fixed by the URL, IP-independent), unioned by `api_id`. **No discover API:** the `api.lu.ma/discover/get-paginated-events` walk (2026-10-20) was removed 2026-12-05, because Luma's ToS allows only "publicly supported interfaces" and the endpoint is undocumented (`legal-compliance-audit.md` §8a). Any page at its page size is an **upstream** truncation every run (2026-12-05: popular, ai, tech, arts) — its own digest section, no subject escalation. Category page non-OK/network → `recordFetchFailure`, missing `initialEvents` → structure warning; the popular page still throws. Category feeds are radius-based → `filterOutsideSingapore` drops non-SG `country_code` (Johor Bahru / Batam seen). On 2026-12-05 luma.com/ai listed 75 SG events and 63 were not in the DB; the change lifted luma from 33 to 111 events/run | `enrichFromDetailJsonLd` best-effort override (display-window guard), soonest event first, at most `DETAIL_FETCH_LIMIT` = 80 a run and 1.5 s apart (a **chosen** truncation, reported every run, #835: at 98 pages the site answered 429); a 403 or 429, there or on a category page, or five pages in a row without an answer end the sweep; a page that fails to load → `recordSweepFailures` (`scattered` unless a block, #126) | `event.start_at` (absolute UTC instant — used verbatim, no tz reconstruction) | `ticket_info.price.cents`. Without one, the event's own page (`takeFee`, #891): a line of its text that only says the fee ("Class Fee: $45"), because a ticket is "free" when the fee goes to the host, or the `ticket_types` of a sold-out event, which the listing gives no price. A no-show fee, a deposit or the price of a drink is no such line. When the text also says that the event is free, or that the money comes back, neither is written, and the digest says so. An event whose page was not read is never written as free: it keeps the fee we stored, or has none (`_feeUnread`) | Series parents (`event_type==="series"`) dropped, children kept. A page that only collects names for something later is no event: `dropPagesForNames` leaves it out and the digest names it (`kind: "no-event"`). A free one with "waitlist" or "interest" in its title is only a candidate, and its page is read first. It is left out when anybody can still register there and the first 200 characters say what for ("this is an interest check", "hear when new dates are announced"). A full event with a waitlist stays, and so does "Building a Waitlist That Converts". When the page does not say, the event stays with a line under Watch. Dedup priority `luma > eventbrite > meetup`. |

**A field that the site renames (#710).** nlb, onepa, gbtb and sentosa give
their whole listing to `reportMissingFields` (`lib/health/missing-fields.ts`),
which counts the events without an id, a title or a start. Such an event is
not written: before, nlb, gbtb and sentosa put it on the day of the run. Each
field is one structure warning, `44 of 44 listed events have no usable
eventDate.startDateTime`. More than half means that the field was renamed: the
subject escalates, and the line gives the names that stand there now. Up to
half is a Watch line with the names of the events. A field that is there but
cannot be read is given with its text, and past half of the events the line
says that its format has changed: sentosa's `startDate` (#736). A sentosa
event without a usable `endDate` is written without an end, and the line says
that. Its event pages are counted in the same way. visitsg (#264) and mandai
(#594) draw the line at the same place. The stored data is far from it: 0 of 3,739 nlb rows and 2 of 116 gbtb rows came
without a date (2026-12-23).

### File map per source

```
apps/scraper/src/sources/{source}.ts        ← top-level scraper (fetch + orchestrate)
apps/scraper/src/lib/handlers/{source}.ts   ← date/time parser specific to source
apps/scraper/src/lib/handlers/{source}-price.ts  ← price parser if non-trivial
apps/scraper/tests/sources/{source}.test.ts ← scraper tests
apps/scraper/tests/lib/handlers/{source}.test.ts ← parser tests
```

### Per-source quirks

#### eventbrite

- **ToS §3.1 (purge past events).** `purgePastEventbriteEvents()`
  runs after every fast scrape and deletes the rows whose event is over,
  whatever their `status` and `review_status`: §3.1 has no exception for a row
  the owner confirmed. A row with an end is over when `end_time < now`. An end
  at the last midnight can be a last day without a time, so such a row is read
  first and `isEventOver` decides: a party until 12 am is deleted, and an event
  whose last day is today is kept until tomorrow (#182). A row
  without an end stayed forever until #580. It is over by the site's own rule,
  `isEventOver` in `packages/types`: `DEFAULT_EVENT_DURATION_MS` after its
  start, and never when it starts at SGT midnight, which means no known time.
  All its `event_occurrences` must be over too, because `start_time` can be the
  first session of many. A row still marked recurring with no stored session is
  kept; there are few, because the run clears that mark before the purge
  (`demoteOrphanRecurring`) and the row then goes by its start.
- **404 sweep.** `pruneCancelledEventbriteEvents()`
  soft-cancels rows whose public URL now 404s. Only a 404 cancels; any
  other non-2xx or a network error on that HEAD check is recorded as an
  `eventbrite` fetch failure (urls are `/e/…` event pages), so a block on
  our egress IP shows in the digest instead of reading as "still live".
  The sweep HEADs up to 500 pages, so a few failures are network weather:
  they are recorded `scattered` and listed under Watch without escalating.
  Any 403, or failures on more than 10% of the pages, is a block and makes
  the subject ACTION REQUIRED (`recordSweepFailures` in
  `lib/health/fetch-failure-stats.ts`, shared with the luma, meetup, visitsg,
  nparks and gbtb detail-page passes and sentosa's event pages).
  The sweep HEADs at most 500 rows a run (`PRUNE_LIMIT`). It counts the
  active future rows first (`count: "exact"`); past 500 it takes them in id
  order in windows of 500, the next window each SGT day, the last one filled
  from the start of the order, so every run checks 500 rows. While the total
  holds, a row waits at most `ceil(total / 500)` days. Ids are random uuids,
  so a row added or removed ahead of a window edge moves the rows behind it,
  and a total crossing a multiple of 500 restarts the rotation: then a row
  can wait a few cycles. The run records a `truncation: "budget"` structure
  warning ("404 sweep budget of 500 a run: checked 500 of N active future
  rows"), which escalates but ranks in the digest headline below zero
  events, since it is on every run while the total is past 500 (#288).
  Before, it read whichever 500 rows the database returned, mostly the same
  ones daily, and said nothing about the rest.
  When more than half of the pages, and at least 5, answer 404, the site has
  changed rather than that many events been deleted: the sweep cancels nothing
  and the digest escalates, by the same rule as a sweep of detail pages (#490).
  A database call either step could not make (the purge's read or a delete, the
  sweep's read, a cancel write) is not a fetch failure: it is returned as
  an `EventbriteCleanupFailure`, listed under Needs action with its days
  running, and escalates the subject (#116). Before that it only reached
  the run log, and a refused purge read the same as nothing to delete.
  The purge deletes the rows with an end and those without one apart. When one
  of the two fails, the other still runs, and the digest has both the count of
  the rows deleted and the failure.
- **A description's own dates.** Where the weekly or dated reading gives
  something, `parseListedSessions` puts the dates the description LISTS in its
  place, each as a session (#266). The list must open the description and begin
  and end on the API's `start_date` and `end_date`, and neither title, summary
  nor the lines after it may say that the event is weekly.
  Limit: a date RANGE keeps the old reading, a Saturday of it or its last day
  (#420, open), and so does a list under a heading.
- **A day without the description keeps the times (#827).** The request can
  fail, be refused, or be over the cap. The event then has only the times of
  the listing, and `_descriptionUnread` has them as text. The stored
  `raw_date_text` begins with the listed start and end of the day it was read
  ("2026-08-01 08:00 | to 2026-08-15 12:00 | desc: …"). While both are the same
  today, `planUpsert` keeps the stored start, end and sessions. Once they are
  over the row takes the listing's: the purge would delete it while the event
  is still listed.
- **A row does not end before its last session (#612).** The weekly reading ends
  the row with the next session, and the daily purge deletes a row by its end.
  "Every Saturday (5 Dec, 12 Dec, 19 Dec)" has all of its sessions, so the row
  now ends with the last one within the API's run.
- **`eb.timezone` may not be SGT.** `toISOTimestamp(date, time, tz)`
  uses `Intl.DateTimeFormat` to convert non-SGT to UTC correctly.
  Mistakes here surface as wrong_time off by 60–150 min.
- **`q: "Singapore"` is a keyword match, not a location filter.**
  From the CI runner's egress about a third of every run was overseas
  — SimpliAxis SAFe trainings in America/Toronto showed on the weekend
  page as 9pm–2am SGT rows; a mahjong club in Illinois; expos in Johor
  Bahru. Running the same query locally returns almost only Singapore
  events, so the problem does not reproduce on a laptop.
  `isSingaporeEvent()` keeps a result by, strongest signal first: the
  `locations` country → `primary_venue.address.country` (some physical
  SG events have empty `locations`, e.g. a Pulau Hantu tour filed under
  Asia/Jakarta) → `timezone` (the only signal an online event carries).
  Validated 2026-10-02 on a 4,966-event sweep with zero Singapore
  events dropped. `expand` must be in the request BODY — a URL
  `?expand=` is ignored by this endpoint. A run where no result carries
  a location records a structure warning (the filter has silently
  degraded to timezone-only). Rows ingested before the filter:
  `pnpm --filter @sg-today/scraper retire:non-sg-eventbrite` (dry-run;
  `--apply` soft-cancels).
- **The keyword search is geolocated by the caller's IP; the place
  search is not** (2026-12-01). From the CI runner (US egress)
  `q: "Singapore"` had drifted to online webinars and overseas courses
  only: the digest said "none of 250 search results carried a
  location", and all 53 rows it kept were venue-less online events,
  while the same request from a Singapore IP returned physical events
  (The Clifford Pier, …). `events_found` had slid from 150 (Sept) to
  ~53. So the scraper first searches `places: ["85632605"]` —
  Singapore's Who's On First id, the `country` entry in every
  Singapore result's `locations` — which is an explicit filter: a US
  place id sent from a Singapore IP returns only US events. It returned
  247 of 250 results located in Singapore, 0 online. The keyword search
  still runs second, because the place search returns no online events
  and `isSingaporeEvent` deliberately keeps online events in the
  Singapore timezone. If the place search finds nothing located in
  Singapore it logs an error and records a structure warning
  (`event_search.places=85632605`); the "no result carried a location"
  warning still covers both searches together.
- **Multi-day recurring detection.** `daysDiff > 2` AND
  `(RECURRING_PATTERN | MONTH_IN_TITLE)` triggers description fetch
  + parser/DeepSeek fallback. The DeepSeek call is in
  `sources/eventbrite.ts` directly. Confident answer → row rewritten
  in-memory with `review_status="auto_resolved"`. Persistent
  failures leave the row with the original midnight-UTC `start_time`
  and no flag — there is no structural-validation backstop.
- **A description session past midnight ends the next day (#344).**
  When the parser path rewrites the row, `sessionEndIso`
  (`lib/occurrences/occurrence-generator.ts`) puts the end of "Every Friday, 10pm -
  2am" on Saturday, by the rule `lastSessionDate` reads it back with: an
  end before 08:00 and before the start is past midnight. The end used to
  land on the start day, 20 hours before the start, and the ToS purge
  right after the scrape (`end_time < now`) deleted the row in the 03:00
  run of the day it happened.
- **A start read for an event with no clock drops its 08:00 end (#551).** The
  API gives both times of such an event as 08:00 SGT of one day. A start read
  from the description, by a parser, DeepSeek or the cache, goes through
  `applyDescribedTimes`, which stores no end when the end is still that 08:00
  and not after the start. It used to stay: a 7pm event ended 11 hours before it
  started and read as over from 08:00 of its own day. A run of several days
  keeps the API's end, unless the start read is on its last day: that day's
  08:00 is a placeholder too. An event whose end has a clock keeps it. An end
  that is no time ("26:00") counts as not read.
- **A start read after the listing's run is not used (#581).** A schedule names
  its next session by the clock. In the last days of a run "Every Saturday" was
  a Saturday after it, and an event that was over came back as one still to
  come. When the start read, by a parser, DeepSeek or the cache, is after the
  run's last day, the event keeps the API's start and end and gets no new
  sessions; stored ones stay (#612).
  The last day is the one the last session starts on (`lastSessionDate`): the
  last evening of a run that ends on Saturday at 02:00 or 00:00 is Friday's. An
  end before the start sets no limit, since the API sends 00:00 when it has no
  closing time, and a run listed 00:00 to 00:00 lasts through its last day. A
  DeepSeek answer at 80 or more that is dropped here is cached, so it is bought
  once, and the digest lists it under "Needs review" on the run that bought it.
  A day before the run's first is still taken from DeepSeek: there the API can
  be the one that is wrong.
- **A range in the title that ends before the start is not the event's (#582).**
  When the API gives one day, the last day comes from a title such as "(22-25
  June 2026)". "(22-25 June 2025 cohort)" on an event of 2026 names something
  else. It used to end that event a year before it started, and the ToS purge
  then deleted the row after every scrape. The API's end is kept instead, also
  when the month has no such day: "Ages 25-35 June 2026" threw, and no event of
  that scrape was written (#611).
- **Five pages a search, by choice (#807).** On 2026-12-22 the place
  search had 35. An event costs up to two more requests, for its image
  and its price, and the API limits how many it answers an hour. The
  digest says how far each search was read, in every run, and does not
  escalate the subject. A page that leads nowhere although the search goes
  on (empty, only events seen before, no `continuation`) ends that search
  and does escalate (`cursorCheck`).
- **Every paid event is asked for its price.** A cap of 250 left 60 of
  310 events without one on 2026-12-22. The two searches return at most
  500 events. A 403 or 429 ends these requests, and the digest says how
  many prices were read; the other events keep the stored price.
- **The price is one that can still be paid (#865).** `ticket_classes`
  lists every ticket the event ever had. The range comes from the paid
  tickets with `on_sale_status: "AVAILABLE"`, and from every paid ticket
  when none has it: the sale has not begun, is over, or all are gone.
  `2004018833277` read "From $390", an hour of coaching no longer sold;
  the event costs 1,580. Donations and hidden tickets never count. An
  add-on (`category: "add_on"`: parking, a meal, "Meet and Greet") counts
  only where no admission ticket has a price. The verifier
  (`lib/audit/price-verify.ts`) calls the same function.
- **A free ticket beside a paid one makes a range from 0 (#869, owner
  2026-12-25).** When an admission ticket that costs nothing
  (`free: true`) is on sale and so is a paid ticket of the range above, an
  add-on included, the row gets `price_min: 0`, the dearest price as
  `price_max` and `is_free: false`. `2006239306773` read "$10 to 19"
  though its page says "Free entry". The site prints "Free – $19", and
  the free filters leave the event out. A free ticket that is sold out or
  not on sale does not count, nor does a free add-on. Nor does one for a
  few people, told by its name (`FOR_A_FEW` in `handlers/eventbrite.ts`):
  "register your interest" and "waitlist", where a request for payment
  follows, "Company Sponsored / Apply for training grant", "H&W Subsidy
  (Age 60+)", "Volunteers", "LES Singapore Member", "TVC Individual
  Students", "Kids (4+)". Of the 25 events with a free ticket on sale on
  2026-12-25, 11 had only such ones. Each word is from one of them, so other
  words still pass: "Wealth Manager Attendee" counts as free. When every
  ticket of an event only registers an interest ("Interest Only"), the API
  calls the event free, and it is stored without a price instead (#895):
  what it costs is said later. When only
  the free ticket is left, the price stays that of the paid ones. Every
  printer of a price asks `paidBesideFree` (`packages/types/src/price.ts`),
  which says yes for Eventbrite alone. The 0 of another source can be the
  rate of a toddler or a resident.
- **Sold out comes from the tickets too (#865).** The search left out
  `ticket_availability` in all 419 results of 2026-12-25. One ticket
  `AVAILABLE` writes "on sale", so tickets that come back end a stored
  "sold out"; all `SOLD_OUT` writes "sold out" and keeps the price. A
  donation ("Buy me coffee!") or an add-on is no way in, so it keeps no
  event on sale.
  Anything else says nothing and the stored state stays: not yet on
  sale, sale over, a failed request. An answer that lists no ticket
  leaves the stored price alone as well. When more than half of the
  answers have no ticket with a sale status we know, a structure warning
  (`ticket_classes on_sale_status`) says that the API has changed. An
  event the search calls free is not asked, so its state stays unknown.
- **A failed detail request is recorded, not read as "none" (#289).**
  The image (`/v3/media/{id}/`), ticket-class price
  (`/v3/events/{id}/?expand=ticket_classes`) and description
  (`/v3/events/{id}/`) requests used to answer a non-2xx status or a
  network error with null, so a 429 read as "no image / no price / no
  description" and the digest never saw it. Each failure is now an
  `eventbrite` fetch failure, and each kind's requests are judged as
  their own `recordSweepFailures` sweep, so one endpoint refused on every
  request cannot hide behind the other two: a few failures are
  `scattered` and listed under Watch; any 403, or failures on more than
  10% of that kind's pages, escalates the subject. An image that several
  events share is one page, however often it is requested. A 404 goes to the
  dead-links section, unless more than half of a sweep's pages, and at
  least 5, answer 404: then their address has changed, and the subject
  escalates too (#442; every source that calls `recordSweepFailures`).
  The recorded url carries no `?token=` (the API key), and the key is
  scrubbed from error text. A failed price request leaves the price keys
  off the row, so `upsertEvents` keeps the stored price, and its
  currency, instead of writing null over it (a row without price keys
  gets no `SGD` default). Rows past the price cap still send null. A 200
  whose body is not JSON, or not the shape read from it, got through, so
  it is a structure warning (selector `image_sizes`, `description.text`
  or `is_free|ticket_classes`), not a fetch failure. A timeout or a
  dropped connection while that body downloads did not get through, so it
  is a fetch failure like one before the headers. Scattered rows of the
  same error from several sweeps (the kinds, the 404 sweep) merge, and
  the merged row adds up their pages checked.

#### sistic

- **CSR shell HTML.** WebFetch returns no useful body. Always go to
  `cms.sistic.com.sg/.../api/event-detail?code={alias}` for
  date/time AND price.
- **The listing can repeat one event and hide another.** Ties on the
  start date are sorted differently per request, so a tie across a page
  boundary can push an event out of every page (`life0227`,
  2026-12-24). A page that repeats an event gets a second read centred
  on its boundary. If ids are still missing, the abandoned-row check is
  skipped, since the missing show may still be on sale.
- **Only shows in Singapore are listed (#872).** SISTIC also sells shows in Japan, Australia,
  New Zealand, Malaysia, Indonesia and Thailand, and the site does not say where a show is. `placeOf`
  (`src/lib/handlers/sistic-place.ts`) reads the place, by the first line of this table that fits:

  | What SISTIC says | Events of 2026-12-25 | Where it is |
  | --- | --- | --- |
  | The venue has country 15, SISTIC's id for Singapore, or none, and a point in Singapore on the map or "Singapore" in its name | 278 | Singapore |
  | The venue has another country, the id begins with `axs-`, or the tag is `Japan` or `AUS & NZ` | 7: 4 in Japan, 1 in Johor Bahru with an id like any other, 2 at "Various Venues" | Abroad, or a tour when a line of the venue text names Singapore |
  | A line of the venue text has a date and a city abroad | None | A tour when another line names Singapore, abroad when every dated line has such a city, else unclear |
  | The venue text has a city abroad among other words, or the point on the map is far away | None | Unclear |
  | Anything else | 7 | Singapore |

  - A place counts as Singapore or as abroad only when SISTIC says so. The title does not count,
    because acts from Japan and Korea play in Singapore too.
  - The country does not decide alone. "Various Venues" has country 15 for FOO FIGHTERS' tour of
    Australia and New Zealand too, and no point on the map.
  - A tour is listed with its stops in Singapore, whatever the country of its venue: the lines that
    name Singapore and no city abroad. Their days, times and hall come from that line. A price or a
    note counts only from a line that begins with "Singapore:", so a price of another city never
    shows.
  - What is not clear is named under Watch, with the line that SISTIC wrote. An unclear show is on
    the site as SISTIC lists it. A tour whose day in Singapore cannot be read is not. A tour with one
    stop that can be read and one that cannot has the first. **No recorded event is a tour with a
    stop in Singapore, or unclear**, so these parts are tested with made-up ones.
  - **When SISTIC gives Singapore another id**, nearly every show reads as abroad. So a run with more
    than 15 shows that do not say that they are in Singapore (`MOST_ABROAD` in
    `src/sources/sistic.ts`) leaves none of them out and changes none. One line under "Needs action"
    says how many they are and which countries and tags they have, and the subject escalates. There
    were 7 on 2026-12-25, and 17 in the 1,121 rows of the eight months before. A change that touches
    fewer shows takes them off the site, and only their names in the digest tell.
  - The digest says how many shows were left out and names each with its hall, under "No action
    needed".
  - The ids still count as listed, so no stored row reads as abandoned. A stored active row of such
    a show is not updated and stays on the site, so one line under Watch names it until it is
    `cancelled`. `supabase/maintenance/20261225-sistic-overseas-shows.sql` does that for the 17 rows
    stored until 2026-12-23.
  - **Known limits:** several nights in Singapore without a clock time become one run, also when a
    day between them has no show. A new show abroad with an ordinary id is written from the listing
    when its page cannot be read on that day. The next run leaves it out, and the Watch line for
    stored rows names it. No run makes a `cancelled` row active again, also when SISTIC adds a night
    in Singapore under the same id, and the digest does not tell. The script has the line that
    brings such a row back.
  - The cities come from `FOREIGN_VENUE_TOKENS` (`src/lib/handlers/foreign-places.ts`), the list of
    the social posts, which still check every venue themselves. A city counts as a whole word, and
    not in the name of a street: "Parish Hall" and "111 Penang Road" are in Singapore.
- **Multi-session via `event_date_notes`.** Three formats: EXPLICIT
  (`Sun, 5 Apr, 2pm`), RECURRING (weekday pattern + range), GROUPED
  (multiple date groups). One EXPLICIT form is a dated line per show
  day, `Sat, 01 Aug 2026: 9.30AM, 11.30AM & 2.30PM`;
  `parseMultiSessionNotes` reads it before RECURRING, which would take
  the `Sat,` for "every Saturday" and drop the date (#133). It applies
  only when every line with a time is such a line, for a real date,
  with no second date and no ticketing words (`Ticket sales open`,
  `booking closes`); notes with any other line keep the RECURRING /
  GROUPED / EXPLICIT readings, unless all is schedule (§2.3). `<li>` and `<div>` break lines, and the
  end time is the last session's. RECURRING and
  GROUPED cut a line into days or dates and time at its first colon. When
  that colon is inside the time (`Saturdays, 4:15PM`, `3 Jan 7:00pm`) the
  time starts at its own first digit, so `4:15PM` is no longer read as
  `15PM`, 27:00 (#332). `Session 1:10am` stays a label and `10am`: before
  01 to 12 the number counts as an hour only after a day, a date, a
  sign or a word like `at`. A range whose start has no colon
  (`10am - 12:30pm`) is read from that start when its end has its own am
  or pm. `730pm` is 19:30 and `13.30PM` is 13:30; an hour past 23 or minutes past
  59 is no time. Order:
  1. `parseMultiSessionNotes` (shared parser)
  2. **`parseEventDateExplicit`** on `event_date` — covers preview-day
     vs first-show-day mismatches: SISTIC's listing API often sets
     `start_date` to the ticket-release / preview day, but `event_date`
     prose carries the canonical first show. Gated on
     `!isScheduleText(event_date_notes)` so wide multi-month ranges
     paired with complex matinee prose still defer to step 3.
     A day written without a year takes it from the next day that has
     one, else from the one before, and its own WEEKDAY chooses the year
     (`yearBesideDay`). SISTIC writes the year only at the end of a
     range: "Wed, 30 Dec - Sun, 14 Feb 2027" starts in 2026 and
     "Thu, 04 Dec - Sat, 30 Jan 2027" in 2025. The weekday was right for
     each of the 1,119 such starts stored on 2026-12-23. A range is
     followed up to six years back; the days of a list lie within a year
     of each other, in any order ("Sat, 20 Jun & Sat, 9 May 2026"). With
     no weekday, or none that fits, a range takes the nearest year that
     keeps it in order, and a list the written year unless the one next
     to it is nearer. A misspelled weekday leads to another year ("Thu,
     05 Jun - Sun, 14 Jun 2026" to 2025), so the listing's `start_date`
     counts as well: the nearest year that either of them names is taken.
     Taking the last year in the string for every day
     put the start after the end, which moved a running show's
     `start_time` to the last day of its run (#268) and, on
     `parseOccurrenceText`'s RECURRING bounds, left a weekly run with
     no session at all (#267). "16 May 2030hrs" names no year, "2026at
     8pm" does, and "01 Dec 2023 - 31 Dec 2026" is not a run from 23 to
     31 Dec (#270).
  3. DeepSeek inline (when `isScheduleText` heuristic matches)
  4. Time-only fallback from `event_date` field
- **`is_recurring` is conservative** — only set when
  `parseOccurrenceText` succeeds, to avoid orphan
  `is_recurring=true` events with no occurrences.
- **The shows can stand in `event_date` (#531).** `parseDatedSchedule` reads the field when the
  notes name no day, and together with the notes: "Sat, 23 Jan 2027" and "3pm & 8pm" are two shows
  (#849). It reads only dated shows and nothing else. The field also holds runs ("Wed, 8 Apr 2026,
  7.30pm - Tue, 28 Apr 2026, 7.30pm"), which `parseOccurrenceText` takes for two shows.
  A concert on two nights has them on two lines of the page, and `event_date` loses the break:
  "Fri, 8 January 2027, 7.30pmSat, 9 January 2027, 7.30pm" is a show on each (#862). Only a date
  right behind a clock is taken for a new line.
- **Two shows on one day are two sessions (#849).** SISTIC lists such an event on one day, and the
  row was that of the first show, so the page said at noon that the evening show had begun.
- **Which run an event has, from its listing and its page (#826, #844, #849, #863).** The listing writes
  one day in the same way for a one-night show and for a musical of six weeks, so only the page
  tells the two apart. `pageRun` decides by this table, and nothing else does:

  | Listing | Page | Run | Digest |
  | --- | --- | --- | --- |
  | one day | `Daily`, and its sale began more than two years before that day (`asmfw2021`, listed on 31 Dec 2030) | since the sale began | |
  | one day | `Daily`, up for more than two years after that day, and its newest picture is more than two years older (`digitallightc`) | from today on | named while the notes say "closed" or "opens" |
  | one day | any other `Daily` whose ticket buttons have months, "Jan 2027" and "Feb 2027" (`asmmth2026`, `asmed2027`) | from the first to the last of these months, while the page is up, but not in the month after the sale began | named after that, while its opening day is not known, when the listed day is after them, and while the notes say "closed" or "opens" |
  | one day | any other `Daily` without a month | the listing's: that day alone | named |
  | one day | one run with that day in it, or at most 7 days from it (`moulin0427`, `kidsfest0227`) | that of the page | named when the day is outside |
  | several days | one run that has a day of it and ends later (`khufu2027`) | until the end of the page | |
  | several days | months alone, "Jan - Dec 2027" (`cespw1116`) | the days of the listing in these months | named when there are none |
  | any | a list of dates, and the notes have the shows until the last one | as one run, by its shows | |
  | any | other days with a doubt | the listing's | named |
  | over | `Daily` or `Ongoing` | the listing's | named |

  - A doubt is: more than 7 days apart, or no day in common with a run of the listing; the same end
    in another year; longer than a year beside one listed day; a weekday that the date does not
    have; not one run ("21 Nov & 10 Jul 2027"); a page that is taken down before
    (`publish_end_date_time`), which is a year late for `wizard1226` and so proves nothing alone.
  - No field says when an exhibition opens or closes. The listed day can be weeks before the
    opening (`asmmth2026`) or the last one with a ticket (`asmed2027`, listed on 28 Feb 2027). So
    the months of its ticket buttons are its run (#863). It can open in the middle of the first one:
    `asmed2027` went on sale on 23 Dec with buttons for January, and opens on 23 Jan. So the site
    has it from the second month after the sale began (`on_sale_date`), here 1 Feb, and the digest
    says so. With no such month on a button, the listed day stands. **Known limits:** the first days
    of an exhibition are missing, and one whose sale begins months ahead is on from the 1st of its
    first month.
  - A button that begins with a month and has more text, "January 2027 - Special Shows", is not read.
    The digest names it.
  - It is on until the end of the last month, and goes on when SISTIC adds the next one. The pages
    of three that are very likely over still said `Daily` on 25 Dec 2026, with April and May 2026 as
    their last months.
  - An attraction that has been open for years has buttons for the next weeks alone, and they do not
    end it.
  - Both have sessions for 32 days at most (`OPEN_RUN_DAYS`), from today or from the first day on,
    like the places of gbtb, and no `end_time`.
  - `kidsfest0227` has the weekdays of its shows and not their weekends. The shows have a row each
    (`kidsfest0227a` to `e`), so the festival takes their sessions (`showsOfFestival`). When the
    page of one of them was not read, the festival counts as not read either.
  - This costs no request, because the listing has no clock time and every page is read already.
- **An event whose page was not read keeps its stored row (#844, #849).** The listing alone has no
  time and no shows, and for some events another day. So it writes a new row, and changes none that
  is stored; one line under Watch names them. A page that is gone (404, or `{"data":[]}`)
  counts as not read too while the listing still has the event. When the listing has it over, that
  is an answer, and the stored row ends (#127). The page of a run of several days is asked for a
  second time in the same scrape.
- **A run starts with its next show (#849).** The time was that of the next weekday with a show, so
  a musical that opens on a Thursday at 8pm started at 2pm in the run of a Saturday.
  - The listing of `intan2026` begins on the day of its sale, a month before the show. A page that has
    its shows as its date ("Mon, 28 Dec 2026, 9am to 11am & 3pm to 5pm") starts with the next of them
    (#868, `isDatedByShows`).
  - The run of `lite_batiktotebag03` began on a Thursday, and it is on "Every Friday 8PM - 9.30PM". A
    start that is over and has an hour, but no show on that day, moves to the next show (#903).
- **A row ends with its last show (#868, `endByShows`).** The end had the hours of the next show:
  "11AM - 12.30PM, 2PM - 3.30PM & 5PM - 6.30PM" was over at 12.30pm on its last day.
  - When the last show has no end, the row has the day only.
  - A run whose last show is before the last day of the listing keeps the listing's day. A page that has
    its shows as its date ends with them: `marklee0127` is on on 8 and 9 January, and listed until
    the 10th.
- **A schedule in a form that one page has is rewritten before it is read (#868).** `spellSchedule`
  (`src/lib/handlers/sistic-spelling.ts`) does it for SISTIC alone, so the shared parsers stay as they
  are. A page that has none of these forms is not changed:

  | On the page | Read as | Seen on |
  | --- | --- | --- |
  | "10.am - 2pm" | 10am - 2pm | `letsgoeast`, `letsgosentosa`, `letsgowest` |
  | "1PM - 3PM & 4PM & 6PM" | 4PM - 6PM, when the page is taken down at 6pm (`publish_end_date_time`) | `lite_potterypainting1` |
  | "Sun, 28 Jan", a Thursday, in a run until Sun, 28 Feb | the last day of the run; the digest names it under Watch | `ans0227`, `sa0227`, `sd0227` |
  | A title right above each date, and no other line, such as "Postponed" | the dated lines | `1724160` |
  | "Door opens 1 hour before show start" | left out | `piece0127` |
  | The weekdays and their times in `event_date`, no notes | the notes | `nila0327` |
  | "Every Sat & Sun", "From Oct - Dec 2026: 2pm" in `event_date`, the days in the notes | each line of days with its year and 2pm | `cruise0227` |
  | "Every Wed & Thu, from Jan - Jun 2027" in `event_date`, the times and "Blocked out dates" in the notes | those weeks without the blocked days | `chinatown2027` |
- **A weekly show is on on the dates of its line-up (#899).** The description of a jazz night
  can have one: "8 & 9 Jan – Nesia Ardi", "• 05 December - Nesia". "Every Friday & Saturday" put
  four of them on the site for 1 January 2027, when none was on. The shows
  on other dates are left out, from today to the last date of the line-up (`byLineUp` in
  `src/lib/handlers/sistic-line-up.ts`).
  - A show is left out only when the line-up is sure to be the whole programme (#903). Else every week
    stays, as the notes say:

    | The page | Example |
    | --- | --- |
    | is open on more than three weekdays | an exhibition with "30 December – Artist Talk" |
    | has no month with two dated lines | "14 Feb – Valentine's Special" |
    | has a single one of the shows of a month, so that month stays | "31 Dec – Countdown" above the line-up of January |
    | has for a weekday less than three dates, or at most half of its shows from the first date to the last | "9 Jan – Album Launch", "16 Jan – Special Guest" |
    | has such dates for at most half of its weekdays | four Saturdays with a guest, and "Every Friday: resident trio" |
    | has a dated line that is not read, or a day of a missing show in another line | "15 & 16 Jan (TBC)", "James Flynn – 15 & 16 Jan" |
    | has a date that does not exist or is on another weekday | "30 Feb – Nesia", "Fri, 16 Jan" when the 16th is a Saturday |
    | names all other nights, or a house band for these weekdays | "All other nights: The House Band" |

  - A weekday that the line-up does not have keeps its shows: "Every Sunday – Open Jam". "2 Jan – Sold
    out" says that there is a show, and does not count as a date of the line-up.
  - All of this is read from the whole run, not from what is left of it today. Else 15 January was on
    the site until the 8th and gone from the 9th on.
  - The digest names the shows that are left out on one line under No action needed. It has a line under
    Watch for the line that keeps a line-up from being used, and for a date of the line-up without a
    weekly show, which gives none.
  - The booking calendar has the dates too, but it is behind a queue page, so no run reads it.
  - **Known limits:** three special nights of a show on Saturdays look like a line-up ("2 Jan – New Year
    Special", "16 Jan – Anniversary Night", "30 Jan – Closing Party"). A line-up without years that
    stays on the page for more than half a year is read as that of the next year.
- **A show in a mistyped year is left out (#834).** `lite_believermusicguitarcajon0605feb2026`
  ran until 31 Mar 2027 and had a show on "Wed, 09 Dec 2029", so the site kept it until then.
  A show more than half a year (183 days) after the run gives no session and no end. An event
  without any other show has no session then, and is on for its run. The digest names it under
  Watch. The run ends on the later of the listing's `end_date` and the end in `event_date`,
  because the listing can be the one that is wrong. A show less late than that is the
  page's word against the listing's, and the page is right (#426).
- **A day without a time gives a session no time (#438).** When the notes
  name no start or no end for a weekly session, the session takes the run's
  own. The listing often gives only the run's days, and `parseSisticDate`
  writes a day as UTC midnight, which is 08:00 SGT: each 1pm Esplanade tour
  was stored as ending at 8am. `clockTime` reads a day as no time. A time read
  from a text carries `+08:00`, so a real 8am is kept.
- **A detail page that names only a time does not date the row (#443).** A
  row whose listing has no readable date is held on a placeholder, the UTC
  day of the run, and goes on `needsAutoFix`. `enrichWithDetailTimes` records
  what each page gave, and the row leaves the list only when its page gave
  the date. Before, 7.30pm on the placeholder day looked like a real start:
  the row was stored on that day, and DeepSeek was not asked. The times
  survive the answer: when DeepSeek names only a day, `keepPageTimes` puts
  them on it. Until then the row has no `end_time`, because an end on the
  placeholder day reads as expired. A lone day on the page ("Sun, 10 Jan
  2027") does not count as its date: only a list or "From …" does. When
  DeepSeek reads no date either, a new row is written on the placeholder day,
  for review. A stored row the site still lists is left as it was, with a
  structure warning. A `confirmed` one is written: its time stays anyway
  (#401), and its price and tickets update.
- **Per-event `upsertOccurrences` is wrapped in try/catch** so one
  event's occurrence-write failure doesn't kill the batch. That failure,
  or a failed read of the event's row id, is a structure warning of
  `kind: "database"`, filed under "Database step failed" (#273).
- **Price floor skips wheelchair-only tiers.** The listing's
  `min_price` is the minimum over EVERY tier, including accessibility
  tiers sold only to wheelchair users — dino2026 listed 38 (the
  `Wheelchair : S$38` tier) over a public floor of S$52, and the site
  printed "from $38". `publicPriceFloor`
  (`src/lib/handlers/sistic-price.ts`) re-reads the floor from the
  detail `ticket_pricing` with those tiers left out. Raise-only: it
  replaces `price_min` only when the API floor IS a restricted tier's
  price, never lowers it, never exceeds `price_max`; anything else
  (or an event without a detail this run) keeps the listing figure.
- **The floor is a ticket that one adult can buy alone, today (#892).**
  `ordinaryFloor` looks at what the passes before it end with. When that
  is the price of a child, student, senior, member, bundle or dog, of an
  early bird that is over ("Early Bird until 20 Dec 2026", or the days on a
  line above the prices), or no number of the page at all, the floor is the
  cheapest other ticket of the page. Raise-only, never above `price_max`.
  - It stands when the page has no other ticket: a bundle of two
    (`cnyws0127a`), a member's price alone (`lite_travelsketchingworkshop01`).
  - Only the name of a ticket says who can buy it: "Child (Weekday)",
    "S$9 - Child / Student". A note behind the price does not, "Cat 2: S$28
    (children below 2 need no ticket)".
  - It stands when the cheapest other ticket may be for a few too (#903):
    "Standard: S$30 / Students: S$20" on one line, "Kids Trial Class", or
    "Adult & Child", which can be for both together. So it does when that
    ticket is for more than one or for more than the show: a family, a couple,
    a table, a package, a VIP. The digest names such an event under Watch.
  - A fee, a voucher or a deposit in a name says what the price includes, and
    not who can buy it: "General Admission (incl. booking fee): S$25" stays.
    A course is for one person, "Package of 4 sessions". Only a price that
    its page calls early bird, promotion, super saver or introductory ends with
    its days. After a presale, a priority sale or one for cardmembers the
    tickets are on sale to all.
  - A ticket for more than double has to be an adult's by its name. Beside
    "Child: S$12", "Family Room: S$45" is no ticket for one.
  - `nyecruise1226` is listed at S$295 to S$315, without the service charge
    of 10% and the GST of 9%, and its page has S$353.71 for a child and
    S$377.69 for an adult. When the cheapest ticket is the highest price of
    the listing with these two, to the cent, it is the price of the event.
    The highest price then has them too: 80 to 100 is S$95.92 to S$119.90.
  - A seat with a restricted view counts as an ordinary ticket. Whether it
    should is the owner's question (D35 in #69).
  - **Known limit:** an event has one price range, so the S$48 of two
    nights of `lite_coolcats12` is on all of its nights.
- **"Free Entry" on the page makes an event free (#892)** when the listing
  has no price: `lite_chinesechoralfestival9` had 0 as its highest price
  and none as its lowest. The page has to say nothing else about prices: with
  "Free entry for children" or "a complimentary drink" it is not free.
- **Caps:** `MAX_DETAIL_FETCHES=1250`, `MAX_PAGES=40`, batch=5
  parallel detail fetches. `PAGE_SIZE=30` is the API's own ceiling —
  `limit=50` and `limit=100` return an empty body. **Both caps
  announce themselves** via `recordStructureWarning` (selectors
  `listingPagination` / `detailFetchBudget`), because exiting a
  bounded loop is otherwise indistinguishable from a complete
  scrape: `MAX_PAGES` was 11 (= 330 events) while upstream reported
  `total_records: 346`, so 16 events were dropped every run for an
  unknown length of time, and `first=330&limit=30` proved they were
  reachable all along — led by "Moulin Rouge! The Musical" (measured
  2026-09-03, #60). Both are **budget** truncations: the digest says
  to raise the cap, not to fix the selectors (#340). The listing line
  appears only when the walk reached `MAX_PAGES`: a page that failed
  before it has a line of its own (#447). That line escalates the
  subject whatever the status. A 404 on a listing page is a structure
  warning (selector `events API page`, `kind: "listing-404"`) that says
  how much was read, filed under "Listing page missing", because the
  shared 404 rule reads as "a withdrawn event, no action needed"; on a
  detail page that rule still applies. The detail line
  counts only rows that wanted a detail fetch and got none; with no
  such row there is no warning (#341). The occurrence pass does not
  request those rows either, so an event past the cap is written with
  the listing's data and no session dates. One whose stored row is
  recurring and has a session from today (SGT) on stays recurring and
  keeps its stored sessions (`keepStoredRecurring`, #447); with none
  left it is written as a plain run, or the site would not show it. If
  that read fails, the events it asked about are not written this run,
  because a flag stored as false is lost for later runs too.
- **No usable `total_records`** (missing, not a number, or below the
  rows page 1 holds, such as 0 over 30 rows) does not end the walk: it
  reads on to the first page that is empty or brings no new event,
  within `MAX_PAGES`, and a structure warning (selector `events API
  total_records`) shows the value and the field names upstream sent
  (#446). A short page does not end it: more can follow. If
  `MAX_PAGES` ends that walk, the budget truncation is reported too.
  The abandoned-row check is skipped, because without a count nothing
  proves that the walk read the whole listing. A 0 with no rows is a
  real 0.
- **`on_sale_at` / `is_sold_out_known` (#60).** The detail payload
  carries `on_sale_date` (SGT wall-clock, **no offset**) and
  `soldout_status`, a real sold-out state rather than a hardcoded
  `false`. `parseOnSaleDate` validates
  the SHAPE before parsing, because Luxon's `{ zone }` is only a
  DEFAULT: an offset-bearing string stays `isValid` and lands 8
  hours off. A shape it does not recognise raises a structure
  warning; an absent field is the normal non-ticketed case and stays
  quiet. `mapDetailToTicketFields` always returns all three columns.
  While the batch was one upsert request, a partial object poisoned its
  `columns=` union and `is_sold_out not null` rejected the WHOLE
  batch; since #186 `upsertEvents` sends one request per key set, so a
  partial object would only split the batch.
- ⚠️ **The incremental gate (`loadKnownOnSaleIds`) saves zero
  requests on this source today.** The listing API returns date
  RANGES with no clock time (`"Mon, 01 Sep - Mon, 28 Sep 2026"`), so
  the in-memory `start_time` is always a placeholder and
  `sisticNeedsDetailTime` is true for essentially every event — time
  enrichment already selects the whole catalogue and the gate is a
  subset of it. Two consecutive runs both issued 330 detail requests
  with 319 release times already stored (2026-09-03). The gate is
  kept as the correct mechanism; making it bite requires narrowing
  `sisticNeedsDetailTime`, a MODIFY of a rule that has guarded two
  real date bugs — tracked as follow-up on #60. When its read of the
  stored release times fails, the run fetches every detail page and
  records a `kind: "database"` warning (#447).

#### onepa

- **One API, no detail pages.** An anonymous token, then the first
  `MAX_PAGES=20` pages of 48 from
  `/-api/carousels/recommendation-commerce-tile`, half a second apart. The
  listing had 39 on 2026-12-22. We chose that limit (`docs/data-pipeline.md`
  §2), so the digest gives it every run, with how far the run read, and
  the subject does not escalate (#733).
- **The order is that of `TicketEndDate`**, when registration closes, so what
  is on the later pages comes into reach by itself. The run checks that
  order: when an event breaks it, has no such date, or a page only repeats
  earlier ones, the limit is reported as a `budget` truncation and
  escalates (#805 review). 20 pages reach about
  two weeks ahead, and a course of several months comes to the site that
  long before its end. With the 6 pages read until 2026-12-24 it was its
  last week.
- **An event leaves the listing when its registration closes**, for some
  days before it happens, so rows the run did not see are not reported
  as abandoned.
- **Times are SGT wall clock with a `+00:00` offset.** `sgtFromUtcSlot`
  rewrites the offset to `+08:00` and keeps the hour.
- **The price is the API's `MinPrice` / `MaxPrice`.** Both 0 means free.
- **No DeepSeek call for dates.** `start_time` and `end_time` are the
  API's `StartDate` / `EndDate`. No row is marked recurring, so the
  occurrence backstop does not run either.
- **`xp.Cancelled` is the only sold-out signal (#404).** A cancelled
  event is written `is_sold_out: true, is_sold_out_known: true`, so
  JSON-LD, the static list and the markdown say "Sold out" like the
  card. Not cancelled stays unknown (no InStock claim: the listing
  says nothing about places left), but the row carries
  `_soldOutObserved`, so `upsertEvents` clears a stored cancellation
  instead of keeping it.
- **The description opens with the place (#853)**, `Venue`, and ends with
  the community that runs the event, `Outlet`: "📍 Westwood Bowl (The
  Frontier CC) — … (The Frontier CC)". A club holds events elsewhere, and
  for an event with a text the site named only the club. The place is for
  the reader: categories, the category prompt and the duplicate check take
  it off first (`withoutPlace` in `handlers/onepa-description.ts`).
  "Function Hall" and "Food Centre" say nothing about what an event is.

#### visitsg (STB)

- **Body-text dates are unreliable.** STB articles cite the
  *announcement* date (e.g. "released 14 January 2026") which is NOT
  the event date. Trust order:
  1. STB API `eventStartDate`
  2. Venue JSON-LD via `ctaUrl` allow-list (Esplanade, GBTB,
     NatGallery, Sentosa, Kempinski, Mandai, MalayHeritage,
     NHB — Asian Civilisations Museum / Peranakan Museum,
     Eventbrite, SISTIC). Its one node of a schema.org subtype counts
     as the event too, such as Eventbrite's `SocialEvent` (#448).
     Several subtype nodes are a run or a tour, so none is read. An
     `EventSeries` gives its Singapore `subEvent`.
  3. Labelled "Date:" prose only as last resort
- **`ENRICH_FETCH_LIMIT = 50`** venue pages read per run, failed
  pages included, with 10s timeout; failures silently skipped. Pages
  past the cap reach the digest as a `budget` truncation (#96).
- **The description is HTML inside an attribute (#636).** The page's own
  entities are decoded to read the card JSON; `htmlToText` then drops the
  description's tags and decodes its entities, once.
- **A page with no readable card throws (#120).** The all-happenings
  page always lists events, so a 200 that yields no `"cardTitle_t":`
  card (a redesign, an empty shell, or every card unreadable) fails
  the run with `0 of N cards read from a B-byte listing` instead of
  returning a quiet `found: 0`. The abandoned-row check does not run.
- **A card with no readable start date is not written (#264).** A
  missing `eventStartDate`, or one that is not `MM-DD-YYYY`, used to
  be stored as the scrape time, so the card showed as starting today
  on every run. One that names a day the calendar does not have counts
  as unreadable too; it used to move to the next month (#269). A card whose `ctaUrl` is an allow-listed venue
  (`VENUE_PATTERNS`) is read from that page first and written if its
  JSON-LD gives a start. Any other is left out and named under Watch
  (`N of M cards have no readable eventStartDate`, with title and raw
  value; it does not escalate). More than half the cards left out is
  a date format change at STB that left a few cards readable, so the
  same line escalates instead. Its id still counts as seen and is
  passed as `unwritten`, so a stored active row for it gets its own
  Watch line with its stored start, past or future, until its event is
  over: a row the old code stored at scrape time starts in the past
  and, with a future `eventEndDate`, shows as ongoing. If no card on the page has a
  readable start (a date format change at STB), the run fails with
  `0 of M cards have a readable eventStartDate`. The live page served
  `MM-DD-YYYY` on 2026-12-22 (recorded pages); the ISO dates in the
  hand-written `listing-embedded-cards-2026-06-21.html` fixture were
  never seen on it.
- **A card with an unreadable end date is written (#269).** An
  `eventEndDate` past the end of its month (`04-31-2027`) is that
  month's last day: with no end, a show that runs for months is listed
  on its first day only. One that names no month (`15-04-2026`) gives no
  end. Both are named under Watch (`N of M cards have no readable
  eventEndDate`), unless the venue page gave the end; more than half the
  cards escalates.
- **`source_id` is the slug of the `ctaUrl` path, without the site.**
  Stored rows depend on it, so it stays. Two shapes gave cards of
  different sites one id, and upsert's batch dedupe then dropped the
  second card (#263; D23 Asia on 2026-12-22): a link whose path has no
  ASCII letter or digit, such as a home page (id `""`), now gets the
  site as its id (`d23asia-com`), and when two sites' cards have the
  same path, one keeps the bare slug and the other gets its site in
  front. The bare slug stays with the event whose row is stored under
  it, whatever the order of the day's listing (#453): the run reads the
  stored `source_url` and `title` of its ids first, and fails when it
  cannot. A card of the site the row links to comes first. When no such
  card is listed, one with the row's title is the same event at a new
  address and keeps the row. With no row yet, the first card takes the
  bare slug. An event stored under its site's name (`b-com-events`)
  keeps that id while its site stays the same. On a new site it gets a
  new row, and the old one is reported as abandoned. A card with no
  `ctaUrl` uses its title.
- **Body-text price fallback** — when the venue page's JSON-LD has
  no `offers`, `extractBodyPrice()` follows the patterns of the audit's
  `observeGenericHtml()` (`lib/audit/price-verify.ts`): og:price meta
  tag → tier-anchored ("$12 for Singaporeans / $25 for Foreign
  Residents") → "Tickets from $48" → free-admission marker →
  solo `$X` (with a noise-phrase guard for "minimum spending of $50").
  Never overrides JSON-LD-supplied price. "$5 off" and
  "$5 off your ticket" are discounts, not prices, but "$20 off peak" and
  "$15 off Broadway" are prices. That reading is the scraper's own, so the
  audit can differ on a page (#449). "Free admission" anywhere on the page is
  0, also when only children or members enter free or only the parking is
  free (#449, open). Do not add a rule that reads who a free sentence is
  about: each one tried turned free events into paid ones on the next
  wording. Code `<script>` blocks are dropped first: a SISTIC event page shows no
  price, and the RSC references `"$1"` and `"$17"` in its inline
  scripts were stored as SGD 1-17 (#345). JSON data scripts are still
  read: Sentosa's recorded page has no text outside `__JSS_STATE__`.
- **`isVisitSgFree()`** uses 3 signals in priority order:
  1. `cardPillCategory` containing `Free Programmes` / `Free Events`
  2. Keyword regex (`free`, `complimentary`, `no charge`, `foc`). Not
     `free-roaming` or `free-flow`, and not "free and ticketed
     programmes", where only some are free (#478)
  3. **Negative short-circuit** when title or description has
     explicit `S$X` / `SGD X` / `$X` → return `false`. Until #511 a `$`
     behind a space was not read ("Free gift with every $50 ticket").
     "$2 off drinks" and "Win $1,000 in prizes" are no price
- **Upsert price-priority correction.** A non-zero price in DB
  always wins over an optimistic free flag.

#### gbtb

- **Single-edge "Until X" detection.** `parseDateRangeDetailed.kind
  === "until"` preserves any historical `start_time` from DB; if no
  DB row exists, collapses to the end date so re-scrapes are
  idempotent. If that read fails, the run fails before anything is
  written (#95): read as "no row", a timeout wrote the end date over
  the real start, and later runs kept it.
- **Spelled-out months.** Every grammar (range, until, from, single)
  reads "31 March 2026" as well as "31 Mar 2026". Left unread, the
  text fell to the shared parser, which takes a range's or an
  "Until" date's end as the start.
- **A day the calendar does not have (#598)** is taken out of the text and
  named under Watch, and the next date in it is read. With no other date
  the row waits on today for `applyDateAutoFix`, without sessions: they
  would run from today. For such a text, and for a range that begins in
  the year before the one it writes (#599), the scraper asks `handle()`
  itself and not the pipeline (`GbtbDateResult.settled`): the rules learned
  for gbtb come first there, and one of them gives the first day the last
  one's year.
- **A year that is a slip (#868).** "Sat, 26 Dec - Sun, 27 Dec 2027" has both
  weekdays of 2026, so `inYearOfWeekdays` puts 2026 in the text before anything
  reads it, and the stored `raw_date_text` says 2026 too. Each such event is
  named under Watch. The weekdays may also be left from last year's page, and
  then the year before would take the event off the site. So the year that is
  written stays when the run was over for more than 30 days in the year before,
  or is nearer to today as written.
- **`info` without any text (#710)**: the event is not written, and its
  stored row is `unwritten`, not abandoned. It used to move to the day of
  each run.
- **`info` that names no day and has none of the forms below**
  ("Ongoing 9.00am - 9.00pm 18 Marina Gardens Drive", kind
  `"fallback"`): `handle()` puts it on the scrape's SGT
  date with its hours, worked out again on every run. It never goes
  to `applyDateAutoFix`: DeepSeek could only answer from the clock,
  and the 60-day answer cache would replay that day, so the row would
  end again on day 2 (sistic's `hasCalendarDate` gate is the same
  lesson). Before #88 it got the UTC date, already ended at the 03:00
  SGT scrape.
- **`info` with a day the parser can't read** ("Sat, 13 Mar", no
  year; kind `"fallback"`): `handle()` returns null, so the row goes
  on to the shared parsers and then `applyDateAutoFix`. Until that
  answers, it sits on today's SGT date at SGT midnight with no end.
- **`is_recurring` for a run whose text says so**
  generates occurrences via `shouldGenerateOccurrences` →
  `parseOccurrenceText` → `generateOccurrences`.
- **A week without an end** ("Every Thurs 7.30pm", "Ongoing Wed - Fri: 4.00pm
  …"): `parseDateRangeDetailed` gives its `weekdays`, and `showsAhead()` its shows
  in the next 32 days, written again on every run. It had the next show only, so
  the site had it on no later week (#689). Only a text made of `WEEK_WORDS` gets
  them: weekdays, hours and the words of the gardens' places. A date,
  "fortnightly", "No shows on Mondays" or a new place leaves it at its next show,
  and a Watch line of the digest quotes it: add the word if it limits nothing.
  "Daily" below follows the same rule.
- **Weekly shows with other hours for a period** (Borealis: "Every Sat,
  Sun & Mon 8.00pm - 8.30pm From 27 Nov 2026 - 3 Jan 2027: 9.05pm -
  9.20pm"): the parser gives the period as the bounds, for every source,
  and its shows have the period's hours. The period's last day was read as
  the only show (#662). With another date behind it the text is not this form.
- **"Daily" or "Ongoing" and its hours, without a day** (Garden Rhapsody, and Cloud
  Forest: "Ongoing 9.00am - 9.00pm", kind `"daily"`): the site lists it on every day.
  The owner decided that for "Ongoing" on 2026-12-24. The row starts today, its run has
  no end, and `showsAhead()` gives it every show of the next
  32 days, today included, as mandai does (`OPEN_RUN_DAYS`: as far as the date
  picker of the home page goes, #709). Every run writes them again. "Ongoing" does
  not say "daily" where the text names weekdays: "Ongoing 10.00am - 5.00pm Tue - Sun
  Flower Dome" is on six days a week, like "Ongoing Wed - Fri: 4.00pm". Dates in
  front of "Additional show(s) at …" are the days with more shows: `ADDITIONAL_SHOWS`
  takes them out of the text before any date is read. The first of them was read as
  the run, and the show was off the site when it ended (#681). `showsAhead()` adds
  the additional shows on their days (#868); one whose days do not read is under Watch.
  Weekday names are left out, and days without a year are of the last year in front of them.
- **Detail-page price enrichment** for non-free events (cap
  100/run). Skipped for free events (saves bandwidth).

#### natgallery

- **Sitemap + JSON-LD pipeline** (no listing API). Filter
  sitemap.xml to `/sg/en/(exhibitions|talks|workshops|festivals|guided-tours)/[slug].html`,
  then per-detail-page Event JSON-LD via `lib/jsonld/jsonld-extractor.ts`.
  A festival's `/festivals/[slug]/programmes/*.html` pages are read too:
  Light to Night 2027's own page has no Event JSON-LD, its programmes do.
- **Only Singapore (#895).** The gallery also lists its exhibitions
  abroad. Such a page has the hall in `location.name` ("Shanghai Art
  Museum, …, Shanghai, P. R. China") and the gallery's own address below
  it, so `placeAbroad` reads the name, with the cities of
  `lib/handlers/foreign-places.ts`. A name with the gallery, one of its
  two wings (City Hall, Supreme Court) or the Padang is at home, also when
  the room is called after a city. The event is left out (`leftOut`) and
  the digest names it.
- **A programme with a page of its own is written once**, from that page:
  same title and start day, or the same slug once that page is skipped as
  ended. The page of its own takes over the sessions that the festival page
  names (#864). A row stored for the programme before is no longer updated, so
  the digest watches it ("repeat an event that this run wrote under
  another id") until it is over or hidden.
- **Ended events are not re-read.** The sitemap keeps every past event
  (223 of 262 pages on 2026-12-23), so pages whose stored row ended are
  skipped (`loadEndedRowIds`, re-read once per 30 days). A row with no
  `end_time` is an exhibition still on, and a recurring row's is only its
  first session's: both are always read.
- **A refusal stops the crawl.** On 2026-12-24 all 262 pages failed
  (253 × HTTP 429) and the run kept asking. Now the first 429, or a
  batch in which nothing loads, pauses it for 60 s, then 120 s (or the
  site's `Retry-After`, up to 180 s), and the unread pages are asked for
  again. Zero events is a failed source, never a quiet day, and so is a
  sitemap that answers 200 and names no event page (a challenge page, a
  new URL shape). The CI log line has the refusal's headers, which tell a
  Cloudflare limit from an Adobe CDN one.
- **JSON-LD has no `offers`/price.**
  `lib/handlers/natgallery-ticket.ts` lifts prices from the
  "Ticket Information:" block (single amount or range, single OR
  free admission/foc/no fee). When that block is absent, a
  **tier-anchored fallback** scans the rendered body for patterns
  like "$28 Group Discount" / "$30 Concession" / "$35 Standard" /
  "$100 per participant" — anchored on a tier vocabulary so
  unrelated `$5 off` coupons don't poison the price.
- **Placeholder ranges.** Many events have JSON-LD with year-long
  ranges ("ongoing"). Audit detects `endDate − startDate ≥ 365d`
  and marks `unverifiable` rather than `wrong_date`. The scraper
  clears such an `end_time` (`looksLikePlaceholderEnd`), unless the
  page's own "When:" line closes its range on the same SGT day
  ("9 Jan – 14 Mar 2027"): then the run is real and the end is
  kept (#429). A cleared end takes the row off the site from its
  second day. A year ≥ 2099 is cleared even when stated.
- **Weekly tours.** When the start is a stamp (SGT midnight, or 08:00
  or 23:59 on both ends of a run) and "When:" names weekdays and an hour, the row
  becomes a series. Its sessions run from today, or from the opening
  day while that is ahead (#508), to the end of the run. When none is
  left before the run ends, the series keeps its last, past session,
  so the tour does not read as on until then (#435). An 08:00 or 23:59
  start with sessions over four hours is an exhibition with its opening
  hours, and stays one row. A 23:59 run that stays one row is stored from
  midnight of its first day, which means that no hour is known, and
  keeps its end, except a year ≥ 2099, which is cleared as above (#774).
- **Hours under a label of their own (#864).** The festival pages have
  "When:" ("16, 23, 30 Jan 2027") and "Time:" ("8–9pm") in two blocks, and
  their JSON-LD has only the first and the last day. `readProgrammeSessions`
  makes one session for each day and hour, and the row goes from the first
  session to the end of the last one. An installation that is open every day
  ("Mon–Thu, 10am – 7pm | Fri–Sun, 10am – 11pm") is an exhibition with its
  opening hours, and stays one row, as above. One that is closed on some days
  keeps its sessions.
  Both texts must read to the end and agree. If they do not, the row stays a
  run of days without an hour, and the digest names it under Watch. "All day"
  is no hour, and is not named. A programme page without the two blocks is a
  structure warning (`programme hours`): the markup has changed.

#### sentosa / esplanade / nlb / activesg

- Standard JSON-LD or API-driven sources. Rarely problematic.
- nlb: form-encoded POST API; gives canonical `eventStartDate` +
  `eventCharges`. Its descriptions are HTML: `htmlToText` drops the tags
  and decodes the entities before the cut at 500 characters (#636).
- esplanade: `__NEXT_DATA__` event node on each detail page (JSON-LD
  Event as fallback), enriched on demand from STB's `ctaUrl` allow-list
  when STB cards point here. The run skips pages whose row ended and
  reads later years first; see `docs/data-pipeline.md` ("Esplanade's
  detail budget") for why the old 200-page cap hid 2027 and festivals.
  Each show a page lists is stored as a session, times included, and
  shows on two days or more make the row a series (`showsOf`, #503).
  One day is written as well, so a cancelled night leaves the site. An
  exhibition lists its days in the same shape, all day or for more than
  six hours, and stays one row without sessions. A session on a day the
  calendar does not have costs only itself; a page with no other start is
  left out and named under Watch (#598). A sitemap without any
  `/whats-on/<year>/` address fails the run (#734): it was a maintenance page
  or a site that moved, and read as a day with 0 events.
- sentosa: reads the sitemap's event pages since 2026-12-25. Before that
  a run saw 9 of 51 events for about three months, because the API had
  started to refuse unsigned requests. Never take a date from a page's
  `associatedEvents`: those are other events.
- sentosa: an event whose page moved keeps its row (#858). The sitemap may
  still have the old address, which redirects. Otherwise the page takes the
  row with its title and start day, but only when exactly one page without a
  row and one row without a page have them, and the site shows that row. In
  doubt the event gets a new row, and the old one is reported as abandoned.
  A new event on an address that another row has left can find its slug
  taken as an id. It is stored under the slug and a number, `zumba-2`.
- sentosa: no backstop reads its dates, so an event whose `startDate` is not
  on the calendar is not written, and is named under Watch with its title
  (#598). Nor is one whose `startDate` names no day, `TBC` or the
  `0001-01-01` of an unset date: `reportMissingFields` names it with the text
  (#736). It used to start on the day of the run, and moved on every day. Its
  id counts as seen, so the sweep leaves a stored row alone. An `endDate`
  that is missing or names no day costs only the end: the event is written
  without it and named in the same way. Once it has begun it is off the site,
  which shows an event without an end on its first day only, and that was
  silent before: 29 of the 31 rows not over on 2026-12-24 had begun. So an
  event without an end keeps the end of its stored row, on the fallback too
  (`onStoredRows`, #858).

#### nparks

- **Form-encoded paginated POST.** `X-SF-ANTIFORGERY-REQUEST: 1`
  header required. The run reads up to the last page that the pager
  names (17 on 2026-12-22), half a second apart.
- **Date + time are card-level only**: both come from the
  `event-card-particular` block. A card whose day is not on the calendar
  is held on today for `applyDateAutoFix`, as one that can't be read (#598).
- **A card's attributes are HTML (#636).** The title and the image address
  are read from attributes, so their entities are decoded, once
  (`decodeEntities`). Before, the site showed "Coco &amp; Friends
  Programme", and the `#` of a `&#39;` in an image address cut the url. The
  `source_id` of a card without a path is made from the title as the page
  writes it, so no stored id changes.
- **The detail page corrects the price.** A card's "Free" is sometimes
  wrong ("June School Holiday Programmes", $60-$72), so the scraper
  reads the detail page of every card that says "Free" or shows no
  amount, and `extractNparksDetailPrice` takes the fee from the ticket
  panel.
- **A detail page that fails to load is recorded (#346)**, as an
  `nparks` fetch failure via `recordSweepFailures`: `scattered` unless
  it is a block (any 403, or more than 10% of the pages). Before, a run
  with every page refused read like a run where no page had a fee. The
  card's "Free" then does not clear a fee an earlier run stored: the
  row is marked `_feeUnread`, and `upsertEvents` keeps the stored
  price, currency and `is_free: false`. An event with no stored fee
  still gets the card's "Free" until its page loads. A 403 or a 429 ends
  the reading of detail pages for that run, and one on a listing page keeps
  it from starting; the events not asked for, and those past
  `MAX_DETAIL_FETCHES`, are marked the same way.
- **A page that answers without a price was not read either (#441).**
  Every event page has a ticket panel (49 of 49 on 2026-12-23); one
  without a fee or "Free" in it is a "Page not found" or a maintenance
  page served with a 200. The row is marked the same way, and a
  structure warning names the pages under Watch, or escalates when they
  are more than half: then the page has changed. A stored "free" also
  holds for a card that shows no price at all.
- **`parseTime` clamp.** NParks listings occasionally surface
  malformed times like `30:00PM` verbatim. Postgres rejects
  `T30:00:00`; the scraper clamps to `[0, 23]`.
- **`extractNparksCostPrice`** reads the first
  `event-card-type-cost` pill — preserves `$55.05` style amounts
  before `normalizeEventType` strips them.
- **A card with no date `parseDateRange` reads** ("Ongoing 09:00AM -
  05:00PM"): `parseDateRange` returns null, `handle()` returns null,
  and the row goes to `applyDateAutoFix`. Until that answers, it sits
  on today's SGT date with the card's hours. Before #271 the parser
  returned today's UTC date and `handle()` took a start equal to it
  for "no date". At the 03:00 SGT scrape the UTC date is yesterday,
  so a run that began the day before went to the shared parser and was
  written as a weekly reading, and a dateless card sat on yesterday,
  already over.

#### sportshub

- **Card text + JSON-LD detail.** Card gives date + venue;
  `parseDateString` handles "31 Jan 2026 - 2 Feb 2026" / "4 Apr
  2026" formats.
- **Detail-page enrichment for both price AND time.** A day of the
  card's `dates[]` has no clock and is stored as SGT midnight (#183;
  until then UTC midnight, which the site showed as 8:00 am). When
  the start is still a midnight after the Dates panel, the rest of the
  page is asked in this order and the first hour counts
  (`STRATEGIES` in `lib/handlers/sportshub-time.ts`): JSON-LD → the
  first night on an "Event Time" card that names the nights of a run →
  the "Event Time" card → **stop here if the page has `tkg-text-card`
  cards** → "Show Time: 7.30PM" in the text → the second hour after
  "Doors open time" (an hour that no clock has ends the search) → daily
  opening hours → "held/scheduled/happening at … at 8pm". The top of
  that file lists every step that writes `start_time`.
- **`extractKallangPrice`** anchored on the literal "Price" label —
  ignores body $10 amounts (Stadium's standard non-refundable fee,
  not ticket prices). It comes before the table of seat categories.
  "Ticket prices starting from $148" names no highest price, so it is
  asked last, after the table, and counts as 148 to 148.
- 🚨 **No reader sees the cards of other events that end the page
  (#836).** Every event page ends with one `div.cardcarousel` ("You May
  Also Like") with three other shows, their prices and their hours.
  `kallangOwnPart` cuts it off before anything is read. In December
  2026 one card was ENHYPEN's "priced from $168 to $388", and all 23
  listed shows were stored at that price.
- **On a page without that block no sentence is read (#836).** The
  markup has changed, or the page is a shell, and the cards can stand
  anywhere. Only what a card never has is read: a price table, the
  Dates panel, an "Event Time" card. The stored price and ticket
  release stay, and the digest asks for action (a `div.cardcarousel`
  structure warning). With the block renamed on 32 recorded pages, no
  day, hour or price came from a card, and no hour was lost.
- **A page that names no price clears the stored one (#836).** Without
  the price keys the upsert keeps the old value for good, so
  `applyPrice` writes `null`: the price is not known, which is not
  free (`is_free` comes from the card's `priceType`). The stored price
  stays when the page could not be fetched, when it has no
  `div.cardcarousel` and no price table, or when amounts stand under
  "Ticket Prices" that no reader takes, which is a `Ticket Prices`
  structure warning.
- 🚨 **Upstream changed its slug pipeline on 2026-08-24, orphaning
  rows.** It now replaces each punctuation character individually
  instead of collapsing runs, so `'Arirang'` yields two hyphens:
  `bts-world-tour-arirang-singapore` became
  `bts-world-tour--arirang--in-singapore`. Because
  `UNIQUE(source, source_id)` treats a slug as a permanent identity,
  the upsert created NEW rows and never touched the old ones — which
  kept `status: "active"` and a future `start_time`, so they stayed
  on the site, never updated. Nine were live on 2026-09-03 (BTS 71
  days untouched, start date a day off the live listing) and were
  found by accident, not by an alert. `reportAbandonedRows` now
  reports these into the digest at the end of every sportshub scrape
  that read the AEM blob. A run without it skips the check with a
  Watch line (#242);
  `pnpm --filter @sg-today/scraper retire:abandoned -- --source
  sportshub` repairs them. Full mechanism, safety properties and why
  the repair cannot be maintenance SQL: `docs/data-pipeline.md` §5.
- **A card with no dates yet is listed, not abandoned (#294).** A
  card whose `dates` is empty ("To be announced") yields no row, but
  its id still counts as seen, so its stored row is not reported as a
  slug change. Nothing updates that row either, so the site keeps its
  old date: an active one whose event is not over is named under
  Watch with its stored start (`N active rows are still listed, but
  this run read no start date for them…`), and the subject does not
  escalate.
  `readSportsHubLiveListing` counts the card as seen but never offers
  it to `pairAbandonedRows`, so `retire:abandoned` cannot cancel a
  stale row in favour of a card that was never written.
- **A day or an hour that does not exist is not stored (#777).** A day
  of the card's `dates[]` that the calendar does not have is left out
  and named under Watch. A card with no real day left gives no row, like
  one with no dates yet, and its page is not opened. An hour that no
  clock has (`45PM`, `11.75AM`) is not taken. The Dates panel then has a
  day and no hour. In the text of the page, the search ends after "Doors
  open time", and elsewhere the next place is asked.
  Such a start ended the run, or the database refused every row in its
  request.
- **A run without the AEM blob writes nothing (#293).** Cards on the
  page, or else on the old `/events` pages, can still name the shows
  (`showsOnCards()`), but the old listing spells a slug the old way
  and a card says less than the stored row. Written, it was a second
  row of the show, or it took the hours and the price from the stored
  one. So no event page is opened, the run reports 0 found and counts
  as a dry day, and one Watch line says how many shows the cards name
  and which have no stored row (matched by id, then by title). Those
  are written when the blob can be read again. Never write from both
  listings: every show would be stored under two slugs.
- **A multi-match series is one row PER MATCH (2026-11-06).** When a
  detail page's price table has one column per dated match (Mizuho
  Blue Challenge: `Singapore VS Paraguay | Japan VS Brazil | …`),
  `splitKallangSeries` (`lib/handlers/sportshub-match-split.ts`)
  replaces the series row with one row per column: `source_id` =
  `<series-slug>-<YYYY-MM-DD>`, title `<series title>: <matchup>`,
  start from that day's Event Time item, price from that column only.
  A column maps to a date only by evidence — a page line starting with
  the date and naming the matchup, or a date in the header — never by
  position; tier columns (`Early Bird | Regular`) and the normal
  two-column `Category | Ticket Prices` table are left alone. Mapped
  dates must equal the Event Information dates, else it keeps the
  series row and warns `matchSplit`. The old series row is then
  abandoned: `reportAbandonedRows` flags it and `retire:abandoned`
  pairs it to a match row (its live reader, `readSportsHubLiveListing`,
  fetches detail pages so it sees the split ids). Run the retire AFTER
  the first scrape that wrote the match rows.
- **Calendar-row line shapes** (`lib/handlers/sportshub-dates-panel.ts`).
  Covered: day lists (`28 & 29 Nov 2026`, `17, 19, 20 & 22 Dec 2026`),
  ranges, leading weekdays, a leading `Label:` (`NCT 127: 18 Oct …`),
  merged-`<p>` and `<br>`-separated lines, a trailing `, 12pm to 7pm`
  pair, since 2026-11-30 a start-only `, from 7pm` (end left null; The
  Kallang Waterfront NYE) and since 2026-12-15 a bare start-only
  `, 8pm` with no `from` (Legacy Bumantara); a pair beats `from`, which
  beats a bare time. An open window
  `Label: Now till|until <date>` is never expanded into days (that
  would invent them). Since 2026-12-01, one that closes BEFORE the
  panel's first event day is read as a pre-event ballot/registration
  window and skipped without a warning (Kallang Countdown Draws:
  `Fireworks Viewing Deck: Now till 15 Dec 2026` above
  `The Kallang Pass: 31 Dec 2026`); one that reaches an event day might
  be the run itself, so it stays `unrecognised`, and a window that is
  the panel's only line still reports "no date parsed".
- **A Dates panel with one day makes the show a single one (#779).** The
  card can still list days that are over or called off, and the site
  listed the show on those and not on its real day. The sessions of the
  card go, and `raw_date_text` becomes the day of the panel: a show without
  an hour is asked of DeepSeek, which read an old day from "6, 13 & 20 Mar
  2027" and from "6 - 8 Mar 2027". When the panel cannot be read, the days
  of the card stay.
- **A run of days without a clock ends on its last day (#499).** `8 - 10
  Jan 2027` with no clock row is stored from 8 Jan to 10 Jan, both at SGT
  midnight, how a bare date is stored. Until 2026-12-23 the last day came
  from DeepSeek alone, and without its answer the site listed the event on
  its first day only.
- **A run whose hour is not in the Dates panel is still one show per day
  (#516).** `29 & 30 Jan 2027` with `8PM` in the "Event Time" card, or with
  an hour DeepSeek read, gets one occurrence per listed day, as a run with
  a clock row in the panel does. A run whose end has an hour keeps it and
  stays one event: those are opening hours. A midnight end on the last day
  is a bare date, so it does not count as an end. A run whose first or last
  day DeepSeek read differently from the panel is left as DeepSeek dated it.
  Until 2026-12-23 such a concert was stored on night 1 only.
- **An "Event Time" card that dates its clocks gives each night of such a
  run its own.** Three live shapes are read (`kallangRunClocks`): the day
  above the clock (`14 November 2026` / `6:15PM`, Mizuho), the day before a
  colon (`9 & 10 Jan 2027 : 7:30PM`, Jay Chou), and the day at the bottom of
  the item before (Mizuho's "Doors Open Time" card). A night the card does
  not name is stored at `00:00`, a bare date. A card that is one clock and
  nothing else (`8PM`) holds for every night.
- **The card is read completely or not at all.** `13th and 14th Nov` is read,
  a missing year comes from the run, and `TBC` is a night without a clock yet.
  Any other text means the card is not read: `Day 1`, `Doors open`,
  `13 Nov & 14 Nov 2027`, `12 13 & 14 Nov` (a comma is missing), a day outside
  the run (often a typo in the year), a night under two labels, a clock that is
  not later than the one above it, a second time card. The first night of such
  a card keeps the clock it had before cards were read by night, which is the
  first clock of the card, and the other nights are bare dates. The same holds
  when the page's structured data or DeepSeek gives the first night another
  hour than a card with a clock per night. When the card has one clock for
  all nights, that other hour is stored for every night. Do not add a special case for one of these texts: each
  one that was read in part gave some night a wrong clock or took away a right
  one.
- **A card can list the shows of each day, a line for the days that have the
  same ones (#868).** `13, 14, 20 March 2027: 10:30AM, 2:30PM, 6:30PM` and
  `18, 19, 21 March 2027: 10:30AM, 2:30PM` (Disney On Ice, "13 - 21 Mar 2027")
  are 15 shows, and none on 15 to 17 March. `kallangShowsByDay` reads it only
  when `kallangRunClocks` reads nothing, and only to its end: the first and the
  last day of the run are named, and every other line is a length
  (`Act One: 55 Minutes`).
- **Days that close later (#868).** `11AM till 9PM. Extended to 12AM on 17, 19,
  20, 22, 31 Dec` in the clock row gives these days their own end
  (`KallangDatesPanel.laterEnds`). When the days do not read, they end as the
  others do, and the row is under Watch.

#### mandai

- **Three dedicated handlers in `lib/handlers/`**:
  - `mandai-filter.ts` — drops non-event cards (PDFs, venue
    rentals, external brand pages) before insert
  - `mandai.ts:parseMandaiDateLabels` — single date / range /
    discrete `&` / Daily forms in SGT, stores `raw_date_text` for
    re-processing. A day the calendar does not have is named under
    Watch and costs only itself (#594): `28, 29 & 30 Feb 2027` is one
    session on 28 Feb, and `1 Mar – 31 Apr 2027` ends on 30 Apr, as a
    visitsg card does. With no real day, no real first day of a range,
    or a last day that no month has (`32 Jun`, `0 Jun`), the label is
    unreadable. A card with an unreadable label is not written and is
    named under Watch with its title; more than half of the cards
    escalate the subject. An active row stored for it gets its own
    Watch line (#419). A day of a list takes the month and the year it
    does not write from the day after it, the year by `yearBesideDay` as
    in a sistic list (#732): `31 Dec & 1 Jan 2027` starts on 31 Dec
    2026, and `5 Dec 2026, 9 Jan & 13 Feb 2027` keeps its own 2026. Every
    day used to take the last year, so that 5 Dec was stored for 2027
  - `mandai-price.ts` — extracts $ amounts and free-admission
    keywords from descriptions while skipping fee-context phrases
- **`is_recurring`** for Mandai's daily/weekly attractions;
  occurrence generation produces forward windows of `OPEN_RUN_DAYS` (32) days.

#### meetup

- **gql-ext GraphQL endpoint, NOT HTML.** `recommendedEvents` query
  filtered by lat/lon/city/country to Singapore, POSTed to
  `api.meetup.com/gql-ext`. The old `www.meetup.com/gql2` began
  answering every anonymous POST with a Fastly 403 (empty body) on
  2026-11-28 — reproduced from a residential IP too, so not a CI egress
  block. Same query, same numeric event ids (`source_id` carries over);
  the one schema difference is `Event.going` → `rsvps`, and an unknown
  field fails validation for the WHOLE query, i.e. zero events.
- **5 pages, by choice (#807).** On 2026-12-24 the listing had about
  29 pages, 563 events. The first 5 hold 83 of the 386 events in
  Singapore and 15 of the 177 online ones, nearly all of which are held
  abroad. More pages would change what the home page shows first
  (`docs/data-pipeline.md` §2), and on 2026-12-25 the owner decided
  against that. The digest
  says how far the run read, every day, and does not escalate the
  subject. A page that fails after the first one ends the walk and
  escalates, and what was read is written; a 403 or 429 there also skips
  the event pages. A page that leads nowhere although the listing
  goes on (empty, only events seen before, no cursor) ends the walk and
  escalates too (`cursorCheck`). Half a second between two pages.
- **Online-event timezone detection.** gql2 stamped `+08:00`
  regardless of actual host timezone; gql-ext was measured carrying the
  host's real offset (9 of 97 events non-`+08:00` on 2026-11-30), so
  the re-fetch is now a backstop. `enrichOnlineEventTimezones`
  re-fetches the detail page for events with `eventType ∈ {ONLINE,
  VIRTUAL}`, parses schema.org Event JSON-LD, and overrides
  `start_time` / `end_time` when JSON-LD differs by > 30 min
  (DST-tolerant). Reads at most 50 detail pages per run
  (`DETAIL_FETCH_LIMIT`), failed pages included, 10s timeout; events
  past the cap reach the digest as a `budget` truncation (#236).
  A page that fails to load
  (non-2xx, network error, body timeout) is skipped and recorded as a
  `meetup` fetch failure via `recordSweepFailures`: `scattered` unless
  it is a block (any 403, or more than 10% of the pages) (#126). A 403
  or 429 ends the reading, and the digest says how far it got (#807).
- **Another timezone is not another country (#893).** A host in Singapore
  whose group was set up in Brisbane types 7 PM, and the API says
  `19:00+10:00`. So for a meetup that is not online and is in Singapore,
  `keepWallClock` reads the clock and drops the offset. An online event
  from Vietnam keeps its instant.
- **Only Singapore (#893).** The country comes from `venue.country`. A
  listed event at a place without a venue (10 of 88 on 2026-12-25) has its
  own page read for it, in the same sweep and after the online ones. A
  meetup in another country is left out by `dropAbroad`, and the digest
  names it on the line of the shows outside Singapore. When the page fails
  or names no country, the meetup stays, and the digest reports the page.
- **In doubt it stays (#893).** A trip to Johor that starts at Woodlands
  MRT is an event in Singapore, so a text that gives a place to meet here
  keeps the meetup (`MEETS_HERE`, with the names of
  `lib/handlers/singapore-towns.ts`). So does a country that is not two
  letters, and a place that names Singapore. Each has a line under Watch.
  With more than `MOST_ABROAD` (5) meetups abroad in one run, Meetup has
  probably changed how it writes the country: all stay, and the digest
  escalates. The listing had none with a venue abroad on 2026-12-25.
- **Cloudflare 403/503 is permanent.** Same machine retrying always
  fails. Audit marks these `permanently_unverifiable`.
- **Adults only (#895).** When the title says "adults only", or the full
  text says that all participants must be 18 or older, the event gets the
  label "Adults only", which `categorizeEvent` reads: it is never
  `family`, whatever the text says of "your friends and family". A bar
  that is for adults only, or an age for buying a drink, says nothing of
  the event. The text that is stored ends after 500 characters, often
  before the age.
- **Per-event description price extraction.**
  `feeSettings`, and without it the description
  (`lib/handlers/meetup-price.ts`): a labelled amount, else any `$` amount
  that is no prize or voucher, else what one group of visitors pays, as a
  party that is free for the ladies is not free ("Gents — SGD 20", #893;
  the amount must follow the colon or the dash, and be no money that they
  raised), else the words for free. The currency is the group's, except
  for a fee by PayNow, which is in Singapore dollars (#893). "No PayNow"
  and a text that names the group's own currency ("AUD 20 on Meetup, or
  PayNow S$18") leave it as it is.
- **ToS §5.4 caveat.** Meetup forbids commercial scraping;
  once-daily cadence to reduce volume.

---

## 4. Appendix

### 4.1 Adding a new source

1. Create `apps/scraper/src/sources/<source>.ts`. Export
   `scrape<Source> = defineSource({ source, listing, collect })`
   (`lib/run/source-run.ts`). `listing: "complete"` when the listing names
   every event that is not over: a stored row it no longer names is then
   reported as abandoned. `"partial"` for a search, a feed or a window of
   months. Add the source to the table in `docs/data-pipeline.md` §5.
2. In `collect`, fetch the listing endpoint, normalize each item to
   `ScraperEvent` and return `{ events }`, or `null` when there is nothing
   to write. A complete listing also returns `coverage` when it has more
   than one page, and `unwritten`, the ids it names and you do not write.
   The ids of events that are not for the site, a show in Tokyo, go into
   `leftOut` instead.
   Do not call `upsertEvents` yourself, a test fails on it. Ask for every
   page through `fetchTextRecorded` or `fetchJsonRecorded`
   (`lib/fetch/fetch-recorded.ts`), the listing with
   `record: recordListingFailure`: a refusal, a network error, a timeout
   and a body that breaks off are then in the digest before your code
   sees them, and `ok: false` only leaves the log line and what to do
   next to you. A test fails when a source calls `recordFetchFailure`
   itself. The recorded url is mailed, so a request with a secret in its
   url (eventbrite's `?token=`) must not go through them. When a cap of
   ours leaves something unread, say so through
   `lib/health/budget-cap.ts`: `withinBudget` cuts a list,
   `reportPageCap` ends a walk over pages. For the start and end in the
   JSON-LD of each event's own page, call `overrideFromDetailJsonLd`
   (`lib/jsonld/detail-override.ts`), which has its cap, pause and
   failure report.
3. **Required fields per `ScraperEvent`:** `title`, `start_time`,
   `is_free`, `source`, `source_id` (unique within the source). Do
   not set `category`: `upsertEvents` computes it from the title, the
   description and the price. If the source has its own label to
   classify by (tag, genre, event type, not a bare venue name), hand
   it over as `_categoryHint`.
4. If date parsing isn't trivial, write a handler in
   `lib/handlers/<source>.ts` and have the date-handler chain pick
   it up via `registerHandler` (or the static map in
   `lib/dates/date-handler.ts:sourceHandlers`).
5. Set `raw_date_text` on every insert so DeepSeek can see the
   original format if the pipeline fails.
6. Add an entry to `ALL_SOURCES` in `lib/run/orchestrator.ts`, AND a row to
   `SCHEDULES` in `lib/run/scraper-schedule.ts` — a test pins the two lists
   together, so omitting the second fails CI rather than silently
   under-reporting the inventory on /admin/scrapers.
7. **Tests required:**
   - Happy-path scrape (mock fetch → assert insert shape)
   - Pagination / dedup
   - Date parsing edge cases
   - Empty / error responses: a row for each request in `PLACES`
     (`tests/sources/source-requests.test.ts`), which answers it with a
     200, an empty body, 403, 404, 429, 500, a network error, a timeout
     and a cut body, and records what the source sends, logs and reports
   - How the run ends: a row in `SOURCES`
     (`tests/sources/source-wrap-up.test.ts`)
   - **Backstop coverage:** if your scraper imports
     `applyDateAutoFix` / `applyPriceAutoFix`, mock
     `lib/autofix/date-backstop.js` / `lib/price/price-backstop.js` and assert the helper IS called when
     the date / price pipeline misses, and is NOT called on the
     happy path (see `tests/sources/onepa.test.ts` and
     `tests/sources/sistic.test.ts` for reference patterns).
8. Update CLAUDE.md → "Code Conventions" section if there are new
   conventions.

### 4.2 Debugging a wrong-date event

1. Identify the row in the audit report (or in DB by source +
   title).
2. Check `raw_date_text` — what format did the scraper see?
3. Check `review_status`:
   - `null` — primary date pipeline succeeded (no DeepSeek needed),
     OR `applyDateAutoFix` short-circuited because there was no
     `raw_date_text` to send.
   - `auto_resolved` — inline DeepSeek (`applyDateAutoFix` for
     gbtb/nparks/sportshub/sistic, or the per-source path
     for eventbrite) resolved the date.
   - `needs_review` — DeepSeek answered but with confidence below
     threshold — admin needs to look.
   - `confirmed` — the time is the operator's, not the scraper's. To
     change it, confirm the event again on `/admin/review`.
4. Run autofix manually:
   ```bash
   cd apps/scraper
   pnpm tsx -e 'import { processAutoFix } from "./src/lib/autofix/auto-fix.js";
                console.log(await processAutoFix("sistic", "Sun, 5 Apr 2026, 2pm"))'
   ```
5. If `confidence < 70`, the format is genuinely ambiguous.
   Consider adding a per-source handler.
6. If the date was resolved but no rule is in `/admin/rules`, the
   digest's "Rule learning" line says why it was refused. A refused date
   rule is not stored, so there is nothing to promote.
7. If the issue is at the input gate (DeepSeek never sees the
   event), verify the scraper's risk-tag wiring matches the
   failure mode.

### 4.3 Local audit cheat-sheet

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
#   --with-deepseek           run the FULL pipeline incl. DeepSeek learning.
#                             Default is SKIP_DEEPSEEK=1 (deterministic).
#                             Use this only when verifying the rule-learning
#                             loop closes — accuracy becomes non-deterministic.
#   --source <name1,name2>    scope to specific sources (e.g. --source mandai,nparks).
#                             Skips cross-source dedup. Useful for ~3-min smoke tests.
```

Compare two audit reports:

```bash
cd apps/scraper && pnpm run audit:diff 2026-05-01.md 2026-05-02.md
```

### 4.4 Social media post generator (related but separate)

- **ALWAYS via skill** — `/sg-today-rednote`, `/sg-today-instagram`,
  `/sg-today-weekly-batch`. Since 2026-09-30 they run **direct design**
  (the model writes each slide as HTML; `social:render-html` renders
  and gates it). The P×S code-library pipeline is kept as the `-fixed`
  skills in `.agents/skills/sg-today/legacy/`. Never call
  `pnpm generate:social`.
- **Full detail** (themes, weekly-batch phases, cross-post dedup,
  output layout, reels, R2 sync): `docs/deployment-and-ops.md` §3.
- **No DB writes.** Pure read-side.

### 4.5 Related docs

- `CLAUDE.md` → "Architecture in one page" / "Code Conventions"
- `docs/data-pipeline.md` §2 — date/time extraction (self-healing
  system)
- `docs/deployment-and-ops.md` §2 — local audit (shadow Supabase)
- `docs/data-quality-rules.md` — verdict definitions
- `docs/legal-compliance-audit.md` — per-source ToS / robots.txt
  status
- `docs/audits/event/YYYY-MM-DD.md` — historical audit reports
- `.agents/skills/sg-today/sg-today-event-audit/SKILL.md` — audit
  skill invocation contract

---

## 5. Document conventions

### 5.1 Audience

Anyone touching the scraper layer — adding sources, debugging
wrong-date events, evaluating price extraction, designing new
self-healing loops. Everything here is implementation truth, not
aspiration; claims should cite the file path next to them so the
doc stays in sync with code.

### 5.2 Bilingual sync rule

This doc and `docs/scraper-workflow.zh-CN.md` are mirror files.
When either is edited, the other **must** be updated in the same
commit — partial updates are not allowed. Structure, sections, and
table row counts stay strictly aligned; only the natural language is
translated. Code snippets, file paths, identifiers, and shell
commands stay in English in both versions.

### 5.3 Heading style

§2 sub-module headings carry the functional name first (e.g.
"Date Resolution") followed by an implementation hint (e.g.
"date pipeline") so the §1.2 module index and §2 body stay
visually linked.
