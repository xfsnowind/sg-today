# Test audit: scraper social slice (`apps/scraper/src/**` tests + `apps/scraper/tests/social/**`)

## Summary
64 files, 990 static `it` cases (inventory counts; loops expand some at runtime, e.g. text-metrics runs 50, ps.test 58).

| Verdict | Files | Static tests |
| --- | --- | --- |
| KEEP | 28 | 418 |
| KEEP-TIDY | 19 | 462 |
| MERGE | 10 | 69 |
| DELETE | 6 | 36 (layouts.test expands to 35 at runtime) |
| REWRITE | 1 | 5 |

Inside KEEP-TIDY/MERGE files about 34 more cases can go: render-kit 15 (dead estimators), render-harness 11 (subsumed), image-lint 1, cover-signals 1, query-window-dedup 1, the reel-audio ledger merge 2, image.test 3.
No test needs a network call after the image.test rewrite. Runs used: 2 of 10 (text-metrics: 50 pass, 0.65s; legacy/ps: 58 pass, 5.1s) plus one ffprobe check.

## Slice questions
**Dated files.** Merge all six `availability-2026-*.test.ts` into `availability.test.ts`, regrouped by source (NParks, NLB, Meetup, SISTIC, Eventbrite, Luma, National Gallery, dropUnavailable). Each test keeps its batch date in its comment. No case is lost. Every file re-declares the same `fixture()`/`page()` pair; jscpd flags 12 lines of header shared by 12-05 and 12-12. The source branches in `readAvailability` are the real axis, and a rule for one source is currently spread over up to five files (NParks: 11-06, 11-13, 11-20, 12-05, base). `live-music.test.ts` and `event-facts.test.ts` already put later batches in dated `describe`s inside the subject file. That is the pattern to keep.

**Dead code under test.** I walked the import graph from every `package.json` script and every `scripts/*.ts` (now `scripts/refactor/unreachable.mjs`). 30 social source files are unreachable. knip lists only 5 of them because it counts test files as entry points. The other 25 stay alive only through tests:
- `generate.ts` -> `text.ts`; `templates/*` -> `translate.ts`, `translation-loader.ts`; `layouts/index.ts` + 19 layout files incl. `fit-image.ts`, `text-fit.ts`; `reel-render.ts` -> `reel-chassis.ts`, `reel-cover.ts`.
- rg finds no skill, doc or CI step that runs them. Legacy skills call LAYOUTS "DEPRECATED ... kept only for historical reference and existing scraper-side smoke tests" (`.agents/skills/sg-today/legacy/sg-today-rednote-fixed/SKILL.md:433`).
- Tests with a dead subject (DELETE): `layouts`, `fit-image`, `reel-chassis`, `reel-cover`, `text`, `translate`. Partial: `image.test` (hexToRgb, createGradientBuffer), `render-kit` (`fitFontSize` has no caller; `textWidth` appears only in comments), `cover-signals` (`assignCoverTemplates` has no caller, though `.agents/.../sg-today-weekly-batch-fixed/SKILL.md:319` still says phase-a uses it).
- Still used, keep: `layouts/auto-color.ts`, `palettes.ts` and `types.ts` (via `legacy/scripts/social-render-ps.ts`, `ps/covers.ts`).

**Legacy coverage.** `legacy/__tests__` (6 files, 78 tests) covers only `legacy/` code, which `social:render-ps` and `social:check-combos` still run for the `-fixed` skills, so KEEP. Wider finding: the whole SVG gate stack is live only through the P x S path. That stack is `placement`, `slide-lint`, `text-metrics`, `glyph-raster`, `render-harness`, `render-kit`, `ps/type-helpers` and the renderer half of `ps/covers.ts`. Direct design imports only `html-gates.ts` (`scripts/social-render-html.ts:21`). The stack looks reachable from live scripts only because `rankCoverTemplates` shares `ps/covers.ts` with `renderCover`. About 230 tests (covers, placement, slide-lint, text-metrics, render-harness, render-kit, ps-*) guard the legacy path. If the owner ever retires the `-fixed` skills, all of them go together. Split `rankCoverTemplates` out of `ps/covers.ts` first so that boundary is visible.

