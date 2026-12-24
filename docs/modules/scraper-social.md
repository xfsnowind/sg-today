# Social post generator (`apps/scraper/src/social`)

This module turns active rows in `events` into weekly social posts for RedNote (Xiaohongshu), Instagram reels and Facebook groups. It selects and ranks events per theme, checks that a reader can still get in, plans cross-post variety, and gates what the model designs. Since 2026-09-30 the model writes each slide as HTML and `social:render-html` renders and gates it ("direct design"). The older P×S SVG code library still backs the `-fixed` skills. Instagram is paused since 2026-11-28 but its code stays. Facebook group posts are a separate flow built on the `fb-*` files.

The directory holds 92 tracked non-test files and 21,823 lines (`git ls-files apps/scraper/src/social | grep -v __tests__ | xargs wc -l`). By reachability from a `package.json` script, 37 files (7,826 lines) are live, 24 files (7,556 lines) serve only the `-fixed` path, and 31 files (6,441 lines) have no production caller. See the file map.

## Entry points

Every entry point is a `pnpm --filter @sg-today/scraper <script>` in `apps/scraper/package.json`. Skills under `.agents/skills/sg-today/` (symlinked from `.claude/skills/`) drive them. There is no cron. Nothing here runs in the daily scrape.

| Script | Runs | Uses from this module | Called by |
| --- | --- | --- | --- |
| `social:phase-a` | `scripts/social-phase-a.ts` | `phase-a`, `phase-a-io`, `repost` | `/sg-today-weekly-batch` Phase A |
| `social:select` | `scripts/social-select.ts` | `phase-a`, `phase-a-io` | `/sg-today-rednote`, `/sg-today-instagram` |
| `social:prep` | `scripts/social-prep.ts` | `theme-window`, `post-dir`, `image-enricher` | single-post and batch skills |
| `social:render-html` | `scripts/social-render-html.ts` | `html-gates`, `image-lint` (`CANVAS` only), `post-dir` | `sg-today-slide-designer` agent |
| `social:caption-lint` | `scripts/social-caption-lint.ts` | `caption-lint`, `rednote-topics` | Phase D gate |
| `social:image-lint` | `scripts/social-image-lint.ts` | `image-lint`, `post-dir` | Phase D gate |
| `social:variety-lint` | `scripts/social-variety-lint.ts` | `variety`, `variety-io` | Phase D gate |
| `social:reel` | `scripts/social-reel.ts` | `reel` (which imports `reel-audio`, `repost`, `image-lint`) | Instagram skill step 5 |
| `social:repost` | `scripts/social-repost.ts` | `repost`, `phase-a` | weekly batch Phase E |
| `social:run-stats` | `scripts/social-run-stats.ts` | `run-stats` | ad hoc |
| `social:fb-pool` | `scripts/social-fb-pool.ts` | `fb-pool`, `fb-groups`, `fb-history`, `fb-schedule`, `availability-io` | `/sg-today-fb-groups` |
| `social:fb-cards` | `scripts/social-fb-cards.ts` | `fb-cards`, `fb-lint` | `/sg-today-fb-groups` |
| `social:fb-photos` | `scripts/social-fb-photos.ts` | `fb-photos`, `fb-lint`, `image-enricher`, `image` (`downloadImage` only) | `/sg-today-fb-groups` |
| `social:fb-lint` | `scripts/social-fb-lint.ts` | `fb-lint`, `fb-photos`, `fb-groups` | `/sg-today-fb-groups` |
| `social:fb-publish` | `scripts/social-fb-publish.ts` | `fb-publish`, `fb-groups`, `fb-schedule`, `fb-history`, `fb-lint`, `fb-page-state` | owner `--arm`, launchd `--due` every 10 min |
| `social:render-ps` | `src/social/legacy/scripts/social-render-ps.ts` | P×S stack | `-fixed` skills only |
| `social:check-combos` | `src/social/legacy/scripts/social-check-combos.ts` | `legacy/combo-check` | `-fixed` skills only |
| `social:verify-docs` | `src/social/legacy/scripts/social-verify-doc-claims.ts` | `text-metrics`, `glyph-raster`, `render-kit` | `docs/deployment-and-ops.md` §3, by hand |

