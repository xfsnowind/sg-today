# Direct design — the model designs every slide

Shared by `/sg-today-rednote`, `/sg-today-instagram` and `/sg-today-weekly-batch`.
The `-fixed` skills keep the P×S code library (`src/social/legacy/`, plus the cover layer in `src/social/ps/covers.ts`); this file does not
apply to them, and their rules do not apply here.

**Why this exists.** On 2026-09-30 the 2026-10-02 weekend-essentials post was
regenerated with each slide written as HTML by the model instead of drawn by the
library (`apps/scraper/output/social/2026-10-02-direct/`). The owner judged it
better on most slides, at about 35–40% fewer tokens for the post. The library drew
every event through the same code, so slides converged; a browser gives the model
text flow and layout for free, which is what made hand-written SVG too expensive
and fragile before.

## 1. Pick ONE template per event

The references are the thumbnails in `template-thumbs/` — `P01–P16`, `S01–S14`
(event slides) and `sgtoday-*` (covers). Pick ONE whole thumbnail per event as the
composition reference. Do not combine a P with an S; there is no pairing table.
Browse the labelled overview sheets first (`template-thumbs/_sheets/P-photo-treatments.jpg`,
`S-style-examples.jpg`, `covers.jpg` — three reads instead of 35), then open the one
you pick at full resolution.

Choose by looking at the event photo (`raw/event-N.jpg`, pixel size in
`_persist.json`) and the event. Two constraints come first, taste second:

1. **Does the photo carry baked-in text?** A poster (title, date, logos printed on
   it) needs a composition whose photo slot is a WINDOW that can hold it whole —
   framed, centred, a full-width band (P06, P10, P14, S01, S05, S07, S13, S14 as
   drawn; P02 when the poster fits the bleed box). A clean photo can take the
   compositions that CROP — full bleed, strips, triptych, arch, circle (P01, P04,
   P07, P08, P12, S02, S03, S04, S09, S10, S12). Judge from the thumbnail, not the
   name: a template is a composition to adapt, so a poster can sit inside S10's
   card as a taped print. If you crop a poster anyway, §4 applies.
2. **Is it sharp enough for the slot?** The upscale must stay ≤ 2 (the render gate
   fails past 2, advises past 1.4). The gate measures it per `object-fit`
   (`imageScale` in `html-gates.ts`): `cover` → the LARGER of shown÷source width and
   height, `contain` → the smaller. An 800×450 photo cannot go full bleed on a
   1080×1440 canvas (1440÷450 = 3.2); give it a window.

Then variety, which is now a gate (`social:variety-lint`), not a preference:

- **Pick from the post's pool.** `_persist.json` `variety.template_pool` lists the
  templates this post may use, least-recently-used across the platform's posts first
  (Phase A, `src/social/variety.ts`). It is the event count + 5, so the photos still
  choose. A template outside the pool needs an `"off_pool": "<reason>"` on that slide
  in `selection.json` — e.g. the only window that holds a tall poster whole. Prefer
  adapting a pool template (§1 constraint 1: a poster can sit inside a crop
  composition as a framed or taped print) over leaving the pool.
- **Each template at most once per post.**
- Never the same template on two adjacent slides.

**Why.** Xiaohongshu's permanent account warning of 2026-10-18 (账号审核详情) named
"长期使用相似套路发文 — 封面、标题、正文都像套用同一模板". Within each post no template
repeated, but across posts 11 of the 30 thumbnails carried 60% of all slides, each
theme kept its cover, and every title and body had one shape. Parallel designers
cannot see each other, so the rotation is decided once in Phase A and checked after.

Write `selection.json` before any HTML — `{ "cover": {template, why}, "slides": [{n, template, why}] }`
in carousel order. The auditor reads your reasons.

## 2. Carousel order

Chronological (day, then start time), matching the caption's list and the
cover's listing. The `NN / TOTAL` index on each slide is its carousel position, not
its `_persist.json` number. File names stay `event-{n}.html` by `_persist.json`
number (rednote) — `post.json.images` records the order.

## 3. The slide contract

One complete HTML page per slide in `{post dir}/slides/`:

| platform | canvas | page | output |
|---|---|---|---|
| rednote | 1080×1440 | `slides/cover.html`, `slides/event-{n}.html` | `cover.jpg`, `event-{n}.jpg` |
| instagram | 1080×1920 | `slides/00-cover.html`, `slides/01.html` … (position = file name) | `reel/00-cover.jpg`, `reel/01.jpg` … |

- `<link rel="stylesheet" href="../base.css">` — written by the renderer on first
  run: `@font-face` for `'Smiley'` (得意黑, display) and `'WenKai'` (霞鹜文楷,
  handwriting), canvas box, reset. System fonts available on the render machine:
  `'PingFang SC'`, `'Songti SC'`, `'Kaiti SC'`, `'HanziPen SC'`, `'Xingkai SC'`,
  `Baskerville`, `Menlo`, `'Helvetica Neue'`. No web fonts, no network.