**Slow tests** (rasterise or calibrate):
- PS_STACKS calibration plus gate renders: `legacy/ps.test.ts` (210 combos x 2 canvases through `lintSlide`, asserts no hard finding; 5.1s measured), `ps-styles`, `ps-fixes`, `covers.test.ts`. They assert gate findings are empty and that each template has its structural features.
- Georgia calibration through `glyph-raster` (librsvg): `text-metrics` (widths vs raster ink, within 3%), `placement` (boxes equal `measureTextExact`), `render-harness` (wrap stays in budget; `writeSlide` writes or refuses), `slide-lint` (axis findings).
- sharp rasterising: `layouts` (35 PNG renders, assert dimensions only), `reel-chassis` and `reel-cover` (1080x1920 dimensions plus "skeletons differ"), `fit-image` (pixel colour of the letterbox), `reel.test` (padding dimensions; ffmpeg mp4 size and duration). The first three are DELETE, which removes about half of the sharp work.
- Font and binary gates: `text-metrics.test.ts:162,277,318,376` are `describe.skipIf(!FONTS_AVAILABLE)`. CI is `ubuntu-latest` with no font install (no fonts or Georgia in `.github/workflows/*.yml`), so the raster ground-truth suites most likely run only on the owner's Mac (inferred from the comment at `text-metrics.test.ts:21-27`). `reel.test.ts:168,192` skip without ffmpeg.

**Two locations.** `src/social/__tests__` (49) and `src/social/legacy/__tests__` (6) date from the generator's first commit (2026-04-24). `tests/social` (9) started 2026-05-19 and grew in parallel. Each file landed wherever its author started; no rule decides which goes where. Verdict: **`apps/scraper/tests/social/` wins.** Done with #146: only the 13 frozen files and `legacy/__tests__` are left under `src`.
- 230 of the scraper's test files already live under `apps/scraper/tests/` (lib, sources, handlers, scripts, including `tests/scripts/social-r2-*.test.ts`).
- A golden-fixture loader already exists at `tests/fixtures/_helpers/load.ts`.
- CLAUDE.md's audit step 2 says to search `apps/scraper/tests/`.

Do it as one pure-move commit before any merge: move tests to `tests/social/` and `tests/social/legacy/`, fixtures to `tests/fixtures/social/`, and rewrite `../x.js` to `../../src/social/x.js` (tsc catches misses). Legacy tests stay one directory, so deleting legacy is still one `rm -r`. Fix the four path-coupled files under Refactor safety in the same commit.

## Patterns
1. **Tests that keep dead code alive** (above). The knip list is not a safe dead-code oracle for this repo because it treats tests as entry points.
2. **Assertions that cannot fail.**
   - `tests/social/reel.test.ts:180`: the `ffprobe` helper pins `-select_streams v:0`. On an mp4 with an AAC track, `stream=codec_type=audio` still prints `""`. I measured this, so "no audio stream" is never actually checked.
   - `query.test.ts:190`: `selected.every(e => !e.is_sold_out)` passes on `[]`.
   - `image-enricher.test.ts:53,90,99,158`: "without fetching" stubs `fetch` to throw but never asserts it went uncalled. A `catch` in the code would hide a fetch.
   - `image.test.ts:27-35`: `downloadImage` returns null on a real DNS failure, and it would also pass if it always returned null.
3. **Same case twice.**
   - `image-lint.test.ts:86` vs `:111` (identical input and output, "pinned again").
   - `src/.../reel-audio-ledger.test.ts:17,31` vs `tests/social/reel-audio-assignments.test.ts:68` and `tests/social/reel-audio-ledger.test.ts:22`.
   - `query-window-dedup.test.ts:499` vs `tests/social/query-date-window.test.ts:127`.
   - `types.test.ts:51` vs `live-music-onsale-pool.test.ts:63`.
   - `render-harness.test.ts:108-119` (10 cases) is subsumed by `:383-412`, and `:230` by `:449`.