`generate.ts` has no script. Its `generate:social` entry was removed from `package.json`, and the live skills forbid it.

## How it works

### RedNote and Instagram (direct design)

1. `resolveBatchAnchor` and `computePublishDates` in `phase-a.ts` map each theme in `BATCH_THEMES` (`types.ts`) to its own publish date. `buildJobs` makes one job per platform and theme with `eventTarget` as its size.
2. `selectPost` in `phase-a-io.ts` selects one post, for `social:phase-a` and `social:select` alike. It asks `queryEvents` (`query.ts`) for three times the target. That reads every active event of the theme's days (`computeDateWindow`) with its venue, page by page (`fetchAllPages`), asserts no row starts before the publish date (`assertEventsAreFuture`), and lets `selectEvents` (`select.ts`) rank the rows by `scoreEvent` (`score.ts`), at most two per category while others are left. A URL already in a post dated on the publish date or the six days before it loses 5 points (`loadRecentSelectedUrls` in `post-history.ts`). `resolveBestImage` (`image-enricher.ts`) swaps in a larger hero image.
3. What a theme does that the others do not is one entry in the table in `theme-policy.ts`. `live-music` also takes shows months out whose tickets are news (`liveMusicWindowPool`), lifts gigs and fresh tickets, keeps `SPORTSHUB_QUOTA` places for Sports Hub, counts its previous edition as a repeat (`loadPreviousThemeUrls`) and drops what is not music. `family` drops adult-only and family-office events before scoring, and pages whose audience or minimum age rules children out. `friday-night` lifts a night out and drops children's sessions. The other themes follow the common rules.
4. `selectPost` then narrows the pool. `liveMusicPool` (`live-music-io.ts`) drops non-music SISTIC genres. `availablePool` (`availability-io.ts`) fetches each source page, `readAvailability` reads it with that source's entry in `AVAILABILITY_RULES` (`availability.ts`), and `dropUnavailable` drops full, gone, online, wrong-audience or past-deadline events. `slotCutoff` and `dropStartedBeforeSlot` drop RedNote Saturday events that start before 10:00. `narrowCandidates` applies the hard drops, the activity dedup and the cluster cap.
5. Each pick becomes `toSelectedEvent` plus `priceFact` and `localizeVenueZh` (`event-facts.ts`). `coverSignalsFor` and `rankCoverTemplates` rank covers. `planVariety` (`variety.ts`) picks a cover, a template pool and RedNote title, body and hook styles against the post history that `loadPostRecords` (`variety-io.ts`) reads off disk.
6. `writePhaseAList` writes `/tmp/{platform}-{theme}.json` (`phaseAListPath`). Each script writes its own placeholder `post.json`: Phase A replaces an older placeholder, `social:select` leaves any existing file alone. `social:prep` downloads photos into `raw/` and writes `_persist.json`.
7. The designer agent writes `slides/*.html`, `selection.json` and `_facts.json`. `social:render-html` measures the DOM in Playwright and `lintHtmlSlide` fails off-canvas, clipped, overflowing or tiny text, upscaled photos, a URL on RedNote (`hasUrl`, which also catches a bare host such as `lu.ma/x`), a missing `sgtoday.sg` on Instagram, or a missing `NN / TOTAL` where the slide needs one.
8. Phase D runs `lintCaption`, `lintPostImages` and `checkVariety`, then an independent auditor. `generateReel` (`reel.ts`) builds the Instagram mp4 and `reel-audio.ts` mixes a licensed bed. `planRepost` (`repost.ts`) scaffolds the Instagram Saturday repeat.

### Facebook groups

