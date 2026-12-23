# Structural findings: social post generator and live scripts

Slice: the 30 live files under `apps/scraper/src/social/` (per `docs/modules/scraper-social.md`) plus the live ranker in `ps/covers.ts`, and the 35 live or on-demand `.ts` scripts under `apps/scraper/scripts/` (per `docs/modules/scripts-and-ci.md`, including `retire-non-sg-eventbrite.ts` and `backfill-category.ts`). Counted from `files.tsv` and `functions.tsv` with one `grep -P` over the slice's paths: 65 files, 14,929 lines, 371 functions. 10 files are over 500 lines. 17 functions are over 80 lines, 15 have more than 25 branches, 5 take more than 5 parameters.

The three problems that matter most:

1. Decisions sit inside script bodies that no test reaches. The Facebook publisher's arm and due logic (`social-fb-publish.ts`, 625 lines, no test, run by launchd every 10 minutes) is a state machine kept in two JSON files and five `if` chains. The Phase 4 date retry ladder (`agent-retry-comprehensive.ts`, 1,012 lines) and the price verifier's `classify` have no test either.
2. Contracts between files travel as strings. The Phase 4 retry reasons are free strings like `occ:<issue>`, and the audit row has no shared type across five scripts, so nothing catches a writer and a reader whose prefixes disagree (SSOC-01, as in #87). FB lint findings are parsed by prefix. The post-folder file names are spelled in nine places.
3. Per-source and per-theme rules are branch chains inside one function. `readAvailability` has 66 branches and grows one per weekly batch. The `live-music` theme alone is special-cased at 9 sites in 3 files.

Sequencing: SSOC-01's remaining shared types come before SSOC-08 and SSOC-12. SSOC-05 then SSOC-02 for the publisher. SOC-07 is in P3 in the issue body, so it lands first inside `query.ts` and SSOC-04 moves the result. SSOC-04 before SOC-11 so SOC-11 lands on a smaller file. SSOC-07 after SSOC-04.

### SSOC-01 The audit row crosses five scripts as untyped JSON, and retry reasons are free strings
- kind: implicit-contract
- where: apps/scraper/scripts/list-retry-candidates.ts:31-37, apps/scraper/scripts/agent-retry-comprehensive.ts:131-180, :837-838, :843-856 (`occurrenceRetryOutcome`), :930-931, apps/scraper/scripts/merge-retry.ts:4-13, apps/scraper/scripts/generate-audit-report.ts:30-35, :80-90, :161-162, :182-183, apps/scraper/scripts/triage-unverified.ts:14-29
- now: The audit row crosses five scripts as JSON with no shared type. list-retry-candidates builds `retry_reasons` as free strings `dt:<issue>`, `occ:<issue>` and `px:price_unverifiable`. agent-retry-comprehensive matches them with string literals and `startsWith("occ:")`, and nothing reports a writer and a reader whose prefixes disagree (as in #87, fixed by PR #207). `classify` and the skip path share `occurrenceRetryOutcome` (:843-856), and `OccBucket` and the report's occurrence table both carry `permanently_unverifiable`. merge-retry and list-retry-candidates type the rows `Array<any>`, generate-audit-report uses `type Row = any` and 9 `as any`, comprehensive and triage each declare their own copy. comprehensive's header says its types "match merge-retry.ts contract", and merge-retry has none. Its safety rule ("NEVER flip to wrong_*") holds only because `classify` happens to be written that way: `retry_outcome` fields are `string`.
- target shape: One `apps/scraper/scripts/audit-types.ts` next to `audit-paths.ts`.
  ```ts
  export type DatetimeIssue = "correct" | "wrong_date" | "wrong_time" | "unverifiable" | "fetch_failed" | "permanently_unverifiable" | "no_source_url"
  export type OccurrenceIssue = "occurrence_correct" | "occurrence_missing" | "occurrence_extra" | "occurrence_wrong_time" | "occurrence_empty" | "occurrence_unverifiable" | "not_recurring" | "skipped_datetime_wrong" | "permanently_unverifiable"
  export type PriceIssue = "price_correct" | "price_missing" | "price_wrong" | "is_free_mismatch" | "price_unverifiable" | "permanently_unverifiable"
  export type RetryReason = `dt:${DatetimeIssue}` | `occ:${OccurrenceIssue}` | `px:${PriceIssue}`
  export interface MergedRow { event_id: string, source: string, datetime_issue: DatetimeIssue, occurrence_issue: OccurrenceIssue, price_issue: PriceIssue, ... }
  export interface RetryCandidate { event_id: string, source: string, source_url: string | null, retry_reasons: RetryReason[] }
  /** What Phase 4 may write. No wrong_* member: the safety rule is the type. */
  export interface RetryOutcome {
    datetime_issue?: "correct" | "permanently_unverifiable"
    occurrence_issue?: "occurrence_empty" | "permanently_unverifiable"
    price_issue?: "price_correct" | "is_free_mismatch" | "permanently_unverifiable"
  }
  export function readMerged(path: string): { results: MergedRow[], unchecked: unknown[] }
  ```
  The five scripts import these. `occurrenceRetryOutcome` returns `RetryOutcome["occurrence_issue"] | null`. `OccBucket` and the other three bucket types become `Record<OccurrenceIssue, number>`, so a missing key is a compile error.
- steps: 1) Add `audit-types.ts` and type list-retry-candidates with it. tsc (once OPS-06 covers `scripts/`) or a scratch `tsc --noEmit` flags any prefix outside `RetryReason`. 2) Type comprehensive's `classify` and `occurrenceRetryOutcome` returns with `RetryOutcome`. 3) Type merge-retry and generate-audit-report rows, and make the buckets `Record<Issue, number>`.
- pinned by: tests/scripts/audit-phase4-occurrence.test.ts. It runs list-retry-candidates, comprehensive, merge-retry and generate-audit-report in turn on an in-memory `tmp/` and pins the occurrence re-judging, `occurrence_empty` staying critical, and the report's Permanently Unverifiable column. This finding only adds types, so that test stays green unchanged.
- depends on: none. OPS-06 makes step 1 a CI gate.
- size: ~60 lines added, ~10 changed / 6 files
- risk: low. Audit tooling, types only, no output change, no scraper rule.
- verdict: maybe. The defect part was fixed by #87 (PR #207), and what is left is the shared types. SSOC-08 and SSOC-12 depend on them, so they go in the same work unit.