4. **Logic tests resolved through live registry data.** `fb-schedule.test.ts` reads real `FB_GROUPS` rows (`:82`, `:242`, `:326`), so moving a slot breaks scheduling arithmetic tests. `fb-lint.test.ts:29,149` already shows the fix: spread a fixture group. The registry pins in `fb-groups.test.ts` are deliberate guards and stay.
5. **Golden corpora over committed content.** `fb-lint.test.ts:173` (every committed FB week must lint), `variety.test.ts:49` (catalogue vs `.agents/.../template-thumbs`), `tests/social/reel-audio.test.ts:121` (manifest files exist), `caption-lint` via the CLI over 45+ historical captions. They are good guards, but each content commit can turn the unit suite red. Keep them, and name them as corpus tests.
6. **Temp dirs never removed**: `variety-io.test.ts:15`, `fb-lint.test.ts:209`, `tests/social/reel-audio-assignments.test.ts:69`, `reel.test.ts:101-165` (rm only on success).

## Shared helpers worth extracting
- **Event factory** (`makeEvent`/`ev`, 7 copies; jscpd clone 29 lines): `phase-a.test.ts:18`, `query.test.ts:11`, `query-window-dedup.test.ts:16`, `tests/social/friday-night-theme.test.ts:12`, `tests/social/live-music-onsale-pool.test.ts:42`, `fb-pool.test.ts:5`, `phase-a.test.ts` (narrowCandidates `ev`, near line 290). No repo-wide Event factory exists (rg). Put one in `tests/social/_helpers/event.ts`.
- **Fixture reader** (`HERE`+`fixture()`, 8 copies): six `availability-2026-*` files, `placement.test.ts:9`, `slide-lint.test.ts:8`. Use `tests/fixtures/_helpers/load.ts`.
- **PS_STACKS calibration hook** (4 copies with the 180s timeout): `covers.test.ts:59`, `legacy/ps.test.ts:44`, `ps-styles.test.ts:37`, `ps-fixes.test.ts:72`. Georgia calibration repeats in `placement`, `render-harness:21`, `text-metrics:29`.
- **fetch stubbing**: four manual `global.fetch` save/restore blocks in `image-enricher.test.ts:39,108,155,190`. Use `vi.stubGlobal`.
- **FbGroup fixture builder**: `fb-lint.test.ts:29,149` builds groups by hand; `fb-schedule` needs the same.
- **Temp-dir helper** (`withTempDir`): fb-history, fb-lint, variety-io, reel, query-window-dedup, three reel-audio files.