1. `FB_GROUPS` in `fb-groups.ts` holds each group's rules, slot and landing page. `postDate` picks the post day and honours the repost gap.
2. `social:fb-pool` queries the `weekendWindow` or `weekWindow` (`fb-pool.ts`), probes availability, drops a row whose registration closes before that pool's first post date (`closedBeforePost`, the rule Phase A applies; a row already running is judged on `closesAt` only), and writes `_pool.json` and `_pool.txt` rows (`toPoolRow`, `poolLine`). A row shows when sign-up closes (`signupClosesAt`) and a non-SGD price carries its currency (`currencyPrefix` from `event-facts.ts`). The model picks per group and the picks are fact-checked on the organiser pages.
3. Posts land in `output/social/fb-groups/{monday}/{n}-{slug}.md` with `cards.json` and `photos.json`. `validateCards` and `cardHtml` (`fb-cards.ts`), `validatePhotos` (`fb-photos.ts`), and `lintFbPost` and `lintFbWeek` (`fb-lint.ts`) gate them. Each problem is an `FbFinding` with a `rule` id. `social:fb-lint` and the publisher keep separate week checks: only `checkWeek`, the publisher's, fails a post with no `- Image:` line, and only `social:fb-lint` runs `lintFbWeek`.
4. `social:fb-publish` decides in `fb-publish.ts` and acts in the script. `--arm` runs `checkWeek`, then `planArm`, which gives each post its time (`publishAtAfterGap`) or refuses the week: a post with no date, one after its group's last day (`postByError`), or one inside a repost gap (`repostGapError`). `armSchedule` (`fb-history.ts`) writes `_schedule.json` and clears a `skipped` outcome for a post it arms. `--disarm` empties an armed week's schedule to `[]` and leaves a never-armed week alone.
5. The launchd run carries out the steps of `planDue` in order. `stateOf` gives each armed post's state. An expired post is recorded `missed`, an edited one stays due, and one whose group was dropped or is unknown (`dueTarget`), or that was already sent from another folder, is recorded `skipped`. The first post that can go up ends the plan, as a `send`, or as a `wait-gap` when the last post was under 15 minutes ago (`tooSoon`). A result more than 15 minutes in the future holds nothing, and the run reports it once. A week whose `_schedule.json` or `_published.json` cannot be read or has the wrong shape, or a folder with a due post that is not named by a Monday, is one `broken-week` step: it sends nothing, and the run goes on to the next week. A result that cannot be written is reported, and the run goes on. The script reads the group page with `groupPageVerdict` (`fb-page-state.ts`), posts through Chrome and records `_published.json` (`recordOutcome`, which reads the file again and never replaces a result). `recordClick` alone decides on the click on Post. It reads the week again, and refuses a post that got a result, was disarmed, moved, edited or armed with another text, or whose catch-up ended since the run began. Otherwise it adds a line to `.fb-publish-clicks.txt`, one append-only file for all weeks, and the run clicks. While that file cannot be read, a run does nothing but report it. `readWeekState` gives a clicked post without a result the outcome `sending`. The next run records it as `failed`, "it MAY be up", whether or not it is still armed, and no run clicks Post for it again. `pastWeeks` (`fb-history.ts`) feeds the next week's gap: `schedule.kind` is `none` for a week posted by hand, and a missed or skipped post does not count as sent.

### P×S library (`-fixed` skills)

The agent writes `_slides.json`. `social:render-ps` turns it into `SlideData` (`legacy/render-plan.ts`), composes a photo treatment and a style example (`legacy/ps/index.ts`, `ps/contract.ts`), draws covers from `ps/covers.ts`, and writes each slide through `writeSlide` (`render-harness.ts`), which runs `lintSlide` (`slide-lint.ts`) on the parsed SVG. The last `_slides.json` on this machine is dated 2026-09-30 (`ls apps/scraper/output/social/*/*/*/_slides.json`).

## File map

Lines are `wc -l` at `a912c4d5`.