### SSOC-02 The Facebook publish flow is a state machine kept in two files and five if-chains
- kind: mixed-responsibility
- where: apps/scraper/scripts/social-fb-publish.ts:163-181 (`gate`), :251-421 (`publish`), :433-486 (`arm`), :488-505 (`status`), :507-586 (`due`), :588-625 (mode dispatch), apps/scraper/src/social/fb-schedule.ts:34-53 (`Armed`, `Result`), :167-207 (`PastWeek`, `lastPostAt`), :279-293 (`dueTarget`), :295-305 (`stateOf`), apps/scraper/src/social/fb-history.ts:17-36 (`pastWeeks`), :38-71 (`disarm`, `armSchedule`)
- now: The states and transitions as the code has them:
  ```
  NOT ARMED (no _schedule.json for the week, or an empty [] one after --disarm)
    |  group.manual set: never armed, posted by hand
    |  --arm: gate() + postByError + repostGapError all pass, else exit 1 and write nothing.
    |         Then armSchedule() writes _schedule.json and deletes these posts' skipped results in _published.json
    v
  ARMED {file, at, sha}, no entry in _published.json
    stateOf: now < at                        -> "waiting"
    stateOf: at <= now < catchUpUntil(at)    -> "due"
    stateOf: now >= catchUpUntil(at)         -> "missed" (nothing recorded yet)
    |
    |  one --due run walks every armed post in folder order:
    |    "missed", no entry      -> write {status: "missed"} -> MISSED      (terminal)
    |    "due", sha changed      -> notify every run, write nothing, stays due
    |    "due", group left FB_GROUPS -> dueTarget() gives {status: "skipped"}, write it, go on to the next post
    |                               -> SKIPPED (terminal until a re-arm)
    |    "due", tooSoon()        -> end the run, stays due
    |    "due", ready() fails    -> hold: hourly alert, end the run, stays due
    |    "due", publish() NotSent-> hold, end the run, stays due
    |    "due", publish() result -> write it, end the run:
    |        published | pending-approval -> DONE    (terminal)
    |        failed                       -> FAILED  (terminal, never retried)
    v
  --disarm writes [] to an existing _schedule.json and leaves a never-armed week alone. _published.json stays.
  ```
  Terminal states survive a re-arm because `stateOf` reads the result first (fb-schedule.ts:298-301). `skipped` is the exception: `armSchedule` deletes it on a re-arm (#109). A failed post stays failed after `--arm` until someone deletes its `_published.json` entry by hand. Four states are hidden. (a) `stateOf` returns `"missed"` both for a recorded miss and for an expired post with no record, and `due()` tells them apart by re-reading `done[a.file]` (:526). (b) A week posted by hand and a disarmed week differ only in `PastWeek.armed` being `null` or `[]` (fb-schedule.ts:173-177, #108), a meaning written only in a comment. `status()` prints both as `not armed` (:491-493). (c) `--dry-run` returns a `Result` with `status: "published"` and an `error` saying nothing was posted (:359. Verified in B34a, not a defect: the result is only printed and used for the exit code, never written to disk). (d) Posts reach `publish()` through `w.post.group!`, `body!` and `image!` (:253-255, :444, :468), which hold only because `gate()` ran at arm time. At `--due`, `dueTarget` checks `group` first: a group moved to `DROPPED_FB_GROUPS` after arming gets a `skipped` result whose reason is `lintFbPost`'s first string, the post is recorded and passed over, and the posts after it still go up (#109). That check runs before `tooSoon()`, so one run can record several skips and then send one post. None of the script's `arm`, `due` or `status` has a test. The `dueTarget`, `armSchedule` and `disarm` they call do.
- target shape: The typed model goes in fb-schedule.ts, the planners in a new `apps/scraper/src/social/fb-publish.ts`.
  ```ts
  // fb-schedule.ts: the _published.json values
  export type Outcome =
    | { status: "published" | "pending-approval", at: string }
    | { status: "failed", at: string, error: string }
    | { status: "missed" | "skipped", at: string, error: string }

  // fb-schedule.ts: derived per armed post, never stored
  export type PostState =
    | { kind: "waiting" }
    | { kind: "due", until: string }
    | { kind: "expired" }                  // past catchUpUntil, no outcome: --due records a miss
    | { kind: "settled", outcome: Outcome }
  export function stateOf(a: Armed, o: Outcome | undefined, now: Date): PostState

  // fb-schedule.ts (`PastWeek` lives here already; fb-history.ts's `pastWeeks` builds it): name the two week kinds instead of telling null from []. A disarmed week is { kind: "armed", armed: [] }
  export interface PastWeek { week: string, posts: PastPost[], schedule: { kind: "armed", armed: Armed[] } | { kind: "none" }, outcomes: Record<string, Outcome> }

  // fb-publish.ts
  export interface ArmedWeek { dir: string, friday: string, armed: Armed[], outcomes: Record<string, Outcome>, shaOf: (file: string) => string | null, postOf: (file: string) => FbPost }
  export type DueStep =
    | { kind: "record-missed", dir: string, file: string, outcome: Extract<Outcome, { status: "missed" }> }
    | { kind: "skip-changed", dir: string, file: string }                 // edited, stays due
    | { kind: "record-skipped", dir: string, file: string, outcome: Extract<Outcome, { status: "skipped" }> }   // from dueTarget
    | { kind: "wait-gap", file: string }
    | { kind: "send", dir: string, armed: Armed }
  /** Every step of one --due run, in order. At most one send or wait-gap, and it is the last step. */
  export function planDue(weeks: ArmedWeek[], recent: Outcome[], now: Date): DueStep[]

  export type ArmPlan =
    | { ok: true, armed: Armed[], byHand: Array<{ file: string, why: string }> }
    | { ok: false, byHand: Array<{ file: string, why: string }>, findings: FbFinding[] }
  export function planArm(posts: ReadyPost[], week: string, history: PastWeek[], shaOf: (file: string) => string): ArmPlan
  ```
  `ReadyPost` and `FbFinding` come from SSOC-05. `--dry-run` returns `{ chars: number, images: number, screenshot: string } | { error: string }`, not an `Outcome`. The "Post was clicked, it MAY be up" note stays inside `error`, because nothing branches on it (`lastPostAt` counts every failure as possibly up). `planDue` calls the existing `dueTarget(postOf(file), friday, now)` for each due, unedited post, and that decides `record-skipped`. `dueTarget` needs the parsed post and the Friday, so `ArmedWeek` carries both: the script computes `friday` with SSOC-05's `fridayOfWeek(basename(dir))`, and `postOf` reads the post file and runs `parseFbPost`. `planDue` calls `postOf` only after `shaOf(file)` equals `a.sha`, the same point at which `due()` reads the post today, and reads no file itself. A failed `planArm` also carries the `byHand` posts met so far, so the script can print in today's order. The existing `armSchedule` writes `planArm`'s result and clears those posts' `skipped` results. The script keeps argv dispatch, the lock, `ready()`, the CDP driver `publish()`, `notify` and the alert ledger, the other file reads and writes, and printing. It executes `DueStep`s in order and does the `ready()` check and the NotSent hold itself.
- steps: 1) Split `"missed"` into `expired` and `settled` in `stateOf` (`skipped` is `settled` too) and update the two callers. `status()` still prints today's labels, so its output does not change. 2) Extract `planArm` from `arm()`. Like today it stops at the first post with no `- Post on:` line or a `postBy` breach, still collects every repost-gap error at once, and the script prints in today's order, so the output is the same line for line. 3) Extract `planDue` from `due()`. 4) Narrow `Result` to `Outcome` through one `readOutcomes(path)` boundary parse (the `skipped` that `dueTarget` returns becomes `Extract<Outcome, { status: "skipped" }>` too), replace `PastWeek.armed: Armed[] | null` with the explicit `schedule`, and give `--dry-run` its own return type. This finding does not change behavior.
- pinned by: src/social/__tests__/fb-schedule.test.ts (`stateOf` incl. skipped, `tooSoon`, `holdAlertDue`, "repost gap at arm time", `lastPostedDate`, `dueTarget`), fb-history.test.ts (`pastWeeks` incl. a disarmed week, `armSchedule`), fb-page-state.test.ts. Nothing pins the run order. Add `src/social/__tests__/fb-publish.test.ts` first, against step 3's planner: a miss is recorded before the first send, an edited post is skipped and stays due, a post whose group was dropped is recorded skipped and the run goes on to the next post even when `tooSoon` holds, `tooSoon` ends the run, at most one send per run, and a miss in a later week waits for the next run when an earlier post sends (today's order).
- depends on: SSOC-05 (for `ReadyPost`, `FbFinding` and `fridayOfWeek`)
- size: ~150 lines move from the script into fb-publish.ts, ~30 removed / 5 files plus 1 new test
- risk: medium. This path posts unattended and a planner bug sends twice or never. The planner has no IO, so its test covers exactly what the script will do. Making `--arm` collect and print every per-post error at once would change existing output and is not done (D10 in #69). Not a scraper rule.
- verdict: do. It is the only code in the slice that acts on the outside world unattended, and the script's decision order has no test.

### SSOC-03 `readAvailability` is a per-source rule table written as one 211-line function
- kind: long-function
- where: apps/scraper/src/social/availability.ts:26-53 (`AvailabilityState`, `Availability`), :63-71 (`PROBED_SOURCES`), :79-83 (`probeUrl`), :265-475 (`readAvailability`, 211 lines, 66 branches), :494-524 (`closedBeforePost`, `signupClosesAt`), :526-605 (`dropUnavailable`, 80 lines, 27 branches), apps/scraper/src/social/phase-a.ts:144-153 (`availabilityOpts`), apps/scraper/src/social/__tests__/availability.test.ts, availability-2026-11-06.test.ts through availability-2026-12-12.test.ts (7 files, 1,226 lines)
- now: Yes, its branches are a per-source table. Every branch tests `source === X` first. Five "deleted event" checks sit before the HTTP-status gate (:270-294), the gate turns any other 4xx into `unknown` (:295), then a `switch (source)` reads the body (:297-473). The seven cases share no code, only the ordering rule "gone before status". The set of sources is written twice, in `PROBED_SOURCES` and in the switch, and the fall-through at :474 is unreachable while they agree. Each weekly batch adds a regex inside one case and a dated test file named after the batch, not the source (6 so far), so finding every NParks rule means opening 5 files. The type allows impossible states: `AvailabilityState` includes `"adult"` and `"children"`, which `readAvailability` never returns (only `dropUnavailable` makes them), and the `closesAt`, `closesDaysBefore` and `minAge` fields are optional on every state though only `open` carries them. `dropUnavailable` takes `childAudience` and `adultAudience` booleans, never both true (`availabilityOpts` sets them from two different themes), and applies three demotions in a row of `if (opts.x && verdict.state === "open" && ...)`, then `closedBeforePost` for a sign-up that closes before the post day (pulled out by #82, and called directly by the FB pool too).
- target shape: In availability.ts.
  ```ts
  export type ProbedSource = "nlb" | "eventbrite" | "nparks" | "meetup" | "luma" | "natgallery" | "sistic"

  /** What one source page says, before any theme rule. */
  export type PageReading =
    | { state: "open", reason: string, audiences?: string[], closesAt?: string, closesDaysBefore?: number, minAge?: number }
    | { state: "full", reason: string, audiences?: string[] }
    | { state: "gone" | "online" | "unknown", reason: string }

  interface SourceRule {
    /** URL to fetch. Default: source_url without its query string. */
    probeUrl?: (sourceUrl: string) => string
    /** A deleted-event page. Checked BEFORE the HTTP-status gate, since some answer 4xx. A reason, or null. */
    gone?: (page: FetchedPage) => string | null
    /** The page body, read only when status < 400. Branch order inside stays first-match. */
    read: (page: FetchedPage) => PageReading
  }
  export const AVAILABILITY_RULES: Record<ProbedSource, SourceRule> = { nlb: {...}, eventbrite: {...}, ... }
  export const PROBED_SOURCES: ReadonlySet<string> = new Set(Object.keys(AVAILABILITY_RULES))

  export function readAvailability(source: string | null | undefined, page: FetchedPage): PageReading {
    const rule = isProbed(source) ? AVAILABILITY_RULES[source] : undefined
    if (!rule) return { state: "open", reason: "no rule" }
    const gone = rule.gone?.(page)
    if (gone) return { state: "gone", reason: gone }
    if (page.status >= 400) return { state: "unknown", reason: `HTTP ${page.status}` }
    return rule.read(page)
  }

  /** The theme side. One value instead of two booleans that are never both true. */
  export interface AvailabilityOpts { audience: "family" | "night-out" | "general", publishDate?: string }
  type DropState = "full" | "gone" | "online" | "adult" | "children"
  type Demotion = (r: Extract<PageReading, { state: "open" }>, e: { start_time?: string | null }, o: AvailabilityOpts) => { state: DropState, reason: string } | null
  const DEMOTIONS: readonly Demotion[] = [adultByAudienceTiers, adultByMinAge, childrenSession, closesBeforePost]   // closesBeforePost wraps the existing closedBeforePost
  ```
  The per-source helpers (`sisticSalesEnd`, `nparksDaysBefore`, `lumaSignupDeadline`, `eventbriteMinAge`, `sisticMinAge`) stay where they are, each next to its rule. The dated test files become one file per source (`availability-nlb.test.ts` and so on) by moving `describe` blocks unchanged, so a batch ADDs a case to its source's file.
- steps: 1) Move each `case` body into `AVAILABILITY_RULES[source].read` and each pre-gate check into `.gone`. 2) Derive `PROBED_SOURCES` from the table and fold `probeUrl`'s SISTIC branch into `sistic.probeUrl`. 3) Split the return type into `PageReading` and the verdict's `DropState`. 4) Replace the two audience booleans with `audience` (`availabilityOpts`, both callers, tests) and turn the four demotions into `DEMOTIONS`. 5) Regroup the tests by source.
- pinned by: the 7 availability test files (78 `it` cases incl. `dropUnavailable`), phase-a.test.ts "availabilityOpts".
- depends on: none. The FB pool calls `closedBeforePost` and `signupClosesAt` directly, not through `dropUnavailable`, so step 4 leaves it alone. Step 3 changes their parameter type from `Pick<Availability, "closesAt" | "closesDaysBefore">` to those two fields of `PageReading`'s `open` branch.
- size: ~0 lines removed, ~330 reorganised / 2 source files, 7 test files regrouped
- risk: low. A move of rule bodies, not a change to what any regex accepts, so not MODIFY. The invariant "a page it cannot read is kept and printed" (module doc) is the `unknown` branch, which stays in the dispatcher.
- verdict: do. It turns the weekly ADD into an edit of one source's rule and one source's test file.

