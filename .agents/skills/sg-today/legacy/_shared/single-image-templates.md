# Single-Image Post — Template Catalog

Source: `docs/social-design-references/solution-design/` and `docs/social-design-references/style-designs/` — wireframe instructions for the Photo Treatments (`P01–P16`) and finished poster examples for the Style Examples (`S01–S14`).

This catalog is the **choice list** when you need to compose a bespoke single-image poster — typically a Xiaohongshu cover, a one-off promo, or a per-event rednote/instagram slide — written as a self-contained SVG via the `sg-today-rednote` / `sg-today-instagram` skills. The legacy `LAYOUTS` module in `apps/scraper/src/social/layouts/` is **deprecated** and should not be used for new posts; image-unusable events are either dropped from the carousel or rendered with a photo-light P×S combo (`P14-encircled × S05-mega-letter-frame`, `P10-centered × S13-industrial-top-text`).

## Two-layer model

The references decompose into two independent layers that you **combine, not pick one of**:

| Layer | What it answers | Catalog | Source kind |
|---|---|---|---|
| **Photo Treatment** (`P01–P16`) | "How does the source photo sit in the canvas? Whole? Sliced? Bleeding off-edge? Mirrored? Diagonal?" | 16 entries | Designer wireframe with gray placeholder boxes + paired finished example — these are structural **instructions** sourced from `solution-design/` (`P01–P05`) and `style-designs/` (`P06–P16`, the "君有云 DESIGN" 10-part composition theory). |
| **Style Example** (`S01–S14`) | "What's the look — typography, palette, decorative stickers, footer style?" | 14 entries | Finished posters demonstrating an aesthetic — reference for **vibe**, not structure. |

**Use both.** A finished slide is always `P0n × S0m` — one structural treatment + one aesthetic reference. The Photo Treatment decides where the photo goes and how it's cut; the Style Example decides the font, color rhythm, and decorations that surround it. Don't conflate the two — wireframes (structure) and finished examples (vibe) live on independent axes.

Thumbnails of every entry live under `../../_shared/template-thumbs/` (filename = slug + `.jpg`).

---

## Shared constraints (NOT a shared visual skeleton)

Whatever P × S you pick, every slide obeys the same **constraints** — but those constraints are **rules**, not a **template**. Two slides can both satisfy "footer carries `sgtoday.sg`" while one renders the footer as a dark pill in the bottom-left and the other renders it as a typographic strip running the full canvas bottom. **The constraint is what gets satisfied; the visual form must vary per combo.**

The constraints:

- **Three logical zones must be present** — title zone, photo zone, footer zone. **Where** each zone sits, **how big** it is, **what shape** it takes, and whether the zones touch / overlap / are separated by white space — that is the combo's call. A "top band → hero band → bottom band" stripe layout is one valid arrangement; vertical thirds, diagonal split, encircling text-around-photo are equally valid. Do not default to horizontal bands.
- **3 colors max** — paper + brand + ink. Optional 1 accent for a single sticker. (Brand always comes from `derivePaletteFromImage(base)`.)
- **Bilingual co-presence** — CJK title paired with a small EN annotation.
- **Footer carries `sgtoday.sg`** — but the footer's **form** is a per-combo decision (pill / typographic strip / corner badge / inset card / handwritten signature line / none of the above). It does NOT have to be a `<rect y=1420>` bar at the bottom on every slide.
- **`sgtoday.sg` URL token MUST be accent-coloured** within its verb-phrase. This is a hard structural rule, not a stylistic option (see "Footer URL emphasis" below).
- **1 geometric sticker max** — orange bean, ribbon, asterisk, washi-tape, sparkle.
- **The six-axis self-audit applies** (`./social-post-self-audit.md`), including the Axis E salience rule (title / schedule / `sgtoday.sg` must be highlighted).

**Anti-pattern this section is guarding against.** A render run where:

- Every slide opens with `<text x=80 y=160>SG TODAY · NN</text>` and `<text x=… y=160>CATEGORY</text>` in the same positions, same font-size, same letter-spacing.
- Every slide closes with a full-width footer `<rect>` carrying the same `SG TODAY · 周末… · NN` left + `详情请访问 sgtoday.sg` right strip.
- Every slide has a CJK title at the same baseline above the photo, an EN sub-title at the same baseline below the CJK, a `周X · HH:MM` schedule pill in the same position, a `📍venue · 免费` line in the same position.

If you find yourself copy-pasting any of the above into a second renderer, **STOP and reread the catalog entry for the second combo**. S04-color-block does NOT want a top "SG TODAY · NN" kicker — it wants a saturated colour block carrying reversed type. S05-mega-letter-frame does NOT want a bottom typographic strip — it wants four oversize CJK glyphs anchoring the corners.

Photo Treatments tell you about the photo's *frame, position, and slicing*. They do NOT say anything about title sizing, decoration density, or footer style — those come from the chosen Style Example. **Both layers must show up in the rendered slide.** If a slide could be re-skinned from S04 to S13 by only changing colour values, the Style Example wasn't honoured — it was reduced to a palette pick.

### Text width, slide writing, and the shared helpers

**Never estimate a width. Never rasterise a slide yourself. Never rewrite these four helpers.** All three rules exist because the alternatives shipped defects; the measurements and the incident history are in the module headers (`src/social/text-metrics.ts`, `slide-lint.ts`, `render-harness.ts`) — read those when you change one, not when you use one.

```js
import { measureTextExact, fitFontSizeExact, calibrateFamily } from "../src/social/text-metrics.js";
import { writeSlide, escapeXml, wrapByWidth, containRect, lineGap } from "../src/social/render-harness.js";

// Once per (font stack, weight) you draw Latin/digits/ASCII in, at the top.
for (const weight of [700, 800, 900]) await calibrateFamily(TITLE_STACK, { weight });

const fs = fitFontSizeExact(title, USABLE, START_PX, HERO_TITLE_MIN_PX, { family: TITLE_STACK, weight: 800 });
const lines = wrapByWidth(title, fs, USABLE, { family: TITLE_STACK, weight: 800 });
const photo = containRect({ x, y, w, h }, { w: meta.width, h: meta.height });   // source PIXELS, not an aspect
const stride = lineGap(bodyFs);                                                  // baseline-to-baseline

const { advisories } = await writeSlide({ svg, file: `${OUT}/event-${i + 1}.jpg`, label: `event-${i + 1}` });
for (const f of advisories) console.log(`  advisory [${f.axis}] ${f.message}`);
```

Rules that bite if ignored:

- **`family` is required on every measure call** and is never defaulted — these scripts are `.mjs`, nothing type-checks the options object, and a wrong stack measures a different face than the slide draws. Pass it exactly as the `<text>` writes it.
- **Measuring Latin before `calibrateFamily` throws.** Pure CJK needs none. Mixed rows (`周六10:30 · $25-40`) do.
- **Never add a safety multiplier** on top of a measured width. If you want one, the stack is not calibrated — fix that.
- **`writeSlide` throws and writes nothing on a lint failure.** Fix the renderer and re-render; `allowFailures: true` is a deliberate human override only.
- **`wrapByWidth` guarantees no line exceeds the budget**, including inside an unbreakable token. Do not post-process its output.
- **`lineGap` refuses a sub-1.4x leading on body type (≤40px) only.** Display type is exempt, matching the gate.

#### What `writeSlide` decides, and what it leaves to you

| axis | verdict | still your call |
|---|---|---|
| **A** font size, visibility | `fail` under 20px, or largest row under a hero size; `fail` when a row's fill is under 1.5:1 against the rect or paper it sits on (a row over a photo is left to you) | the ROLE floors (hero 72 / schedule 40) — the SVG carries no roles; contrast over photos |
| **B** collisions | `fail` on text-over-text | whether text over a photo lands on a busy region |
| **F** line-height | `fail` under 1.4x, body type only | display leading |
| **C** empty space | `fail` on a full-width band over `H/6`; else **`advisory`** | whether a large advisory is a defect or intended negative space |
| **D** rhythm, **E** salience | not reported | all of it |

Nothing inside `<defs>` is placed: a clipPath's `<rect>` once hid a 580px void from axis C, and two audits found whole zones of paper-on-paper type that every box-measuring axis counted as content — both are gate failures now.

Axis C is advisory by design: a dead column and an approved slide are indistinguishable by size, so treat a large advisory as **"look here first"**, not a verdict. Reading the JPG back afterwards stays mandatory — the check removes the arithmetic, not the judgement.

---

### The P×S library — `src/social/legacy/ps/`

The two layers exist as two layers of code, and a slide is one call:

