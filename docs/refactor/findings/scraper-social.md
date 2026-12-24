# Findings: social post generator (`apps/scraper/src/social`)

Slice: 85 tracked non-test files, 21,365 lines (`git ls-files apps/scraper/src/social | grep -v __tests__ | xargs wc -l`). Reachability from `package.json` scripts: 30 files / 7,379 lines live, 24 files / 7,601 lines only on the `-fixed` P×S path, 31 files / 6,385 lines with no production caller. jscpd finds 8 clones / 123 lines here, all inside dead code or the legacy scripts. The real duplication is behavioural and sits between the two selection scripts, between the RN/IG and FB flows, and in date arithmetic.

Sequencing follows the issue's phases. SOC-01, SOC-02, SOC-03 and SOC-12 are dead code, frozen until P8. SOC-07 is in P3 (group 3b), in its own PR. SOC-04, SOC-06, SOC-08, SOC-09 and SOC-10 are in P6. SOC-05 was fixed by #82 and #83.

### SOC-01 Delete the `generate.ts` canvas path and the Anthropic SDK
- kind: dead-code
- where: apps/scraper/src/social/generate.ts:1-168, apps/scraper/src/social/text.ts:1-223, apps/scraper/src/social/templates/rednote.ts:1-132, apps/scraper/src/social/templates/instagram.ts:1-115, apps/scraper/src/social/translate.ts:1-78, apps/scraper/src/social/translation-loader.ts:1-40, apps/scraper/src/social/image.ts:1-631 (`downloadImage` at :31-44 keeps only frozen callers after SOC-06), apps/scraper/src/social/types.ts:213-219 (`GeneratedText`), apps/scraper/src/social/types.ts:299-300 (`BRAND_ORANGE*`), apps/scraper/package.json (`@anthropic-ai/sdk`), pnpm-workspace.yaml:121-127 (`zod@4` override that exists only for that SDK)
- evidence: knip `files[]` lists generate.ts, translation-loader.ts, templates/instagram.ts, templates/rednote.ts. rg: `generate:social` is gone from package.json (generate.ts:19 says so), and the live skills (`sg-today-rednote/SKILL.md:215`, `sg-today-instagram/SKILL.md:151`, `sg-today-weekly-batch/SKILL.md:322`) forbid it. text.ts and translate.ts are imported only by generate.ts, templates/* and their tests. image.ts is imported by templates/*, the 17 chassis (SOC-02) and, for `downloadImage` only, scripts/social-fb-photos.ts:17. `downloadImage` imports `unescapeHtml` from the live image-enricher.ts (#131). `@anthropic-ai/sdk` has one importer in the repo, text.ts:1. text.ts:10 and :33 still carry `#SGToday` in its tag pool, which caption-lint bans. The generate.ts header says it "falls through to the LAYOUTS module", but its imports (generate.ts:30-35) show it renders through templates/* and image.ts.
- target shape: Delete the seven files and `__tests__/text.test.ts`, `translate.test.ts`, `tests/social/image.test.ts` (257 lines). After SOC-06, `downloadImage` keeps only frozen callers (templates/*) and goes with image.ts. The `image.test.ts` case that pins the URL unescape (#131) is rewritten against SOC-06's `fetchPhoto`, not deleted. Drop the SDK and the zod override. Fix the generate.ts reference in `docs/deployment-and-ops.md` §3 and the `-fixed` skills ("Caller plumbing (`generate.ts`)").
- size: ~1,370 source lines + ~230 test lines removed (the #131 case moves, it is not deleted) / ~14 files (incl. package.json, pnpm-workspace.yaml, lockfile, 3 docs)
- risk: low. No script, skill or workflow runs it. Not a scraper rule.
- verdict: P8 decides. For as long as it stays, it carries a runtime dependency that needs a security override (`zod@4`).

### SOC-02 Delete the 17 `LAYOUTS` chassis and their helpers
- kind: dead-code
- where: apps/scraper/src/social/layouts/index.ts:1-81, apps/scraper/src/social/layouts/{overlay,block,whitespace,collage,card,polaroid,editorial,frame,tape,duotone,quote,magazine,stamp,notebook,ribbon,clipping,bubble}.ts (3,786 lines, whole files), apps/scraper/src/social/layouts/cta.ts:1-95, apps/scraper/src/social/layouts/fit-image.ts:1-282, apps/scraper/src/social/layouts/text-fit.ts:1-168
- evidence: rg for each chassis (`layouts/<name>.js` or `./<name>.js`) finds only layouts/index.ts. layouts/index.ts is imported only by `__tests__/layouts.test.ts`. fit-image, text-fit and cta are imported only by the chassis and `__tests__/fit-image.test.ts`. knip lists 7 unused exports in layouts/index.ts. The `-fixed` skills mark the path DEPRECATED and say "never fall through to `LAYOUTS`" (`legacy/sg-today-rednote-fixed/SKILL.md:433-441`). jscpd: layouts/notebook.ts:10-25 = layouts/tape.ts:8-23 and layouts/frame.ts:57-72 = layouts/tape.ts:56-71. Comparing the chassis with each other is moot once they go.
- target shape: Delete the 21 files plus `__tests__/layouts.test.ts` and `fit-image.test.ts` (182 lines). Keep `layouts/types.ts`, `palettes.ts`, `auto-color.ts`, `register-fonts.ts`, which the P×S stack imports (SOC-12). Trim the LAYOUTS catalog tables from the two `-fixed` SKILL.md files and `legacy/_shared/single-image-templates.md`.
- size: ~4,410 source lines + 182 test lines removed / ~26 files
- risk: low. Nothing outside tests reaches them. `PLATFORM_DIMENSIONS` would lose its ~17 chassis readers. SOC-09 no longer waits for this.
- verdict: P8 decides.

### SOC-03 Delete the SVG reel harness (`reel-render`, `reel-chassis`, `reel-cover`)
- kind: dead-code
- where: apps/scraper/src/social/reel-render.ts:1-168, apps/scraper/src/social/reel-chassis.ts:1-210, apps/scraper/src/social/reel-cover.ts:1-208
- evidence: knip lists reel-render.ts as unimported. rg for `renderReelPost`, `reel-render`, `reel-chassis`, `pickChassis` outside src/social returns nothing, and reel-chassis/reel-cover are imported only by reel-render.ts and their own tests. The live reel path is `social:render-html` writing `reel/*.jpg` and `generateReel` (reel.ts:316-330). reel-cover.ts re-implements the C02/C03/C04/C06/C07 covers for 9:16 and exports a second `renderCover` and `CoverTemplate` next to ps/covers.ts. reel-chassis.ts:42-48 is a fourth `escapeXml` that does not escape `'`. reel-render.ts:57-59 is a third image download.
- target shape: Delete the three files and `__tests__/reel-chassis.test.ts`, `reel-cover.test.ts` (154 lines).
- size: 586 source lines + 154 test lines removed / 5 files
- risk: low. Each file has only the commit that added it (5fdb98fd, 7c3ed7e9, d95529b8, all 2026-07-05).
- verdict: P8 decides.

### SOC-04 The selection pipeline is written out twice, in `social:phase-a` and `social:select`
- kind: parallel-implementation
- where: apps/scraper/scripts/social-phase-a.ts:163-249, apps/scraper/scripts/social-select.ts:59-118 (the selection pipeline's target is apps/scraper/src/social/phase-a.ts), placeholder writes apps/scraper/scripts/social-phase-a.ts:278-328 and apps/scraper/scripts/social-select.ts:126-148, which stay in their scripts
- evidence: Read both. The same nine steps in the same order: `queryEvents(max*3)`, `liveMusicPool`, `availablePool(availabilityOpts(...))`, `slotCutoff` + `dropStartedBeforeSlot`, `narrowCandidates`, `dateRangeOf`, the `toSelectedEvent` + `priceFact` + `localizeVenueZh` map, `planVariety(rankCoverTemplates(coverSignalsFor(...)))`, then the `/tmp/{platform}-{theme}.json` write. Drift already shipped: `availabilityOpts` exists because "the select script passed childAudience only" (phase-a.ts:138-143, 2026-12-13..19 batch). The placeholder rules still differ: Phase A overwrites a placeholder and keeps a finished post, select skips any existing post.json.
- target shape: One exported `selectPost(job, publishDate, history)` in phase-a.ts returning `{picked, events, dateRange, variety, coverTemplate, short}`, Both scripts call it and keep argument parsing, logging and their own placeholder write; this finding leaves the placeholder write in the scripts, and SSOC-10 does not move it. The two placeholder rules differ, and one `writePlaceholder` with Phase A's rule would change `social:select`'s behaviour, so that change needs its own issue.
- size: ~70 lines removed / 3 files
- risk: medium. No test covers either script today, so the move should land with a test of `selectPost` on a stubbed query.
- verdict: do. This is the duplication that has already caused a wrong post.

### SOC-05 The Facebook pool re-implements the availability drop and the price string
- kind: parallel-implementation
- where: apps/scraper/scripts/social-fb-pool.ts:92-136 (probe loop, drop by `state`, each pool's sign-up deadline), apps/scraper/src/social/availability.ts:494-524 (`closedBeforePost`, `signupClosesAt`), apps/scraper/src/social/fb-pool.ts:67-74 (`priceOf`), apps/scraper/src/social/query.ts:452-457 (`currencyPrefix`)
- evidence: The FB script shares `closedBeforePost` with `dropUnavailable`, and each pool closes at the first post date among the groups that read it. `priceOf` prints the currency through the exported `currencyPrefix`, and still gives `"?"` for null/null on purpose. The script's own probe loop and drop by `state` (social-fb-pool.ts:92-111) stay and do not move onto `dropUnavailable`: each pool reads the per-row verdict (`audiences`, `closesAt`, :119-129), `dropUnavailable` returns only kept, dropped and unknown lists, and the per-group children and adult drops never enter the shared pool.
- verdict: fixed by #82 and #83 (PR #204, PR #210), nothing left.

### SOC-06 Event photos are downloaded by two different functions
- kind: parallel-implementation
- where: apps/scraper/src/social/image.ts:31-44 (`downloadImage`, used by apps/scraper/scripts/social-fb-photos.ts:48-49), apps/scraper/scripts/social-prep.ts:60-73 (inline `download`), apps/scraper/src/social/image-enricher.ts:52-57 (`unescapeHtml`), apps/scraper/src/social/image-enricher.ts:146-166 (`resolveBestImage`, `resolveBestImagesForEvents`), apps/scraper/src/social/query.ts:994-1003
- evidence: Read all. Both unescape the URL first ("esplanade: `&amp;hash=…` → 404"): prep inline, `downloadImage` through image-enricher.ts's `unescapeHtml` (#131). prep sends the full UA, waits 20 s and throws on a non-OK status. `downloadImage` sends `SGToday/1.0`, waits 10 s, and returns null on any failure, so fb-photos can report only "no image", never the status. `resolveBestImagesForEvents` claims to be "used by social/query.ts" but knip lists it unused and query.ts:994-1003 re-writes the same `Promise.all` inline.
- target shape: One `fetchPhoto(url, { userAgent, timeoutMs })` in image-enricher.ts that unescapes, fetches, and throws with the status on a non-OK answer. prep calls it with its current full UA and 20 s. fb-photos calls it with `downloadImage`'s current `SGToday/1.0` and 10 s, treats a throw as null, and still prints no image. The rest of image.ts is frozen with SOC-01, and P8 decides. Once fb-photos uses `fetchPhoto`, `downloadImage` has only frozen callers (templates/*) and stays where it is. `resolveBestImagesForEvents` has no caller and stays in place: it is frozen, and P8 decides.
- size: ~30 lines removed / 4 files
- risk: low. prep and fb-photos send the same requests, wait the same time and print the same lines. Moving fb-photos onto prep's UA and timeout, and printing the status, would change existing output and is not done (D10 in #69).
- verdict: do.

### SOC-07 SGT calendar arithmetic is written six ways
- kind: parallel-implementation
- where: apps/scraper/src/social/query.ts:138, :173, :212, :584 (`Date.parse(\`${d}T00:00:00+08:00\`)`), apps/scraper/src/social/query.ts:604-618 (`toSgtIso`, manual `+8h`), apps/scraper/src/social/query.ts:667-674 and :719-723 (noon-anchor day walk, two encodings), apps/scraper/src/social/query.ts:781-866 (`computeDateWindow`, `setDate` on the host zone), apps/scraper/src/social/query.ts:435-445 and :748-760 (Intl formatting), apps/scraper/src/social/phase-a.ts:61-69 (`addDays`, `weekdayOf` on UTC midnight), apps/scraper/src/social/phase-a.ts:164 and :186, apps/scraper/src/social/repost.ts:62-71 (`Date.UTC`, `hour - 8`), apps/scraper/src/social/variety.ts:181-183 (`dayDiff`), apps/scraper/src/social/variety-io.ts:114-119, apps/scraper/src/social/availability.ts:494-495 and :506 (`closedBeforePost`, called by `dropUnavailable` and scripts/social-fb-pool.ts), apps/scraper/src/social/fb-groups.ts:398-402 and :442-449 (luxon in `utc`)
- evidence: rg for `+08:00`, `setUTCDate`, `getUTCDay`, `86_400_000`, `toISOString().slice(0, 10)`, `Asia/Singapore`. Only fb-pool.ts and fb-schedule.ts use `lib/dates/sgt-time.ts`, which the root CLAUDE.md requires ("never raw `new Date(string)`, manual `+8h`, or `Intl` for zone conversion"). The comments carry the cost: phase-a.ts:71-77 and query.ts:663-666 each document an off-by-one-day trap the other idiom avoids. `computeDateWindow` adds days with `setDate`, which works in the host zone. Its own `tonight` branch (query.ts:830-832) warns against `setHours` for the same reason. That is latent on a DST host (inferred, CI and the owner's Mac have no DST).
- target shape: Three helpers on YYYY-MM-DD strings in `lib/dates/sgt-time.ts` (`sgtMidnightMs`, `addDays`, `weekdayOf`, plus `dayDiff`), built on luxon, next to the existing `sgtInstant` and `sgtDate` (an instant's SGT date). Replace the call sites, and reuse `sgtDate` wherever an instant's SGT date is needed. Keep `computeDateWindow`'s output format, which tests assert.
- size: ~60 lines removed / 8 files
- risk: medium. Every window and dedup range is computed by rewritten code, and the results must stay byte-identical. Pinned by `tests/social/phase-a.test.ts`, `query-window-dedup.test.ts`, `date-range.test.ts`, `repost.test.ts`, `variety.test.ts`, `fb-groups.test.ts`, `tests/social/query-date-window.test.ts`, `friday-night-theme.test.ts`. Run them under `TZ=America/New_York` as well as UTC.
- verdict: do, in P3 (group 3b), in its own PR. It is the riskiest item in 3b.

### SOC-08 The live cover ranker lives inside the SVG cover renderer, and the cover names are listed twice
- kind: other
- where: apps/scraper/src/social/ps/covers.ts:1011-1055 (`CoverSignals`, `rankCoverTemplates`), apps/scraper/src/social/ps/covers.ts:1057-1075 (`pickCoverTemplate`, `assignCoverTemplates`) (frozen, not edited), apps/scraper/src/social/ps/covers.ts:986-993 (`COVERS` keys) (frozen, not edited), apps/scraper/src/social/variety.ts:42-50 (`COVER_TEMPLATES`), apps/scraper/src/social/cover-signals.ts:12
- evidence: scripts/social-phase-a.ts:24 and scripts/social-select.ts:16 import `rankCoverTemplates` from ps/covers.ts, which pulls in ps/type-helpers → render-harness → slide-lint, placement, text-metrics → glyph-raster, register-fonts. So every direct-design selection loads the P×S renderer stack. `direct-design.md:4` names this exception. The six cover keys are typed twice, once as `COVERS` keys and once as `COVER_TEMPLATES`. knip lists the six `c0N` exports and `CoverTemplate` as unused.
- target shape: Move `CoverSignals` and `rankCoverTemplates` (ps/covers.ts:1011-1055, 45 lines) into cover-signals.ts and type them against `COVER_TEMPLATES`. `pickCoverTemplate` and `assignCoverTemplates` are called only by tests and are frozen under this finding (P8 decides): they stay where they are in ps/covers.ts and import `rankCoverTemplates` and `CoverSignals` from cover-signals.ts. The rest of ps/covers.ts is frozen with SOC-12: `COVERS` keeps its own keys, and the only edits there are removing the 45 moved lines and adding that import. Both scripts and `cover-signals.test.ts` import `rankCoverTemplates` from cover-signals.ts.
- size: ~45 lines moved / 4 files (ps/covers.ts, cover-signals.ts and the two scripts' imports), plus the import in `cover-signals.test.ts`
- risk: low. Pure move. Pinned by `__tests__/covers.test.ts` and `tests/social/cover-signals.test.ts`.
- verdict: do.

### SOC-09 Canvas sizes are defined four times and `PLATFORM_DIMENSIONS` is wrong for Instagram
- kind: repeated-config
- where: apps/scraper/src/social/types.ts:294-297, apps/scraper/src/social/image-lint.ts:56-68, apps/scraper/scripts/social-render-html.ts:23, apps/scraper/src/social/legacy/render-plan.ts:186 (frozen, not edited), apps/scraper/src/social/reel.ts:43-44
- evidence: `PLATFORM_DIMENSIONS.instagram` is 1080×1350, the retired 4:5 carousel. image-lint.ts:58-63 says it kept its own `CANVAS` (instagram 1080×1920) because ~20 layout modules depend on the old value. render-html and render-plan inline the same 1440 and 1920 numbers.
- target shape: It does not wait for SOC-01 and SOC-02. Only frozen code reads the 1350 value (the 17 chassis and image.ts), so `PLATFORM_DIMENSIONS` keeps it until P8 and needs no edit. image-lint.ts exports its `CANVAS`, and reel.ts and the render-html script import it.
- size: ~8 lines removed / 3 files
- risk: low. The frozen chassis and their tests are untouched.
- verdict: do (P6).

### SOC-10 `caption.md` sections are parsed three times
- kind: near-clone
- where: apps/scraper/src/social/caption-lint.ts:110-131 (`sectionRe` and `section`), apps/scraper/src/social/variety-io.ts:34-40 (`section`), tag extraction at apps/scraper/src/social/caption-lint.ts:133-136, :229 and apps/scraper/src/social/variety-io.ts:78-80
- evidence: Read all three. The same `^##[ \t]*<heading>[^\n]*\r?\n([\s\S]*?)(?=^##[ \t]|$(?![\s\S]))` regex. caption-lint escapes the heading, variety-io does not, so a heading with a regex metacharacter parses in one gate and not the other (checked, not a defect: the three calls of `section()` pass fixed headings with no regex metacharacter). The `#[^#\s]+` tag regex appears four times.
- target shape: One `captionSection(md, heading, {regex?})` and one `captionTags(text)` exported from caption-lint.ts. variety-io imports them.
- size: ~15 lines removed / 2 files
- risk: low. `tests/social/caption-lint.test.ts` and `tests/social/variety-io.test.ts` pin both readers.
- verdict: do.

### SOC-11 Post folders are walked by three loaders with three tolerance rules
- kind: parallel-implementation
- where: apps/scraper/src/social/query.ts:654-699 (`loadRecentSelectedUrls`), apps/scraper/src/social/query.ts:711-738 (`loadPreviousThemeUrls`), apps/scraper/src/social/variety-io.ts:104-128 (`loadPostRecords`), apps/scraper/src/social/variety-io.ts:25-32 and apps/scraper/src/social/fb-history.ts:13-15 (`readJson`), apps/scraper/src/social/query.ts:660 and :718 (output root from `__dirname`), apps/scraper/scripts/social-image-lint.ts:100-111 (repeat refs resolved by hand next to `repostFrames`, repost.ts:186-188)
- evidence: Read all. All three walk `output/social/{date}/{platform}/{theme}/post.json` over a date window, each with its own date math (SOC-07). The query loaders swallow bad JSON, variety-io returns null, fb-history throws. The output root is built in 16 places across src/social and scripts (8 found by `rg -n '"output", "social"'`, the rest as `"./output/social"` and similar strings), and at least four are relative to the cwd (scripts/social-phase-a.ts:153, :251, scripts/social-select.ts:106, :126).
- target shape: One `postDirs(root, platform, fromDate, toDate)` in post-dir.ts and one `SOCIAL_ROOT`. The two query loaders become filters over `loadPostRecords` output (a record gains `sourceUrls`). Each of the three bad-JSON rules stays as it is (query swallows, variety-io returns null, fb-history throws), and each gets a name. Picking one rule for all would change existing output and is not done (D10 in #69).
- size: ~50 lines removed / 4 files plus scripts
- risk: medium. The -5 dedup depends on it. `query-window-dedup.test.ts` and `variety-io.test.ts` pin the windows.
- verdict: maybe. After #167's SSOC-04, when both query loaders already live in `post-history.ts` and P3 has moved SOC-07's date math onto `lib/dates/sgt-time.ts`.

### SOC-12 7,601 lines at the top level serve only the `-fixed` path
- kind: other
- where: apps/scraper/src/social/ps/contract.ts, ps/slide-data.ts, ps/type-helpers.ts, ps/covers.ts (1,495 lines), apps/scraper/src/social/render-harness.ts, render-kit.ts, slide-lint.ts, placement.ts, text-metrics.ts, glyph-raster.ts, contrast.ts, layouts/types.ts, layouts/palettes.ts, layouts/auto-color.ts, layouts/register-fonts.ts (2,534 lines), apps/scraper/src/social/legacy/** (3,572 lines)
- evidence: Import graph: these are reached only from `legacy/` and its three scripts, except `rankCoverTemplates` (SOC-08). `docs/deployment-and-ops.md` §3 says the measurement gate is "the `-fixed` SVG path only". `docs/project-history.md:531` says the P×S code "moved to `src/social/legacy/`", but these files stayed. The newest `_slides.json` on this machine is 2026-09-30 and every post since 2026-10-01 has a direct-design `selection.json` (measured with `ls output/social/*/*/*/{_slides,selection}.json`). The latest commit touching legacy/ or ps/ is 35350925 (2026-10-27, a test). The 29 `p0N`/`s0N` knip "unused exports" are reached through `TREATMENTS` and `STYLES`.
- target shape: Owner decision in P8. Either retire the `-fixed` skills and delete this stack with its ~3,500 test lines, or keep it with a header comment that says why. It is not moved while frozen.
- size: delete ~7,550 lines + ~3,500 test lines / ~40 files
- risk: retirement removes a fallback the owner chose to keep on 2026-09-30.
- verdict: P8 decides. `-fixed` is the documented fallback path.

### SOC-13 Two exported `liveMusicPool` functions do different jobs
- kind: other
- where: apps/scraper/src/social/query.ts:204-221, apps/scraper/src/social/live-music-io.ts:10-30
- evidence: query.ts's version admits the two date "doors" inside `queryEvents`. live-music-io.ts's version drops non-music SISTIC genres and is what the scripts import. Same name, same theme, different stage.
- target shape: Rename query.ts's to `liveMusicWindowPool` (it has no caller outside query.ts and tests).
- size: 0 lines / 3 files
- risk: low. `tests/social/live-music-onsale-pool.test.ts` imports it by name.
- verdict: not done on its own. SSOC-04 is the reference: its step 3 does this rename. This finding adds nothing to it and is finished with SSOC-04.

### SOC-14 Type copies: `ValueBias` and the platform union
- kind: exact-clone
- where: apps/scraper/src/social/query.ts:255, apps/scraper/src/social/types.ts:13, apps/scraper/src/social/post-dir.ts:8, apps/scraper/src/social/query.ts:656 and :713
- evidence: `ValueBias` is declared identically in both files. knip lists the export of query.ts's copy as having no importer. Inside the file, `scoreEvent` and `selectEvents` use the copy. post-dir.ts and the two query loaders inline `"rednote" | "instagram"` next to `Platform` in types.ts.
- target shape: Import `Platform` in the three places. The `ValueBias` copy at query.ts:255 stays in place: its `export` is frozen until P8. When SSOC-04 moves `scoreEvent` and `selectEvents` out, they import `ValueBias` from types.ts (the two declarations are identical), and the copy is left with only its frozen `export`. All #167's SSOC-04 needs from this finding is the two loaders' move to `Platform`.
- size: ~3 lines changed / 2 files
- risk: low.
- verdict: do.

### SOC-15 The "is there a link" regex is copied between two gates
- kind: exact-clone
- where: apps/scraper/src/social/html-gates.ts:92 (`URL_RE`), :98-101 (`hasUrl`), apps/scraper/src/social/fb-lint.ts:25 (`LINKISH`)
- evidence: `/https?:\/\/|www\.|\b[a-z0-9-]+\.(?:sg|com|org|net|io)\b/i` in both. html-gates wraps it with `BARE_HOST_RE` in the exported `hasUrl`, which both RedNote slides and RedNote captions (`lintCaption`, caption-lint.ts:235) use for "no URL" (#132). fb-lint keeps its own `LINKISH` for groups that ban links.
- target shape: html-gates.ts exports `URL_RE`, fb-lint imports it and drops `LINKISH`. Switching fb-lint to `hasUrl` would also count bare hosts like `lu.ma/x` as links, a stricter rule, and is out of scope here.
- size: ~1 line removed / 2 files
- risk: low.
- verdict: maybe. Two copies of one line. Worth it only when someone touches either gate.

### SOC-16 Two Playwright HTML gates
- kind: parallel-implementation
- where: apps/scraper/scripts/social-fb-cards.ts:36-48 (inline `scrollWidth` overflow check), apps/scraper/src/social/html-gates.ts:103-180 (`lintHtmlSlide`)
- evidence: Both load HTML in Chromium, screenshot it, and fail on text overflow. fb-cards checks overflow only. `lintHtmlSlide` also catches off-canvas, clipped and tiny text.
- target shape: fb-cards measures with the render-html measurement and calls `lintHtmlSlide` with `requireIndex: false` and a `platform` that skips the URL rules.
- size: ~10 lines removed / 2 files
- risk: low.
- verdict: not done. Calling `lintHtmlSlide` from fb-cards would also fail cards on off-canvas, clipped and tiny text, which would change existing output and is not done (D10 in #69). The card layout has been stable since week 1, and the gain here was coverage, not lines.

### SOC-17 Publish slot times live in four places
- kind: repeated-config
- where: apps/scraper/src/social/phase-a.ts:30-39 (`THEME_DAY_OFFSET`), apps/scraper/src/social/phase-a.ts:118-120 (`PLATFORM_DAY_OFFSET`), apps/scraper/src/social/phase-a.ts:164 and :186 (09:00 written twice), apps/scraper/src/social/repost.ts:40-55 (`REPOSTS` hour 9), workers/ig-publisher/src/slots.ts:36-52
- evidence: The day comes from phase-a, the time from the worker, the RedNote Saturday 09:00 from two literals, and the Sunday 17:30 only from the comment on `SUNDAY_NEXT_WEEK_CUTOFF` (phase-a.ts:41-45). `tests/ig-publisher/repost-slots.test.ts` pins `REPOSTS` against `REPEAT_SLOTS`.
- target shape: One `PUBLISH_SLOTS` table (platform, theme → day offset and SGT time) in phase-a.ts. `slotCutoff`, `dropStartedBeforeSlot` and `SUNDAY_NEXT_WEEK_CUTOFF` derive from it, and a test pins it against the worker.
- size: ~10 lines removed / 3 files
- risk: medium. The worker is a separate package and is deployed by hand.
- verdict: maybe.

### SOC-18 `query.ts` holds seven jobs in 1,006 lines
- kind: oversized-file
- where: apps/scraper/src/social/query.ts:1-1006
- evidence: Read in full. Scoring tables and `scoreEvent` (12-336), `selectEvents` (338-433), display formatting (435-556), the future guard (558-601), date math (603-618, 762-869), disk dedup loaders (620-738), the Supabase query (871-1006).
- target shape: SSOC-04 moves the date math (SOC-07 first replaces its internals in P3) and the loaders out. Move the display helpers (`formatEventTime`, `currencyPrefix`, `formatEventPrice`, `extractVenueFromDescription`, `cleanVenue`, `toSelectedEvent`) to event-facts.ts, which already imports `extractVenueFromDescription` from here. fb-pool.ts imports `extractVenueFromDescription` and `currencyPrefix` (#83) from here, and is repointed to event-facts.ts with them. What remains is scoring and the query, ~550 lines.
- size: 0 lines removed, ~200 moved / 4 files
- risk: low as a move.
- verdict: not on its own. #167's SSOC-04 is the reference: its step 1 moves the loaders and step 2 the display helpers. This finding adds nothing to it, stays as SSOC-04's basis, and is ticked with SSOC-04.

## Not duplication

- `computeDateWindow` "weekend" (Sat to Sun) and `weekendWindow` in fb-pool.ts (Fri 00:00 to Mon 00:00) cover different weekends for different readers.
- `postDate` (day granularity, fb-groups.ts:442-449) and `repostGapError` (instant, fb-schedule.ts:237-246) check the repost gap twice on purpose. fb-schedule.ts:231-236 says why.
- `lintHtmlSlide` and `lintSlide` share audit axes but measure a DOM and an SVG for two pipelines.
- `lintCaption`, `checkVariety` and `lintFbWeek` gate different things (length and tags, rotation, Jaccard overlap).
- The `threads` and `facebook` rows in `PLATFORM_LIMITS` look dead but `social:caption-lint` with no date still lints 65 historical facebook and 45 threads captions.
- `unescapeHtml` (a URL attribute) and `decodeTitleEntities` (display text) decode for different targets. The other two decoders (image.ts:101, layouts/text-fit.ts:161) go with SOC-01 and SOC-02.
- `availability.ts` / `availability-io.ts` and `live-music.ts` / `live-music-io.ts` are pure-versus-network splits that keep the rules testable.
- `priceFact` re-reads the formatted price on purpose, as a second opinion against `formatEventPrice`.
- `escapeXml` in render-harness.ts, `xmlText` in glyph-raster.ts and `esc` in fb-cards.ts escape for SVG, a self-contained instrument and HTML. Only reel-chassis.ts's copy is a defect, and it goes with SOC-03.
- `REPOSTS` and the worker's `REPEAT_SLOTS` are a cross-package pair already pinned by a test.

## Could not check

- `apps/scraper/scripts/**` beyond the selection, fb-pool, prep, fb-photos, fb-cards and image-lint passages quoted above. That is another agent's slice.
- `legacy/ps/style-examples.ts` (1,923 lines) and `legacy/ps/photo-treatments.ts` (718) line by line. jscpd reports no clone in them.
- The 17 chassis bodies beyond jscpd and the import graph. They are dead either way.
- Whether the `-fixed` path is used on any machine but this one. Only local `output/social` was listed.
- Entity decoders in `src/sources/**` and `src/lib/**` that may overlap `decodeTitleEntities`.
- Tests. Social tests sit in three trees (`src/social/__tests__` 47 files, `src/social/legacy/__tests__` 6, `tests/social` 9), and `reel-audio-ledger.test.ts` exists in two of them. Since #146 (T8) the live ones are all in `tests/social`, and only the 13 frozen files and `legacy/__tests__` stay under `src`.
- Duplicated rules inside the skill prose under `.agents/skills/sg-today/`.