### SSOC-04 `query.ts`: seven jobs become five modules and an IO shell
- kind: module-layout
- where: apps/scraper/src/social/query.ts:12-105 and :247-336 (score signal tables, `scoreEvent`), :107-221 (`JUST_ON_SALE_DAYS`, `justOnSaleBonus`, `isTicketNews`, `liveMusicPool`), :223-245 and :338-433 (`SPORTSHUB_QUOTA`, `selectEvents`), :435-556 (`formatEventTime`, `currencyPrefix`, `formatEventPrice`, `extractVenueFromDescription`, `cleanVenue`, `toSelectedEvent`), :558-601 (`assertEventsAreFuture`), :603-618 and :740-869 (`toSgtIso`, `dateRangeOf`, `computeDateWindow`), :620-738 (`loadRecentSelectedUrls`, `loadPreviousThemeUrls`), :871-1006 (`queryEvents`)
- now: 1,006 lines, 23 functions, 18 exports, 14 importers. SOC-18 counted the seven jobs. They are (1) score signals, (2) quota and category-cap selection, (3) display formatting, (4) the future-events guard, (5) date windows, (6) dedup history read off disk, (7) the Supabase query. A reader asking "why did this event win" crosses scoring, quota, the live-music door pool and the dedup loader in one file, with the Supabase client import in the middle. `event-facts.ts` and `fb-pool.ts` import `extractVenueFromDescription` from here, and `fb-pool.ts` also imports `currencyPrefix` (#83), so formatting code depends on the query module. `queryEvents` also hides two inputs. Its release date falls back to `process.env.SIMULATE_DATE` and then the host clock (:897-900), which the module doc and both `-fixed` skills call incorrect for normal generation, and both live callers pass it. Its dedup set is a three-way contract on key presence: `"dedupUrls" in options` (auto-scan), `dedupUrls: null` (off), a `Set` (given) (:949-961). It also writes the enriched image back into the row it returns (:999-1002).
- target shape: Flat files, no new directory (29 doc and skill references name `src/social/query.ts`).
  - `score.ts`: `WELL_KNOWN_VENUES`, `CN_FRIENDLY_KEYWORDS`, `LIVE_MUSIC_KEYWORDS`, `NIGHT_OUT_RE`, the bonus functions, `scoreEvent`. Exports `scoreEvent`, `type Audience`. It and `select.ts` import `ValueBias` from types.ts, and the frozen copy at query.ts:255 stays where it is (SOC-14).
  - `select.ts`: `SPORTSHUB_QUOTA`, `PRIORITY_SOURCE`, `selectEvents`.
  - `live-music.ts` (existing): gains `JUST_ON_SALE_DAYS`, `justOnSaleBonus`, `isTicketNews`, and `liveMusicPool` renamed `liveMusicWindowPool` (SOC-13).
  - `event-facts.ts` (existing): gains the six display functions, as SOC-18 proposes. Drops its import from query.ts.
  - `theme-window.ts`: `computeDateWindow`, `dateRangeOf`, `assertEventsAreFuture`, `toSgtIso`. SOC-07 (P3 3b) first swaps their internals for `lib/dates/sgt-time.ts` inside `query.ts`, and this finding moves them unchanged.
  - `post-history.ts`: the two loaders. SOC-11 later folds them into `loadPostRecords`.
  - `query.ts` keeps only the query, ~110 lines:
    ```ts
    export type DedupSource = { kind: "auto", platform: Platform } | { kind: "given", urls: ReadonlySet<string> } | { kind: "off" }
    export async function queryEvents(theme: ThemeConfig, req: { releaseDate: string, maxEvents: number, audience: Audience, dedup: DedupSource, enrichImages: boolean }): Promise<{ events: Event[], dateRange: string }>
    ```
    `releaseDate` is required and the env and clock fallback goes. Enrichment returns new rows instead of mutating.
- steps: 1) Move `theme-window.ts` and `post-history.ts` out and repoint importers (social-prep, phase-a, 4 tests). 2) Move the display functions to event-facts.ts and repoint fb-pool.ts and 2 tests. 3) Move `score.ts`, `select.ts` and the live-music door functions, rename `liveMusicPool`. 4) Change `queryEvents`' options to the request object and update its two script callers, plus the one call in the frozen `generate.ts`. Each move updates every importer in the same commit, with no re-export left behind.
- pinned by: src/social/__tests__/query.test.ts, query-window-dedup.test.ts, date-range.test.ts, venue-extractor.test.ts, tests/social/query-date-window.test.ts, friday-night-theme.test.ts, live-music-onsale-pool.test.ts. They pin every moved function. Step 4 needs one new test that `queryEvents` with `dedup: { kind: "off" }` scores without the penalty, on a stubbed client.
- depends on: SOC-14 (the two loaders' platform union becomes `Platform`). All three callers pass `releaseDate` today (`social-phase-a.ts:165`, `social-select.ts:60`, the frozen `generate.ts:113`). When step 4 turns the options into a request object, the frozen `generate.ts` (SOC-01) changes only that one call. Lands after SOC-07 (P3) and before SOC-11.
- size: ~600 lines moved, ~25 removed / 6 source files, 3 scripts, 7 tests
- risk: low. Moves plus one signature change, whose callers are the two live scripts and the one call in the frozen `generate.ts` (only the call changes). The scoring and selection rules are unchanged, so not MODIFY.
- verdict: do. This finding carries out SOC-18's split, and step 3 does SOC-13's rename. SOC-07 is in P3 in the issue body and goes first. SSOC-04 moves after it, so SOC-11 lands in one small file instead of inside a 1,006-line one.

### SSOC-05 The FB week gate is written twice with different rules, and its findings are parsed by prefix
- kind: implicit-contract
- where: apps/scraper/scripts/social-fb-lint.ts:22-58, apps/scraper/scripts/social-fb-publish.ts:146-181 (`readWeek`, `fridayOf`, `gate`), :605 (dry-run filter), apps/scraper/src/social/fb-schedule.ts:285-293 (`dueTarget`), apps/scraper/src/social/fb-lint.ts:13-21 (`FbPost`), :55-83 (`lintFbPost`), apps/scraper/src/social/fb-photos.ts:30-60, apps/scraper/src/social/fb-groups.ts:411-413 (`weekDir`), apps/scraper/src/social/__tests__/fb-lint.test.ts:113
- now: `social:fb-lint` and `--arm` each parse the week, run `lintFbPost`, check card and photo files and run `validatePhotos`, with different checks and messages. fb-lint reports `missing-card: X not rendered` only when an `- Image:` line exists, so it passes a post with no card line. `--arm` fails that post (`no '- Image:' card`, :171). Each computes the Friday from the Monday folder its own way (`day(monday, 4)`, `fridayOf(dir)`), next to `weekDir(fri)` in fb-groups.ts, which is the inverse. Findings are strings whose rule id is the text before the first colon. fb-lint.test.ts recovers it with `e.split(":")[0]`. `--dry-run` keeps a finding when it `startsWith(basename(w.file))`, which drops every `validatePhotos` finding, since those start with a photo file name (`photo-6-1.jpg: ...`). At `--due`, `dueTarget` runs `lintFbPost` once more and takes its first string as the skip reason. `FbPost` allows `group: undefined` and `body: null`, so `publish()` and `arm()` write `!` (SSOC-02 (d)).
- target shape: In fb-lint.ts.
  ```ts
  export type FbRule = "unknown-group" | "dropped-group" | "missing-body" | "link-banned" | "missing-link" | "one-link-only" | "utm-mismatch" | "hashtag-banned" | "non-english" | "caps-audience" | "no-card" | "missing-card" | "missing-photo" | "photos" | "post-by" | "repost-gap" | "duplicate-group" | "near-duplicate" | "repost-not-rewritten"
  export interface FbFinding { rule: FbRule, message: string, file?: string, group?: number }
  /** A post that passed every per-post check. */
  export interface ReadyPost { file: string, md: string, group: FbGroup, body: string, image: string, photos: string[] }
  export function checkWeek(input: { posts: Array<{ file: string, md: string }>, photos: FbPhoto[] | null, exists: (rel: string) => boolean, friday: string }): { ready: ReadyPost[], findings: FbFinding[] }
  ```
  `lintFbPost`, `lintFbWeek` and `validatePhotos` return `FbFinding[]`, and `validatePhotos` tags each finding with its group number. fb-groups.ts gains `fridayOfWeek(monday: string): string` next to `weekDir`. `--arm` and `--dry-run` call `checkWeek`, and `--dry-run` still filters on the post's file name. fb-lint keeps its own checks and runs `lintFbWeek` as today, and `--arm` does not. Moving fb-lint onto `checkWeek` (it would then fail a post with no `- Image:` line, and the messages would become one set) and making `--dry-run` filter on `f.file === name || f.group === n` (it would then also report that group's photo problems) would both change existing output and are not done (D10 in #69).
- steps: 1) Add `fridayOfWeek` and replace the two copies. 2) Change the three lint functions to return `FbFinding[]` and print `${rule}: ${message}`, so the printed text stays the same. 3) Add `checkWeek` and use it in place of `gate` in `--arm` and `--dry-run`. The messages keep `gate`'s wording and `--dry-run` still filters on the post's file name, so the output does not change. 4) Use `ReadyPost` in fb-publish and delete the `!` assertions. At `--due`, a post whose group was dropped is still recorded `skipped` by `dueTarget` (SSOC-02 `record-skipped`), which reads its reason from `FbFinding.message`. This finding does not change behavior.
- pinned by: src/social/__tests__/fb-lint.test.ts, fb-photos.test.ts, fb-groups.test.ts. Step 2 changes their assertions from string prefixes to `.rule`, which is the same behaviour read a new way. Add a `checkWeek` case for a post with no `- Image:` line first.
- depends on: none
- size: `gate` and `fridayOf` (~22 lines) move from fb-publish into fb-lint.ts's `checkWeek` and fb-groups.ts's `fridayOfWeek`, ~30 lines added (`FbRule`, `FbFinding`, `ReadyPost` and printing as `${rule}: ${message}`), net ~10 lines added / 6 files plus 3 test files (estimated from function lengths, not counted line by line)
- risk: low. No output changes.
- verdict: do. fb-lint's and `--arm`'s week checks both still exist after this finding (D10 in #69); what it unifies is the finding type, the Friday computation, and the `--arm` and `--dry-run` entry points.

### SSOC-06 `audit-prices.ts` is a CLI and a helper library in one file
- kind: misplaced-logic
- where: apps/scraper/scripts/audit-prices.ts:19 (top-level supabase import), :27-31 (`TODAY`, `OUT_PATH` at module load), :253-516 (five `extractX(event)` that fetch then parse), :517-618 (`extractGenericFromHtml`), :622-678 (`classify`, 57 lines, 48 branches), :709-727 (`switch (source)`), :761-933 (`summarise`, `takeaways`, `buildReport`), :962-972 (entry-point guard), tests/scripts/audit-prices-eventbrite.test.ts:1-23, tests/scripts/audit-prices-generic.test.ts:25-31, .agents/skills/sg-today/sg-today-event-audit/SKILL.md:374, :376, :642, :679, :1549
- now: 972 lines, 24 functions. The skill tells each per-audit `agent-N.ts` to import the extractors from this script (SKILL.md:374). Importing it loads `src/lib/store/supabase.js`, so both test files `vi.mock` supabase before the import, and the Eventbrite test stubs global `fetch` because `extractEventbrite` fetches inside. Five of the six extractors fetch the page and then parse it, so the parse is reachable only through a mocked fetch. `classify` decides every verdict and has no test (the tests import only `extractEventbrite` and `extractGenericFromHtml`). The file lives in `scripts/`, which tsc never checks (OPS-06), so the library the agents import is not type-checked.
- target shape: The same `*-io.ts` split the module uses for `availability.ts`.
  - `apps/scraper/src/lib/audit/price-verify.ts` (pure): `Observed`, `PriceVerdict`, `findJsonLdOffers`, `observeEventbriteApi(data: EventbriteEventJson): Observed | null`, `observeMeetupHtml(html)`, `observeSisticHtml(html)`, `observeNatGalleryHtml(html)`, `observeNparksHtml(html)`, `observeGenericHtml(html)` (today's `extractGenericFromHtml`), `classifyPrice(db: DbPrice, o: Observed | null): PriceVerdict`, `summarise`, `buildPriceReport(perSource, today: string): { md: string, text: string }`, and `HTML_OBSERVERS: Partial<Record<Source, (html: string) => Observed | null>>`, which replaces the switch.
  - `apps/scraper/src/lib/audit/price-verify-io.ts`: `fetchTextCached(url)`, `observeEvent(e: EventRow): Promise<Observed | null>` (the Eventbrite API call, then the HTML observer for the source).
  - Both files are local audit tooling, so they go straight into `lib/audit/` from #144's target layout, next to `validator.ts` and `audit-db.ts`, not into the `lib/` root first (D6 in #69).
  - `scripts/audit-prices.ts` keeps `sampleEvents`, the concurrency loop and `main`, ~150 lines. No exports, no entry-point guard.
- steps: 1) Move `extractGenericFromHtml`, `findJsonLdOffers`, `stripHtml` and the helpers to price-verify.ts and repoint the generic test, which drops its supabase mock. 2) Split each `extractX(event)` into `observeXHtml(html)` and the fetch in price-verify-io.ts. 3) Replace the switch with `HTML_OBSERVERS`. 4) Move `classify` and the report with `today` passed in. Update SKILL.md:374, :376, :642, :679 and :1549 in the same commit, repointing `audit-prices.ts` to `src/lib/audit/price-verify.ts` (the fetch patterns :1549 names go to `price-verify-io.ts`), since the agents are its only other callers.
- pinned by: tests/scripts/audit-prices-eventbrite.test.ts, audit-prices-generic.test.ts. Add `tests/lib/price-verify-classify.test.ts` first, one case per verdict and the two free-agreement special cases at :631 and :651.
- depends on: none. OPS-01's five slice copies are frozen until P8 and are not edited. They do not import `audit-prices.ts`, so they need no mechanical edit. OPS-08 lands after and gets easier, because both regex copies then live in `src/lib`.
- size: ~650 lines moved, ~30 removed / 3 source files, 2 tests, 1 skill
- risk: low. Audit tooling, and no regex changes, so not MODIFY. The agent-facing names change, so the skill text must change in the same commit.
- verdict: do