- Photos as `<img src="../raw/event-{n}.jpg">` with `object-fit`. Colours come from
  the photo — sample it, do not reuse the thumbnail's placeholder palette.
- Three markers tell the gate a choice is deliberate:
  `data-bleed` (element may run past the canvas edge), `data-backdrop` (a blurred /
  tinted copy of a photo, not graded for sharpness), `data-clip-ok` (a copy of type
  cut on purpose, e.g. crossing type drawn twice).
- No emoji on the slide (the renderer has no colour-emoji font).

**Every event slide carries:** a title in the platform's language (rednote: natural
Chinese ≤ 14 chars, not a literal translation, plus the original title as a smaller
Latin line), date + weekday + time (`10月3日 周六 · 晚上7点` / `Sat 3 Oct · 7pm`),
venue, price (`price_fact.text` as it is, already in the post's language; `免费 – $19` /
`Free – $19` has free tickets AND paid ones, so never shorten it to 免费 / Free;
`unknown` → `详情见官网` / `See official page`),
2–3 selling points, and the brand: a small `SG TODAY · {kicker}`, the `NN / TOTAL`
index, and `sgtoday.sg` (instagram only: a RedNote slide carries no URL at all).
Body text ≥ 22px; nothing under 18px.

**The cover** is the theme's `cover_template` from `_persist.json` (= its
`variety.cover_template`). Phase A rotates it least-recently-used across the
platform's fortnight and never gives it the adjacent day's cover or the theme's
previous edition's — `social:variety-lint` fails either. Use the matching
thumbnail. Swapping it is allowed only for a cover the pool plainly cannot carry, and
only to one that the adjacent days and last week's same theme do not have; say why
in `selection.json`. Draw it differently from the last time this template was used
(palette from this week's photos, a different hero, a different listing layout).

| `cover_template` | thumbnail |
|---|---|
| `C03-duotone-type` | `sgtoday-duotone-gradient.jpg` |
| `C04-editorial-masthead` | `sgtoday-editorial-masthead.jpg` |
| `C05-programme-listing` | `sgtoday-listing-programme.jpg` |
| `C06-photo-grid-stacked` | `sgtoday-photo-grid.jpg` |
| `C07-swiss-color-block` | `sgtoday-swiss-color-block.jpg` |
| `C02-grid-overlay` | no thumbnail — a photo mosaic with the title over it; design it from that description |

A cover also carries `sgtoday.sg` (instagram only), the date range (`_persist.json`
`dateRange`, computed from the picks) and the event count, and no `NN / TOTAL` index.

**Headline framing — the theme's own words.** The cover headline and the caption
title (`## 标题` on rednote, the hook on instagram) say what the THEME is, in the
words `THEMES` gives it in `src/social/types.ts`: `rednoteTitleHint` /
`instagramTitleHint` (live-music `本周演出现场` / `Live This Week`, weekend-essentials
`周末必看` / `Weekend Essentials`, …). The words stay; the STRUCTURE around them
rotates — on rednote it is the plan's `variety.title_style` (`TITLE_STYLES` in
`src/social/variety.ts`: count-lead / question / headliner / angle / date-lead /
hint-bar), and `social:variety-lint` fails a title whose shape (theme words → `H`,
numbers → `#`, separators kept) repeats a post 2 days either side. Do not invent a
new frame from what the picks happen to look like.
On 2026-10-01 the live-music post shipped as `新加坡半年现场清单` because its picks
ran Oct–Apr. That turned the weekly live-music slot into a "half-year list", and
the post had to be edited after it went live. The span is a fact for the date line
(`10.07 — 2027.04.13`), not a headline.

## 4. Facts — where they may come from, and how each is checked

Allowed sources, in order of trust:

1. **The event's own fields** in `_persist.json` — `title`, `start_time`, `time`,
   `venue`, `venue_zh`, `price_fact`, `description`, `category`. `price_fact` is
   authoritative: never re-derive price or free from `price` / `is_free`. A `time`
   that reads `时间见官网` / `see official page for time` means the listing gives no
   hour: print that, never `12:00 am`, unless source 2 or 3 states the hour.
2. **Text legible on the event's own poster** (`raw/event-{n}.jpg`) — a room, an
   end time, a speaker, a line-up.
3. **The event's own `source_url` page** — fetched once, e.g. an NParks meeting
   point or ferry instruction. Not a search engine, not a third-party site.
4. **An established Chinese name** for a venue `venue_zh` left in English (a name
   whose words are not all known stays English whole; `滨海艺术中心 Recital Studio` is a
   known name plus its room). Only for venues `VENUE_ZH` still lacks — names it holds
   whole (新加坡室内体育馆, 维多利亚剧院) already arrive in `venue_zh`. Only a name you
   are sure is the one in use; otherwise keep the English.

Every printed fact that is NOT from (1) goes in `{post dir}/_facts.json`:

```json
[{ "slide": "event-9", "text": "国家图书馆大厦 16楼 The Pod", "source": "poster", "quote": "The Pod, L16, NLB Building" },
 { "slide": "event-7", "text": "Nassim Gate 游客中心集合", "source": "source_url", "quote": "Visitor Services Counter at Visitor Centre (Nearest Entrance: Nassim Gate)" },
 { "slide": "event-2", "text": "首都戏院", "source": "translation", "quote": "Capitol Theatre" }]
```

