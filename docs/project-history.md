# SG Today — features, improvements and fixes

This document lists, by feature, what SG Today has built, improved, fixed and refactored since the first commit (2026-04-04, up to the PR #68 merge on 2026-10-01, plus the 2026-12-20 defect sweep).

Each entry gives:
- what the feature or change is,
- why it was made (the incident or number behind it, where there is one),
- when it landed,
- the commits or PR to read: `git show <hash>`.

For how something works today, the authority is the doc that `CLAUDE.md` points to ("Where the detail lives").

Sections:
1. [New features](#1-new-features)
2. [Improvements](#2-improvements)
3. [Bug fixes](#3-bug-fixes)
4. [Refactors and architecture](#4-refactors-and-architecture)
5. [Security](#5-security)
6. [Infra, CI and tooling](#6-infra-ci-and-tooling)

---

## 1. New features

### Website — pages and surfaces

- **Home feed.** A Next.js 15 home page with search, date pills, category tabs, event cards and time-of-day sections.
  - Expired events drop off. Events with no end time expire 3h after they start, using the server clock.
  - A Past Events tab keeps ended events reachable.
  - 2026-04-04/05 · `3ecfd55e`, `156fba6c`, `9e022c4d`, `20e741ab`.
- **Search.** Global search across categories, kept in the URL.
  - Later it combines with the selected category (AND), and ended events stay in results, greyed out.
  - 2026-04-14 → 09-12 · `6397f2fe`, `a966368e`, `6ab06a5a`, `5c98b15d`.
- **`/exhibitions` page.**
  - A classifier sorts exhibitions into indoor/outdoor, and cards show one of 5 time states.
  - A home-page rail (capped at 8), plus "Last chance" and "Recently ended" sections.
  - Chip and visit-date filters synced to the URL, and its own SEO pages.
  - Later: in-place search (no bounce to home), breadcrumbs, a source-name fallback on cards, and a pagination fix.
  - 2026-05-01 · `f6d418de`, `842aa7b2`, `673cb774`; PR #47.
- **`/concerts` page.**
  - Concert listings with on-sale and sold-out data, filters, and four SEO surfaces.
  - A home-page concert rail, a stadium block, and ticket-release "ladders" tracked for Sports Hub and Kallang, shown as badges.
  - The rail follows search.
  - 2026-09-03→06 · PR #64 (issue #60) · `6a63830c`, `233cc863`, `4acb5b37`, `bbe64d90`, `f2760197`, `d8dd08b4`.
- **Date filters.**
  - Today, Weekend, This Week and Next Week, as Mon–Sun calendar weeks.
  - Multi-day views group events by date.
  - On a Sunday, Weekend shows only Sunday.
  - 2026-04-19/21 · `97342923`, `9cac0113`, `23895c2b`.
- **Chinese UI.** English at `/`, Chinese at `/zh`, with hreflang, translated long-form pages and 24h times.
  - 2026-05-06/10 · PR #28, PR #29 · `7e229328`, `b60f39b6`.
- **SEO and static pages.**
  - An SSR home page, sitemap, robots and JSON-LD.
  - 36 pre-rendered date × category pages (`/events/[date]/[category]`), later 40.
  - `/about`, `/faq`, `/contact`, `/privacy`, RSS and `/llms.txt`.
  - Social profile links (Facebook, Instagram `@sgtodaysg`) come from one `lib/social-links.ts`, which also feeds `sameAs` (06-29, `5df11e67`).
  - 2026-04-12/18, 04-28→30 · `1e9b10ce`, `52d132e5`, `55a5f10b`, `2db1f43a`, `dcabb379`.
- **"Open Today".** A section for all-day events and exhibitions, with live open/closed status from museum hours.
  - 2026-04-08 · `59fdfdd2`, `4496c90e`, `1347e4fe`.
- **Calendar export.** Google Calendar and ICS export from any event.
  - 2026-04-24 · `34929220`.
- **Date-range picker.** Pick any `from`/`to` range, from today to today+30d.
  - The inline calendar is shared with the exhibitions visit-date picker, and the markdown twin honours the range.
  - 2026-07-05→07 · PR #46 · `e1480d19`, `a950389e`, `0bb105a5`.
- **Markdown for AI agents.** `Accept: text/markdown` returns a markdown version of a page (`/api/md`, `Vary: Accept`).
  - Plus RFC 8288 Link headers and Content-Signal in robots.txt.
  - 2026-05-07 · PR #35 · `b0f3ae85`, `473bbab7`, `1ef4038d`.
- **Feedback and "report an issue".**
  - A `/feedback` form with attachments, sent through Resend.
  - A bottom sheet on every card to report a wrong date, time, venue or price, or a cancellation.
  - 2026-04-12/21 · `fd955673`, `333adb9d`.

### Event data

- **Recurring events.**
  - An `event_occurrences` table with one occurrence parser that has three modes: explicit, recurring and grouped.
  - A classifier decides when to generate occurrences, with a DeepSeek fallback.
  - `getEvents` became a dual-path query.
  - Later: `schedule_pattern` (schema.org Schedule) drives the card text and JSON-LD `eventSchedule`.
  - 2026-04-18, 06-21 · `7fafaae4`, `a4b8c3ff`, `4a37c12d`, `8a19454a`, `01fdbf82`.
- **Sources.** One thin scraper per source, 15 active today.
  - Launch set (04-04): Eventbrite, Meetup, Visit Singapore, SISTIC, NLB, NParks, Gardens by the Bay, National Gallery, OnePA, Sports Hub, Esplanade, Sentosa, Mandai, Zouk.
  - Added later: lu.ma (06-19) and heritage.sg (06-19, since disabled).
  - `35291c4e`, `abe734b3`, `6225a30a`, `7eaf7ce2`, `f7512f99`; PR #39 (`572b1011`, `965b8943`).
- **Price on every event.** Price extraction per source, with `is_free` and free-admission detection.
  - Covers NParks detail pages, Esplanade, Mandai, VisitSG, Eventbrite `ticket_classes` (fee excluded), OnePA and SISTIC public tiers.
  - 2026-04-29 → 09-30 · `9abafc59`, `902e83dd`, `7bcc7c05`, `331be318`, `ea21d1c4`.
- **Tech category.** The eighth category, tagged on top of the existing ones (78 of 91 matches were already workshops).
  - Keywords were tuned against 1,459 live events to avoid hits like "dress code" and "Cloud Forest".
  - 2026-08-17 · PR #58 · `a0e54e6c`.
- **Affiliate tagging.** Eventbrite (`aff=sgtoday`), Klook and UTM parameters are added at upsert.
  - Audit 2026-10-05: no commission is earned — `aff=` is Eventbrite's organizer attribution code, no source emits klook.com URLs, and SISTIC is UTM only. See `docs/marketing/strategy/overview.md` §6.2.
  - 2026-04-24 · `f4cc008f`.

### Self-healing data pipeline

- **Learning loop for categories and prices.**
  - `category_keywords` is learned from DeepSeek corrections; `price_patterns` and `raw_price_text` were added.
  - Fallback rows are flagged `extraction_fallback` and audit findings `audit_flagged`.
  - A fix applies at confidence 70 and a rule activates at 80. Low-confidence rules are saved inactive for review.
  - 2026-05-02 · `c249876a`, `c3dad636`, `d803f05f`.
- **Self-healing date rules.**
  - A `date_format_rules` table and a validator catching midnight-UTC, inverted ends and expired dates.
  - A DeepSeek auto-fix decides whether a fix is reusable or one-off, and a digest email reports it.
  - Rules are learned and applied automatically.
  - 2026-04-07 · `7d4facd0`, `376077bd`.
- **Daily digest email.** One email per run, covering:
  - per-source results, failures and zero-found sources;
  - DeepSeek calls and token cost;
  - rule-save failures, zero-streak days and abandoned rows.

  Lists are tables with highlighted numbers.
  - 2026-04-07 → 09-02 · `7d4facd0`, `93d42999`, `457e873e`, `05fa3e77`.

### Admin panel

- **Review queue.** Shows the raw text and the DeepSeek attempt, with a correction form.
  - A rule editor with a Test button; save for one event or as a reusable rule.
  - Later: an explicit Approve button, recurring events shown from their occurrences, and cancelled/duplicate rows hidden.
  - 2026-04-07/09 · `376077bd`, `e079fcc3`; `86336e23`.
- **Runs page.** Session grouping, extraction stats, a date-range filter, a manual DeepSeek run on up to 20 failed events, and a session AI audit.
  - 2026-04-12 · `fd955673`, `9af503fa`, `94e420a6`.
- **Rules, keywords and price-pattern pages.** Toggle, delete and group rules.
  - Inactive auto-rules are shown, and each rule's evaluated example is displayed.
  - 2026-04-09 → 06-25 · `e6f3ec93`, `81bf4543`, `220673b7`; PR #44.
- **Scrapers page.** Each source's cron cadence, read from the shared schedule.
  - 2026-04-28, 05-10 · `974ec3d9`, `70abbbd0`.

### Social media

- **`/sg-today-weekly-batch`.** The whole week in one run:
  - **Phase A** selects events serially, so the cross-post dedup penalty works.
  - **Phase B** runs one designer per post in parallel.
  - **Phase C** writes the Facebook Page and Group captions, which reuse the IG reel (`166a175f`).
  - **Phase D** is a mandatory independent audit with a fix loop.
  - Each theme writes to its own publish-date folder. The cadence is seven themes: next-week Sun, week-preview Mon, tech Tue, family Wed, live-music Thu, friday-night Fri 08:00, weekend-essentials Fri 17:30.
  - 2026-06-07, 06-22, 08-28 · `93d50f3e`, `de4d4436`, `2d252b5f`, `d172d08f`.
- **`friday-night` theme (Fri 08:00).** What's on that evening, from 17:00 to midnight, in every category.
  - Why: on a Friday the `weekend` window starts on Saturday, so no post ever covered Friday night.
  - The window stops at midnight because date-only listings are stored at 00:00. A later end would let Saturday's all-day events in as "tonight".
  - Target 12 RN / 10 IG, floor 8 / 6, because one evening is a thin pool. A theme-scoped +2 `nightOutBonus` lifts night-out titles.
  - IG slot Fri 08:00; the reel audio pool is borrowed from `live-music` and `weekend-guide`.
  - 2026-10-09 · `0ee43d92`.
- **Direct-design slides.** The default since 2026-09-30.
  - The model writes each slide as HTML from one template thumbnail per event.
  - `social:render-html` screenshots it in Playwright and runs gates: off-canvas, clipped text, overflow, text under 18px, upscale over 2×, missing URL or index.
  - An auditor verifies every sourced fact in `_facts.json`.
  - New `social:select` and `social:prep` scripts.
  - PR #68 · `96472ab8`, `edf3613c`, `13c54a6b`, `f65863fc`.
- **Instagram auto-publisher.** A Cloudflare Durable Object worker posts reviewed reels at their slots with no human in the loop.
  - Weekly token rotation, failure alerts, a stuck-post sweep, and `pnpm ig:queue`.
  - 2026-08-26/31 · `9be14741`, `e2641d62`, `3d529a7d`, `55875388`, `05630fc8`.
- **RedNote publisher.** `/sg-today-social-publish` drives the XHS web composer over CDP and arms XHS's own 定时发布 timer at the theme's slot.
  - It began as a draft-only publisher for every platform and was narrowed to RedNote.
  - It can replace a scheduled note and edit a published one.
  - 2026-05-13, 08-28, 10-01 · `c3872bc7`, `ab07e65c`, `69f3476f`.
- **R2 asset sync.** `social:r2-push` and `social:r2-pull` move JPGs, MP4s and `post.json` to Cloudflare R2; `caption.md` stays in git.
  - 2026-05-19 · `c0691b73`, `64dac497`, `a62c6e21`.
- **Post generator → skills.**
  - Started as a generator using the Claude API and sharp/canvas.
  - Switched to skills that write the text in-session: `/sg-today-rednote` and `/sg-today-instagram`.
  - 2026-04-24 · `2a97653b`, `ae9de546`, `8f000aed`.
- **Instagram/Facebook reels.** 1080×1920 H.264 reels assembled with ffmpeg crossfades, named `reel-{date}.mp4`.
  - A royalty-free audio bed per theme, from a pool.
  - 2026-07-05, 08-10, 08-28 · `cec5ea61`, `6f30a50d`, `8dc21079`, `7cc3406b`.

### Ops and quality tooling

- **Self-hosted image proxy** at `img.sgtoday.sg`. A Cloudflare Worker that resizes and converts images to WebP (a 452 KB PNG becomes 74 KB).
  - Cloudflare Pages' free tier doesn't resize in `/_next/image`.
  - 2026-04-29 · `e24b4481`.
- **Event data-quality audit.** `/sg-today-event-audit` checks date, occurrences, category and price in one pass, using AI sub-agents.
  - Results are written to `docs/audits/`.
  - 2026-04-13 → 04-29 · `b6e4400a`, `d177ecaf`, `79bfb963`.
- **Local shadow-Supabase audit.** Measures accuracy against frozen code and rules without touching prod, with `SKIP_DEEPSEEK`.
  - 2026-05-02 · `d4456c78`, `c089747c`.
- **Golden HTML fixtures.** Saved HTML pages for 8 sources, to catch changes in a site's markup in CI.
  - 2026-06-21 · `62206727`, `b9f8ff75`, `bc24eb47`.
- **Dev-only `mockDate`.** Overrides "now" in SGT to test time-dependent views.
  - 2026-04-19 · `7cd84c5b`.

---

## 2. Improvements

### DeepSeek token and cost savings

- **`max_tokens` on every call.** One GBTB event burned 10,750 output tokens (36% of the day's spend) with no ceiling.
  - Truncation is now told apart from a transport failure.
  - 2026-09-04 · `506e323b`, `9ff5dda7`.
- **One global throttle, timeout and retry, in-flight dedup.** Calls are spaced 1s apart, aborted after 30s, and retried up to 2 times.
  - An audit had hung for 30+ minutes on bare `fetch()`.
  - 2026-05-03 · `1b4b97c1`, `8f941972`, `0c43619e`.
- **DeepSeek answer caches.** `deepseek_date_cache` and the category cache, so the same text is not re-billed.
  - Added after two runs 3h apart made identical 19-call breakdowns (05-05, `96b07da6`, `34057d4d`).
  - Confirming answers are cached, not only corrections: 247 of 278 suspicious events (89%) had no cache row and were re-billed every run (08-10, `cba00372`).
  - Longer TTLs: category one year (74.5% of rows had been past the 30-day TTL), date 60 days. The next run made 1 real call where the previous made 9, or 27,302 tokens (08-10/14, `d51c4aab`, `897cf602`).
  - Negative answers are cached too; the date cache had never stored a null. A normalised-title fallback key catches Eventbrite re-listing under new IDs and OnePA's date-stamped titles (08-24, 09-04/05, `32362a3e`, `386a8a8f`, `b747b256`).
- **No reasoning for category batches.** Category calls send `thinking: {type: "disabled"}`.
  - Output fell 95–96% with quality unchanged.
  - `reasoning_effort: "low"` was not a substitute.
  - 2026-09-04→06 · `d9ed5385`.
- **Inline autofix instead of a post-scrape cron.** Fixes happen in the scrape itself, and the 5:00 AM cron was removed.
  - 2026-05-03→05 · PRs #15–#22, `d71674c9`.
- **Reasoning on date calls only for text shapes that need it** (`lib/date-thinking-policy.ts`).
  - With reasoning off, a single date or plain range was right 12/12, but a multi-date list only 8/12 and a list-of-ranges 0/6, at confidence 90–95. Those wrong answers would have been written.
  - Cheap mode is opt-in per shape, and anything unrecognised gets reasoning.
  - 2026-09-06 · `3d4780a6`.
- **Scrape once a day.** A second daily pass roughly doubled DeepSeek and Supabase traffic for little fresh data.
  - 2026-05-07 · PR #34 · `63758638`.
- **Rule learning opt-in; date fix in two phases.**
  - Generating a rule inside the date call caused timeouts that lost the date itself: two shapes timed out with the rule and answered in 12.2s and 20.3s without it.
  - Phase 2 runs only when the model reports `rule_feasible`.
  - 2026-08-10/14 · `ec034b1d`, `066b3e8e`, `7afeecfc`.
- **Price-ask memory.** A snippet is not re-asked for 30 days.
  - Before this, one event was answered twice in a row (2,903 then 2,851 tokens) and nothing was saved.
  - 2026-08-11 · `001a234b`, `ea9b7327`.
- **Bounded-parallel autofix loops.** 9 timed-out sequential calls had cost about 45 minutes of wall-clock time.
  - 2026-08-10 · `777c989b`.

### Data accuracy

- **Better dedup.**
  - Cross-source matching by canonical URL (title similarity missed "Tulipmania").
  - Canonical organisers outrank syndicators like VisitSG.
  - Dedup keeps the row the source still lists.
  - 2026-04-29, 06-20, 09-05 · `99affbd8`, PR #40, `e879c0d1`.
- **Category keyword learning overhaul.**
  - DeepSeek now picks a reusable anchor phrase: 73.2% of the old anchors matched only one event.
  - Matching uses word boundaries, and the keyword table is paged.
  - 2026-08-10/11 · `c7d5fa1f`, `73e5e415`, `e0fb4b80`.
- **Learned rules checked before they persist.** A rule must round-trip at least 2 of 3 historical rows, which blocks "rule poisoning".
  - 2026-06-21 · `a9360635`.
- **SGT time through one Luxon wrapper** (`lib/sgt-time.ts`). This ended a run of hand-written UTC/SGT bugs.
  - 2026-06-21 · `b52b8e1a`, `749ba689`.
- **Shared price base** (`_price-base.ts`), used by both the scrapers and the audit verifier.
  - The verifier had falsely flagged 20 Sports Hub prices.
  - 2026-06-21 · `0349e588`, `f02c817f`.
- **Typed JSON-LD parser** that catches placeholder dates (year ≤ 1, ≥ 2099, far-future midnight).
  - 2026-06-21 · `578b149f`.
- **Hi-res social images and whole Chinese venue names.**
  - Meetup and NParks images are upgraded to their originals.
  - `VENUE_ZH` translates whole venue names instead of halves.
  - 2026-09-30 · `4721b944`, `a83466fe`.

### Scraper reliability and observability

- **One daily scrape + dedup job.** Dedup runs in-process after the scrape (`lib/run-daily.ts`), even if the scrape throws, and the job exits 1 on any failure.
  - GitHub had delayed the scrape trigger by 7h26m and dropped the dedup trigger.
  - 2026-08-15/28 · `f3fc49d0`, `103c7ea3`.
- **The daily scrape is started by a Cloudflare cron.** `workers/scraper-trigger` dispatches the run at 03:00 SGT. Its 05:00 watchdog re-dispatches and emails when no run exists, or when a run is still queued after 30 minutes. scraper.yml keeps a 03:41 schedule only as a backup, and a guard job skips it when another run already exists.
  - No digest arrived on 2026-12-08: Actions never fired the schedule (an incident on 12-07, after a week of 5–20h delays and a dropped run on 12-03).
  - 2026-12-08 · `2abca643`.
- **Silent-failure alerting.**
  - The digest counts each source's consecutive dry days and escalates the subject line.
  - `recordFetchFailure` stops a 403 looking like an empty listing.
  - Parser structure breaks are reported.
  - 2026-08-24/26 · PR #59 · `457e873e`, `f5a3d5ba`.
- **Every digest warning line carries its history.** Each fetch failure and structure warning ends "NEW since the last run" or "N days running". A fetch failure also lists its new urls first and counts the ones that went away, and a "Cleared since the last run" block names what stopped. Each run's signals are stored in `scrape_health_snapshots`. The 404 heading now says "not live: withdrawn, or not published yet".
  - The same esplanade 404s and luma ceilings arrived every morning, and an unchanged line read exactly like a new break.
  - 2026-12-08 · `80bebea3`.
- **The digest health section leads with a summary.** Each signal gets one plain-language line: what broke, what the parser saw, how long it has run, and the fix. Lines sit under "⛔ Needs action" (exactly the set that makes the subject ACTION REQUIRED), "⚠️ Watch" or "✅ No action needed". Selectors, samples and urls follow under "Details". Upstream ceilings collapse to one line per source, and one-line signals are stated once.
  - The 2026-12-15 section opened on a selector name and a raw sample, then three luma ceilings and seven esplanade urls. One item needed a fix and three needed nothing, all at the same weight, and the reason had to be pieced together from three lines.
  - 2026-12-15 · `b75b223f`.
- **A digest warning back after a clear run says RECURRING, not NEW.** It reads "RECURRING: reported on N of the last M days, last before today on YYYY-MM-DD" (30-day window), and a streak that has broken before adds the same clause.
  - The 2026-12-16 digest called onepa's token 403 "NEW since the last run", though the same url had 403'd on 12-13. "New" only looks back to the last clear run, and onepa (behind Imperva) has had 18 zero runs in 155 since August.
  - 2026-12-16 · `26c5b52b`.
- **The digest headline blamed the wrong source.** It read "dry 3+ days" for every zero source whenever the subject escalated, so structure warnings turned a 1-day natgallery zero into "dry 3+ days: natgallery". It now names only sources past the threshold, and otherwise the cause that escalated.
  - 2026-10-13 · `7ad3d639`.
- **Fetch hardening.** `politeFetch` has an abort timeout, and a malformed DeepSeek reply returns null instead of crashing the source.
  - 2026-07-07/12 · `27d21c9a`, `f524ef5b`.

### Social post quality

- **Caption limits enforced by `social:caption-lint`** instead of left to prompts. RedNote: ≤ 10 tags and no `#SGToday`.
  - 2026-08-28, 05-11 · `26d38783`, `166a175f`.
- **RedNote targeting.** Chinese-friendly events get priority, and titles are translated.
  - 2026-05-08 · `13bc536d`, `2f2914e0`.
- **The live-music theme is music only.** SISTIC events with a non-music genre are dropped.
  - 2026-09-30 · `250c04de`.
- **Signal-driven cover choice**, assigned in Phase A so parallel designers don't all converge on one style.
  - 2026-07-04 · `ec860b9b`.
- **Opus designs, Sonnet audits.**
  - The designer agent runs Opus 5.5 and the auditor Sonnet 5.5, both at medium effort.
  - In a side-by-side run, Sonnet's designs were visibly weaker but its audits were as sharp.
  - 2026-10-01 · `a78d8e7e`.
- **Headlines use the theme's own words** (`rednoteTitleHint` / `instagramTitleHint`), never a frame drawn from the picks.
  - 2026-10-01 · `9aae7de7`.
- **Phase A drops online, cancelled, full and adult-audience picks from the source page.** The 2026-10-11..16 batch shipped 20+ such picks to designed slides before the audit caught them.
  - New `availability.ts` signals:
    - Eventbrite and Meetup: structured online attendance.
    - Meetup: a non-empty waitlist.
    - NLB: "programme has been cancelled", "Registrations are fully booked!" and "Event not found".
  - The family theme also drops NLB programmes whose audience list has no child tier, and stated 16+ age floors (`family.ts`).
  - `narrowCandidates` drops "| Online Event" titles and "Meet Investors" pitches.
  - 2026-10-09.
- **P×S template catalog, then a full code library.**
  - Started as 16 photo treatments × 14 style examples, with a five-axis self-audit.
  - Became 29 functions covering all 210 combinations, with a geometry gate.
  - Since replaced by direct design.
  - 2026-05-13, 09-19 · `34d9fc7a`, PR #65.
- **A repost-gap post goes up just after its gap instead of sitting the week out.**
  - On the week of 2026-12-07, FB groups #1 and #14 were skipped: their Saturday slots fell 1 and 8 minutes inside the All About network's 10-day gap.
  - `--arm` now moves such a post to 5 minutes after the gap (`publishAtAfterGap`), on the same day and before 5.45pm. Otherwise it still refuses.
  - 2026-12-10 · `8ad5c4ce`.
- **The All About network's FB lists go up on Wednesday, due by Thursday.** The network (#1, #14–16) rewrote its rules by 2026-12-15: "For events, send it in days or weeks before, never hours before", and "On a Friday evening it waits behind a few hundred others".
  - #16 (Thu 3 Dec) and #15 (Fri 4 Dec) were still pending on 10 Dec, after their weekend. The repost gap had twice pushed #1's weekend list to Saturday morning (31 Oct, 12 Dec).
  - All four now have a Wednesday slot and `postBy: "thu"`. `postDate` skips a week whose gap runs past Thursday, and `--arm` refuses a later `- Post on:` date (`postByError`). Each group posts about every two weeks.
  - 2026-12-15 · `c683a511`.
- **A missed FB post no longer holds its group back.** The pool counted the repost gap from last week's `- Post on:` lines, so on the week of 2026-12-14 it skipped #14 for a Sat 12 Dec post that was missed (the Mac was asleep) and never went up.
  - It now uses `lastPostedDate`, which reads every earlier week's results and shares its loader with `--arm` (`fb-history.ts`).
  - 2026-12-15 · `c683a511`.
- **Phase A drops events a reader cannot attend even when the page says "open", and backfills select the same way.**
  - The 2026-12-13..19 batch designed a hackathon whose Luma copy said "Sign-up deadline: December 13" (post on the 15th), two HFPG learning journeys marked "[Closed event (OGP + partners)]", and a paid 15–19 youth course in the family post.
  - `availability.ts` now reads the Luma deadline (year from the event's own startDate), the closed-event notice, and Eventbrite "suitable for youths aged N to M" as a minimum age.
  - `social:select`, used for backfills, had passed no publishDate and no adultAudience, so it offered picks Phase A drops; both scripts now share `availabilityOpts`.
  - 2026-12-12 · `b4d88ba1`, `8a4a3402`.

### Website performance, SEO and UX

- **Fewer image variants.** Cards request 2 widths at 1 quality instead of up to 10 variants.
  - Plus a switchable resize backend (Photon or Cloudflare Images), after 16 of 19 cold resizes failed on Free-plan limits.
  - 2026-09-28 · PR #67 · `9219fdb4`, `43132190`.
- **AI-SEO.**
  - Canonical URLs, an AI-bot allowlist, and full JSON-LD (Organization, WebSite, FAQPage, Event, Breadcrumb).
  - x-default hreflang.
  - Structured data no longer claims availability nobody checked.
  - 2026-04-28→30, 07-05, 09-03 · `55a5f10b`, `b68710d4`, `e546e06f`.
- **Admin list pages are paged** past the 1000-row PostgREST cap, with a shared Pager component.
  - 2026-08-10→13 · `57dfda80`, `08b81ab2`, `09b33950`.
- **Image and render performance.**
  - LCP priority and srcset trims.
  - `next/image`, `next/link` and memoised components.
  - `@next/third-parties` for GA4.
  - 2026-04-13, 04-29 · `eabcc104`, `e24b4481`.
- **Analytics.**
  - GA4 events, conversions and share UTMs.
  - SPA `page_view` on client navigation.
  - Consent Mode v2: analytics is denied by default in the EU/EEA/UK/CH.
  - 2026-04-24, 04-30, 07-05 · `6ff954b6`, `7005f0ac`, `52f79156`.
- **Mobile filter UX.**
  - A sticky filter bar with mobile dropdowns and a "More" menu for overflow pills.
  - A loading indicator and scroll-to-top.
  - 2026-04-22/29 · `5f84fd51`, `13c93a77`, `bfa3db87`.

---

## 3. Bug fixes

These are the fixes with a real incident behind them.

### Wrong dates or times shown

- **A stale event in a social post.** The 05-20 post included a Mon 18 May event, from three stacked window bugs.
  - The window is now clamped to the release date, and `assertEventsAreFuture` is mandatory.
  - 2026-05-19 · `8faf53d5`, `dbdaeff5`.
- **Mandai: 13 of 14 rows wrong.** "20 Jun & 4 Jul 2026" was parsed as year 2004, and 5 cards weren't events at all.
  - 2026-05-01 · `2a4ef5ed`, `8cb84273`.
- **SISTIC dates one day off.** Enrichment read the date in UTC; measured accuracy was 99.5% after the fix.
  - 2026-04-19 · `8e77a2a7`, `2761276c`.
- **Sports Hub concerts a day late.**
  - A literal `Z` turned SGT midnight into the next day's midnight. 14 concerts were a day late, with no time.
  - 2026-06-21→23 · PRs #41/#42 · `add33bc3`, `f46ecdff`.
- **SISTIC concerts leaked into weekend filters.** `publish_end_date_time` (a listing-expiry time, around 07:59 the next morning) was used as the end time.
  - 2026-04-28 · `adcc1eca`.
- **SISTIC year+1 on 25 events.** The structured `start_date` was ignored.
  - 2026-06-21 · `4d9ccaf7`.
- **Sports Hub concerts at midnight.** The concerts sat at midnight despite JSON-LD saying 20:00, and some showed up in the exhibition rail.
  - 2026-05-21 · `49c7da6e`, `a593bedb`.
- **Sentosa showed "4:06 am" on every card.** `+08:00` was appended to a `Z` timestamp, giving an invalid date.
  - 2026-06-17 · `c915bc4d`, `cf9e5d41`.
- **Post date range from the wrong events.** It was computed from the 3× candidate pool instead of the picks.
  - 2026-09-30 · `626ece7c`.
- **"12:00 am" leaking onto exhibition cards.** The midnight check used UTC; midnight placeholders now show the date.
  - 2026-04-28, 09-04 · `f55b8dcf`, `066afd2b`.
- **Invented 23:59 end times.** "8:00 pm – 11:59 pm" on The Weeknd; 9 of 24 future rows were affected.
  - 2026-09-04 · `1d700baf`.
- **Invented weekly cadences.** GBTB's Botero, open daily, showed "Every Thu".
  - 2026-07-06 · `e332c6fb`.
- **SISTIC year+1 came back on 22 events.** A learned DB rule stamped a cross-year range's end year onto its start ("15 May – 27 Feb 2027" → 2027-05-15) once the 08-10 executor fix made rules run. Pipeline dates outside the structured run window are now discarded.
  - 2026-10-11 · `fb72a017`.
- **SISTIC cached times 8h early.** The cache returns `timestamptz` in UTC, and the cache-hit path read that clock as SGT; 8 live events, e.g. a 10am show at 02:00.
  - 2026-10-11 · `55ea2d09`.
- **Speedboat expired the day after every scrape.** Notes with no calendar date ("Hourly from 12 pm to 6 pm, Monday to Sunday") were sent to DeepSeek for a start date, which could only answer "the next departure from now" and was cached for 60 days. Step 2 now needs a calendar date in the text.
  - 2026-10-11 · `652d3567`.
- **Speedboat came back through its timetable bounds.** The notes gained "(up till 18 October 2026)" and "(from 19 October 2026 onwards)", the gate counted them as calendar dates, and one call spent 6,980 tokens (6,000 reasoning, truncated at 2,400 and again at 3,600) for a confidence-0 answer. Dates that only bound a timetable ("until X", "from X onwards") no longer count; 24 of 25 cached sistic texts gate identically.
  - 2026-10-13 · `5db5cf0a`.

### Wrong prices shown

- **NatGallery free talks priced at $436.** The tier-anchored fallback read "We charge $436 per group of 8 people" from a booking-widget `<script>` present on every page. Script and style bodies are now stripped before the scan.
  - 2026-10-09.
- **Free Meetup events priced at $300 and $5.** A Brompton ride read "riders win $300 off a new Brompton bike"; a Botanic Gardens walk read the Tembusu tree "featured on the back of our $5 note". An amount followed by off / note / bill is no longer a price, and "100% free" is a free signal.
  - 2026-12-12 · `ec60d8ba`.

### Missing, duplicate or stale events

- **Dedup checked only 8.5% of events.** PostgREST's 1000-row cap meant 1,000 of 11,743 rows were compared.
  - The fix marked 507 duplicates; 451 duplicate pairs had been live.
  - 2026-08-17 · `60de16db`.
- **Occurrences lost mid-replace.** Delete-then-insert could leave an event with no occurrences, so it vanished from the site; it is now one RPC transaction.
  - 2026-07-07 · `be9e6463`.
- **Duplicate cards across date buckets.** Mandai and VisitSG store all-day starts differently.
  - Duplicates also stayed hidden forever once the kept row was delisted.
  - 2026-07-07 · `1d79556b`, `1a3d1aa9`.
- **Abandoned rows.** A slug change left 9 stale thekallang rows live for 71 days, with BTS a day off.
  - The digest now reports rows a source silently stopped updating (`reportAbandonedRows`), and `retire-abandoned-rows` repairs them.
  - 2026-09-03 · `be5c4f1c`, `bdde75c2`.
- **Exhibitions silently dropped.** A fixed `limit: 200` against 352 rows hid G.E.M.
  - 2026-05-21 · `b39038eb`.
- **The home page cut off the afternoon and evening.** The 200-row first page ended at 11:30am on a 353-event day.
  - 2026-08-01 · PR #57 · `4bb0fc09`, `d30b086b`.
- **Recurring events vanished.** An event with zero occurrence rows appeared in neither query path.
  - 2026-08-24/26 · `6c8ec1da`, `0de1ca2e`.

### Broken scrapers

- **OnePA API retired** (404 on every keyword). Rewritten for the new commerce API (288 events). Links fixed via `shareUrl`.
  - 2026-05-20, 06-05 · `8b4de9d9`, `8ba2d940`.
- **Six sources dead for 39–60 days, reported as "success".**
  - Fixed: Esplanade (`__NEXT_DATA__` after a site rebuild), The Kallang (new AEM listing), Mandai (throws on a parse failure), heritage (403 surfaced).
  - 2026-08-24 · `18a30042`, `61375f88`, `43ed51d4`, `8d08eb26`.
- **National Gallery and Esplanade.** The old endpoint was blocked by robots.txt, and the client-rendered listing gave 0 Esplanade rows. Both were rewritten to read sitemaps and JSON-LD.
  - 2026-04-27/29 · `5ca44b6a`, `bf19631a`.
- **National Gallery: a failed sitemap fetch became a quiet zero.** `fetchText` returned null on a non-OK status and swallowed network errors, so the 2026-10-13 digest could only say "ZERO events found". Failures now go through `recordFetchFailure`, and a missing sitemap throws.
  - 2026-10-13 · `d78b9ff2`.
- **The Kallang date panel reshaped a third time.** Fan Swap Zone's five pop-ups moved into one `<p>` split by `<br />`, each as "Big Bang: 17 & 18 Oct 2026, 12pm to 7pm at Atrium", and no date parsed. `<br>` now ends a line, and a leading name and a trailing "at {spot}" are read past.
  - 2026-10-13 · `06ed00c2`.
- **Booking-fee tiers read as prices.**
  - 2026-09-04 · `6a877390`.
- **Sentosa returned 0 events.** Fields became `string[]` and `.startsWith()` threw.
  - 2026-05-20 · `53979015`.
- **SISTIC printed the wheelchair price.** It printed "from $38" when the cheapest public seat was $52.
  - 2026-09-30 · `ea21d1c4`.

### The learning loop that wasn't learning

- **Learned date rules never worked.** 0 of 244 production rules could extract a date from their own example; the sandbox ran only statement bodies.
  - SISTIC and Eventbrite could never learn rules at all.
  - 2026-08-10 · `c68e5cfc`, `d9d76a08`, `41719c55`.
- **Admin rule edits never saved.** Writes used the anon key; RLS matched 0 rows and returned no error. They now go through a service-role route.
  - 2026-06-23 · PR #43 · `a56034cb`.
- **Rule evaluation crashed on the edge runtime.** `new Function` is banned there; evaluation moved to the browser.
  - 2026-06-23→25 · PR #44 · `691cb307`.
- **Rule saves failed silently.** `.upsert()` returns `{error}` instead of throwing, so the digest said "N rules saved" when none were.
  - 2026-05-02 · `61c58b31`.
- **The loop kept learning clones, and row order picked the winner.** All 5 sportshub rules learned after 08-10 duplicated a format an older active rule already parsed. Phase 2 now skips texts an active rule covers, and priority ties run oldest-first (0 of 498 live texts changed answer).
  - 2026-10-11 · `a3bd8b58`.

### Website

- **GA4 stopped counting visitors.** From 2026-12-02 every prerendered page shipped with no GA4 tag: `deploy.yml`'s build never passed `NEXT_PUBLIC_GA4_MEASUREMENT_ID`, which the edge-rendered pages had read from the Cloudflare Pages secret. GA4 showed ~2 sessions a week while Cloudflare Web Analytics counted ~1.4k visits. `check-prerender.mjs` now fails a page with no tag, and a CI test pins the build step's `NEXT_PUBLIC_*` env.
  - 2026-12-14 · `8decb3da`.
- **Pages rendered empty under E2E.** The root `.env` was never loaded: 5 failing specs and 9 silent skips.
  - 2026-09-05 · `0a49ff31`.
- **Filters reset each other.** Overlapping `router.replace` calls erased a category the user had just picked; fixed with `history.replaceState`.
  - 2026-07-25 · `06e4edaa`.

---

### Defects found by the refactor audit (#69), fixed 2026-12-20

The #69 audit filed 40 defects (#70–#109). Each was re-verified, fixed test-first in its own PR, independently reviewed and merged on 2026-12-20; #81 was disproved by a live read and closed. #186 was found while reviewing #88. Merge commits:

- **Dates and times.**
  - Multi-session "next show" judged in UTC picked last night's show on the 03:00 SGT run (#70) · `fae31ffa`.
  - gbtb text with no day became UTC today, so the row was written already ended (#88) · `211b2bf1`.
  - extraction report's date-only check never matched PostgREST's `+00:00` (#92) · `cfa2323f`.
  - `/concerts` range compared UTC dates (#80) · `4d758f50`; malformed `?from=`/`?to=` crashed the page (#99) · `21197e30`.
- **Silent failures now reach the digest.**
  - Listing fetch failures in gbtb, nlb, nparks, visitsg, sentosa (#71) · `c815628a`; SISTIC detail network and body-read errors (#94) · `05cdc8c5`.
  - Learned date rules that throw, with NEW / N days running (#91) · `fd0aebe4`.
  - sentosa read 9 of 53 events: APIM `success:false` and the short JSS page are now reported (#97) · `9181caaa`.
  - Abandoned rows reported from six sources whose listing is complete (#75) · `bdfab36b`.
  - Zero-day streaks paged past 1,000 rows (#85) · `499787b1`.
- **Data written wrong.**
  - `upsertEvents` overwrote the source's category with a title-only one (#86) · `c46ec578`.
  - A failed stored-row read let a batch null out images, on-sale and sold-out (#89) · `92b23995`; the read is now chunked.
  - One upsert per batch NULLed any column another row carried (`review_status`, prices, tiers) (#186) · `d28c6076`.
  - dedup revived duplicates before reading and kept them live on a read error (#78) · `13fa3c21`.
  - gbtb collapsed start into end when the stored-start read failed (#95) · `0d759004`.
  - `savePricePattern` duplicated or overwrote learned price rules (#84) · `183a6098`.
- **DeepSeek cost and accounting.**
  - Price call capped at 4,000 output tokens (#72) · `03dbc0ec`; admin ai-fix/session-audit at 3,600 (#73) · `5bfb6b2a`.
  - `extractOnSale` honours `SKIP_DEEPSEEK` (#76) · `217d0152`; anchor re-ask keeps reasoning tokens (#77) · `84014288`.
  - SISTIC requests each detail payload once (#93) · `2fec7254`; visitsg venue fetch cap counts every fetch (#96) · `1adfe3be`.
  - session-audit reports an outage as unavailable, not an AI failure (#102) · `a9dc94cb`.
- **Website and admin.**
  - Markdown `/exhibitions` matches the HTML page (#79) · `3d4338e0`; markdown lists stop printing `getEvents().count` (#104) · `385e29fb`.
  - Home empty-state chips write one URL (#98) · `809259b7`; feedback form shows "file too large" (#100) · `a9c989c6`; zh free badge (#101) · `14bf67f7`.
  - Sitemap lastmod read past the 1,000-row clamp (#105) · `2de94581`.
  - Admin runs page shows a load failure (#103) · `5ae2b094`; Run Scraper sends a User-Agent (#107) · `92bca404`.
  - Test Rule and Run preview run rule bodies in an opaque-origin Worker, so they cannot read the admin session (#74) · `61641433`.
- **Social, scripts and workers.**
  - fb-pool drops sign-ups closing before each pool's first post (#82) · `234a023c`, and prefixes non-SGD prices (#83) · `dc541bed`.
  - A disarmed FB week no longer counts toward the repost gap (#108) · `4e7f40b1`; `--due` skips a post whose group was dropped instead of crashing (#109) · `9bf79e2e`.
  - `--cron` skips a tick while a run is going and exits on a run hung 23h (#90) · `a6652feb`.
  - Audit Phase 4 re-judges occurrence candidates (#87) · `86a7fb84`.
  - ig-publisher fails and reports a post left in `publishing` (#106) · `30fe7539` (needs a manual `deploy:cf` before IG resumes).

#### Second batch: #115–#135, #182, #183 (2026-12-21)

Filed on 2026-12-20 by a later audit pass; same process. #124 is fixed only for the unavailable path (the "do not overwrite confirmed" part awaits an owner decision); #182 is parked (the cause is `isEventOver`'s midnight-end semantics); #183 (PR #233) awaits a live dedup measurement.

- **Silent failures now reach the digest.** sportshub listing (#118) · `439be87a`; mandai 403/429 (#119) · `dad29c13`; visitsg zero cards throws (#120) · `0dbe2dff`; dedup write failure fails the job (#129) · `4d32bb55`; learned price-rule throws (#130) · `572716e7`; `date_format_rules` read error, bounded retries (#134) · `6ef7cd33`; Eventbrite 404-sweep HEAD failures, block vs scattered (#115) · `3e841994`; Eventbrite cleanup DB errors and counts (#116) · `67641a95`; luma/meetup/visitsg detail-page failures via shared `recordSweepFailures` (#126) · `a9dcd938`.
- **Dates.** gbtb "Every <weekday>" in SGT (#121) · `ed67670d`; grouped session years across New Year (#122) · `61e2fb60` and SISTIC grouped occurrences (#123) · `6d55076c`; occurrence fallback bounds in SGT, after-midnight last session kept on its day (#117) · `e9f8dfaa`; dated SISTIC session lines not weekly (#133) · `eafb0876`; `parseEventDateExplicit` year window follows the clock (#135) · `50d5ed4a`; validator midnight placeholder in SGT (#128) · `c6a2338d`.
- **Data kept current.** An ended SISTIC entry corrects a still-shown row when the listing agrees (#127) · `94511fe1`; audit validation pages past 1,000 rows (#125) · `5378ff5d`.
- **Admin and social.** ai-fix leaves events alone when DeepSeek gives no answer (#124, partial) · `41013b1b`; fb-photos unescapes stored image URLs (#131) · `cedd7d0a`; RedNote captions reject any URL from 2026-10-24 (#132) · `e44d69d1`.

#### Third batch: #236–#244, #253, #256 (2026-12-22)

Filed while re-checking the first two batches' fixes, plus #253 and #256, which this batch's reviews found; same process. #66 (image-proxy cold-burst limits) and #124 (overwrite of `confirmed`) stay open for owner decisions.

- **Silent failures now reach the digest.** A failed `scraper_runs` read names itself and escalates, with days running (#238) · `0ad9bcaa`; sentosa's stale-row sweep failure, under its own "Database step failed" heading with ended-rows' read failure (#237) · `c0f21962`; a failed `price_patterns` read (#243) · `14780021` and `category_keywords` read (#253) · `9f77df33` go through one shared `ruleTableReads`, which also records a rejecting query; rule caches reset at the start of every run (#239) · `3f7fd050`.
- **Digest says what happened.** meetup's online re-fetch cap counts requests and reports a budget truncation past 50 (#236) · `f282b2f6`; sportshub skips the abandoned-row check when a fallback fed the run, and reports the empty AEM blob (#242) · `eae50c16`; scattered fetch failures get their own details heading (#240) · `61102b17`.
- **Web and admin.** Prerendered `/`, `/concerts`, `/exhibitions` hydrate with query params via `useRenderSearchParams` / `useUrlState`, one fetch round as before (#241) · `7d80de3f`; the admin rule pages, `/admin/review` and the run routes show a failed read instead of an empty list or a 404 (#256) · `c1786183`; the AI Audit row is labelled `Date-only (00:00 SGT)` (#244) · `c6bcb567`.

## 4. Refactors and architecture

- **Thin scrapers + one date-handler chain.**
  - All parsing moved into handlers in a fixed order: DB rules → shared parsers → per-source handlers → DeepSeek.
  - `sistic.ts` went from 724 to 310 lines.
  - `extractDateTime()` is the single entry point.
  - 2026-04-07/08, 04-14 · `25433537`, `9bc298d8`, `e9fda462`, `3a124b51`.
- **Scrape orchestration.**
  - `lib/orchestrator.ts` runs the sources, and `lib/run-daily.ts` sequences scrape → dedup.
  - One schedule file (`lib/scraper-schedule.ts`) is pinned by a test to the workflow and to `ALL_SOURCES`.
  - 2026-05-05, 05-10, 08-28 · `d71674c9`, `70abbbd0`, `103c7ea3`.
- **Shared occurrence persistence.** `persistPendingOccurrences` is used by 7 sources, with a transactional replace RPC.
  - 2026-07-07/12 · `ca328425`, `39a25152`.
- **Social legacy split.** The P×S pipeline was kept as `-fixed` skills; its code, used only by those skills, moved to `src/social/legacy/`.
  - 2026-09-30 · `ddec9c84`, `21e0c277`.
- **Shared modules.** The Supabase server and admin clients, `event-utils`, a typed `ScraperEvent`, `_price-base.ts`, `sgt-time.ts` and `social-links.ts`.
  - 2026-04-13, 06-21, 06-29 · `daa3b420`, `9f1f86b4`, `0349e588`, `b52b8e1a`, `5df11e67`.
- **Docs restructure.** `CLAUDE.md` became a short summary over the reference docs, and skills were rewritten as instructions instead of trip reports (08-24, 09-14 · `e9d92ccf`, `41f9d749`).

---

## 5. Security

- **Sandboxed learned rules.** DeepSeek-written rule bodies used to run via `new Function` in a process holding the service-role key.
  - They now run in a `node:vm` sandbox with a timeout.
  - `packages/rule-safety` rejects unsafe bodies and ReDoS regexes before they are saved.
  - 2026-07-07/11 · `d7dda303`, `1f516a95`, `4b739a8b`, `eb78f168`.
- **Admin API auth.** `requireAdmin` is on every `/admin/api` route, fail-closed; an unset `ADMIN_EMAILS` rejects everyone.
  - 2026-07-07/12 · PR #53, PR #56 · `9996e600`.
- **Prompt-injection delimiting.** Untrusted scraped text is delimited in every LLM prompt, and the delimiter regex is linear-time.
  - 2026-07-11, 09-28 · `9773b8c3`, `13cef707`.
- **Public route hardening.**
  - Email routes are rate-limited, length-capped and URL-scheme-checked.
  - R2 keys that escape the sync root are rejected.
  - A hardcoded personal email fallback was removed.
  - 2026-07-11 · PR #56.
- **Polite scraping.** An SGToday User-Agent, and robots.txt respected (the National Gallery rewrite).
  - Eventbrite ToS: past rows are purged, and 404'd future rows soft-cancelled.
  - 2026-04-27, 05-01 · `d6c65eba`, `13e47808`, `942e1c38`.
- **Dependency advisories.**
  - CI production-audit gates: critical and high.
  - Next.js RCE advisories → 15.5.25.
  - Waves for tar, sharp, postcss, js-yaml, browserslist, brace-expansion and undici.
  - 2026-07-12 → 10-01 · `3f6944c5`, `22f545c5`, `d2269cbc`, `5c1f7136`.

---

## 6. Infra, CI and tooling

- **CI gate.**
  - Type check, lint, unit tests, Playwright E2E (run inside the Playwright container) and a production `next build`, all before merge.
  - Deploy runs only after CI.
  - 2026-04-16, 04-22, 06-17, 07-12 · `8b57af67`, `ad722d84`, `287b96ea`, `56b35d15`.
- **Cloudflare Pages deploy.** Edge-runtime compatibility for admin and dynamic routes.
  - PR previews come from the Cloudflare Pages integration; `*.pages.dev` is noindexed.
  - 2026-04-08, 05-11, 07-06 · `ae9a6fcc`, `3d295679`, PR #48.
- **Test suite growth.**
  - 136 tests (04-07) → 998 (04-14) → 4,170+ (09-30).
  - Scraper coverage reached 100% lines (04-13); web `lib/` is at 100%.
  - The render tests got higher timeouts so they no longer flake under the full suite.
  - `10f059a7`, `c1e97dda`, `5210a5ec`.
- **CI hygiene.**
  - No double runs on PR branches; stale runs are cancelled.
  - Commits that only change social assets skip CI and deploy.
  - 2026-05-11, 08-16 · `f6031c0e`, `33b5d6ac`.
- **Tooling.**
  - pnpm 10 → 11, oxlint and oxfmt, a husky + lint-staged pre-commit hook, and vitest UI.
  - `/sg-today-precommit-checks` runs one sub-agent per check.
  - 2026-04-04 → 07-12 · `a6f96fb3`, `a45b81d2`.