### SSOC-07 What is special about a theme is spread over 15 sites in 5 files
- kind: implicit-contract
- where: apps/scraper/src/social/types.ts:15-26 (`dateFilter: string`, `categoryFilter: string`), :141-179 (`eventFloor`, `eventTarget`), apps/scraper/src/social/query.ts:269-336 (`scoreEvent`, 6 parameters, `theme === "live-music"` :323, `"friday-night"` :327), :338-433 (`selectEvents`, 7 parameters, quota checks :367, :388, :421), :913 (SQL bound), :954 (previous-edition dedup), :965-970 (pre-pool), :787-866 (`switch (theme.dateFilter)` with a `default`), apps/scraper/src/social/phase-a.ts:144-153 (`availabilityOpts(theme: string)`), :161-165 (`slotCutoff(theme: string)`), apps/scraper/scripts/social-phase-a.ts:170, apps/scraper/scripts/social-select.ts:64
- now: To answer "what does live-music do that other themes do not", a reader opens types.ts, query.ts (5 places), live-music-io.ts and both scripts. `scoreEvent` and `selectEvents` thread `bias, audience, dedupUrls, theme, releaseDate` positionally through 67 test call sites, so a call like `scoreEvent(e, "value", "cn", null, "live-music", "2026-10-01")` reads only with the signature open. `dateFilter` and `categoryFilter` are `string` on a fixed set, and `availabilityOpts`, `slotCutoff` and `computePublishDates` (returns `Record<string, string>`) take or give a theme as `string`. social-phase-a.ts:110 casts the platform `as never`.
- target shape: A new `apps/scraper/src/social/theme-policy.ts`, so types.ts keeps no imports.
  ```ts
  export type DateFilter = "week" | "weekend" | "weekend-lookahead" | "tonight" | "next-week" | "today"
  export type CategoryFilter = "all" | "free" | "family" | "tech" | "music"
  export interface ThemePolicy {
    sqlBound: "window" | "from-start"                       // live-music: shows months out
    pool?: (events: Event[], w: { releaseDate: string, window: Window }) => Event[]
    lifts: ReadonlyArray<(e: Event, releaseDate: string | null) => number>
    quota?: { source: string, max: number }
    dedupPreviousEdition: boolean
    genreFilter?: "music"                                    // liveMusicPool in live-music-io.ts
    audience: AvailabilityOpts["audience"]                   // SSOC-03
    slotCutoff?: (platform: Platform, releaseDate: string) => number | null
  }
  export const THEME_POLICY: Record<ThemeKey, ThemePolicy>

  export interface ScoreContext { bias: ValueBias, audience: Audience, dedupUrls: ReadonlySet<string> | null, policy: ThemePolicy, releaseDate: string | null }
  export function scoreEvent(e: Event, ctx: ScoreContext): number
  export function selectEvents(events: Event[], maxEvents: number, ctx: ScoreContext): Event[]
  ```
  `ThemeConfig.dateFilter` and `categoryFilter` take the unions, and `computeDateWindow`'s `default` becomes the `"today"` case.