The auditor verifies every row (§6). A fact you cannot quote does not go on the
slide. When a source contradicts the event's fields, the fields win.

**A cropped poster** is allowed when every baked-in glyph is either fully kept or
fully removed — no half letters at a crop edge, and a patch covering baked text
must be invisible at full size. The auditor checks exactly this.

## 5. Render and gate

```bash
pnpm --filter @sg-today/scraper social:render-html -- output/social/{date}/{platform}/{theme}
pnpm --filter @sg-today/scraper social:render-html -- output/social/{date}/{platform}/{theme} --only event-3,cover
```

`social:render-html` screenshots each page and measures it in the browser
(`src/social/html-gates.ts`). **Errors fail the run and must be fixed:** text past
the canvas, text cut by a clipping ancestor (the check a canvas-bounds test misses),
text wider than its own box, text under 18px, a photo stretched past 2x, a missing
`sgtoday.sg` on instagram or any URL on rednote, a missing `NN / TOTAL` on an event
slide, an image that did not load.
**Advisories** (text under 22px, photo past 1.4x) are yours to judge on the render.
Findings are kept in `_render.json` for the auditor.

Look at every slide you render at least once, and iterate: a render→review pass is
how the design gets good. Write several slides, render them together, read them
back, fix, re-render with `--only`.

## 6. Audit, then modify — the independent pass

The designer's own review is necessary and not sufficient. A fresh auditor
(`sg-today-slide-auditor`), who did not design the slides, views every rendered
image and checks, per slide:

| Axis | What fails |
|---|---|
| **Facts** | Any `_facts.json` row whose `quote` is not on the poster (view `raw/`) or on the `source_url` page (fetch it), or whose `text` overstates the quote. Any printed fact that is in neither the event fields nor `_facts.json`. A translation that is not the established name. `_persist.json` is a snapshot from selection time, so also: a printed price that is a restricted tier (e.g. wheelchair) or differs from the `source_url` page; an event whose page now shows registration closed / fully booked / sold out; a selling point on the page clearly stronger than the one printed. |
| **Crops** | Half a baked-in glyph at a crop edge; a visible patch over baked text; a poster's own title double-stamped next to ours. On RedNote, a scannable QR code anywhere in a crop — a poster's "scan me" QR is an off-site link, like a URL (2026-12-13..19 batch: three posters across two posts). Crop it out, or cover the whole code with a solid panel that reads as design. |
| **Legibility** | Type over a busy photo region; low contrast; anything the gate advised on that actually reads badly. |
| **Salience** | Title first, then date/time, then venue — readable at a phone-feed thumbnail. |
| **Sharpness** | A soft photo the eye notices, whatever the scale figure says. |
| **Consistency** | Index order = caption list order = cover listing; the same event name on cover, slide and caption; weekday matches the date. |
| **Rhythm** | Adjacent slides that look alike; a run of same-cluster events that should be re-ordered apart. |
| **Framing** | A cover headline or caption title that is not the theme's `rednoteTitleHint` / `instagramTitleHint` (plus count / date), or that frames the post by its date span or content mix instead of by the theme. |

Its return: PASS/FAIL, one line per failing slide, and a numbered MUST-FIX list
(slide + exact fix).

**Modify.** Route each MUST-FIX by blast radius: one slide → back to its designer
(`SendMessage`, keeping its context) to edit the HTML and re-render with `--only`;
a data defect (a venue name, an image URL) → the main thread fixes the shared module
with a test (`VENUE_ZH` in `event-facts.ts`, `image-enricher.ts`) and re-runs the
affected step. A wrong price is fixed in the SOURCE price handler
(`src/lib/handlers/sistic-price.ts` …) with a test; it lands on the next scrape, then
re-run selection / prep — never hand-edit `price_fact`. An event whose page shows
registration closed or sold out → the main thread drops it and backfills the slot up to
the target (`/sg-today-weekly-batch` Phase D), even when the floor is still met.

**Content that does not fit the theme is a selection defect, not a title
defect.** If the auditor finds the title and the picks disagree (a racing talk and
a dinosaur show in "演唱会"), keep the theme's title and fix the picks. That is a
Phase A filter, as `live-music.ts` now is, or a known limitation reported to the
owner. Do not retitle around it: "演唱会清单" → "现场清单" → "半年现场清单" is how
the 2026-10-01 headline happened. Re-audit only the slides whose pixels changed. Repeat until PASS.
Every `translation` row that passed the audit is a `VENUE_ZH` entry to add after the
run, with a test — so the next post gets it from the data.

## 7. Mechanical gates that still apply

`social:caption-lint`, `social:image-lint` and `social:variety-lint` run on every
post (`social:check-combos` does not — there are no P×S picks). Caption limits:
`caption-limits.md`. Variety rules: `src/social/variety.ts` (`checkVariety`).