## Coverage gaps
rg for each module name across both test dirs. All of these have no importing test.
- **`scripts/social-render-html.ts`** (175 lines). The Playwright half of the live gate builds `SlideMeasure` (rects, `clipRect`, `scale`, bleed and clip-ok markers). `html-gates.test.ts` only feeds hand-built measures, so a refactor that mis-measures passes every test. Add a golden test: render 2-3 tiny HTML fixtures in headless chromium and assert the findings.
- **`scripts/social-fb-publish.ts`** (625 lines). Publishes unattended to Facebook groups through the owner's Chrome. It handles arm/re-arm, reading and writing `_schedule.json`/`_published.json`, and applying `postByError`/`repostGapError` at arm time. Only the pure helpers in `fb-schedule.ts` (`stateOf`, `dueTarget` and the gap rules) and `armSchedule`/`pastWeeks` in `fb-history.ts` are tested. Extract the arm plan into a function, then add a contract test over a temp week folder with no CDP.
- **`scripts/social-phase-a.ts`** (347) and **`scripts/social-select.ts`** (149). They wire `narrowCandidates`, `availablePool`, `liveMusicPool`, `rankCoverTemplates` and `planVariety`, then write `/tmp/{platform}-{theme}.json` and placeholder `post.json`. The two scripts already drifted once (`availabilityOpts`, 2026-12-13). Add a characterization test with an in-memory pool and stubbed probes, compared against golden JSON.
- **`scripts/social-prep.ts`** (119). Rebuilds `_persist.json` from `/tmp`, and a backfill appended to `_persist` vanishes (known trap, project memory). Add a unit test over temp dirs.
- **`src/social/availability-io.ts`** (58). Per-URL cache (query stripped through `probeUrl`), parallel warm-up, and the "unreadable, kept" log. This is the path that drops events from every post. Add a unit test with stubbed fetch: one fetch per URL across calls, a thrown fetch lands in `unknown`.
- **`src/social/live-music-io.ts`** (30). Fail-open on an empty SISTIC detail and a missing `primary_genre`. Add a unit test with a mocked `fetchDetail`.
- **`scripts/social-image-lint.ts`** (185). The pixel row statistics feeding `lintPostImages` are untested; only synthetic numbers are. Add a golden test on two small JPEG fixtures (flat band, textured).
- Thin CLIs over tested libs: `social-repost`, `social-variety-lint`, `social-caption-lint`, `social-fb-lint`, `social-fb-cards`, `social-fb-photos`, `social-fb-pool`, `social-run-stats`, `social-reel`. Add one smoke test each (exit code on a fixture dir) to catch argument and path breaks during file moves.

## Refactor safety
These break on a pure move or rename with behaviour unchanged. Fix them first, in the move commit.
- `src/social/__tests__/reel-audio-ledger.test.ts:47`: the child script imports `join(process.cwd(), "src/social/reel-audio.ts")`. It breaks on a file move, and when vitest runs from the repo root.
- `variety.test.ts:44` (`../../../../../.agents/...`), `fb-lint.test.ts:174` (`../../../output/social/fb-groups`), and every `HERE/fixtures` reader (availability x6, placement, slide-lint): paths relative to the test file.
- `phase-a.test.ts:833` (`activityKey`): a helper only `phase-a.ts` uses. It breaks if the key builder is merged or renamed.
- SVG-markup assertions:
  - `covers.test.ts:84` (`url(#c02band)`)
  - `ps-styles.test.ts:111` (exact `<rect x="0" y="0" width="150" height="1440"`)
  - ps-fixes markup checks

  A renderer reshuffle with identical pixels fails these. Rewrite them to `parsePlacement` geometry when touching legacy.
- `cover-signals.test.ts` and `covers.test.ts` import cover selection from `ps/covers.ts`. Splitting the selector from the renderer (recommended) is an import-only change.
- Not refactor breaks but data breaks: `fb-schedule`, `fb-groups`, `types`, `rednote-topics`, `repost`. These pin registry and config values on purpose. A config edit, not a reshape, turns them red.

## Not opened
None. Every file was opened. Files read fully: all six availability-dated files, availability, contrast, cover-signals, covers, date-range, event-facts, every fb-* file, fit-image, html-gates, image, image-enricher, image-lint, layouts, post-dir, query, rednote-topics, reel, reel-chassis, reel-cover, render-kit, run-stats-render-re, text, translate, types, combo-check, render-ps-args, and tests/social reel-audio x4, family-adult-only, friday-night-theme, query-date-window.

These large files were read in part, then skimmed by test title because the pattern was uniform:
- phase-a (1-520, then 830-867)
- query-window-dedup (1-66, 376-513)
- live-music (1-200, 440-497)
- placement (1-120)
- slide-lint (1-140)
- text-metrics (1-80)
- render-harness (1-122, 221-300, 361-453)
- repost (1-80)
- variety (1-60)
- variety-io (1-70)
- venue-extractor (1-100)
- render-plan (1-60)
- ps, ps-styles, ps-fixes (heads)
- caption-lint (1-60)
- live-music-onsale-pool (1-90)