- steps: 1) Type `dateFilter` and `categoryFilter` and make every `theme: string` a `ThemeKey`. Delete the `as never`. 2) Add `ScoreContext` and migrate the 67 test calls with a codemod that rewrites positional arguments to named fields, assertions untouched. 3) Add `THEME_POLICY` and replace each `theme === "x"` site with a policy read, one site per commit.
- pinned by: query.test.ts, query-window-dedup.test.ts, friday-night-theme.test.ts, live-music-onsale-pool.test.ts, query-date-window.test.ts, phase-a.test.ts, types.test.ts, family-adult-only.test.ts.
- depends on: SSOC-04, SSOC-03
- size: ~40 lines removed, ~120 moved / 7 source files, 8 tests (call shape only)
- risk: medium. No rule changes what it admits, so it is a move, not MODIFY. But it rewires every theme's selection at once, so each step must leave every theme test green on its own.
- verdict: maybe. The gain is that adding a theme, or asking how one differs, means reading one table. Do step 1 regardless, it is cheap.

### SSOC-08 `agent-retry-comprehensive.ts`: the date-match ladder and the classifier are pure but unreachable
- kind: long-function
- where: apps/scraper/scripts/agent-retry-comprehensive.ts:88-92 (`TODAY` from `AUDIT_TODAY` at module load), :213-278 (helpers), :620-778 (`probeViaCdp`, 159 lines, 57 branches, depth 4), :784-841 (`classify`), :843-856 (`occurrenceRetryOutcome`), :913-934 (skip path), :936-962 (dispatch and throttle)
- now: 1,012 lines, 15 functions, no test of the date ladder. `probeViaCdp` opens a tab and then runs nine date strategies as a first-match ladder written as `if (!result.matchedDate && ...)` blocks, each reading the module-level `TODAY_SGT`. So no strategy can be tested without a browser and a fixed process env. `classify` and the skip path share `occurrenceRetryOutcome` (#87), but the API-backed source list is written twice (the dispatch `if` chain :938-950, the throttle check :960). A source added to the first and not the second gets a 2.5 s CDP throttle per candidate.
- target shape: `apps/scraper/src/lib/audit/audit-retry.ts` (pure). It is Phase 4 audit tooling, so it goes straight into `lib/audit/` from #144's target layout (D6 in #69).
  ```ts
  export type PageSignals = Omit<ProbeResult, "ok" | "reason">
  type DateStrategy = (p: PageSignals, dbDate: string, today: string) => { date: string, reason: string } | null
  export const DATE_LADDER: ReadonlyArray<{ name: string, match: DateStrategy }>   // jsonld-start, jsonld-range, subevent, festival-range, daily, inline-dmy, month-day, iso-literal, numeric-dmy
  export function matchDate(p: PageSignals, dbDate: string, today: string): { date: string, reason: string } | null
  export function pricesFrom(p: PageSignals): Pick<SourceProbeResult, "priceMin" | "priceMax" | "freeSignal">
  export function occurrenceRetryOutcome(reasons: RetryReason[], db: MergedRow): RetryOutcome["occurrence_issue"] | null   // exists, moved as is
  export function classifyRetry(c: RetryCandidate, db: MergedRow, probe: SourceProbeResult): RetryResult
  export function skippedResult(c: RetryCandidate, db: MergedRow, why: string): RetryResult
  export const PROBE_KIND: Record<string, "sistic-api" | "eventbrite-api" | "blocked"> // anything else: cdp, throttled
  ```
  The script keeps `cdpProbe`, `runEval` (the in-page string), the two API fetches, env partitioning, JSON IO and tallies.
- steps: 1) Move the ladder out as `DATE_LADDER` with `today` passed in. 2) Move `classify`, the skip path and `occurrenceRetryOutcome` into `audit-retry.ts`. 3) Replace both source lists with `PROBE_KIND`.
- pinned by: tests/scripts/audit-phase4-occurrence.test.ts pins the occurrence outcomes end to end. Nothing pins the date ladder. Add `tests/lib/audit-retry.test.ts` with one case per ladder rung, built from the strategy list in the file header (:25-49), before step 1.
- depends on: SSOC-01 (provides `audit-types.ts`)
- size: ~300 lines moved, ~10 removed / 2 files plus 1 test
- risk: low. Audit tooling. the `RetryOutcome` that SSOC-01 adds makes the "never flip to wrong_*" rule a type.
- verdict: maybe. It runs a few times a year (last code change: the #87 fix on 2026-12-20). The test is the main gain, the reshaping comes with it.

### SSOC-09 What each live script of 150 lines or more keeps and what moves
- kind: misplaced-logic
- where: the 17 scripts below, each opened
- now: The answer to question 1, per script. "Moves" names pure logic a test cannot reach today.

  | Script | Lines | Moves to | Script keeps | Finding |
  | --- | ---: | --- | --- | --- |
  | `social-fb-publish.ts` | 625 | `gate` to fb-lint.ts `checkWeek`, arm and due decisions to src/social/fb-publish.ts, `fridayOf` to fb-groups.ts | argv, lock, `ready()`, CDP `publish()`, notify and alert ledger, file IO | SSOC-02, SSOC-05 |
  | `social-phase-a.ts` | 347 | the per-job pipeline (SOC-04 `selectPost`), anchor resolution and shortfall to phase-a.ts | argv, plan and per-job printing, the placeholder write (SOC-04), summary | SSOC-10 |
  | `social-run-stats.ts` | 208 | the per-line transcript fold (:99-127), `phaseOf`, `add`, `blank` to `src/social/run-stats.ts`, which absorbs `run-stats-render-re.ts` (a 16-line file that exists only so a test can reach one regex) | session lookup, printing | here, maybe |
  | `social-image-lint.ts` | 185 | the file discovery in `collect` (:82-147) to the post layout | sharp row stats, ffprobe, glob, printing | SSOC-11 |
  | `social-render-html.ts` | 175 | `CANVAS` (SOC-09), output names (SSOC-11) | Playwright, the in-page `MEASURE` string, base.css | leave |
  | `social-fb-pool.ts` | 164 | nothing, the deadline rules are `closedBeforePost` and `signupClosesAt` in availability.ts, and tests/scripts/social-fb-pool.test.ts runs the script end to end | query, probe, pool files, printing | leave |
  | `social-repost.ts` | 150 | nothing, it already calls `planRepost` | walk, copy, printing | leave |
  | `social-r2-pull.ts`, `-push.ts`, `-shared.ts` | 187, 150, 175 | nothing, they export their logic and have tests | | leave |
  | `agent-retry-comprehensive.ts` | 1,012 | ladder and classifier to `src/lib/audit/audit-retry.ts` | CDP probe, API fetches, env slicing, IO | SSOC-08 |
  | `audit-prices.ts` | 972 | observers, classifier and report to `src/lib/audit/price-verify.ts` | sampling, concurrency, write | SSOC-06 |
  | `generate-audit-report.ts` | 697 | the tally to a typed `tallyAudit` | the markdown | SSOC-12 |
  | `generate-brand-images.ts` | 595 | nothing, linear canvas drawing, on demand, untouched since 2026-04-28 | | leave |
  | `triage-unverified.ts` | 214 | nothing, `classify` matches free-text agent reasons | | leave |
  | `diff-audit-reports.ts` | 195 | nothing, it parses committed reports whose format is the contract | | leave |
  | `retire-abandoned-rows.ts` | 161 | nothing, the logic is `src/lib/store/abandoned-rows.ts` | | leave |
- target shape: as in the table. For `social-run-stats.ts`: `export function statsFromTranscript(lines: Iterable<string>): Omit<AgentStats, "description">`, `export function phaseOf(description: string): string`, `export function sumStats(rows: AgentStats[]): Omit<AgentStats, "description">` in `src/social/run-stats.ts`, with `RENDER_RUN_RE` moved in.
- steps: per linked finding. run-stats: 1) Move `RENDER_RUN_RE` into `run-stats.ts` and repoint its test. 2) Move the fold and add a test on a three-line transcript.
- pinned by: per linked finding. run-stats: `src/social/__tests__/run-stats-render-re.test.ts` only.
- depends on: per linked finding
- size: run-stats ~60 lines moved / 3 files
- risk: low
- verdict: do for the rows that link a "do" finding. maybe for run-stats (on demand, the script last touched 2026-09-21, `run-stats-render-re.ts` 2026-10-01). leave for the rest.