```js
import { renderPS, allCombos, incompatibleCombos, comboSuits, treatmentSuits, NO_PHOTO_STYLES } from "../src/social/legacy/ps/index.js";

const svg = renderPS("P08-triptych|S03-quiet-grid", {
  index, total, locale,            // "zh" on rednote, "en" elsewhere — the CTA follows it
  titleZh, titleLatin, kicker,     // kicker = theme name; on rednote a CJK one feeds S01's mark and S07's rail
  schedule, venue, price, bullets, // bullets: up to 3 short editorial lines; they become S01's pills, S03's tags, S07's strip
  photo: { href, w, h } | null,    // source PIXELS; null for an image-unusable event
  palette: { paper, ink, brand, accent },
  canvas: { w: 1080, h: 1440 | 1920 },
});
const { advisories } = await writeSlide({ svg, file, label });
```

**In the skills you do not call `renderPS` yourself.** Phase B writes `_slides.json` next to the post — one row per event: the pairing and the copy (title, schedule, venue, price, up to three bullets) — and runs `pnpm --filter @sg-today/scraper social:render-ps -- <post dir>`, which joins each row to its raw photo by title, refuses what `incompatibleCombos` / `comboSuits` refuse, renders through `renderPS`, and writes through `writeSlide`. The row format is the platform skill's Step 2.D; the parser is `src/social/legacy/render-plan.ts`.

`photo-treatments.ts` holds the 15 `P` functions (geometry only: photo rects + the three type bands), `style-examples.ts` the 14 `S` functions (drawing only: `under` + `over`), `covers.ts` the six cover templates `C02–C07` (Layer 3, below). 29 functions cover the 210 cross products; the gate test renders every one on BOTH canvases.

**What is decided from the data at render time, not written down:**

- **Bands follow the source.** Every treatment sizes its photo band from `width / aspect`, clamped, and the mid-canvas ones set the band's top from the body's ROW COUNT — a bullet-less event pushes the photo down and the title zone absorbs the room. This is why two events on the same `P|S` no longer render as one template: over a regenerated week, 34 repeated pairings gave 31 distinct layouts and 3 identical (same-aspect pairs).
- **Titles wrap large before they shrink small.** A Latin title is set at the style's display size in up to three lines; the single-line shrink is the last resort. Body rows wrap to their band, grow toward 40px (50 on the 1920 canvas) and open their leading to 2.1 when the band is tall, and drop trailing bullets — never the schedule or venue·price — when it is short.
- **Type scales with the canvas.** `scale(d) = min(1.25, H / 1440)`; the treatments scale their vertical constants the same way. A gate that passed 210/210 on 1440 had 42 real failures on 1920 before this, all of them a 400–650px void under a width-bound photo.
- **Nothing is cut.** A bullet, venue, price, tag or slogan wraps, shrinks to the 20px readability floor, or is left out WHOLE — the library never prints `…`. S01's pills hold a whole bullet or demote it to a fact row; S03's tag columns go 4→3→2; S07/S08's strip and S13's sub-line take as many whole items as fit.
- **A Latin line is a second language, or nothing.** The styles that carry a bracket slogan, tag or sub-line (S01, S07, S08, S09, S10, S11, S12, S13) print `titleLatin` only when it differs from `titleZh`. On Instagram the two are one string, so those rows fall back to the kicker or are left out — the headline is never stamped twice.
- **Each style has its own kicker device.** S01 an index badge with a vertical CJK mark under it; S02 the right rail; S06 right-aligned against its rule; S10/S11 a hand-written header top-right under a dashed rule; S12 the date stamp above the title; S13 an eyebrow with a rule. No small top-left node is shared by three styles — a test pins it.
- **A footer on a photo gets a scrim.** When a bleed treatment (P02, P07) puts the footer band on the picture, the style lays an ink scrim across it at 0.86 and sets its footer type against ink; S02's brand ribbon is painted over the scrim, not under it.
- **Voids are split under the ceiling.** Body slack goes above and below the rows so that neither the gap under the title nor the gap over the footer passes the gate's `H/6` minus a margin; when both cannot hold, the split is even. S02 drops its title into the lower third of a tall band; S10/S11's header breaks a tall title band; S02's frame is sized to hold every row's ink, grows taller before it grows wider, and becomes a stadium when no ellipse fits the title's region.
- **A poster source is handled as a poster.** A row may carry `poster: true`; the render script sets it from `_persist.json` when the event's `source` is in `POSTER_SOURCES` (nlb, eventbrite, meetup, luma, onepa, activesg). A poster is never cropped or bled — P02, P07, P14, P15 and P16 are refused for that row — and the title band keeps clear of the poster's top edge. `comboSuits("P|S", source, { poster })` and `pnpm social:check-combos` apply the same rule.

**What the picker should ask before choosing a pairing:**

| call | says |
|---|---|
| `incompatibleCombos()` | the 4 pairings the geometry rules out, each with a reason (`renderPS` throws on them) |
| `treatmentSuits(P, source, { poster })` | `P11-left-right` is written for portrait sources (aspect ≤ 0.8); a landscape one leaves a 300–400px void beside the type whatever the style does. With `poster: true` the treatments that crop or bleed (P02, P07, P14, P15, P16) are refused |
| `comboSuits("P|S", source, { poster })` | the above, plus: with `photo: null` only the type-led styles in `NO_PHOTO_STYLES` (S04, S05, S06, S13, S14) carry the slide — P01, P10 and P14 then paint their frame as a tinted block or disc, the catalog's own photo-light answer |

**What an independent audit found the first cut missing, and the tests that now pin it** (`__tests__/ps-styles.test.ts`): S01's pill rail + vertical CJK mark + bracket slogan, S02's oval + paired labels + ribbon, S03's four tag columns, S04's saturated block with reversed type, S09's tilted strips, S10's notebook rules, S12's chop, S13's bilingual sub-line that never clips, S14's bottom-anchored reversed headline; and across the set, no title-class node shared by three styles on one treatment. The rail takes CJK or nothing — a Latin kicker is rotated as a word, never stacked one letter per row.

**Axis C stays yours** on the advisory half — see `social-post-self-audit.md`. The library makes the full-width-band half pass; it does not judge negative space.

---

### Footer URL emphasis — `sgtoday.sg` accent-colour rule

Whatever P × S you pick, the footer CTA verb-phrase MUST highlight the URL token in a **different colour** from the surrounding verb. Three concurrent treatments on the `sgtoday.sg` token (none of them optional):

1. **Font-size**: +4–6px vs the rest of the verb-phrase.
2. **Weight**: 900 (verb-phrase stays at 700).
3. **Fill color**: an accent drawn from the slide's palette that contrasts ≥ 4.5:1 against the footer background AND is visibly distinct from the verb-phrase's fill.

**Never** use `text-decoration="underline"`. Underline reads as dated/heavy alongside the colour shift; colour is the strongest "this is a link" signal and underline was redundant.

Canonical SVG pattern:

```svg
<!-- Instagram / Facebook / Threads -->
<text x="..." y="..." font-size="22" font-weight="700" fill="#3a2f12">
  Visit <tspan font-size="28" font-weight="900" fill="#b94539">sgtoday.sg</tspan> for more info
</text>

<!-- Rednote -->
<text x="..." y="..." font-size="22" font-weight="700" fill="#3a2f12">
  详情请访问 <tspan font-size="28" font-weight="900" fill="#b94539">sgtoday.sg</tspan>
</text>
```

**Picking the accent per slide:**

- Footer sits on `ink` (dark) background → accent = brand gold / cream (`#f5c130` / `#fbf4e2`) so URL pops bright.
- Footer sits on `paper` (light) background → accent = warm/terracotta / red (`#b94539` / brand-derived hot) so URL pops dark-on-light.
- Reuse `events[i].palette_brand` (the `derivePaletteFromImage` output) so the URL accent harmonises with the rest of the slide.

**Never** let the URL share its colour with the verb-phrase — that defeats the rule and the reader's eye skips the affordance.

Full rationale, photo-conflict fallbacks, and anti-pattern history live in `./social-post-self-audit.md` Axis E.3.

---

## Layer 1 — Photo Treatments (`P01–P16`)

Pick **first** based on the source image's intrinsic properties: aspect ratio, subject density, whether the photo is poster-text-rich vs photo-rich.

`P01–P05` come from the `solution-design/` wireframes. `P06–P16` come from the `style-designs/` "君有云 DESIGN" 10-part composition theory series plus the industrial-stack reference. Some entries overlap by design:

- `P03-dual` is a strict "photo + photo" specialisation of the more general `P11-left-right` (which allows photo + text).
- `P04-strip-cut` and `P05-staggered` are concrete sub-types of the more general `P12-grid-split`.

Prefer the **most specific** treatment that fits — only fall back to a generalised one when the specific entries don't match.