### Live: selection (RedNote and Instagram)

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `types.ts` | Theme table, cadence, slide counts, `post.json` shape | `THEMES`, `BATCH_THEMES`, `eventFloor`, `eventTarget`, `PostOutput`, `PLATFORM_DIMENSIONS` | 311 |
| `theme-policy.ts` | The one table of what a theme does that the others do not | `policyOf`, `ThemePolicy` | 77 |
| `phase-a-io.ts` | Selects one post, and writes the list Phase B reads | `selectPost`, `writePhaseAList`, `ListedEvent` | 135 |
| `query.ts` | Reads all of a theme's events from Supabase and ranks them | `queryEvents` | 82 |
| `score.ts` | The points of one event | `scoreEvent`, `Audience` | 136 |
| `select.ts` | Fills a post by score, within the category cap and a theme's quota | `selectEvents` | 87 |
| `theme-window.ts` | The days a theme covers, the future-events guard, a post's date range | `computeDateWindow`, `assertEventsAreFuture`, `dateRangeOf` | 131 |
| `post-history.ts` | URLs of the posts already on disk, for the repeat penalty | `loadRecentSelectedUrls`, `loadPreviousThemeUrls` | 115 |
| `phase-a.ts` | Publish dates, jobs, hard drops, cluster cap | `computePublishDates`, `resolveBatchAnchor`, `buildJobs`, `jobFor`, `availabilityOpts`, `slotCutoff`, `dropStartedBeforeSlot`, `narrowCandidates`, `clusterOf`, `decodeTitleEntities` | 552 |
| `family.ts` | Family-theme adult and family-office drop | `isAdultOnly`, `isFamilyOfficeEvent` | 29 |
| `live-music.ts` | What only live-music does: non-music drop rules, ticket news, its lifts and its quota | `dropNonMusicShows`, `liveMusicWindowPool`, `isTicketNews`, `liveMusicBonus`, `justOnSaleBonus`, `SPORTSHUB_QUOTA`, `sisticAlias`, `NON_MUSIC_SISTIC_GENRES` | 347 |
| `live-music-io.ts` | SISTIC genre fetch for `live-music.ts` | `liveMusicPool` | 30 |
| `availability.ts` | "Can a reader get in": a table of page rules by source, what a post drops, registration deadlines | `readAvailability`, `dropUnavailable`, `closedBeforePost`, `signupClosesAt`, `probeUrl`, `PROBED_SOURCES`, `PageReading` | 630 |
| `availability-io.ts` | Cached page fetch for `availability.ts` | `probeAvailability`, `availablePool` | 64 |
| `event-facts.ts` | What a slide prints for an event: price, venue, time. Also the non-Singapore venue drop and Chinese venue names | `toSelectedEvent`, `priceFact`, `formatEventPrice`, `currencyPrefix`, `extractVenueFromDescription`, `isNonSingapore`, `localizeVenueZh`, `VENUE_ZH` | 475 |
| `cover-signals.ts` | Cover selector: its inputs from Phase A picks, and the ranking they allow | `coverSignalsFor`, `rankCoverTemplates`, `POSTER_SOURCES` | 133 |
| `variety.ts` | Cross-post rotation plan and its gate | `planVariety`, `checkVariety`, `TITLE_STYLES`, `BODY_STYLES`, `HOOK_STYLES`, `BURNED_PHRASES`, `COVER_TEMPLATES` | 428 |
| `variety-io.ts` | Reads post folders into `PostRecord` | `readPostRecord`, `loadPostRecords`, `readPlan` | 127 |
| `repost.ts` | Instagram Saturday repeat plan | `REPOSTS`, `planRepost`, `repostDate`, `repostInstant`, `withStartTimes`, `repostFrames` | 187 |
| `image-enricher.ts` | Larger hero image from the detail page, and the photo download | `resolveBestImage`, `fetchPhoto`, `enrichImageFromDetailPage`, `extractOgImage`, `unescapeHtml` | 184 |
| `post-dir.ts` | Parses `output/social/{date}/{platform}/{theme}`, and names a post's slide images and the Phase A list file | `parsePostDir`, `SLIDE_IMAGES`, `phaseAListPath` | 42 |

### Live: gates, reel and stats

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `html-gates.ts` | Rules over DOM measurements from `social:render-html`, the shared link test | `lintHtmlSlide`, `imageScale`, `hasUrl`, `URL_RE` | 184 |
| `caption-lint.ts` | `caption.md` length, tag and section limits per platform, no URL in a RedNote caption dated from `RN_NO_URL_FROM` | `lintCaption`, `captionSection`, `captionTags`, `PLATFORM_LIMITS`, `RN_NO_URL_FROM` | 250 |
| `rednote-topics.ts` | Measured RedNote topics and the composer row picker | `RN_TOPICS`, `rednoteTagProblems`, `pickTopicRow` | 168 |
| `image-lint.ts` | Canvas size per platform, slide count, flat bands, reel audio checks | `CANVAS`, `lintPostImages`, `maxFlatBand`, `geometryFor` | 305 |
| `reel.ts` | Reel frames, ffmpeg crossfade, audio step | `generateReel`, `collectReelSlides`, `assembleReel`, `padSlideTo916` | 421 |
| `reel-audio.ts` | Track pick, mux, usage and assignment ledgers | `pickTrack`, `muxAudio`, `resolveTrack`, `recordUsage`, `classifyAudioOutcome` | 504 |
| `run-stats.ts` | Tokens, reads, edits and renders counted from a sub-agent's transcript | `statsFromTranscript`, `phaseOf`, `sumStats`, `RENDER_RUN_RE` | 89 |