### SSOC-10 `social-phase-a.ts` `main` after SOC-04: anchor resolution and shortfall
- kind: long-function
- where: apps/scraper/scripts/social-phase-a.ts:66-342 (`main`, 277 lines, 35 branches), :70-96 (anchor), :88 (re-derives the Sunday cutoff), :192-203 (floor and target), apps/scraper/scripts/social-select.ts:83-85, apps/scraper/src/social/phase-a.ts:13-15, :93-106 (`resolveBatchAnchor`)
- now: SOC-04 takes the per-job pipeline (:163-249) out and leaves the placeholder write (:278-328) in the script (SOC-04 governs). What stays still holds two decisions. The `--date` branch re-implements the Sunday rule that `resolveBatchAnchor` owns (`explicitDate === today && now > SUNDAY_NEXT_WEEK_CUTOFF` at :88 against phase-a.ts:100), and exits from inside it. The floor and target classification (:196-203) is written again, without the target half, in social-select.ts:83-85. phase-a.ts's header says "the IO lives in `runPhaseA`", a function that does not exist.
- target shape: In phase-a.ts.
  ```ts
  export function resolveRunAnchor(r: { explicitDate?: string, today: string, now: string }): { anchor: string, skipNextWeek: boolean }   // throws with today's messages
  export type Shortfall = { kind: "ok" } | { kind: "under-target", got: number, target: number } | { kind: "under-floor", got: number, floor: number }
  export function shortfall(got: number, target: number, floor: number): Shortfall
  ```
  `main` keeps argv, the plan listing, per-job log lines, the placeholder write and the summary, ~160 lines (277 less the ~85 SOC-04 takes and the ~30 this finding moves).
- steps: 1) Add `resolveRunAnchor` over `resolveBatchAnchor` and call it. 2) Add `shortfall` and use it in both scripts. 3) Fix the header.
- pinned by: phase-a.test.ts `resolveBatchAnchor` and `isSunday`. Add `resolveRunAnchor` cases for a past date, a non-Sunday and a Sunday past 14:30.
- depends on: SOC-04
- size: ~30 lines moved / 3 files
- risk: low
- verdict: maybe. Small, and worth doing in the same PR as SOC-04.