### P01 — Flat
**Thumb:** `../../_shared/template-thumbs/P01-flat.jpg`
**What it instructs:** Single source photo occupies the entire hero band as one rounded rectangle, with **generous negative space** around it. Title floats above, footer floats below; no overlap, no slicing, no edge bleed.
**Frame ratio rule:** Match the photo's actual aspect ratio (e.g. SISTIC 1194×556 → frame `width:height = 2.15:1`) so `contain` produces zero crop AND zero letterbox.
**Best when:** Source photo is visually self-sufficient (a full poster, a strong single image), busy enough that further treatment would create noise.
**Avoid when:** Source photo is plain or small-subject — flat treatment makes the slide feel under-designed.

### P02 — Edge-Bleed
**Thumb:** `../../_shared/template-thumbs/P02-edge-bleed.jpg`
**What it instructs:** Photo bleeds to **one edge of the canvas** (typically bottom, sometimes a side), with the opposite side carrying the title block. Photo is NOT inset — it touches the canvas edge with zero outer margin on at least one side.
**Frame ratio rule:** Wherever the photo touches the edge, that dimension is fixed to canvas width or height; the perpendicular dimension is set by photo aspect (still contain, still zero crop). Outer chrome breathes on the non-bleed side.
**Best when:** Photo has a clear "top" or "ground" direction that the edge contact reinforces (sky above a landscape, ground below a person, sea below a boat).
**Avoid when:** Photo's subject sits dead-center — edge bleed wastes the natural framing.

### P03 — Dual
**Thumb:** `../../_shared/template-thumbs/P03-dual.jpg`
**What it instructs:** Two photo frames placed side-by-side under a shared title. The reference wireframe puts a smaller portrait frame on the left and a taller portrait frame on the right (≈ 1:2 width split, both portrait-oriented). Title spans the top across both frames; chrome wraps the pair.
**Frame ratio rule:** Each frame matches its own source aspect (contain on both). Inter-frame gutter ≥ 40px on a 1200px canvas.
**Best when:** You have two genuinely complementary photos for the same event — e.g. a workshop poster + the workshop's output, a venue exterior + an interior detail, a chef + the dish.
**Avoid when:** You only have one source photo (don't synthesize a fake second image). Also avoid when the two photos clash in palette or subject scale — they need to read as siblings, not strangers.
**Pipeline caveat:** P03 requires the bespoke P×S path with two `image_url` inputs. Persist both on `events[i]` (e.g. `image_url_a`, `image_url_b`) so reruns reproduce.

### P04 — Strip-Cut
**Thumb:** `../../_shared/template-thumbs/P04-strip-cut.jpg`
**What it instructs:** Single source photo is **vertically sliced into 3–4 equal-width strips**, displayed side-by-side as a contact sheet. All strips are the **same height**. Title sits horizontally across the top; oversized English wordmark optionally spans the bottom under the strips.
**Frame ratio rule:** The combined strip block matches the photo's source aspect (so the sum of strips, contain-fit, has zero gaps from the source pixel-wise — but visually you'll see thin gutters between strips because each strip is rendered separately).
**Best when:** Source photo is **landscape with multiple subjects** (group photo, panorama, multi-element scene) — slicing reveals each subject in its own column.
**Avoid when:** Source photo has a tightly framed single subject — slicing cuts a face in half. Also avoid when photo aspect is portrait or square — strip-cut requires landscape source.

### P05 — Staggered
**Thumb:** `../../_shared/template-thumbs/P05-staggered.jpg`
**What it instructs:** Single source photo is sliced into **4 narrow vertical strips of unequal heights**, arranged in a rhythmic up-down stagger (e.g. tall, short, tall, short). Side margins carry vertical English captions rotated 90°. Title is huge across the top, set in a single horizontal band.
**Frame ratio rule:** Each strip is contain-fit on its own width × variable-height region; together they reveal the source photo with intentional vertical truncation per strip (so some strips show top of source, others show middle, others bottom — staggered reveal).
**Best when:** Experimental tone — music, cinema, design events. Source photo has vertical depth (a stage shot, a building facade, a scene with foreground/background separation) so the staggered reveal feels intentional.
**Avoid when:** Conservative tone (corporate, heritage, family). Staggered breaks the dignified read. Also avoid when source photo is portrait — strips collapse to almost nothing.