### Live: Facebook groups

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `fb-groups.ts` | Group registry, rules, post day, UTM link, area | `FB_GROUPS`, `DROPPED_FB_GROUPS`, `scopeOf`, `postDate`, `postByError`, `groupLink`, `weekDir`, `fridayOfWeek`, `areaOf` | 552 |
| `fb-pool.ts` | Weekend and week windows, pool rows | `weekendWindow`, `weekWindow`, `overlaps`, `toPoolRow`, `poolLine` | 119 |
| `fb-lint.ts` | Post parser, per-group and per-week rules, the publisher's week check | `parseFbPost`, `lintFbPost`, `lintFbWeek`, `checkWeek`, `ReadyPost`, `FbFinding`, `similarity`, `postedOn`, `postFiles` | 262 |
| `fb-schedule.ts` | Publish clock, catch-up, repost gap, an armed post's state and outcome | `publishAt`, `publishAtAfterGap`, `catchUpUntil`, `lastPostAt`, `repostGapError`, `stateOf`, `PostState`, `Outcome`, `dueTarget` | 326 |
| `fb-publish.ts` | What `--arm` schedules and what one `--due` run does, with no IO | `planArm`, `planDue`, `sgt` | 193 |
| `fb-history.ts` | Reads and writes the publisher's files: week state, clicks, outcomes, arming and disarming | `pastWeeks`, `readWeekState`, `recordClick`, `recordOutcome`, `armSchedule`, `disarm` | 218 |
| `fb-cards.ts` | List card HTML and validation | `cardHtml`, `validateCards`, `CARD` | 84 |
| `fb-photos.ts` | Photo list validation | `validatePhotos`, `MAX_PHOTOS` | 62 |
| `fb-page-state.ts` | Group page verdict before posting | `groupPageVerdict`, `GROUP_PAGE_SNAPSHOT_JS` | 50 |

### `-fixed` path only (P×S SVG library)

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `ps/contract.ts` | Treatment and style contract | `composeSlide`, `PhotoTreatment`, `StyleExample` | 152 |
| `ps/slide-data.ts` | Slide data shape | `SlideData`, `ComboPalette` | 87 |
| `ps/type-helpers.ts` | Shared type measurement for styles | `fitBlock`, `stackRows`, `metaRows`, `measureBlock` | 181 |
| `ps/covers.ts` | C02 to C07 SVG covers | `COVERS`, `renderCover`, `assignCoverTemplates` | 1030 |
| `render-harness.ts` | `writeSlide` choke point, XML escape, wrapping | `writeSlide`, `escapeXml`, `wrapByWidth`, `containRect` | 274 |
| `render-kit.ts` | Width estimator and type floors | `visualLen`, `textWidth`, `fitFontSize`, `HERO_TITLE_MIN_PX` | 201 |
| `text-metrics.ts` | Exact canvas text measurement | `measureTextExact`, `fitFontSizeExact`, `calibrateFamily` | 456 |
| `glyph-raster.ts` | librsvg ink width instrument | `rasterInkWidth` | 89 |
| `placement.ts` | Element boxes parsed from SVG | `parsePlacement` | 388 |
| `slide-lint.ts` | Geometry gate on one SVG slide | `lintSlide` | 353 |
| `contrast.ts` | WCAG contrast arithmetic | `contrastRatio`, `pickReadableFill` | 247 |
| `layouts/types.ts` | Font stacks and palette type | `FONT_ZH`, `LayoutPalette`, `mergePalette` | 91 |
| `layouts/palettes.ts` | Named palette presets | `PALETTES` | 128 |
| `layouts/auto-color.ts` | Palette from a photo | `derivePaletteFromImage` | 216 |
| `layouts/register-fonts.ts` | Registers display fonts with `@napi-rs/canvas` | `ensureFancyFontsRegistered` | 91 |
| `legacy/ps/index.ts` | 15 treatments x 14 styles registry and refusals | `renderPS`, `comboSuits`, `incompatibleCombos` | 185 |
| `legacy/ps/photo-treatments.ts` | P01 to P16 photo geometry | `TREATMENTS`, `p01Flat` ... | 718 |
| `legacy/ps/style-examples.ts` | S01 to S14 drawing | `STYLES`, `s01CoverClassic` ... | 1923 |
| `legacy/combo-check.ts` | Pairing gate | `checkCombos` | 99 |
| `legacy/render-plan.ts` | `_slides.json` to `SlideData` | `parsePlan`, `slideDataFor`, `coverDataFor` | 220 |
| `legacy/render-ps-args.ts` | `social:render-ps` argument parsing | `parseRenderArgs` | 58 |
| `legacy/scripts/social-render-ps.ts` | CLI for `social:render-ps` | none | 161 |
| `legacy/scripts/social-check-combos.ts` | CLI for `social:check-combos` | none | 68 |
| `legacy/scripts/social-verify-doc-claims.ts` | CLI for `social:verify-docs` | none | 140 |