### SSOC-11 The post-folder file layout is spelled in nine places
- kind: implicit-contract
- where: apps/scraper/scripts/social-render-html.ts:129, :147, :156, apps/scraper/scripts/social-image-lint.ts:84-87, :117-143, apps/scraper/src/social/reel.ts:137-150, :153-180, apps/scraper/src/social/repost.ts:76-86, apps/scraper/scripts/social-repost.ts:89, apps/scraper/scripts/social-prep.ts:80, apps/scraper/scripts/social-caption-lint.ts:24-26, apps/scraper/src/social/variety-io.ts:47-49, apps/scraper/src/social/post-dir.ts:12-25
- now: render-html writes `cover.html` to `cover.jpg` and `event-N.html` to `event-N.jpg` on RedNote, and to `reel/<name>.jpg` on Instagram. image-lint finds them again with its own globs (`reel/00-cover.jpg`, `reel/[0-9][0-9].jpg`, `cover.jpg`, `event-*.jpg`), reel.ts with a third pair, repost.ts and social-repost.ts with a fourth. Nothing ties the writer to the readers. `parsePostDir` validates `{date}/{platform}/{theme}` but has one caller (social-prep). image-lint, caption-lint and variety-io split the path by hand and cast the platform. caption-lint also slices the date out of the path and hands it to `lintCaption` for `RN_NO_URL_FROM` (#132).
- target shape: post-dir.ts gains the layout.
  ```ts
  export interface PostLayout { cover: string, eventFrame: (n: number) => string, eventFrames: string /* glob */, slideOut: (slide: string) => string, coverSlides: readonly string[], rawPhoto: (n: number) => string }
  export const POST_LAYOUT: Record<Platform, PostLayout>
  ```
  Every reader and writer above uses `POST_LAYOUT` and `parsePostDir`.
- steps: 1) Add `POST_LAYOUT` with a test that the render-html name for each slide equals the frame name image-lint reads. 2) Switch render-html and image-lint. 3) Switch reel, repost, social-repost, prep. 4) Replace the three hand path splits with `parsePostDir`.
- pinned by: image-lint.test.ts, reel.test.ts, repost.test.ts, post-dir.test.ts.
- depends on: none. SOC-09 (one canvas table, a must-do in the same work unit) owns `render-html`'s `CANVAS`, and this finding unifies only the file names.
- size: ~25 lines removed / 9 files
- risk: low
- verdict: maybe. Instagram is paused and the names have held since 2026-10-01. Worth it when either render-html or image-lint is next touched.

### SSOC-12 `generate-audit-report.ts` counts with `any` and drops unknown verdicts in silence
- kind: weak-type
- where: apps/scraper/scripts/generate-audit-report.ts:19-35 (reads and `mkdirSync` at module load, `type Row = any`), :71-142 (four bucket types and their `empty*` factories), :150-188 (the same tally written twice, per source and total), :226-243 (the date accuracy formula written twice), :161-162, :182-183
- now: 697 lines, 8 functions, the longest 13 lines. Everything else is top-level statements. The tally is written twice with `(bucket as any)[key]++` behind `if (key in bucket)`, so a verdict the bucket does not name is dropped from every table with no warning. `permanently_unverifiable` in `OccBucket` is the key the #87 fix added for that reason. The "verifiable" denominator is spelled twice.
- target shape: `export function tallyAudit(rows: MergedRow[]): { bySource: Record<string, Tally>, total: Tally, unrecognised: Array<{ event_id: string, field: string, value: string }> }` with `Tally = { dt: Record<DatetimeIssue, number>, occ: Record<OccurrenceIssue, number>, cat: Record<CategoryIssue, number>, px: Record<PriceIssue, number>, recurring: number, events: number }`, and one `dtAccuracy(t: Tally)`. The markdown stays a straight run of `lines.push`. A non-empty `unrecognised` prints a warning section.
- steps: 1) Type the rows with SSOC-01's `MergedRow`. 2) Extract `tallyAudit` and `dtAccuracy` and use them for both the per-source and the total rows. 3) Print `unrecognised`.
- pinned by: tests/scripts/audit-phase4-occurrence.test.ts pins the occurrence table's columns and counts, and nothing pins the other tables. diff-audit-reports.ts parses the output, so compare the regenerated report of the last audit's `tmp/audit-merged.json` byte for byte before and after (that file is not on this machine).
- depends on: SSOC-01 (provides `MergedRow`)
- size: ~40 lines removed / 2 files
- risk: low
- verdict: maybe

### SSOC-13 `FbGroup` keeps two invariants in comments, and `links` reads backwards
- kind: weak-type
- where: apps/scraper/src/social/fb-groups.ts:87-88, :110-118, :416-427, apps/scraper/src/social/fb-lint.ts:65, apps/scraper/src/social/__tests__/fb-groups.test.ts:29, :189-190
- now: `links: boolean` is documented "The group's rules ban any link in the post", but `true` means links are allowed (`if (!g.links)` raises `link-banned`). `utmCampaign` is "null exactly when `links` is false" and `scope` is "`week` exactly when the slot is Monday or Tuesday". Tests pin both, and `groupLink` still checks `!g.links || !g.utmCampaign`.
- target shape: `link: { campaign: string, landing: Landing } | null` replaces `links`, `utmCampaign` and `landing`. `scope` becomes `scopeOf(g)` derived from `slot.day`. `lintFbPost` reads `g.link === null`.
- steps: 1) Fix the `links` comment. 2) Fold the three fields into `link` across the 10 `FB_GROUPS` entries with a codemod. 3) Derive `scope` and drop the two invariant tests, which the type now holds.
- pinned by: fb-groups.test.ts, fb-lint.test.ts
- depends on: none
- size: ~40 lines removed / 3 files
- risk: low
- verdict: maybe. Step 1 is a one-line do.

### SSOC-14 The gates: one finding type and one runner would not serve them
- kind: other
- where: apps/scraper/src/social/caption-lint.ts:156, apps/scraper/src/social/variety.ts:344, apps/scraper/src/social/html-gates.ts:48-52, :103, apps/scraper/src/social/image-lint.ts:238, apps/scraper/src/social/fb-lint.ts:55, :103, apps/scraper/src/social/fb-cards.ts:32, apps/scraper/src/social/fb-photos.ts:30, apps/scraper/src/social/slide-lint.ts:30-36, apps/scraper/scripts/social-caption-lint.ts:22-37, apps/scraper/scripts/social-variety-lint.ts:31-54, apps/scraper/scripts/social-image-lint.ts:159-179
- now: The shapes are `string[]` (caption, variety, image, cards), `string[]` with a `rule:` prefix (FB post and week), `string[]` with a file prefix (photos), `{ level, rule, message }` (html-gates) and `{ axis, severity, message, box, label }` (slide-lint, `-fixed` path only). Each gate runs in its own script, at its own phase, on its own input: DOM measurements, caption text, a post folder, a week folder, an SVG. The only shared code is the 8 to 20 line print, count and exit loop at the end of each script.
- target shape: Keep them apart. A shared runner would need a union input type and would hide which phase a gate belongs to. A shared finding type pays only where a caller reads a finding's parts. That is html-gates, where `level` sets the exit code and already has a type, and the FB gates, where two scripts parse the rule id out of the text (SSOC-05).
- steps: none beyond SSOC-05
- pinned by: n/a
- depends on: SSOC-05
- size: 0
- risk: n/a
- verdict: leave. The FB part is done under SSOC-05.

## Target layout

`apps/scraper/src/social/`, live files only, after SOC-08 and the moves above. The code of SOC-01, SOC-02 and SOC-03 is frozen until P8, and only live files are listed. Flat, as today. A subdirectory split was rejected: about 150 doc and skill references name these paths, and the `fb-`, `variety-`, `availability-` and `reel-` prefixes already group the files.