### P06 — Stacked Dual-Tone
**Thumb:** `../../_shared/template-thumbs/P06-stacked-dual-tone.jpg`
**What it instructs:** The same source photo is shown TWICE — once at the top (natural color), once at the bottom (colour-graded / desaturated / duotone). A horizontal title band sits between them, with the bilingual title spanning the gap. Bottom strip carries a small footer.
**Frame ratio rule:** Top frame and bottom frame share the same aspect (typically each ≈ 4:3 landscape on a 4:5 canvas); same source image fills both with contain-fit. The bottom copy gets a colour-grading filter (cool blue / sepia / mono) applied before render.
**Best when:** "Then and now" / "two sides of the same story" tone — heritage venues, transformation events, photography exhibitions where one shot has two moods.
**Avoid when:** The source photo lacks tonal depth (a flat product shot won't reveal anything under colour grading). Also avoid for marquee K-pop / festival — the slow, contemplative rhythm of dual-tone fights the loudness.

### P07 — Full-Bleed Text
**Thumb:** `../../_shared/template-thumbs/P07-full-bleed-text.jpg`
**What it instructs:** Text or graphic elements **fill the entire canvas** with no margin breathing — title is oversized and pushed to the edges; secondary headlines, dates, and the photo all share the same crowded surface. Visual saturation is the point. Reference label: **满版型构图** (full-bleed composition).
**Frame ratio rule:** Photo and text overlap; the photo bleeds to at least 2 edges of the canvas. Title and meta sit on top of (or beside) the photo with high-contrast colour blocks so they still read.
**Best when:** High-density covers — "this week, 8 events" weekly hero posts, marquee festival announcements where every pixel sells. The catalog description literally says "绝对值得收藏" (worth saving) — saturate to dominate the feed.
**Avoid when:** Quiet / cultural / minimal events. Full bleed kills contemplation.

### P08 — Triptych (Left-Middle-Right)
**Thumb:** `../../_shared/template-thumbs/P08-triptych.jpg`
**What it instructs:** Canvas split into three vertical bands. The **middle band carries the main subject** (photo or hero title); left and right bands carry supporting copy, decorations, or related sub-images. Reference label: **左中右构图** (left-middle-right composition). The eye-tracking flow L→M→R is the most "stable + comfortable" of all compositions per the source theory.
**Frame ratio rule:** Three ~equal-width columns or 1:2:1 weighted. The middle column's photo is contain-fit to its column width; side columns are pure text/decoration zones.
**Best when:** Editorial / poster-like events with a single hero subject (a featured artist, a curated exhibition piece). Side columns let you tell the story without crowding the centre.
**Avoid when:** Source photo is wide landscape — gets crushed in a narrow centre column. Also avoid when you have nothing to put in the side rails — empty thirds read as unfinished, not as restrained.

### P09 — Mirror Symmetry
**Thumb:** `../../_shared/template-thumbs/P09-mirror-symmetry.jpg`
**What it instructs:** Left and right halves of the canvas mirror each other — same photo reflected horizontally, or two related photos placed in mirrored positions. Title sits centred, often **vertically along the spine**. Reference label: **对称式构图** (symmetric composition) — described as a "balanced, stable, mutually-responsive" graphic form.
**Frame ratio rule:** Two equal-width halves (each frame = canvas width / 2, same height). Right half = horizontal flip of left half if a single source, or a complementary photo if two sources.
**Best when:** Ceremonial / museum / heritage objects where symmetry conveys reverence (porcelain, calligraphy, classical architecture). Pairs strongly with `S05-mega-letter-frame` and `S04-color-block`.
**Avoid when:** Subject is asymmetric by nature (a person's profile, a candid scene). Mirroring it produces uncanny results.
**Hard ban:** Never apply P09 mirroring to source images that contain **prominent text** (poster headlines, large logos, dates burned into the image). The mirrored half renders the text backwards (`POC A HTIW EEFFOC`) and is unreadable. If the source is text-heavy (any NLB / SISTIC / OnePA full-text promotional poster), switch to `P01-flat` or `P10-centered` and pick a different S that suits the same tone.

### P10 — Centered
**Thumb:** `../../_shared/template-thumbs/P10-centered.jpg`
**What it instructs:** Main subject placed dead-centre and scaled large; secondary copy floats above and below in symmetric bands. Reference label: **居中式构图** (centered composition) — the most-used composition, "visually stable, comfortable to read, effectively highlights the subject".
**Frame ratio rule:** Photo is contain-fit inside a centred frame ≤ 70% of canvas width / height; equal margins above and below carry title (top) and meta (bottom).
**Best when:** Default / safe choice when you don't have a strong reason for anything more ambitious. Single-subject portraits, single-product launches, hero events.
**Avoid when:** You want movement / energy — centered is the most static composition. Use `P15-diagonal` instead for dynamism.

### P11 — Left-Right
**Thumb:** `../../_shared/template-thumbs/P11-left-right.jpg`
**What it instructs:** Canvas split into two halves (left and right). Each half carries a distinct content block — **photo + text**, photo + photo, or text + decoration. Reference label: **左右构图** (left-right composition).
**Frame ratio rule:** Two columns, typically 1:1 or 3:5 weighted. Each column is contain-fit to its own width.
**Best when:** Storytelling / juxtaposition events — "the venue + the food", "the artist + the work", "the place + the date". Strong for editorial-style instagram squares.
**Avoid when:** You have only one focal asset — half the canvas becomes filler. Use `P10-centered` instead.
**Relationship:** `P03-dual` is the strict "two photos" specialisation of P11. Pick P03 when both columns are photos; pick P11 when one column is text/copy.

### P12 — Grid Split
**Thumb:** `../../_shared/template-thumbs/P12-grid-split.jpg`
**What it instructs:** Canvas split into **multiple regions of varying shape and proportion** — a magazine-grid feel where photo, copy, and accents each own their own rectangle / circle / strip. Reference label: **分割式构图** (split composition). The example splits a Leslie Cheng tribute poster into ~8 zones.
**Frame ratio rule:** Define a master grid (4×4 or 6×6 unit cells). Allocate the photo to 2–4 contiguous cells; allocate title, meta, decorative shapes to the rest. Photo is contain-fit to its allocated rectangle's aspect.
**Best when:** Anniversary / tribute / curated-collection posts — when one event has many facets to surface (dates, sub-acts, ticket tiers, venue). Pairs with `S01-cover-classic`.
**Avoid when:** You want a single emotional read — too many rectangles fragment the eye.
**Relationship:** `P04-strip-cut` (equal-width vertical strips) and `P05-staggered` (unequal-height vertical strips) are specialised sub-types. Reach for those first; fall back to P12 when neither fits.

### P13 — Scattered
**Thumb:** `../../_shared/template-thumbs/P13-scattered.jpg`
**What it instructs:** Photo, title characters, and copy are **scattered across the canvas as if floating**, but each element still relates to the overall composition (the source theory describes it as "形散而神不散" — "scattered in form, unified in spirit"). The reference shows a tea poster with the title "茶道 / 品味 / 人生" split into four corner-anchored characters and the photo dropped in the middle.
**Frame ratio rule:** Photo sits in the canvas centre with contain-fit; title characters are individually placed at corner / edge anchor points; secondary copy sits in remaining negative space.
**Best when:** Poetic / lifestyle / lyrical events — tea ceremonies, garden walks, slow-living workshops. Pairs strongly with `S10-handwriting-note`.
**Avoid when:** Information-dense events (multi-act festivals, weekly compilations) — scattered layout makes scanning hard.

### P14 — Encircled
**Thumb:** `../../_shared/template-thumbs/P14-encircled.jpg`
**What it instructs:** Either **text wraps around the photo** (half-encircle, full-encircle, U-shape), or the **photo is wrapped by text/shapes**. The encircling form can be a circle, square, triangle, or organic. Reference label: **包围式构图** (encircling composition). The example wraps a designer portrait with vertical Chinese body text on both sides.
**Frame ratio rule:** Photo is contain-fit to a centred rectangle; surrounding text is laid out on a path that traces the photo's outline (rectangle bleed, oval bleed, etc).
**Best when:** Biographical / profile / heritage events where there's a story to tell about a single subject (an artist, a craftsperson, a venue's history). Pairs well with `S07-edge-anchored` and `S12-side-edge-photo`.
**Avoid when:** Body copy is short (<40 chars) — the encircle pattern needs enough text to form a recognisable wrap.

### P15 — Diagonal
**Thumb:** `../../_shared/template-thumbs/P15-diagonal.jpg`
**What it instructs:** Main elements (photo + title) align along a **diagonal axis** from one corner to the opposite. Reference label: **对角线构图** (diagonal composition). The example places a Leslie Cheng portrait diagonal block with the title strip running corner-to-corner.
**Frame ratio rule:** Photo's bounding rectangle is rotated 0° but positioned along the canvas diagonal (e.g. photo in top-left third, title in bottom-right third). Or: photo + title both sit on a 30°-tilted axis.
**Best when:** Energetic / cinematic / movement-driven events — concerts, sports, festivals, anniversaries celebrating motion. The diagonal axis is the most dynamic composition.
**Avoid when:** Subject calls for stability (heritage, religious ceremony, formal lecture). Diagonal feels disrespectful for those.

### P16 — Curve
**Thumb:** `../../_shared/template-thumbs/P16-curve.jpg`
**What it instructs:** Photo and copy distributed along a **flowing curve / S-shape / arc**, not on straight axes. Reference label: **曲线构图** (curve composition) — produces a softer, more fluid feel than straight-line layouts. The example threads a spring-tea promo around an arcing tea-stem path with circular photo cutouts and rectangular copy blocks.
**Frame ratio rule:** Define an SVG path (S-curve or arc) — anchor 2-3 photo cutouts (round masks) at curve nodes; anchor title and body copy at curve troughs. Photo cutouts are contain-fit inside their circular masks.
**Best when:** Soft / feminine / lifestyle / wellness / nature events — spring promotions, yoga retreats, garden tours. Strong with `S10-handwriting-note`.
**Avoid when:** Subject is geometric / industrial (architecture, sports, K-pop). The curve fights the subject.

---

## Layer 2 — Style Examples (`S01–S14`)

Pick **second**, as aesthetic reference for typography, palette accents, decorative stickers, and footer treatment. The Style Example does NOT dictate where the photo sits — that's the Photo Treatment's job.

| Slug | Thumb | What to borrow from it |
|---|---|---|
| **S01-cover-classic** | `S01-cover-classic.jpg` | Densest typographic system — left tag-pill rail, right vertical CJK 4-character mark, bottom bracket slogan, white pill tags with thin ink stroke. Use when you want every quadrant loaded. |
| **S02-oval-frame** | `S02-oval-frame.jpg` | Right-rail CJK + EN paired-label groups (`都市 / URBANUTOPIA`), bottom green ribbon CTA, soft cream paper bg. Warm + organic. |
| **S03-quiet-grid** | `S03-quiet-grid.jpg` | Minimalist — small top title, big photo, four-column bottom tags. Borrow when the photo is the message and chrome should disappear. |
| **S04-color-block** | `S04-color-block.jpg` | Saturated brand-color block carrying reversed type; photo half-inset. Borrow when the event's brand color is the loudest visual asset. |
| **S05-mega-letter-frame** | `S05-mega-letter-frame.jpg` | Four oversize CJK glyphs anchor the corners as a typographic frame. Borrow for poetic / lifestyle tone where the slogan IS the visual. |
| **S06-crossing-type** | `S06-crossing-type.jpg` | Title spans the seam between paper top and photo bottom, half on each side in reversed color. Borrow for high-energy events (concerts, K-pop). |
| **S07-edge-anchored** | `S07-edge-anchored.jpg` | Vertical CJK title in a narrow left column, large bracket sub-slogan, dense bottom tag strip. Borrow for portrait-heavy events with a strong photo subject. |
| **S08-edge-anchored-alt** | `S08-edge-anchored-alt.jpg` | Variant of S07 — different bracket slogan placement and bottom tag arrangement. Use for visual variation across a carousel. |
| **S09-collage-strips** | `S09-collage-strips.jpg` | Sliced-strip aesthetic — tilted strips + small floral / sun illustrations + handwritten Latin tag. Borrow when using P04 / P05 and you want a magazine-collage vibe. Pairs especially well with P04. |
| **S10-handwriting-note** | `S10-handwriting-note.jpg` | Top third = handwritten Chinese slogan with brush stroke + colored highlighter swipe; bottom = photo with notebook-page margin. Borrow for workshops, food, intimate events. |
| **S11-handwriting-note-alt** | `S11-handwriting-note-alt.jpg` | Variant of S10 — different brush style, no highlighter, smaller photo. Use for variation. |
| **S12-side-edge-photo** | `S12-side-edge-photo.jpg` | Calligraphic CJK title + ISO date + bracket footer slogan + brand chop. Borrow for travel / destination / cultural events with a vertical photo. |
| **S13-industrial-top-text** | `S13-industrial-top-text.jpg` | Oversize CJK headline owns the top half on a pale tinted background; secondary headline below uses **letter-spaced bilingual** ("历史进程 / INDUSTRIAL PROGRESS"); photo bleeds the bottom band. Cool, civic, museum-of-progress tone. Borrow for talks, civic events, museum / heritage promos. |
| **S14-dual-tone-stack** | `S14-dual-tone-stack.jpg` | Same photo (or two photos of one subject) stacked top + bottom; bottom copy gets a **deep-blue / desaturated colour-grade** that the title sits inside in reversed white type; small bilingual tag pill anchors the top, large CJK headline anchors the bottom. Borrow when pairing P06 — it's the chrome that completes that treatment. Also strong for cinema / photography exhibitions. |

---

## How to combine: a decision recipe

1. **Read the source image's aspect ratio, subject density, and intended energy.**
   - Landscape, multi-subject → `P04-strip-cut` or `P12-grid-split` for dense; `P01-flat` for calm.
   - Landscape, single subject → `P01-flat`, `P02-edge-bleed`, or `P10-centered`.
   - Square / 4:5 → `P10-centered`, `P01-flat`, `P02-edge-bleed`.
   - Portrait → `P10-centered`, `P01-flat`, `P02-edge-bleed`. Never `P04` / `P05` (they need landscape).
   - Two complementary photos available → `P03-dual` (strict photo+photo) or `P11-left-right` (more flexible).
   - Three-act narrative or hero-centred poster → `P08-triptych`.
   - Symmetrical heritage object → `P09-mirror-symmetry`.
   - "Then-and-now" or moody photography → `P06-stacked-dual-tone`.
   - Energetic / cinematic motion → `P15-diagonal`.
   - Soft / lifestyle / wellness flow → `P16-curve`.
   - Biographical / profile with body copy → `P14-encircled`.
   - Poetic / lyrical / sparse poster → `P13-scattered`.
   - Information-dense, "this week" hero, saturate the feed → `P07-full-bleed-text`.
   - Tribute / curated collection with many facets → `P12-grid-split`.
   - Experimental tone + vertical scene depth → `P05-staggered`.

2. **Pick a Style Example based on event tone.**
   - Family / warm → S02, S10, S01.
   - Quiet / cultural → S03, S07, S12, S13.
   - Loud / marquee → S04, S06, S09.
   - Editorial / story-rich → S05, S08, S09, S14.
   - Premium / branded → S04, S05.
   - Civic / museum / heritage → S13, S03, S12.
   - Cinema / photography exhibition → S14, S03, S04.

3. **Cross-check compatibility:**
   - `P04` / `P05` pair best with `S09-collage-strips` — both expect strip-style decoration.
   - `P01` pairs with anything — it's the safest default.
   - `P03` pairs with `S01` or `S03` (which both have horizontal strong title bars that can span two frames).
   - `P02` pairs poorly with `S05-mega-letter-frame` — the four corner glyphs fight an edge-bleeding photo.
   - `P06-stacked-dual-tone` is **purpose-built** for `S14-dual-tone-stack`; that's the canonical pairing.
   - `P07-full-bleed-text` pairs best with `S01-cover-classic` or `S04-color-block` — chrome that can handle dense, saturated layouts.
   - `P08-triptych` and `P09-mirror-symmetry` pair well with `S05-mega-letter-frame` and `S13-industrial-top-text` — both styles love structural symmetry.
   - `P10-centered` is anything-compatible — second-safest after P01.
   - `P11-left-right` pairs with `S03-quiet-grid` and `S07-edge-anchored`.
   - `P12-grid-split` pairs with `S01-cover-classic` (dense chrome handles many cells).
   - `P13-scattered` pairs with `S10-handwriting-note` — both share a "looseness".
   - `P14-encircled` pairs with `S07-edge-anchored` and `S12-side-edge-photo`.
   - `P15-diagonal` pairs with `S04-color-block` or `S06-crossing-type` — energy x energy.
   - `P16-curve` pairs with `S10-handwriting-note` and `S02-oval-frame` — flow x organic.

4. **Persist the combo** on `events[i]` in `post.json`:
   ```json
   {
     "photo_treatment": "P10-centered",
     "style_example":   "S03-quiet-grid"
   }
   ```
   This lets future runs reproduce and lets retrospective audits compare combos by engagement.

---

## Layer 3 — Cover Templates (`C01+`)

A separate kind of slide from the per-event `P × S` slides. **A cover** is the carousel-leading slide that teases ALL events at once — mandatory whenever the post has ≥ 2 event slides (= every multi-event theme: `weekend-essentials`, `weekend-guide`, `week-preview`, `family`, `next-week`). Only single-event posts skip the cover.

Cover templates do NOT follow the `P × S` two-layer model. They have their own decision space because they're solving a different problem: "tease N events at once" rather than "feature one event in depth".

**`C02–C07` are code:** `src/social/ps/covers.ts` (`renderCover(slug, CoverData)`, `pickCoverTemplate(signals)`), rendered from the `cover` block of a post's `_slides.json` by `social:render-ps -- <dir> --only cover`, through the same gate as a slide, on both canvases (`covers.test.ts`). The geometry below is what that code draws; the agent supplies the template, the two title lines, the date range, the tags, the count word, the issue mark, which slides' photos, and C05's rows. `C01` is legacy and not implemented. Two departures from the text below, both forced by the gate: C03 carries the event count as a large outlined numeral in its upper field (a solid ink field that tall is the flat band both gates reject), and every template's vertical constants scale with the canvas (`H / 1440`), type with the same factor capped at 1.25.

**Universal cover rules (across all C-templates):**

- Photo cells use `preserveAspectRatio="xMidYMid slice"`. Cropping is acceptable on a cover — the goal is a unified mosaic look. The per-slide zero-crop rule (Axis B.1 + Pre-flight #2) does NOT apply here.
- Palette is derived from the strongest event photo at index 0 via `derivePaletteFromImage`. Pass photos in carousel order so `event-1.jpg` seeds the palette.
- **Language matches the platform.** rednote covers carry Simplified Chinese chrome (kicker / title / schedule / tags / CTA prefix). Instagram covers carry English chrome. The brand URL `sgtoday.sg` and the Latin year stay Latin in both. A "全中文 carousel that ends with one English cover" (or vice versa) is a hard fail.
- Schedule line IS present on the cover (= the date range, e.g. `周六 16 日 — 周日 17 日 · 5 月 2026` or `Sat 16 — Sun 17 May 2026 · Singapore`). Per-event slides carry the per-event time; the cover carries the carousel-wide window.
- `sgtoday.sg` in the bottom dark CTA strip with the URL token highlighted (Axis E.3 — accent fill + bigger size + bolder weight).

**Cover selection — dynamic, signal-driven (there is NO default template).** In the weekly batch `social:phase-a` runs this selector as code — `rankCoverTemplates` in `src/social/cover-signals.ts`, on the proxies in the same file, and `planVariety` in `src/social/variety.ts`, which skips the covers of recent posts — and de-collides consecutive themes; the agent reads the printed line and overrides only with a reason. Ad hoc, compute the signals below yourself and walk the same list.

Do NOT reach for one template out of habit. Every cover picks its C-template *at generation time* by reading the post's own content signals. Compute these first:

- `nDistinct` — count of visually **distinct**, usable hero photos (dedupe by image URL / md5; drop placeholders, blank banners, and duplicate source art).
- `nSimilar` — size of the largest group of near-identical photos (e.g. how many share the same NLB programme-poster template).
- `hasMarqueeHero` — is exactly one photo clearly dominant (concert / festival key art) while the rest are weak?
- `lowPhotoAppeal` — are ≥ ⅔ of the events text-baked programme cards (library / lecture posters with the title already burned in) rather than genuine photos?

Then walk this ordered decision list — **first match wins**:

1. `nDistinct <= 1` → **C03** (duotone type — no photo needed).
2. `hasMarqueeHero` and `nDistinct <= 3` → **C04** (editorial masthead, one feature photo).
3. `lowPhotoAppeal` → **C05** (programme listing — calendar-actionable, hides the weak photos).
4. `nDistinct >= 4` and `nSimilar >= 3` → **C06** (2×2 of the 4 most distinct — avoids the "grid of identical posters" repeat).
5. count-headline week (`N picks`) with mixed-source photos that would grid badly → **C07** (Swiss numeral).
6. `nDistinct >= 6` and visually varied → **C02** (full photo grid).
7. else → **C06** (safe photo cover).

**Run-level variety (layered on top of the per-cover choice).** In a multi-theme run (the `sg-today-weekly-batch` cadence), the per-cover choices are computed independently and can still collide — two themes with similar content both land on the same template. The hard rule: **no two consecutive themes in the same run (feed order = publish-date order) use the same C-template** unless the content genuinely forces it. Resolve a collision by bumping the lower-priority theme to the *next-best* template its signals allow. In `sg-today-weekly-batch` this de-collision is Phase A's job — it assigns each theme's C-template up front and passes it into the Phase B renderer prompt, so the parallel renderers never re-converge on one template.

### C02 — Grid Overlay

**What it instructs:** Compose ALL 8 event photos as a full-bleed 4×2 grid covering the entire canvas, then **overlay a centred title block** in the vertical middle, lifted off the photos via an ink-coloured darken band so the type stays high-contrast against any photo content.

**Geometry (1080×1440):**

- **Grid**: 4 cols × 2 rows = 8 cells, each `270 × 720`. All 8 events fit, no info badge / no dark callout panel.
- **Hairline grid lines** between cells in `palette.paper` colour, `stroke-width=2 opacity=0.5` — keeps the 8-cell structure legible.
- **Title band** at `y=420..1000` (height 580px): vertical `linearGradient` of `palette.ink` with stops at opacity `0 → 0.85 → 0.97 → 0.85 → 0` so the band has a feathered top/bottom edge and a near-opaque core where the title sits.

**Title block (centred via `text-anchor="middle"`):**

| Element | Y offset from `BAND_Y0=420` | Font | Size | Style |
|---|---|---|---|---|
| Kicker | +70 | Sans letter-spaced 10 | 26px / 900 | `palette.brand` + 4px brand underline |
| Title L1 | +230 | Serif (Songti SC / Playfair) | **156px (CJK) / 140px (Latin)** / 900 | `palette.paper` fill + **6px `palette.ink` stroke** + drop-shadow filter |
| Title L2 | +380 | (same as L1) | (same size) / 900 italic | `palette.brand` fill + 6px ink stroke + drop-shadow |
| Schedule subtitle | +470 | Cormorant / Playfair italic | **52px / 700** | `palette.paper` + 3px ink stroke |
| Tags row | +540 | Sans letter-spaced 8 | 24px / 800 | `palette.accent` + 2px ink stroke |

Apply `paint-order="stroke fill"` so the stroke draws behind the fill (cleaner glyph interiors). The drop-shadow filter: `feGaussianBlur stdDeviation=6` + `feOffset dy=4` + `slope=0.9` — lifts the title off any photo content underneath.

**Bottom CTA strip:** solid `palette.ink` band at `y = H − 88`, height 88px, full width. Centred `palette.paper` text with the URL `<tspan>` at brand fill, +4px size, weight 900.

**Latin sizing exception:** Latin titles overflow 1080-canvas margins at the CJK size. Cap Latin Title L1/L2 at **140px** as a starting point and let `fitFontSizeExact` settle the final size against the actual string — the 140px cap is calibrated for ~12-char strings like `8 Free Picks` / `This Weekend`, and a longer one must shrink rather than clip. CJK can stay at 156px (4-char CJK lines like `本周末 SG` / `8 大精选` are well within the canvas). Do **not** re-derive this from an em ratio; see "Measuring text" above for why the 0.55 figure that used to be quoted here was 30% short on bold caps.

**Best for:** Photo-rich weeks with ≥ 6 genuinely distinct, varied hero photos. The grid teases all 8 photos at once and the big centred title sells the "guide" framing. **This is one option among C03–C07, not a default — pick it only when the signal test above lands on C02.**

**Avoid when:** Photos are extremely visually similar (8 NLB posters with the same template) — the grid then looks like a typo'd repetition rather than a curated set. Use **C06** (2×2 of the 4 most distinct) or **C05** (listing) instead. `C01-photo-mosaic` is legacy fallback only.

**Mobile-thumbnail rule.** A cover is most often seen at small size (Xiaohongshu feed grid ~200px wide; IG feed ~360px). Title MUST be legible at that scale. The 140-156px stroked + shadowed serif here scales down to ~26-29px on a 200px thumb — clearly readable. Smaller (≤ 120px) covers look like body copy at thumb scale; bigger (≥ 180px) covers overflow the canvas. Stay in the 140-156 band.

**Reference renderer:** `c02GridOverlay` in `src/social/ps/covers.ts`. With fewer than 8 photos the grid drops to 3×2 or 2×2 rather than repeating a photo.

### C03 — Duotone Type Cover (typographic-only, no photo)

Reference thumb: `../../_shared/template-thumbs/sgtoday-duotone-gradient.jpg`.

**What it instructs:** A two-tone editorial cover that uses ONLY typography — no photo cells. The canvas is a single solid `palette.ink` field (optionally a subtle vertical `linearGradient` from `palette.ink` at the top to a 4-6% darker shade at the bottom for depth). Title sits in the lower third with a saturated italic accent line. The cover sells the post on **headline weight + colour confidence** rather than photo content.

**Geometry (1080×1440):**

- **Background**: full-bleed `palette.ink` rect. Optional gradient — `linearGradient` vertical, top stop = `palette.ink`, bottom stop = `palette.ink` darkened 4-6% (precompute via `darken(ink, 0.05)`). Avoid hard banding.
- **Masthead row** at `y=64..104`: small uppercase eyebrow, `palette.paper` at 60% opacity. Sans, letter-spaced 8, 22px / 700. Left-anchored at `x=72`. Format: `SG TODAY · {EYEBROW}` (e.g. `SG TODAY · THIS WEEKEND` / `SG TODAY · 本周末`).
- **Title block** anchored at `y=860` (NOT vertically centred — sits in the bottom third for editorial weight). Left-anchored at `x=72`, max width 940px.
- **Schedule subtitle** at `y=1235` (just below the title block), left-anchored. Sans 28px / 500, `palette.paper` at 85% opacity.
- **Hairline rule** full-width at `y=1290`, `stroke=palette.paper` opacity 0.25, `stroke-width=1`.
- **Footer row** at `y=1340`: left = letter-spaced category meta (`palette.accent`, sans 22px / 700, letter-spaced 6); right = URL `sgtoday.sg` (`palette.accent`, sans 22px / 800, letter-spaced 4).

**Title block (left-anchored via `text-anchor="start"`):**

| Element | Y offset from anchor | Font | Size | Style |
|---|---|---|---|---|
| Title L1 | +0 | Serif (Songti SC / Playfair) | **172px (CJK) / 156px (Latin)** / 900 | `palette.paper` fill, no stroke |
| Title L2 (italic accent) | +180 | (same serif, italic) | (same size) / 900 italic | `palette.brand` fill, no stroke |

The italic accent line is the cover's visual signature — pick the more emotive half of the title for it (`This Weekend` / `本周末` / `in Singapore` reads better in italic than `9 Picks` / `9 大精选`). One italic line max — two italic lines stack as a wash and lose the contrast.

**No photo.** This template is for posts where photos are weak, contradictory, or absent (e.g. typographic announcements, slow-week recaps, "no marquee event" weeks). If you DO have a strong photo, use C02 or C04 instead — wasting a strong hero on a no-photo cover is a missed feed-stop opportunity.

**Best for:** Quiet weeks (low marquee energy), text-driven announcements, "no good photos this week" fallbacks, brand-voice covers where the headline IS the product. Mid-tier weeks where C02 grids would feel busy but C05 listings would feel sparse.

**Avoid when:** You have a single dominant hero photo (use C04). You have ≥ 4 photogenic events (use C02 or C06). The post is `weekend-guide` with marquee music/concerts — that audience expects the photo grid energy.

**Palette customisation note.** The dark mono field is intentionally NOT locked to one colour. Each render derives `palette.ink` from `event-1.jpg` via `derivePaletteFromImage` — a deep aubergine, navy, forest green, or burgundy ink all land well. The italic accent (`palette.brand`) should be the photo's complementary warm tone (cream-amber for cool inks; muted teal for warm inks) so the two-colour pairing reads editorial, not garish.

### C04 — Editorial Masthead (newspaper masthead + one feature photo)

Reference thumb: `../../_shared/template-thumbs/sgtoday-editorial-masthead.jpg`.

**What it instructs:** A classical newspaper / magazine cover. Cream-paper background, classical centred serif masthead at top with thin rules, hero title in big serif (one italic accent line in `palette.brand`), and ONE large feature photo placeholder in the lower half. Bottom rule with date + categories + "FULL GUIDE AT" line + page-number mark. This template trades the "grid of 8 photos" pitch for a "one carefully-chosen hero photo + magazine voice" pitch.

**Geometry (1080×1440):**

- **Background**: `palette.paper` solid (cream, not pure white — `derivePaletteFromImage` returns a paper-tone for most photos; if it returns pure white, shift to `#F4EDE3` for warmth).
- **Masthead row** at `y=48..160` centred. Three columns:
  - Left at `x=92`, letter-spaced 6, sans 22px / 600 `palette.ink` opacity 0.75: `SINGAPORE` (Latin) / `新 加 坡` (CJK).
  - Centre at `x=W/2`, `text-anchor="middle"`, serif italic (Playfair / Songti SC), 64px / 700 `palette.ink`: `SG Today` (the wordmark stays Latin on both platforms — it's the brand mark, not body copy).
  - Right at `x=W − 92`, `text-anchor="end"`, letter-spaced 6, sans 22px / 600 `palette.ink` opacity 0.75: `EST. 2024`.
- **Sub-masthead rule + tagline**: hairline rule full-width at `y=140`, `stroke=palette.ink` opacity 0.18, `stroke-width=1`. Below the rule at `y=180`, centred letter-spaced 8 sans 22px / 700 `palette.brand`: `THE WEEKLY GUIDE · FREE` (Latin) / `周 末 指 南 · 免 费` (CJK).
- **Hero title block** anchored at `y=300`, left-anchored at `x=72`, max width 940px:
  - Title L1: serif (Playfair / Songti SC) **156px (CJK) / 140px (Latin)** / 900, `palette.ink` fill, no stroke. Roman (not italic).
  - Title L2: same size & weight, italic, `palette.brand` fill, no stroke. The italic accent in `palette.brand` is the cover's signature — pick the emotive half of the title.
- **Feature photo cell** at `y=620..1290`, `x=72..1008` (936 × 670, a generous bottom-half rectangle). Single `<image>` with `preserveAspectRatio="xMidYMid slice"`. **Always use `event-1.jpg`** — the hero must be the visually strongest event. If `event-1.jpg` is image-light or off-message, swap selection (do not split-frame to "make multiple events fit").
- **Bottom rail row** at `y=1330`. Left at `x=72`, italic serif 36px / 700 `palette.ink`: schedule subtitle (`Sat 4 — Sun 5 Jul 2026 · Singapore`). Right at `x=W − 72`, `text-anchor="end"`, letter-spaced 8 sans 26px / 600 `palette.ink` opacity 0.75: category meta (`FOOD · ART · MARKETS · OUTDOORS`).
- **Footer row** at `y=1390`. Three columns:
  - Left at `x=72`, letter-spaced 6 sans 20px / 600 `palette.ink` opacity 0.55: `№ 27` (issue number — derive from week-of-year or a per-post counter, keep stable across the run).
  - Centre at `x=W/2`, `text-anchor="middle"`, letter-spaced 8 sans 22px / 600 `palette.ink`: `FULL GUIDE AT ` + a `<tspan>` with `palette.brand` fill weight 800 for `SGTODAYSG.SG` / `sgtodaysg.sg`.
  - Right at `x=W − 72`, `text-anchor="end"`, letter-spaced 6 sans 20px / 600 `palette.ink` opacity 0.55: weekday tail (`SAT–SUN` / `周六–周日`).

**Best for:** Single marquee post where one hero photo carries the whole pitch — e.g. an art-museum exhibition opening, a single big concert, an outdoor festival headliner. `family` posts where the hero is one strong toddler-friendly venue. Posts with editorial / cultural voice (talks, literary events).

**Avoid when:** No single photo is strong enough to occupy 936×670 (the cropping will look amateur). Posts with ≥ 8 photogenic events — wasting the variety on one photo is a miss; use C02 or C06. Family posts with energy-driven photo collages — those need C02's variety.

**Palette customisation note.** `palette.paper` controls the page colour (cream / ivory / blush / muted-mint all work as long as the chosen colour clears the photo's brightness so the photo cell reads as a distinct panel). `palette.brand` controls the italic-title accent + footer URL token + sub-masthead tagline; it should be a saturated complementary colour to the photo's dominant tone (the reference uses brick-red against cream; an inkblue feature photo would pair with a brick-amber accent, etc.).

### C05 — Programme Listing (text-only event listings, no photos in body)

Reference thumb: `../../_shared/template-thumbs/sgtoday-listing-programme.jpg`.

**What it instructs:** Programme-card layout. Saturated `palette.brand` band at the top with wordmark + issue meta; large `palette.paper` body with a kicker + serif title block (one italic accent in `palette.brand`); a circular `FREE GUIDE` stamp; then 3–5 TEXT-ONLY listing rows below (no photos in the body — this is the only C-template that intentionally hides every event photo). Each row: weekday · AM/PM | event title | venue. Dashed rule + URL at the bottom.

**Geometry (1080×1440):**

- **Top band** at `y=0..130`, `palette.brand` solid full-width. Left at `x=72`, `palette.paper` italic serif 56px / 700: `SG Today` wordmark. Right at `x=W − 72`, `text-anchor="end"`, letter-spaced 6 sans 22px / 600 `palette.paper`: issue meta (`NO.27 / JUL 2026` / `№27 / 7 月 2026`).
- **Body**: `palette.paper` solid `y=130..H`.
- **Kicker** at `y=200`, left-anchored at `x=72`, letter-spaced 6 sans 24px / 700 `palette.ink` opacity 0.75: `PROGRAMME · 04–05 JUL` (Latin) / `周末节目 · 7 月 4–5 日` (CJK).
- **Title block** at `y=270`, left-anchored at `x=72`, max width 760px (leave room for the stamp):
  - Title L1: serif (Playfair / Songti SC), **128px (CJK) / 116px (Latin)** / 900, `palette.brand` fill.
  - Title L2 italic: (same size) / 900 italic, `palette.accent` fill (a warmer tone than L1 — e.g. gold against burgundy in the reference).
- **`FREE GUIDE` stamp** — circle at `(x=W − 152, y=320)`, `r=90`. `stroke=palette.brand` opacity 0.55, `stroke-width=2`, `fill=transparent`. Two text lines stacked, both centred (`text-anchor="middle"`), letter-spaced 4 sans 22px / 800 `palette.brand` opacity 0.85: `FREE` / `GUIDE` (Latin) or `免费` / `指南` (CJK). Optional slight rotation `transform="rotate(-6 cx cy)"` for hand-stamped feel.
- **Listing rows** at `y=620..1230`, 3-5 rows stacked, each row height 120px. Per-row layout (left → right):
  - Day chip at `x=72..160`, letter-spaced 6 sans 22px / 800 `palette.brand`: `FRI · PM` / `SAT · AM` / `周六 · 上午`.
  - Event title at `x=176`, serif 44px / 700 `palette.ink`. Max width 720px — truncate with `…` if longer.
  - Venue at `x=W − 96`, `text-anchor="end"`, mono / letter-spaced 6 sans 22px / 600 `palette.ink` opacity 0.65: short venue label (e.g. `Bugis`, `Gardens`, `Kg Glam`).
  - Dotted divider at `y=row + 96`, `stroke=palette.ink` opacity 0.25, `stroke-dasharray=2 6`, `stroke-width=1`.
- **Bottom dashed rule** full-width at `y=1320`, `stroke=palette.brand` opacity 0.7, `stroke-dasharray=4 4`, `stroke-width=1`.
- **Footer URL** at `y=1380`, centred, letter-spaced 6 sans 26px / 600 `palette.ink` opacity 0.75: `FULL LISTING · ` + `<tspan>` `sgtodaysg.sg` `palette.brand` weight 900.

**Listing-row content.** Pick the 3-5 most reader-actionable events from the carousel (highest score + most calendarable). Format the day chip from the event's `start_time`: weekday short uppercase + AM/PM bucket (`AM` = 00:00–11:59, `PM` = 12:00–23:59). Order rows chronologically across the carousel window. **For CJK chrome** the day chip stays SGT weekday (`周五 · 下午`); the event title uses the same Chinese line copy as the per-slide title.

**Best for:** Information-dense weekly compilations where every photo would be a repeat / weak / off-message (NLB programmes, library events, lecture series). Mid-week posts where the events are calendar-actionable but not visually arresting. Posts to readers who plan ahead — the listing format scans like a Friday agenda.

**Avoid when:** You have a single strong hero (use C04). The carousel is photo-driven (concerts, festivals, food) — burying the photos under a listing format wastes the asset. Saturday weekend-guide posts — those readers expect photo-led teasing.

**Palette customisation note.** The reference uses burgundy + warm cream + gold-italic for a print-magazine feel. The template tolerates any saturated `palette.brand` (forest green, oxblood, navy, plum) paired with a cream / paper-tone `palette.paper`. The italic accent (`palette.accent`) should be the warmer of the two photo-derived tones so the title has internal contrast. Avoid neon brands — the listing rows read body-copy at thumb scale and need editorial gravitas.

### C06 — Photo Grid Stacked (2×2 photos on top half + title block on bottom half)

Reference thumb: `../../_shared/template-thumbs/sgtoday-photo-grid.jpg`.

**What it instructs:** A two-region cover — the top 60% of the canvas is a clean 2×2 photo grid (4 hero photos, not 8 or 12), and the bottom 40% is a solid `palette.ink` panel carrying a centred title block. This is the photo-grid sibling of C02 — but C02 fills the entire canvas with photos and overlays the title in the middle, while C06 separates photo and type into distinct regions. C06 is cleaner at thumbnail size (the title is never fighting photo content behind it) at the cost of fewer photos on display.

**Geometry (1080×1440):**

- **Photo region** at `y=64..800` (top, 736px tall). 2×2 grid: cells `468 × 348`, gaps 32px between cells, outer margin 56px (left/right/top). Each cell uses `preserveAspectRatio="xMidYMid slice"`. **Use `event-1.jpg` through `event-4.jpg`** — pick the 4 visually strongest events (the rest of the carousel is teased on per-event slides; the cover does NOT need to show all N events).
- **Photo region background** stays `palette.ink` so any cell-gap is the same colour as the title panel below — the cover reads as one unified composition, not "photos + a separate panel".
- **Title panel** at `y=800..H`, `palette.ink` solid, full-width. Title block centred (`text-anchor="middle"`) at `x=W/2`:

| Element | Y | Font | Size | Style |
|---|---|---|---|---|
| Kicker | 880 | Sans letter-spaced 10 | 28px / 800 | `palette.brand` fill |
| Title L1 + L2 inline | 1000 | Serif (Songti SC / Playfair) | **126px (CJK) / 116px (Latin)** / 900 | L1 `palette.paper` + L2 italic `palette.brand`, drawn on the same baseline using a `<tspan>` mid-line italic switch |
| Schedule subtitle | 1160 | Sans 32px / 600 | — | `palette.paper` opacity 0.85 |
| Hairline rule | 1210 | width 200px centred | — | `stroke=palette.paper` opacity 0.4, `stroke-width=1` |
| Tags row | 1260 | Sans letter-spaced 10 28px / 700 | — | `palette.brand` (uppercase, ` · ` separated) |
| CTA row | 1320 | Sans 28px / 600 | — | `palette.paper` opacity 0.75 + `<tspan>` URL `palette.accent` weight 900 — format `MORE ON sgtoday.sg` / `更多 sgtodaysg.sg` |

The inline `L1 + L2` (e.g. `9 Picks This Weekend` with `This` and `Weekend` italic on the next line) is rendered as one `<text>` with two `<tspan>` children on separate `<tspan dy="...">` lines. This keeps the title visually compact since C06 only has 640px of vertical room in the title panel.

**Best for:** Photo-rich weeks where 4 hero photos are stronger than 8 cluttered ones. `weekend-guide` / `weekend-essentials` posts where the top 4 events carry the pitch. Posts where C02's centred overlay would clash with photo content (busy photos, conflicting colours).

**Avoid when:** You have fewer than 4 photogenic events (use C03 type-cover or C04 single-hero). You want all 8 photos on display (use C02). The post is text-heavy / programme-style (use C05).

**Palette customisation note.** `palette.ink` dominates both gaps and the bottom panel — pick a colour that complements the 4 photo cells without competing. Deep forest, navy, aubergine all work; pure black reads industrial and fights warm photo content. `palette.brand` is the kicker + tags + italic accent — should be a saturated warm or gold tone for editorial pop. `palette.accent` is reserved for the URL token in the CTA.

### C07 — Swiss Color Block (modernist split canvas, number-led top)

Reference thumb: `../../_shared/template-thumbs/sgtoday-swiss-color-block.jpg`.

**What it instructs:** A two-block Swiss / Bauhaus / Müller-Brockmann composition. The top 50% of the canvas is a saturated `palette.ink` field with a HUGE Swiss-style numeral + word composition (e.g. `9 PICKS` — the digit in `palette.paper`, the word in `palette.accent`); the bottom 50% is `palette.paper` with a bold modern sans title + outlined category pills + a thin `palette.accent` CTA bar at the very bottom. The cover is structurally modernist: a hard horizontal split, big number as the visual entry, type-led identity.

**Geometry (1080×1440):**

- **Top block** at `y=0..720`, `palette.ink` solid full-width.
  - Top-row meta: at `y=72`, left at `x=72` — letter-spaced 6 sans 22px / 700 `palette.paper` opacity 0.85: `SG TODAY`. Right at `x=W − 72`, `text-anchor="end"` — a small `palette.accent` solid 16×16 square at `x=W − 240, y=64` followed by letter-spaced 6 sans 22px / 700 `palette.paper`: `THIS WEEKEND` / `本周末`.
  - **Big numeral** at `x=72, y=300`, sans (Helvetica / Inter / 思源 Black) **352px / 950 condensed** `palette.paper`: the count digit (`9` / `12` / `8`). Tight `font-stretch="condensed"` if available.
  - **Big word** on the same baseline as the numeral but immediately to the right, sans (same family) **160px / 900 letter-spaced 4** `palette.accent` uppercase: `PICKS` / `精选`. The word's baseline must align with the numeral's; the word stack-height is intentionally smaller than the numeral so the digit reads dominant.
  - **Thin rule** full-width at `y=560`, `stroke=palette.paper` opacity 0.45, `stroke-width=1`.
  - **Schedule subtitle** at `y=620`, left at `x=72`, sans 28px / 500 `palette.paper`: `Sat 4 — Sun 5 Jul 2026 · Singapore` / `周六 4 日 — 周日 5 日 · 7 月 2026`.
- **Bottom block** at `y=720..H − 80`, `palette.paper` solid.
  - **Title block** at `y=860`, left-anchored at `x=72`, max width 940px. Two lines, big bold modern sans (Inter / 思源 Black) **104px (CJK) / 96px (Latin)** / 900 `palette.ink`. Format: L1 = a strong noun phrase (`This Weekend` / `本周末看什么`); L2 = the location anchor (`in Singapore` / `就在新加坡`). NO italic — Swiss style is roman-only, no calligraphic accents.
  - **Category pill row** at `y=1180`, left-anchored at `x=72`. 3-5 outlined oval pills, each `padding 14×28`, `rx=24`, `stroke=palette.ink` `stroke-width=2`, `fill=transparent`. Pill text sans 22px / 600 `palette.ink` (sentence case: `Food`, `Art`, `Markets`, `Outdoors`). Gap 12px between pills.
- **CTA bar** at `y=H − 80..H`, `palette.accent` solid full-width. Centred (`text-anchor="middle"`) at `x=W/2, y=H − 32`, letter-spaced 6 sans 28px / 700 `palette.paper`: `MORE ON SGTODAYSG.SG` / `更多请访问 SGTODAYSG.SG`.

**Best for:** Headline counts that drive the post — `9 picks`, `12 free events`, `8 family things`. Modernist / design-conscious weeks. Posts to readers who respond to graphic-design confidence over photo grids. Useful when the carousel's photos are inconsistent (mixed sources, mixed crops) — the Swiss block hides them on the cover entirely.

**Avoid when:** No clear count headline (a `weekend-guide` of 9 events fits naturally; a `family` post that is "this Wednesday's storytime" does not — use C04). The post is photo-driven (use C02 / C06). The brand voice needs warmth — Swiss type reads cool / institutional, not friendly.

**Palette customisation note.** `palette.ink` (top block) and `palette.paper` (bottom block) MUST have strong contrast — the hard horizontal split is the composition's spine; if the two colours are similar, the split disappears. `palette.accent` does double duty (the inline word colour in the top block + the CTA bar at the bottom) so it must be a single saturated tone that reads on both `palette.ink` and itself when set against `palette.paper`. Reference uses dark teal-green + cream + warm-orange — that family (saturated dark / cream paper / one warm accent) is the safest combo; bright high-key palettes break the modernist read.

### C01 — Photo Mosaic (legacy — kept for reference, prefer C02)

9-cell grid (3×3, 400×500) with 8 photo cells + 1 info-badge cell, plus a full-width middle title banner (240px white + accent reversed) and a bottom CTA strip.

Use C01 only as the fallback when C02's clean grid fails (e.g. 8 visually-identical posters); C02 is the default. Don't renumber — slugs are persisted on every `post.json` and renumbering breaks retrospective analysis.

---

## When to expand this catalog

ADD-only. New Photo Treatments (`P06+`) when a new wireframe arrives under `docs/social-design-references/`. New Style Examples (`S13+`) when a new finished reference arrives. New Cover templates (`C08+`) when you ship a successful new cover layout. Current landed C-templates: C01 (legacy mosaic), C02 (grid overlay — photo-led default), C03 (duotone type — typographic only), C04 (editorial masthead — single hero photo), C05 (programme listing — text-only listings), C06 (photo grid stacked — 2×2 photos + title panel), C07 (Swiss color block — modernist split canvas). Don't renumber — slugs are persisted on every `post.json` and renumbering breaks retro analysis.