### No production caller

| File | Responsibility | Main exports | Lines |
| --- | --- | --- | --- |
| `generate.ts` | Deprecated canvas generator CLI | none | 168 |
| `text.ts` | Claude API caption writer | `generateText`, `buildPrompt` | 223 |
| `templates/rednote.ts`, `templates/instagram.ts` | Canvas carousel per platform | `generateRednotePost`, `generateInstagramPost` | 132, 115 |
| `translate.ts`, `translation-loader.ts` | Title localisation and `translations.json` loader | `resolveTitleZh`, `loadTranslationsFromFile` | 78, 40 |
| `image.ts` | Canvas cover, slide and CTA images. `downloadImage` is live (`social:fb-photos`), requests the photo through `fetchPhoto`, and returns null for a failed request or a 200 whose bytes are not a JPEG, PNG, GIF, WebP or AVIF (#347) | `createEventSlide`, `createCoverImage`, `downloadImage` | 687 |
| `layouts/index.ts`, `cta.ts`, `fit-image.ts`, `text-fit.ts` | `LAYOUTS` registry and chassis helpers | `LAYOUTS`, `drawBrandCta`, `fitImage`, `fitTitle` | 81, 95, 282, 168 |
| `layouts/{overlay,block,whitespace,collage,card,polaroid,editorial,frame,tape,duotone,quote,magazine,stamp,notebook,ribbon,clipping,bubble}.ts` | 17 deprecated canvas chassis, one `LayoutFn` each. Only `layouts/index.ts` imports them | default `LayoutFn` per file | 3786 total |
| `reel-render.ts`, `reel-chassis.ts`, `reel-cover.ts` | SVG reel harness, 9:16 chassis and covers | `renderReelPost`, `renderChassis`, `renderCover` | 168, 210, 208 |

## Data shapes

- Reads `events` with `venue:venues(*)` (`@sg-today/types` `Event`). `queryEvents`, `social:fb-pool` and `social:fb-photos` (`id, source, source_url, image_url`) are the only database reads. Nothing here writes the database.
- `ThemeConfig` and `THEMES` (`types.ts`) drive windows and scoring. `SelectedEvent` is the display row built by `toSelectedEvent`.
- `/tmp/{platform}-{theme}.json` holds `{events, dateRange, releaseDate, cover_template, variety}` for one post. `VarietyPlan` (`variety.ts`) is the `variety` field.
- `output/social/{date}/{platform}/{theme}/` holds `post.json` (`PostOutput`, the render manifest), `caption.md` (the posted caption, the publish skills' source), `_persist.json`, `_facts.json`, `selection.json`, `slides/*.html`, `raw/`, `reel/`, `reel-{date}.mp4`, and on the `-fixed` path `_slides.json`.
- `output/social/fb-groups/{monday}/` holds `{n}-{slug}.md`, `cards.json` (`FbCard[]`), `photos.json` (`FbPhoto[]`), `_pool.json` (`PoolRow[]`), `_schedule.json` (`Armed[]`, absent for a week posted by hand, `[]` once disarmed) and `_published.json` (`Record<string, Outcome>`, status `published`, `pending-approval`, `failed`, `missed` or `skipped`). Beside the week folders, `.fb-publish-clicks.txt` has one line per click on Post (`Click`: time, sha256 of the post, `{week}/{file}`), and `.fb-publish-alerts.json` holds when each notice was last sent.
- `apps/scraper/assets/audio/` holds `manifest.json`, `usage.json` and `assignments.json` for `reel-audio.ts`.

## Invariants and traps

- The date folder is the PUBLISH date and every window and the future-events guard measure against it. Never use today. See `docs/deployment-and-ops.md` §3.
- `queryEvents` reads without a limit. A limit cuts by start time while the choice is by score, so the last days of a busy week were never considered (#548). Only the best three times the target go on to the image, genre and availability requests, so the live requests do not grow with the pool.
- Phase A jobs run serially in cadence order. The placeholder `post.json` must land before the next job's `queryEvents`, or the cross-post dedup and the cover rotation miss it.
- `eventTarget` is what Phase A aims for and `eventFloor` is what fails a post. RedNote stops at 17 events because Xiaohongshu caps a note at 18 images (`types.test.ts`).
- RedNote is pinned out of `REPOSTS`. `REPOSTS` must agree with `REPEAT_SLOTS` in `workers/ig-publisher/src/slots.ts` (`tests/ig-publisher/repost-slots.test.ts`).
- RedNote slides and captions carry no URL. `lintHtmlSlide` enforces it on slides, and `lintCaption` on captions in publish-date folders from `RN_NO_URL_FROM` (2026-10-24), both through `hasUrl`.
- `JUST_ON_SALE_DAYS` in `live-music.ts` mirrors `apps/web/lib/concert-badge.ts`. Change both.
- `availability.ts` keeps a page it cannot read and prints it. Do not turn an unreadable page into a drop or a silence.
- What sets a theme apart belongs in the table in `theme-policy.ts`, not in a `theme === "…"` where it takes effect.
- `query.ts` re-exports `toSelectedEvent` for the frozen `generate.ts` only. Import it from `event-facts.ts`.
- The selection filters in `phase-a.ts`, `family.ts`, `live-music.ts`, `availability.ts` and `event-facts.ts` are rule tables. Changing or removing one is MODIFY/REMOVE under the four-step audit in the root `CLAUDE.md`.
- SGT days and instants go through `apps/scraper/src/lib/dates/sgt-time.ts`: `addDays`, `weekdayOf`, `dayDiff` and `sgtMidnightMs` for a `YYYY-MM-DD`. `Date` arithmetic runs in the zone of the host. `fb-groups.ts` counts the days of a posting week in Luxon's `utc`, which is as safe for dates without a clock.
- A Facebook post's repost gap is checked twice on purpose: by day in `postDate` and by instant in `repostGapError`.
- Facebook group posts are English only from `ENGLISH_ONLY_FROM` and the lint keeps earlier weeks valid.

## Overlap and duplication

- Three dead clusters: the `generate.ts` canvas path (SOC-01), the 17 `LAYOUTS` chassis (SOC-02) and the SVG reel harness (SOC-03).
- The Facebook pool runs its own availability drop beside `dropUnavailable`, though both share `closedBeforePost`, and its price string beside `formatEventPrice`, though both share `currencyPrefix` (SOC-05).
- The cover names are listed twice, in `COVER_TEMPLATES` (`variety.ts`) and in the frozen `COVERS` (`ps/covers.ts`). `cover-signals.test.ts` keeps the two lists equal (SOC-08).
- `CANVAS` in `image-lint.ts` is the canvas size of every live path. `PLATFORM_DIMENSIONS` in `types.ts` still holds the retired 4:5 size for Instagram, and only frozen code reads it (SOC-09).
- Post-folder walking repeats across loaders (SOC-11).
- 7,556 lines serve only the `-fixed` path (SOC-12).
- Smaller copies: type copies, the link regex, the HTML card gate, slot times (SOC-14 to SOC-17).