```
src/social/
  types.ts             theme table, cadence, post.json shape, DateFilter and CategoryFilter unions
  theme-policy.ts      NEW: per-theme selection policy, ScoreContext (SSOC-07)
  query.ts             Supabase read for one theme window, IO only (SSOC-04)
  score.ts             NEW: score signal tables and scoreEvent (SSOC-04)
  select.ts            NEW: selectEvents, Sports Hub quota, category cap (SSOC-04)
  theme-window.ts      NEW: computeDateWindow, dateRangeOf, assertEventsAreFuture (SSOC-04)
  post-history.ts      NEW: cross-post dedup reads over post folders (SSOC-04, then SOC-11)
  phase-a.ts           publish dates, jobs, hard drops, cluster cap, selectPost, resolveRunAnchor, shortfall
  family.ts            family-theme adult drop
  live-music.ts        non-music drops plus the ticket-news door pool and its lift
  live-music-io.ts     SISTIC genre fetch
  availability.ts      AVAILABILITY_RULES per source, theme demotions, dropUnavailable (SSOC-03)
  availability-io.ts   cached page fetch
  event-facts.ts       price verdict, venue rules, Chinese venue names, display formatting
  cover-signals.ts     cover signals and the cover ranker (SOC-08)
  variety.ts           rotation plan and its gate
  variety-io.ts        post folder to PostRecord
  repost.ts            Instagram Saturday repeat plan
  image-enricher.ts    larger hero image, photo fetch (SOC-06)
  post-dir.ts          post folder path parse and POST_LAYOUT (SSOC-11)
  html-gates.ts        DOM measurement rules
  caption-lint.ts      caption limits
  rednote-topics.ts    measured RedNote topics
  image-lint.ts        slide count, flat bands, reel checks
  reel.ts              reel frames and ffmpeg
  reel-audio.ts        track pick, mux, ledgers
  run-stats.ts         transcript fold and RENDER_RUN_RE (SSOC-09)
  fb-groups.ts         group registry, post day, link, fridayOfWeek
  fb-pool.ts           weekend and week windows, pool rows
  fb-lint.ts           post parse, ReadyPost, FbFinding, checkWeek, per-post and week rules (SSOC-05)
  fb-schedule.ts       publish clock, repost gap, Outcome, PostState (SSOC-02)
  fb-publish.ts        NEW: planArm, planDue (SSOC-02)
  fb-history.ts        earlier week folders (with an explicit schedule kind), disarm, armSchedule
  fb-cards.ts          list card HTML and validation
  fb-photos.ts         photo list validation
  fb-page-state.ts     group page verdict
```

| Current file | New path | Change |
| --- | --- | --- |
| `types.ts` | `types.ts` | `dateFilter`, `categoryFilter` typed. `Audience` moves in from query.ts |
| `query.ts` | `query.ts`, `score.ts`, `select.ts`, `theme-window.ts`, `post-history.ts`, `live-music.ts`, `event-facts.ts` | split (SSOC-04) |
| `phase-a.ts` | `phase-a.ts` | gains `selectPost` (SOC-04), `resolveRunAnchor`, `shortfall` |
| `family.ts` | `family.ts` | unchanged |
| `live-music.ts` | `live-music.ts` | gains the ticket-news door pool |
| `live-music-io.ts` | `live-music-io.ts` | unchanged |
| `availability.ts` | `availability.ts` | rule table (SSOC-03) |
| `availability-io.ts` | `availability-io.ts` | unchanged |
| `event-facts.ts` | `event-facts.ts` | gains display formatting |
| `cover-signals.ts` | `cover-signals.ts` | gains the ranker from `ps/covers.ts` (SOC-08) |
| `ps/covers.ts` (ranker part) | `cover-signals.ts` | SOC-08 |
| `variety.ts` | `variety.ts` | unchanged |
| `variety-io.ts` | `variety-io.ts` | uses `parsePostDir` |
| `repost.ts` | `repost.ts` | uses `POST_LAYOUT` |
| `image-enricher.ts` | `image-enricher.ts` | gains `fetchPhoto` (SOC-06) |
| `image.ts` | `image.ts` | unchanged. `downloadImage` keeps only frozen callers and stays where it is (SOC-06), the rest frozen (SOC-01), P8 decides |
| `post-dir.ts` | `post-dir.ts` | gains `POST_LAYOUT` |
| `html-gates.ts` | `html-gates.ts` | unchanged |
| `caption-lint.ts` | `caption-lint.ts` | unchanged (SOC-10 exports the section parser) |
| `rednote-topics.ts` | `rednote-topics.ts` | unchanged |
| `image-lint.ts` | `image-lint.ts` | unchanged |
| `reel.ts` | `reel.ts` | uses `POST_LAYOUT` |
| `reel-audio.ts` | `reel-audio.ts` | unchanged |
| `run-stats-render-re.ts` | `run-stats.ts` | renamed, gains the transcript fold |
| `fb-groups.ts` | `fb-groups.ts` | `link` field, `fridayOfWeek` |
| `fb-pool.ts` | `fb-pool.ts` | imports formatting from `event-facts.ts` |
| `fb-lint.ts` | `fb-lint.ts` | `FbFinding`, `ReadyPost`, `checkWeek` |
| `fb-schedule.ts` | `fb-schedule.ts` | `Outcome`, `PostState` |
| (none) | `fb-publish.ts` | new, from `scripts/social-fb-publish.ts` |
| `fb-history.ts` | `fb-history.ts` | explicit schedule kind |
| `fb-cards.ts` | `fb-cards.ts` | unchanged |
| `fb-photos.ts` | `fb-photos.ts` | `FbFinding` return |
| `fb-page-state.ts` | `fb-page-state.ts` | unchanged |

## Leave as is

- `scoreEvent` and `selectEvents` bodies (query.ts:269-433, 21 and 28 branches): each branch is a documented, measured rule. They move (SSOC-04) and take a context object (SSOC-07), and their logic stays.
- `computeDateWindow` (query.ts:777-869, 93 lines): one switch on the date filter. SOC-07 owns its arithmetic.
- `checkVariety` (variety.ts:344-431, 48 branches, depth 5): one gate, its rules in order, one message each. Splitting it into rule functions adds names without removing state.
- `lintCaption` (caption-lint.ts:156-249, 32 branches): a limits table plus three platform branches. The threads and facebook branches only lint historical captions.
- `readPostRecord` (variety-io.ts:44-102, 31 branches): the one boundary parse of a post folder. SOC-10 and SOC-11 take its duplicated parts.
- `narrowCandidates` and its hard-drop predicates (phase-a.ts:268-542): already a rule list of named predicates.
- `publish()` in social-fb-publish.ts (:251-421, 171 lines): a linear browser script over Facebook's DOM. Only a real Chrome can test it, so splitting it moves selectors without giving a test more reach.
- `runEval` in agent-retry-comprehensive.ts (:338-504, 167 lines): mostly one string evaluated in the page.
- `extractEventbrite` and `extractGenericFromHtml` bodies (audit-prices.ts:253-355, :517-618): ordered fallbacks. They move unchanged under SSOC-06.
- `classify` in triage-unverified.ts (:81-129, 34 branches): substring tests over free-text reasons that Phase 2 agents write. The input is prose.
- `main` in retire-abandoned-rows.ts (:74-159): flag checks and printing over `retireAbandonedRows`.
- `generate-brand-images.ts` (595 lines): linear canvas drawing, on demand.
- The R2 scripts, `social-repost.ts`, `social-render-html.ts`: IO shells over tested functions.
- `fb-groups.ts` (574 lines): the `FB_GROUPS` registry is data. Every function is under 10 lines.
- `ps/covers.ts` (1,075 lines): only `CoverSignals` and `rankCoverTemplates` (:1011-1055) are live, and SOC-08 moves them. `pickCoverTemplate` and `assignCoverTemplates` (:1057-1075) are called only by tests, are frozen under SOC-08 and stay where they are. `COVERS` is a `Record<string, ...>`, so `keyof typeof COVERS` is `string` and the ranker's return type promises nothing. SOC-08's typing against `COVER_TEMPLATES` fixes that. The renderer is the `-fixed` path (SOC-12).
- `createEventSlide` (image.ts:326): not live. Its callers are `templates/*.ts` and `layouts/card.ts`, which are frozen under SOC-01 and SOC-02, and P8 decides them.
- `lintSlide` (slide-lint.ts:150): not live. Its only caller is `render-harness.ts` on the `-fixed` path. It is frozen under SOC-12, and P8 decides it.

## Could not check

- Read in outline and at the cited lines only: `reel.ts`, `reel-audio.ts`, `event-facts.ts`, `image-lint.ts` (`lintPostImages`), `html-gates.ts` (`lintHtmlSlide`), `live-music.ts` (`dropNonMusicShows`), `repost.ts` (`planRepost`), `rednote-topics.ts`, `image-enricher.ts`, `fb-pool.ts`, `fb-cards.ts`. None is over 80 lines or 25 branches except as listed above.
- Scripts under 150 lines were not read beyond the passages cited: `social-prep.ts`, `social-fb-cards.ts`, `social-fb-photos.ts`, `social-reel.ts`, `audit-seed-rules.ts`, `audit-dump-rules.ts`, `dump-audit-sidecars.ts`, `split-sistic.ts`, `merge-audit-results.ts`, `backfill-category.ts`, `retire-non-sg-eventbrite.ts`. `social-select.ts` (149 lines) was read for SOC-04 and SSOC-10.
- No test was run.
