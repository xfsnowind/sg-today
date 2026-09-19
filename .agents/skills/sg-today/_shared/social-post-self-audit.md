# Social Post Self-Audit — Shared Checklist

Run this audit **after every slide is rendered** and **after any bespoke single-image poster** built from a solution-design reference. Iterate until every check passes. Do not call the run "complete" until you have answered every question below in writing (in your response to the user, not just in your head).

This file is the source of truth for both `sg-today-rednote` and `sg-today-instagram`, plus any ad-hoc single-image poster work under `docs/social-design-references/solution-design-output/`. When you find a new failure mode worth memorising, ADD a rule here — don't fork the checklist per skill.

---

## Pre-flight — fixed inputs before audit

Before you audit, lock down three inputs. These are **not optional** and a violation here means the render is invalid regardless of how good the audit looks.

### 1. Primary color comes from the event, not the designer

The slide's brand color **MUST** come from the event itself. Two valid sources, in priority order:

1. `events[i].palette_brand` (already persisted in `post.json` from a prior run via `derivePaletteFromImage(base)`).
2. A fresh `derivePaletteFromImage(rawEventImage)` call (`apps/scraper/src/social/layouts/auto-color.ts`).

Never invent a "house" palette unrelated to the event — e.g. a single hard-coded "rednote default" applied to every slide regardless of the photo. Build the rest of the slide's 3-color system around the event color:

- **brand** — `palette_brand` itself.
- **ink** — a dark tinted-neutral of the brand (e.g. for gold `#e0b352` use `#3a2f12` warm brown, **not** pure black).
- **paper** — a very light low-sat tint of the brand (e.g. for gold use `#fbf4e2` cream, not pure white).
- **accent (optional, ≤1 element)** — an analogous color for a single sticker or icon. Never introduce a 4th hue.

The whole slide reads in one color family. If you can't squint and name the dominant hue, the palette is wrong.

### 2. Source photo is `contain`, never `cover`/`slice` (BLOCKING — verify post-render)

The original event photo **MUST** be rendered with `preserveAspectRatio="xMidYMid meet"` (SVG) or `object-fit: contain` (CSS) or `fit: 'contain'` (sharp). **Never** use `slice` / `cover` / a manual crop. The user must see the entire source asset.

**Hard ban — no `slice` anywhere on the event poster image.** This rule has zero exceptions for event posters / NLB-NParks-Eventbrite-Meetup hero photos. The only legitimate uses of `slice` in the codebase are:

- Cover slide (`cover.jpg` from `C01-photo-mosaic`) — the cover's purpose is a unified mosaic look, where cropping is an accepted aesthetic.
- Pure decorative background fills derived from the photo (a blurred backdrop letterbox layer) — and only when the main `meet` photo is also present on the same slide.

If a per-slide event renderer uses `preserveAspectRatio="xMidYMid slice"` to fit the photo into a tall band, **this is a blocking violation**. The reader loses the top or bottom of the source poster — typically the artist names, the supporting cast, the date stamp, or the event subtitle. Fitting a 1:1 source poster into an 800px-tall band with `slice` crops both the headline and the cast strip.

**Concrete grep check before rendering:** `grep -n 'preserveAspectRatio="xMidYMid slice"' apps/scraper/scripts/_render-<date>-*.mjs` — every match must be either in the cover script OR commented as `// decorative backdrop, main photo also rendered with 'meet' above`. Any other match = blocking fail, re-render.

**Practical consequences:**

- **Match the frame aspect to the source.** Read the source image dimensions first (`file <path>` or `sharp(buf).metadata()`). If the source is 3:4, the frame must be 3:4 — then `contain` produces zero letterbox AND zero crop. Don't pick a frame aspect first and then complain about letterbox.
- **Letterbox when aspect mismatch is unavoidable.** Some P-treatments demand a fixed frame ratio (e.g. P15-diagonal's wedge, P02-edge-bleed's right column). If the source photo's aspect doesn't fit, fill the unused band with `palette.paper` or `palette.ink` (a flat colour, not blur) and keep the photo intact. Letterbox is acceptable; cropping is not.
- **If the source is itself a composed poster** (e.g. an `event-N.jpg` under `apps/scraper/output/social/`, which is **NOT** a raw event photo), it usually already contains title / venue / time / price burned into the image. In that case the outer chrome **MUST NOT repeat** that meta — write the slide so the source poster IS the meta and external chrome only adds category framing + CTA. Failing this rule produces a "two titles, two price chips" double-stamp.
  - **Better fix**: don't use a composed poster as a "raw" image. Always fetch the true `events.image_url` (Supabase) which is the source venue's poster/photo, not your own previous output. The `sg-today-rednote` / `sg-today-instagram` Step 1 (queryEvents + image-enricher) guarantees this when followed correctly.

**Post-render verification:** open each rendered JPG and check the photo region — can you see the full source poster, including its top edge, bottom edge, and any text burned into it (title / cast / dates)? If any edge is missing, the renderer used `slice` and must be rewritten with `meet` + letterbox.

### 3. Source-image identity — verify before you compose

Before piping an image into a layout, **prove it is the raw event image, not an SG Today render**. Concrete checks:

- **Path test:** if the path is under `apps/scraper/output/social/<date>/<platform>/<theme>/event-*.jpg`, it is a composed SG Today slide, not a raw photo. Don't use it as a base. Re-run Step 1 of the platform skill to fetch the real `events.image_url`, or download it directly via the `source_url` in `post.json` if Supabase is unavailable.
- **Dimension test:** sources from SISTIC / NLB / Eventbrite / OnePA / STB are usually ≥1000px on the long edge with a single subject. A 1080×1440 image that "looks like an SG Today card" is an SG Today render — drop it.
- **Pixel test:** open the JPG. If you can read "sgtoday.sg" or our gradient pill or our SG Today logo *inside the photo*, it's an SG Today render. Stop. Refetch.

### 4. Lead-time — report it, do NOT reject on it

**There is no per-event lead-time filter in `src/social/`, and you must not add
one at audit time.** The only lead-time concept in code is at the release-date
level: `resolveReleaseDate` refuses a Monday that has already arrived.

A short-notice pick is structural, not a defect. `week-preview`, `tech`, `family`
and `live-music` all publish at **08:00 on the day they open**, so a same-day
event is exactly what those themes are for; and the count floor is hard, so
dropping a pick to buy lead time ships the post short — the worse defect.

So: **note a sub-12h pick in one line as a known limitation and move on. It is
never a MUST-FIX.**

Two things that ARE defects, because they misstate the event rather than
shorten its notice:

- **A past occurrence of a recurring series.** `start_time` is yesterday and the
  slide names a weekday that has gone. The slide must carry the occurrence that
  the reader can still attend.
- **A multi-day event phrased as a start moment that has passed.** Exhibitions,
  festivals and long-running tours are valid while `end_time` is still ahead —
  phrase the schedule as the date range, not the original start.

Both are fixed in the copy, from the fields already in
`/tmp/{platform}-{theme}.json`. **Do not re-query Supabase** to hunt for a later
occurrence; the Phase A selection is authoritative.

### 5. Each `(P, S)` combo renderer is structurally independent

The `P × S` catalog promises that different combos produce **visibly different posters**, not the same poster with the photo region swapped. To honour that promise:

- **No shared SVG header / footer / schedule-pill / callout / kicker helper across combos.** It is tempting to write `SVG_HEAD()`, `SCHEDULE_PILL()`, `CALLOUT()`, `FOOTER()`, `TOP_KICKER()` as reusable functions and have each combo only swap the photo region. **Do not.** When every combo starts with the same `<text x=80 y=160>SG TODAY · NN</text>` kicker and ends with the same dark `<rect x=0 y=1420>` footer bar, the carousel looks like one design with palette variants — even though the combos are technically different.
- **Each combo renderer writes its own complete SVG.** Independent decisions per combo for:
  - Title position (top-left / centred / corner-stacked / vertical / cross-seam / spread-letterspaced).
  - Schedule expression (pill / typographic line / inset dark strip / embedded inside the color block / no pill at all).
  - Footer form (pill CTA / typographic bottom strip / corner badge / 4-column tag bar / handwritten signature line — never one fixed shape).
  - Whether a top "SG TODAY · NN" kicker even exists. Most combos do NOT want one — the kicker is one Style Example's idiom (roughly `S01` / `S03`), not a universal slide convention.
  - Decoration kit (flowers + brush headline for `S09`; saturated color block + reversed type for `S04`; oversize CJK + spaced bilingual for `S13`).
- **"Tool function" vs "shared visual skeleton" — the dividing line.** Utility helpers that compute or format are fine to share: `derivePaletteFromImage`, `weekdayZh`, `embedAsBase64`, `escapeXml`, `wrapCJK`, font-family constants. Helpers that **emit SVG node strings reused across combos** are the forbidden kind, regardless of how they're named — `renderTopKicker()`, `renderSchedulePill()`, `renderFooterStrip()`, even `renderSchedulePillAt(x,y,…)` with parameters. Parameters don't save it. If the *shape and idiom* of the node group is identical across renderers, it's a shared skeleton.
- **It is the small chrome atoms that break this rule — and you must `grep`, not eyeball.** Photo treatment and body layout can read as distinct designs while one tiny node group is copy-pasted underneath. The atoms to enumerate:
  - a schedule pill that differs only in `width`;
  - a top-left `LABEL · SUBLABEL` kicker;
  - a closing highlight card (`rx` rect + label + body at fixed offsets);
  - a footer CTA strip, or a `ctaLine()`-style helper;
  - a recurring eyebrow label such as "GOOD TO KNOW".

  **Enumerate each candidate device with a grep across the renderers, count the hits, and cross-check against the pixels.** Threshold: no device on **≥3 slides**. Report the counted number — a count you arrived at by looking is not a count, and reading only the atoms' *labels* misses identical shapes carrying different text.
- **What the "required editorial slot" carve-out does and does not license.** Pre-flight #7 mandates a heading + bullets + pull-quote + CTA on every slide, so that *content* recurring is correct and is not a violation. It does **not** license one identical node shape at one identical position carrying it. Judge the shape, not the presence.
- **The catalog reference image is the spec.** If `S09-collage-strips.jpg` shows pink daisies + handwritten title + tilted strips and your renderer skips the daisies and renders horizontal strips, the renderer doesn't match S09 — it's a different style. Re-read the thumbnail before writing the function.

**Corner-window diversity test (executable).** Run this against the rendered carousel *before* declaring the run complete:

1. Pick a corner window of `W/5 × H/6` at each of the four corners, derived from
   the canvas you actually rendered (rednote 1080×1440 → 216×240; instagram
   1080×1920 → 216×320). Do not hardcode coordinates — the two platforms differ.
2. For each window, list which `<text>` / `<rect>` nodes from each slide's SVG fall inside (after rounding positions to 20px).
3. Count how many slides put a node in that window with the **same string content** (modulo a per-slide index), **same font-size**, **same fill colour**, **same position (20px rounding)**.
4. **Fail** the audit if any single chrome element appears in the same corner-window on **≥3 slides**. Symptom: every slide carries the same `SG TODAY · NN` kicker in top-left at the same coordinates, size and fill — full occupancy, far over the threshold.
5. Fix by rewriting the offending renderers to move the element somewhere completely different on enough slides to clear the threshold — anchor it as a corner badge, an inset card, a vertical mark on the right, or omit it entirely where the Style Example doesn't call for one.

**Anti-pattern to watch for:** A render script that defines `SVG_HEAD()`, `SCHEDULE_PILL()`, `CALLOUT()`, `FOOTER()` as shared helpers and lets each combo only swap the photo region. The result: every slide looks identical except for the photo. Symptom: user says "the layouts are all the same, just different palette". This can ALSO happen without explicit helper functions — if you write the SVG body inline but copy-paste the same `<text x=80 y=80>SG TODAY · NN</text>` / `<rect x=0 y=1420 …/>` blocks into every renderer, the result is the same. Fix: delete the shared nodes (the named helpers if any, OR the copy-pasted inline blocks) and let each combo's renderer write its own complete SVG from scratch (~80–140 LOC per combo). You only render the handful of distinct combos THIS run needs, not all 224 theoretical ones — the LOC budget is tractable.

**Repeating a P×S combo is allowed — and often correct.** This pre-flight enforces *no shared visual skeleton*, NOT *every slide must use a different P×S*. A carousel shipping 3 slides on the same P×S still reads as varied as long as each slide's editorial body slot (see Pre-flight #7) carries different cast strips / bullets / sub-line copy. The chassis can repeat; the cargo must not. Don't waste render budget force-diversifying P×S choices when the events naturally cluster into the same recommendation slot — repeat the combo and invest the budget in differentiating each slide's body content.

### 6. Event selection — persona fit and topic diversity

The selected event list is the spec for what the user will read. Bad selection cannot be fixed by good rendering. Audit BEFORE you spend a render budget on slides.

**6.1 Persona-fit (audience-level filter).** Each event must make sense for the platform's audience persona. For rednote (`audience: "cn"`):

- **Hard skip — never include** events that teach Mandarin / Chinese to non-native speakers. The rednote audience already speaks Mandarin natively; promoting "learn your mother tongue" is insulting. Title-token blacklist (case-insensitive on `title` and `description`): `learn mandarin`, `learn chinese`, `mandarin practice`, `mandarin class`, `chinese practice`, `华语练习`, `学中文`, `学华语`, `普通话练习`. **Inverse OK:** events teaching English / Japanese / Korean / Malay TO Mandarin speakers (`日本語 & English Practice`, `English conversation club`) are fine — the audience wants to learn those.
- **De-prioritise:** civic / community policing events (`Coffee with a Cop`), pure English networking mixers, local hawker discovery, local league sports (S-League).

For instagram (`audience: "general"`): de-prioritise pure CJK-only events, touristy MBS/Sentosa attractions for the local persona.

**Anti-pattern this rule prevents:** a slide reading `STAY SANE AND LEARN MANDARIN` (or any `华语练习 · Mandarin Practice` style event) shown to a native-Mandarin-speaking rednote audience. The persona blacklist should catch it before rendering.

**6.2 Topic-cluster cap (carousel-level diversity).** Across the 8 selected events:

- **No single topic cluster may appear in more than 2 slides.** Cluster by the event's **primary activity**, not by the campaign tag it carries. World Book Day (WBD2026) is a campaign, not a cluster — `导读《某本书》`, `Read Chinese`, `Little Bookworm Club`, `新书发布会`, `Book launch` are all the same cluster (*reading / books*) even though their titles differ.
- Concrete clusters to police: `reading / books / 导读 / 新书发布`, `language learning`, `temple / religious open-house`, `library storytime`, `craft / 手账`, `food market`, `tour / walk`, `concert / live music`.
- **How to audit.** After the event list is fixed (post `queryEvents()`, pre-render), label each event with one cluster and count. If any cluster has count ≥ 3, reject the list and re-pick — walk the ranked candidates and skip any whose cluster is already at 2.
- **Why this matters.** A carousel is a *guide*, not a campaign. 3+ reading events in a "weekend free" guide reads as "we couldn't find anything else." Visual variety from P×S diversity cannot rescue topical monotony.

**Anti-pattern this rule prevents:** a "weekend free" guide where half the slides are all `导读 …` / `新书发布会` / `小小书迷俱乐部` style reading events under one campaign tag. The cap of 2 forces the surplus out and different clusters in.

The selection audit lives in the render script: emit a comment block above the `events` array listing each event's cluster label so the audit pass can verify the cap in one read.

### 7. Editorial body slot — every slide carries event-specific copy beyond title + schedule

A slide that shows only hero photo + title + time + venue + `sgtoday.sg` looks visually finished but reads as a stub. The reader who pauses on a slide expects a *reason* — a hook, a detail, a "what makes this one worth saving." Lock that into the renderer as a third content block, not as an optional flourish.

**The slot has three legitimate forms** (pick one per slide; mixing is fine across the carousel):

- **Bullet list of 3-5 hooks.** `WHY THIS? / 推荐看点 / WHAT TO BRING / TRAIL FACTS / WHAT YOU GET / WHY GO`. Each bullet ≤ 28 chars Latin, ≤ 14 chars CJK. Write them from the event description, not generic. `Water bottle · Walking shoes · Insect repellent · Hat & sunscreen` (Nature Walk) vs `Bring nothing` (generic) — only the first survives.
- **Cast / line-up / programme strip.** Concerts → up to 8 small portraits or 5-7 name pills. Workshops → trainer name + credential line. Exhibitions → 2-3 work titles.
- **Pull-quote / curator's note / one-line tip.** 1-3 italic lines, ≤ 120 chars total. `"One hour. One trail. One green pause."` works because it sets a mood the bullet list can't.

**How to audit.** Open each rendered JPG and answer: *if I delete the title, the schedule, the hero photo, and the `sgtoday.sg` line, is there anything left that's specific to this event?* If the answer is no, the slide has no editorial body slot — fail this pre-flight. Re-render with one of the three forms above filled in from the event's `description` / `category` / venue / source.

**Where the slot's content comes from.** The `SelectedEvent` has `description` (the original scraped body), `category`, `venue`, `price`, `is_free`. The render script extracts 3-5 specific facts from `description` (truncate sentences to fit) or composes them from category + venue. If `description` is short / generic (one-liner from the source), upgrade with category-appropriate defaults: workshops → `WHAT YOU'LL DO` list of 3 verbs; nature → `WHAT TO BRING`; concerts → `LINE-UP` from the title's parenthetical. **Do not** invent specifics that aren't in the source.

**The poster image is NOT a source. Reading a fact off the artwork counts as inventing it.** The event's scraped fields — `description`, `category`, `venue`, `price`, `is_free`, `time`, `title` — are the only source. A time, a support act, a host's name, a cast list, an employer or a job title that is legible on the key art but appears in **no** field must not be printed in the chrome. Where a needed field is empty or self-contradictory, the answer is a "see the official page" line (`详情见官网` / `See Official Page`) — never a guess, and never a value lifted from the image.

Two things make this rule easy to break:
- **The claim looks verified because you can see it.** A name, job title or showtime legible on the key art reads as confirmed. Check it against the fields; an event with an empty `venue` and `description` can support none of it.
- **It survives a restructure.** Unsourced copy passes one audit and only surfaces when a later pass rewrites the layout around it. Re-check traceability **after** any restructure, not just at first write, and check `caption.md` and `post.json` too — the same string is usually in all three.

Do not resolve a gap by looking the fact up on the web either. The event record is the boundary.

**Anti-pattern this rule prevents:** every slide is hero photo + title + 3-column `WHEN/WHERE/COST` strip + `→ sgtoday.sg` and stops there, leaving 400-500px of empty whitespace. Without the editorial body slot the carousel reads as a *placeholder*; with a `WHAT YOU'LL DO` / `WHAT TO BRING` / `TRAIL FACTS` / `WHY THIS?` block plus a one-line italic pull-quote it reads as a *guide*.

**Repeated P×S combos are allowed.** See Pre-flight #5 — chassis can repeat as long as the editorial body slot differs.

---

## The six-axis audit (apply to every rendered JPG)

Render → read the JPG back → score each axis (A–F) → fix → re-render. Loop until every axis is ✅. The Pre-flight section above enumerates the blocking failure modes — palette, `contain` photo, source identity, lead-time, per-combo independent SVG, persona/cluster, editorial body slot. Any of those is BLOCKING and must be fixed before the axis pass even starts.

**Four of these axes arrive already measured, and you should not re-derive them.** The renderer writes every slide through `writeSlide` (`src/social/render-harness.ts`), which runs `lintSlide` and only then rasterises — throwing and writing nothing on failure, so a slide that reaches you has passed (contract in `./single-image-templates.md` § "Write every slide through the harness"), which computes A, B, F and part of C from the actual element placement rather than from a picture of it. Where it returns a verdict, that verdict is arithmetic and is not a matter of opinion:

| axis | already decided | still yours |
|---|---|---|
| **A** font size | under 20px; largest row under the hero floor | whether the *role* floors are met (hero 72 / schedule 40) — the SVG carries no roles, so this needs your eye |
| **B** collisions | text-over-text overlap | whether text over a photo lands on a busy region |
| **C** empty space | full-width band over `H/6` | whether a large **advisory** area is a defect or intended negative space |
| **F** line-height | body type under 1.4x | display leading, which tightens by design |
| **D** rhythm | — | all of it |
| **E** salience | — | all of it |

So spend the pass on D, E, traceability, persona and tag rules, and on the judgement calls in the right-hand column — not on re-measuring what the placement already answered. Two things this changed in practice: a sub-pixel leading violation (three slides at 1.37–1.38x) is invisible to any eye and was passing silently, and a dead half-column was invisible to `image-lint` and survived three fix rounds.

**Use the axis-C advisory as a reading order.** It reports the largest area with nothing placed in it. Across 23 shipped slides the two that three fix rounds could not close ranked #1 and #3 by that number, and #2 was a real defect this audit had missed — so open the biggest ones first instead of treating seventeen slides as equally suspect.

### Axis A — Font size & legibility

| Element | Min size @ 1200×1500 canvas | Notes |
|---|---|---|
| Hero title (CJK)          | 80px+ weight ≥ 800            | If it falls below this you've sacrificed the title for chrome — drop chrome, not type. |
| Hero title (Latin caps)   | 36px+ weight ≥ 700            | Italic + thin strokes need +6px. |
| Sub-slogan                | 26–34px                        | Distinct from hero (≥30px gap) so the hierarchy reads at thumbnail size. |
| **Schedule + venue line** | **40px+ weight ≥ 600**          | **The single most actionable metadata on the slide. ≥ 60% of the title's visual weight (font-size × stroke). 36px is the absolute floor only when the line wraps to ≥2 lines for a long venue; below that, re-design.** |
| **Schedule label kicker** (`WHEN` / `WHERE` / `COST`) | **22px+ with letter-spacing 2–4** | If you use small all-caps labels above a value, the *value* still has to clear the 40px schedule floor above. Do not size both label and value small (e.g. 16px label + 22px value) — pick one, raise the other. |
| Body / tags / meta cards  | 20–26px                        | Pills with 20px text need ≥44px height. |
| Caption (English under CJK) | 16–22px                      | Use the muted palette color, not full ink. |
| Micro-labels (UPPERCASE)  | 12–16px + letter-spacing 2–4   | Allowed only for kickers / date stamps / rednote-id; never for primary info. Schedule does NOT count as a micro-label even if styled with caps. |

**⚠ Scale the table to the canvas you are actually rendering — then score it.** The figures above are specified at a **1200×1500** canvas. Production renders at **1080 wide** (rednote 1080×1440, instagram 1080×1920), so the equivalents are:

| Element | Spec @1200 | **Floor @1080 (use this)** |
|---|---|---|
| Hero title (CJK) | 80px / w≥800 | **72px / w≥800** |
| Hero title (Latin caps) | 36px / w≥700 | **~33px / w≥700** — in practice just use 36px, it is never the binding constraint |
| Schedule + venue line | 40px / w≥600 | **40px absolute AND ≥60% of the title's font-size** (do not scale this one down; it is the most actionable metadata on the slide) |

**Score every row of this table, on every slide, including the cover.** Checking only "schedule ≥40px, no clipping" leaves the title floor and the 60% ratio unscored, which is how a hardcoded 40–52px schedule passes under a 52–130px title.

The durable fix is structural, not per-slide tuning: call `schedulePxFor(titlePx)` from `src/social/render-kit.ts` so the ratio cannot drift. And **verify the returned value actually reaches a `<text font-size>`** — a derivation computed into a variable that nothing reads leaves a hardcoded size on the slide while the code reads as compliant.

Open the rendered JPG. If a single piece of primary info isn't readable when the image is scaled to a 200px-wide thumbnail (the size it appears in the Xiaohongshu / Instagram feed grid), the type is too small or too light. Fix.

**Schedule visual-weight check.** Eyeball the rendered JPG: schedule + venue + price should occupy meaningful screen real estate, not look like a footnote. If the title is 96px and the schedule is 28px, the schedule is ~29% of the title's weight — fails the 60% floor. Either raise the schedule or shrink the title. The reader who can't read time/venue at thumbnail size cannot act on the slide.

**Anti-pattern this rule prevents:** a `WHEN / WHERE / COST` 3-column metadata strip at the bottom with `16px` all-caps labels and `22px` values, paired with a `96px` title. The schedule ends up at <25% of the title's visual weight — readable only on the rendered JPG, illegible at IG feed thumbnail size. Fix: drop the labels OR raise the value text to 40-48px with the label demoted to a 14px kicker — never keep both small.

Also check: emoji (`🕐 📍 💰 🗓`) render as **tofu squares** under rsvg-convert and most server renderers. Replace with SVG `<symbol>` icons, or remove the emoji entirely and rely on a small UPPERCASE label ("DATE", "VENUE", "TICKET"). Same for the keycap digits 1️⃣–9️⃣ if they get used in a layout.

**Text overflow / clipping** — applies to EVERY text row (title, sub-line, schedule, venue, bullets, CTA), not just the title (BLOCKING):

Open the rendered JPG and check EVERY text row's bounding box against the canvas. Each row MUST be fully visible — no character clipped at the left or right edge, no descender or accent cut off at the bottom. SVG `<text>` does not clip to viewBox by default; long single-line text silently extends past the canvas and the rasteriser cuts it off. **Test: read each row aloud from the rendered JPG. If a word is half-visible or missing letters on EITHER edge, the slide fails this axis.**

**Sub-lines are the most common failure** — the title gets sized and the sub-line inherits a different, often smaller-but-still-too-big font that nobody measured. A 31-char Latin sub-line at 76px runs ≈1170px wide and loses a character off each edge of a 1080 canvas while the title above it fits. **Measure sub-lines explicitly.**

- **Size Latin by measured width, not by the CJK maximum.** The *same* font-size that comfortably fits 4 CJK characters clips a 5-letter Latin word. **Do not hand-roll the arithmetic and do not use an em ratio** — call `fitFontSizeExact(text, maxWidthPx, startPx, minPx, {family, weight, letterSpacing})` from `src/social/text-metrics.ts`, which measures Latin through canvas, prices CJK at 1.0 em, applies the per-stack Latin correction, and shrinks to fit rather than truncating — measured **+0.0% to +2.7% against the shipped raster, never short**. Call `await calibrateFamily(family, {weight})` once per stack at the top of the renderer; measuring Latin without it throws rather than returning a plausible wrong number, and `family` is required because the `.mjs` renderers have no type checking (a missing one used to return a width 23% short, silently). The older `fitFontSize`/`visualLen` in `render-kit.ts` are estimators and run up to **30% short** on bold Latin caps (`BOYNEXTDOOR` @108 rasterises 932px, the estimate says 653px); that is the defect this axis kept catching. Full rationale + the per-stack table: `./single-image-templates.md` § "Measuring text". Leave an 80px margin on **both** sides. A self-audit that eyeballs the rendered JPG will pass a word sitting 5px from the edge, so the fit must be computed, not judged.
- **Common failure mode:** mixed-language titles with explanatory subtitles (`日语 & 英语 Language Exchange Meetup: 日本語 & English Practice!` or `Claude Code Workshop: From Installation to Building Apps with AI Level 01`) attempted as a single line at display sizes.
- **Fix recipes:** (a) drop font-size by 20-30% and re-render; (b) call `wrapCJK` / `wrapLatin` and stack 2-3 lines; (c) split at the colon / middle-dot — main title above (large), subtitle below (smaller); (d) Last resort: derive a shorter `titleEn` / `sublineEn` from the original (`Python beginners` instead of `Python · for absolute beginners`).
- **Common failure (CJK):** a single-line title at ~96px rendered with a 47-char mixed-CJK-Latin string (e.g. `日语 & 英语 Language Exchange Meetup: 日本語 & English Practice!`) has a bounding box wider than the 1080px viewBox; the rasteriser silently crops both edges.
- **Mandatory post-render verification:** after every `sharp().jpeg().toBuffer()`, read the JPG back via the `Read` tool and scan ALL rows (title, sub-line, schedule, venue, bullets, footer CTA) for edge-clipping. This is not optional, and exact measurement does **not** retire it — `measureTextExact` removes the arithmetic error, but it cannot see a glyph the font substituted, a `tspan` that inherited the wrong size, or text drawn outside the viewBox. (The "±10%" figure this line used to quote was itself wrong: the estimator it described runs up to 30% short on bold Latin caps.) Slides that ship with clipped text fail Axis A regardless of any other property.

### Axis B — Collisions & overlap

Walk through the SVG zone by zone and answer: **does any text node sit within 12px of another text node or sticker, or cross a frame border?**

Common collisions to actively look for:

- Decorative stickers (bean, star, ribbon) covering a face / subject in the source photo.
- Side-rail vertical CJK marks (e.g. "手帐计划") that hug the photo's right edge so closely that they merge visually with elements inside the photo.
- Top kicker text that overlaps the brand underline brush stroke.
- Footer CTA pill overlapping the bottom rednote-id micro-text.
- Outer chrome meta (date / venue / price) **echoing** meta that is already burned into the source poster image — visually it reads as collision because the eye sees the same number / word twice within 200px.

Resolution: if two elements collide, **move one**. Do not shrink one to fit beside the other — small type adjacent to large type reads as broken hierarchy, not as design.

#### B.1 — Text bounding-box MUST NOT intersect photo bounding-box (BLOCKING)

The schedule line, title, sub-slogan, editorial heading, bullets, pull-quote, and CTA URL — **none of these** may have their bounding box intersect the source photo's bounding box. This is a hard fail even if the text is "readable" on the rendered JPG, because (a) the photo carries its own burned-in type that will fight with the SVG type at any zoom level, and (b) the reader's eye can't tell whether a number like `11:30` belongs to the slide chrome or to the poster's program block.

**Concrete check procedure:**

1. For each `<image>` node in the SVG, compute its rendered rectangle `(x, y, x + w, y + h)`. This is the photo bbox.
2. For each `<text>` node carrying primary info (title / schedule / venue / price / heading / bullet / quote / CTA), compute its rendered bounding rect — use `x` (or `x - 0.5w` if `text-anchor="middle"`, `x - w` if `text-anchor="end"`) and `y - 0.85 * fontSize` as the top-left corner, height `fontSize * 1.2`, and **`w = measureTextExact(text, fontSize, {family, weight, letterSpacing})`**. A collision test built on an em ratio inherits that ratio's error: the estimate runs up to 30% short on bold Latin caps, so two boxes it reports as 90px apart can be touching. This is how a rail shipped reading `…HOPSSTAY SAFE ONLINE`.
3. **If any text bbox intersects any photo bbox, this is a BLOCKING fail.** Either (a) move the text to a non-overlapping zone, (b) shrink the photo so a clean text band opens up below/beside it, or (c) move the photo to one half of the canvas and reserve the other half for chrome.

**The "decorative reverse-text overlay" exception.** Some treatments deliberately reverse a single piece of chrome on top of the photo — e.g. `P02-edge-bleed × S14-dual-tone-stack`'s top photo half with a dark gradient and the title reversed at the bottom. That works **only** when:

- The reverse-text element is a **single layer** (not 4 separate rows of chrome).
- A darkening gradient is applied between the photo and the text so contrast ≥ 4.5:1.
- The photo's own type, if any, is positioned in the un-darkened upper half of the photo, so the reversed slide text doesn't overlap the photo's burned-in text.

A schedule row at `y=180` written **directly on top of** a photo at `y=170..310` with no gradient and no relocation is a hard fail — not the documented exception.

**Anti-pattern this rule prevents:** a renderer that clips a photo into a centred strip at `x=360..720, y=320..780` and then writes a 44px schedule line at `x=420, y=180` — the text's bounding box stretches to `x≈1000` and overlaps the strip horizontally, so the schedule lands on top of the poster's own burned-in headline. Fix: either (a) move the photo to one half of the canvas and reserve the other half for chrome, or (b) raise the schedule above the photo's top edge (`y` strictly less than the photo's top `y`).

**Photo-bbox check is mandatory.** Before rasterising, list every `<image>` and every `<text>` with its computed rect, and assert no intersection. This is a 30-line script (compute rects, run pairwise intersection, fail loudly). The Catalog `S09-collage-strips` style is NOT exempt — even if the catalog calls for "strip cuts," the strips must not have chrome text overlaid on them.

### Axis C — Empty space (positive **and** negative)

**Measure this axis, and measure the cover too.** The ceiling is a contiguous flat band of **1/6 of the canvas height** — 240px on rednote (1440), 320px on instagram (1920). `lintSlide` decides the full-width band case from placement and FAILS it outright, so what remains for you is the part geometry cannot settle.

Two instruments, and they answer different questions. **Placement** (`lintSlide`) answers "was anything placed here", which is the defect; it sees a dead half-column that a full-width row scan structurally cannot. **Pixels** answer "is this area flat", which is not the same thing — a 2D flat-region scan over 207 shipped slides flagged 63% of them at any threshold that caught the two known-bad ones, because large flat areas are what this design language is made of. Run the pixel-row scan for the band ceiling as before (per-row stddev across x, plus the row's mean so you can tell chrome-blank from a photo's own smooth region), and read the placement advisory for everything else. Never eyeball it, and never accept a renderer's reported figure.

Two habits produce almost every failure here:
- **Pinning a content cluster to a fixed offset from the canvas bottom** (`H-130`, `H-150`, …). Any event whose body copy runs short then tears open a 250–450px band. Float schedule / venue / price / CTA off a running `y` cursor instead; only a footer bar that is pure chrome may stay pinned.
- **Skipping the cover.** Scan `cover.jpg` / `reel/00-cover.jpg` with exactly the same rigour as an event slide. Recording "cover: clean" without measuring it is the standing failure of this axis, and faint decoration inside a band does not make the band content.

Beware the inverse too: a naive variance scan flags a photo's own smooth dark region as blank. Sample the pixels before calling a band — a smooth stage backdrop is content, and a fully-textured slide legitimately scans as zero flat rows. Conversely, closing a band by enlarging a photo can *introduce* one via letterboxing; re-measure after any such change.

Negative space is good; **empty quadrants are not.** For every quarter of the canvas (TL / TR / BL / BR) ask: "does this quadrant have at least one anchor element?" An anchor is anything ≥80px tall that the eye can land on (a title, a tag pill, a meta card, a sticker, a vertical CJK mark, a callout block).

A quadrant with no anchor = visual sag. Fix by:

- Moving a side-rail element into the empty quadrant.
- Splitting one big block into two so the second piece fills the gap.
- Adding a single sticker / decorative shape — but cap stickers at 2 per slide; more than that becomes Memphis chaos.

Symmetric rule: **two quadrants with the same anchor count and visual weight are visually balanced.** If left rail has 4 pills + 3-line caption + a callout, the right rail needs equivalent weight (e.g. 4-character vertical mark + caption + accent line). Otherwise the slide leans.

Reference inspection from solution-design analysis: every reference image has chrome in **all 4 corners** plus a strong center; none of them have a completely empty quadrant.

**Dead-zone rule — no single continuous empty band ≥ ⅙ of canvas height.** A canvas can pass the quadrant check (each quarter has *something* in it) and still have a giant unbroken dead zone in the middle — a 400+ px run of paper between schedule and footer is the classic offender. Quadrant-anchor is necessary but not sufficient. Add this stricter check:

1. After laying out every element, scan the canvas top-to-bottom for the **largest continuous vertical band** that contains zero text / photo / sticker / divider / decorative shape.
2. If that band exceeds **⅙ of canvas height** (≥ 250 px on a 1500 px canvas, ≥ 180 px on a 1080 px canvas), the slide has a dead zone. ❌
3. Same check horizontally for layouts with strong left/right asymmetry (side-rail compositions, P11 left-right, P02 edge-bleed).

The 250 px threshold matters because that is the size of the user's thumb at swipe distance — a band that big reads as "the post ended early, I can swipe on" and kills retention before the reader gets to the schedule or the CTA.

**Anti-pattern this rule prevents:** slides that pass the quadrant check (each quarter holds *one* element) but still carry a 440-480 px dead zone between the schedule/venue line and the footer CTA — e.g. schedule at `y≈910` on a 1500px canvas with the footer starting at `y≈1390`. The slide reads as "schedule, then nothing, then nothing, then sgtoday.sg." Quadrant check passed; this stricter band check catches it.

**Fix recipes for the schedule-to-footer dead zone:**

- **Move schedule down** so it sits directly above the footer divider (e.g. at y = H − 280 instead of y = 910).
- **Add a body-copy block** between schedule and footer — a 2-3 line "what to expect" paragraph, a list of 3 bullet highlights, a customer-quote pull-quote, or a "best paired with #N" cross-reference.
- **Extend the photo / brand block** downward so its bottom edge sits closer to the footer (smaller margin between photo and footer).
- **Add a meaningful decorative band** — a horizontal divider with a centred tag pill, a date-ribbon, or a "save this post" inline callout. Not just a sticker; the band must read as content.

Choose the fix that fits the combo's structure. Don't paper-over with random stickers — that turns Memphis chaos. The goal is *content* density, not decoration density.

**Root cause — the bottom-pinned block.** Nearly every dead-zone slide has the same bug: the schedule / venue / price / CTA cluster is drawn at a **fixed offset from the bottom of the canvas** (`H-130`, `H-150`, `H-210`, …) instead of below wherever the body copy actually ended. That is fine on the one slide the author eyeballed and tears open a 250–520px band on every slide whose copy runs shorter.

The fix is structural, not per-slide: **float the cluster off a running `y` cursor**, clamped so a long body cannot push it into the footer. Only true chrome (the footer CTA bar) may stay pinned to the bottom edge. If you are writing a renderer, do not hardcode bottom-anchored y-values for content blocks; if you are auditing one, grep it for `H-` constants on content and treat them as a defect waiting for the next short event.

**No discretion on a measured breach.** The ⅙ threshold is a thereshold, not a suggestion. A renderer that measures 330 px on a 1440 px canvas and reports it as "borderline", "acceptable", or "reads as intentional whitespace" has failed the audit twice — once on the slide and once on the report. If a band genuinely cannot be closed without inventing copy, report it as an **unresolved FAIL with the reason**; that is a legitimate outcome. Silently reclassifying it is not.

### Axis D — Spacing rhythm

Pick a base gutter (typically 60–80px on a 1200px canvas) and **commit to it**. Everything between top edge / between zones / between footer and bottom edge should be a multiple of the base.

Concrete rhythm check:

- **Page padding**: same left + right + top + bottom outer margin (80px is the SG Today default).
- **Zone separation**: top-band → hero-band → bottom-band each separated by an explicit divider line OR by ≥60px of vertical breathing room.
- **Within a zone**: items in a vertical stack share the same inter-item gap (e.g. 4 tag pills at 14px each → also use 14px between caption lines).
- **Around the photo frame**: outer chrome elements sit ≥40px away from the photo's actual edge (not the backplate's edge). Anything closer than 40px reads as "stuck to the photo."

Anti-pattern: bracket-slogan inside zone-3 sitting 110px from divider top but only 50px from photo bottom — uneven gap, slogan looks orphaned. Fix by equalising the upper / lower gap or by tying slogan visually to the photo (an arrow, a thin line, or just by shrinking the upper gap).

### Axis E — Salience of the three must-find elements

Every slide has three pieces of information a reader **must** locate in under two seconds of glance: **title**, **schedule (date / time)**, and **`sgtoday.sg`**. If any of them is hard to find, the slide has failed regardless of how good the other four axes look.

Concrete tests — apply each to the rendered JPG. Failing any one is ❌ for this axis.

1. **Title test.** The event title (CJK or English, whichever is the primary headline of the slide) must be the **single largest piece of type** on the canvas. No other text element — slogan, decorative quote, vertical mark, footer CTA — may exceed it in pixel height. The title also needs ≥4.5:1 contrast against whatever sits behind it (paper, photo, or color block).
   - If the source photo already burns the title in (e.g. a SISTIC/NLB poster), you may either (a) repeat it in larger external chrome, or (b) point a visible callout at it (arrow, ribbon, "↓ today's pick" label). Doing neither = ❌ — the title is "there" but reads like background pattern, not like a headline.
   - **Structural well-formedness** (each is a hard fail on its own):
     - **Single visual unit.** The title MUST sit in one contiguous block — not split across two distant zones, not interleaved with decoration that breaks the read-flow. A reader's eye should land on the entire title at once, not scan two corners.
     - **Line-break placement.** If the title wraps, breaks MUST fall at natural phrase boundaries: after a punctuation mark, before a `:` / `—` / `《》` / parenthesis group, or between coordinated noun phrases. Never mid-word, never inside a CJK noun-compound (e.g. don't break `亲子旅游手帐` after `亲子旅`), never splitting an English `Adj + Noun` pair (`Outdoor / Yoga` ❌, `Outdoor Yoga` ✅).
     - **Max 3 lines.** A 4-line title means either the type is too small (raise it and let it wrap less) or the title string is too long (shorten via the SKILL's `resolveTitleZh` / English-shortening rule — drop trailing date suffixes, organiser names, location annotations).
     - **No duplicate title on the photo.** If the source poster contains the same title text and your external chrome repeats it verbatim within 200px of the poster's burned-in title, the reader sees the same string twice. Either (a) move the external title to a far zone with clear visual hierarchy (e.g. footer card vs photo-top), or (b) replace the external title with a category label / kicker (`TONIGHT'S PICK` / `本周精选`) and let the burned-in title carry the headline.
     - **Bilingual pair stays adjacent.** When pairing CJK + EN annotation (per "Bilingual co-presence"), the EN annotation MUST sit within 40px of the CJK title and at ≤ ½ the CJK font-size. EN floating in a separate zone reads as a different element, not as an annotation.
2. **Schedule test.** Date + start time must appear as **one contiguous, single-color block** somewhere on the slide, with a font weight ≥ 700 and a minimum size of 28px at a 1200-wide canvas — **25px at the production 1080 width**. Axis A's 40px absolute floor still applies and is the binding one.
   - **Language: Chinese for rednote, English for instagram.** rednote schedule must read as `周X · 上午/下午 H:MM` (e.g. `周六 · 下午 2:00`, `周一 · 上午 11:30`). Never `SAT · 2:00 PM`, never `MON · 11:30 AM` on a rednote slide. Instagram is the inverse — English labels only. Mixed-language schedule (`周六 · 2:00 PM`) fails.
   - **Day-of-week MUST match the actual calendar date.** Compute `weekday(event_date)` and write the matching `周X`. Don't infer from `post.json.time` alone if it only carries `"Sat, 2:00 pm"` — cross-check against the source `event_date` or `source_url` detail page.
   - **Acceptable forms**: `周六 · 下午 2:00`, `周一 · 上午 11:30`, `5 月 16 日 周六 · 14:00`.
   - **Not acceptable**: date in zone 1 and time in zone 3, or date inside a callout and time burned into the photo only. Two separate fragments forces a hunt. Salience also requires contrast — schedule on a brand-color pill, an ink-on-paper card, or reversed white-on-ink. Never the same color as nearby body copy.
   - **Structural well-formedness** (each is a hard fail on its own):
     - **Single line preferred, 2 lines max.** `周六 · 下午 2:00` on one line is the canonical form. If forced to wrap, break ONLY at the `·` separator (date on line 1, time on line 2 — both same font / colour / weight). Never break in the middle of `下午` or before `2:00`.
     - **Separator consistency.** Use `·` (middle dot) for rednote between day and time. Instagram uses `·` or `,` consistently — pick one per platform and never mix on the same slide. No em-dashes `—`, no slashes `/`, no `at` / `@` connectors (`Sat at 2:00 pm` ❌).
     - **Multi-day events render as a range, not just a start.** Exhibition / running tour / festival = `周六–周日 · 全天` / `Sat — Sun · all day` / `5月16–24日 · 10:00–18:00`. Picking only the start moment is misleading when the event runs across many days.
     - **AM/PM marker MUST be present** for English schedule unless using 24-hour form. `Sat · 2:00 pm` ✅, `Sat · 2:00` ❌ (ambiguous). 24-hour form (`Sat · 14:00`) is acceptable but pick one convention per carousel.
     - **No emoji prefix substituting for the label.** A schedule prefixed with `🗓` or `🕐` typically renders as a tofu square under rsvg-convert AND consumes the size budget. Drop the emoji; rely on a small UPPERCASE `WHEN` kicker (12–14px letter-spaced) above the schedule block if you need a label.
     - **No duplicate schedule with the photo's burned-in date.** Same anti-pattern as the title: if the poster has the date burned in, don't repeat it verbatim 40px away. Either move the external schedule far enough that hierarchy reads clearly, or rewrite the external schedule to add a missing detail (e.g. day-of-week if poster only has the date; time if poster only has the day).
3. **`sgtoday.sg` test.** The URL must appear **exactly once** (don't dilute by repeating in 3 places) and must read as a **clickable affordance**, not as fine print.

   **The hard, measurable requirements** — these are what an audit scores:
   - minimum size 20px, weight ≥ 700, contrast ≥ 7:1 against whatever sits behind it;
   - the literal string `sgtoday.sg` — not "sg today", not "SGToday.sg", not just a logo;
   - a mandatory verb-phrase around it, and the URL token itself carrying all three of the `<tspan>` treatments described below (+4–6px, weight 900, accent fill).

   **Proven container forms** that reliably deliver the above:
   - a filled pill / button using `ink` or `accent` background with `brand`/`paper` text, OR
   - reversed type ≥ 22px sitting on its own divider strip, OR
   - a corner badge with a contrasting fill.

   **These forms are the reliable route, not an exhaustive whitelist.** A plain text line is acceptable *provided* the accent-coloured URL token genuinely clears the ≥7:1 contrast and reads as separate from the verb-phrase — which is exactly what the worked example further down this section shows. What is NOT acceptable is a footer sharing the same ground colour as surrounding body copy with no accent lift, because then nothing makes the URL pop (see the anti-pattern list).
   > Score the measurable properties; treat the container as one way to hit them. A container-less `<text>` + `<tspan>` CTA line is legitimate — do not fail a slide for lacking one of the three container forms if the measurable properties are met.

   **CTA copy is mandatory — not just the URL.** Every post's goal is to drive traffic to the website, so the URL must sit inside an explicit verb-phrase that tells the reader to visit. Two canonical forms:

   - **rednote (CN):** `详情请访问 sgtoday.sg` (default), or variants — `更多活动详情 → sgtoday.sg`, `点击 sgtoday.sg 查看完整列表`. The verb `访问` / `查看` / `点击` is required.
   - **instagram / fb / threads (EN):** `Visit sgtoday.sg for more info` (default), or variants — `See more on sgtoday.sg`, `Full guide at sgtoday.sg`, `Find all events on sgtoday.sg`. The verb `Visit` / `See` / `Find` is required.

   Bare `sgtoday.sg ↗` with no verb fails this test — the reader sees a URL but no reason to click. The arrow icon is decoration, not instruction.

   **URL must be visually highlighted within the phrase.** The verb-phrase provides context, but the URL token `sgtoday.sg` is the actionable element. Use SVG `<tspan>` with **three** treatments applied to the URL token:

   1. **Font-size +4–6px** vs the surrounding verb-phrase.
   2. **Weight 900** (vs 700 for verb-phrase).
   3. **Accent fill colour** — the URL must use a different colour from the surrounding verb-phrase, drawn from the slide's accent palette. Pick a colour that contrasts ≥ 4.5:1 against the footer background AND is visibly distinct from the verb-phrase's fill colour.

   **Do NOT add `text-decoration="underline"`.** Underline reads as dated/heavy alongside the colour + size + weight shift. Colour is the strongest "this is a link" signal; an underline is redundant.

   Example:

   ```svg
   <text x="..." y="..." font-size="22" font-weight="700" fill="#3a2f12">
     Visit <tspan font-size="28" font-weight="900" fill="#b94539">sgtoday.sg</tspan> for more info
   </text>
   ```

   The same rule applies to the rednote variant — `详情请访问 sgtoday.sg` becomes `详情请访问 <tspan fill="#b94539" ...>sgtoday.sg</tspan>` with the URL token enlarged, bolded, and **accent-coloured**.

   **Picking the accent colour per slide.** Most slides already define an accent in their palette (terracotta `#b94539`, gold `#f5c130`, magenta `#c44560`, etc). Use that. If the footer sits on a dark `ink` background, use the brand's gold/cream so the URL pops bright. If footer sits on a light paper background, use the warm accent (red/terracotta) so it pops dark-on-light. Never use the same colour as the rest of the line — that defeats the purpose.

   Why: if both halves of the CTA share the same font weight AND the same colour, the reader's eye doesn't land on the URL — it reads the verb-phrase as a sentence and skips the affordance. Accent colour is the single most reliable way to make the URL "stand proud" of the surrounding verb-phrase so it reads as a tappable link.

**Hierarchy rule.** Salience is ordered: title > schedule > sgtoday.sg. The title must outweigh the schedule visually, and the schedule must outweigh the URL. If a footer CTA grows so large it competes with the title (e.g. 80px wide-tracked sgtoday.sg banner across the bottom), shrink it.

**Photo-conflict rule.** If the source photo's busiest region (where face, copy, or focal pattern lives) overlaps with where a must-find element would normally sit, move the element — don't shrink it. The three must-find elements never get demoted to fit around photo content; the layout flexes around them.

**Anti-patterns to watch for:**

- Title 100px but a **slogan** beneath it at 38px and a **vertical mark** alongside at 78px — the eye lands on the vertical mark first because of placement; the title feels secondary. Fix: drop the vertical mark to ≤ 60px or remove it.
- Schedule rendered as `🗓 Sat · 2:00 pm` but `🗓` renders as a tofu square under rsvg-convert, leaving a gap before "Sat" — schedule fragments visually. Fix: SVG icon or plain `DATE` label, never emoji.
- `sgtoday.sg · 查看更多活动 →` in a footer pill but sharing the same warm-paper background as the rest of the chrome — the pill blends in. Fix: dark `ink` fill so the pill stands proud of the page.
- Footer with only `sgtoday.sg ↗` and no verb — readers see a URL but have no reason to click. Fix: always include a verb-phrase (`Visit sgtoday.sg for more info` / `详情请访问 sgtoday.sg`).
- CTA `Visit sgtoday.sg for more info` rendered all at 22px / weight 700 — readable but the URL token doesn't pop. Eye reads the sentence and skips the link. Fix: wrap `sgtoday.sg` in `<tspan>` at ≥ +4px font-size, weight 900, accent-coloured, so the URL stands proud of the surrounding verb-phrase.
- CTA URL bolded + larger but keeping the same ink colour as the verb-phrase. The URL still reads as part of the sentence rather than as a link. Fix: give the URL tspan an accent `fill` (terracotta / gold / brand-coloured) so it visually separates — colour is the strongest "this is the link" signal.
- Schedule on a rednote slide reading `MON · 13 MAY` — English, and the day-of-week computed wrong. Fix: rednote schedule MUST be Chinese (`周一 · 5月13日`), and the weekday MUST be computed from the real ISO event date — never hand-typed, never inferred from a free-form string.
- Mirrored photo treatment (`P09-mirror-symmetry`) applied to a source poster containing a large English headline → the mirrored half renders the headline backwards (`POC A HTIW EEFFOC`). Fix: never apply mirror to text-heavy posters; restrict `P09` to photographic subjects (porcelain, calligraphy objects, landscapes) where mirroring doesn't reveal reversed text.

### Axis F — Line-height & vertical rhythm

**Every adjacent pair of text rows MUST have ≥ 1.4 × max(fontSize) vertical gap between baselines.** Anything tighter and the reader sees a wall of mashed type, not a list. This is the rule that makes a slide read as "scannable carousel content" vs "compressed footnote."

Concrete enforcement — pick a base `LH` (line-height) multiplier and apply it everywhere:

```js
const LH = 1.4;                       // line-height multiplier
const gap = (fs) => Math.round(fs * LH);
// schedule line at 44px → next line at y + gap(44) = y + 62
// bullet item at 26px → next bullet at y + gap(26) = y + 37
```

**Minimum baseline gaps (1.4× rule applied):**

| Element | Font-size | Min baseline gap to next row |
|---|---|---|
| Hero title (CJK 80px) → sub-slogan | 80px | ≥ 112px |
| Sub-slogan (28px) → divider / next zone | 28px | ≥ 40px |
| Schedule line (44px) → venue line | 44px | ≥ 62px |
| Venue line (30px) → price line | 30px | ≥ 42px |
| Editorial heading (24px letter-spaced) → first bullet | 24px | ≥ 40px (a heading needs extra 1.6× breathing) |
| Bullet (26px) → next bullet | 26px | ≥ 37px |
| Pull-quote (30px italic) → URL line | 30px | ≥ 50px |

**The "danger zone" between schedule cluster and editorial body slot.** This is the single most common location for the line-height failure: schedule (44px) → venue (30px) → price (30px) → editorial heading (24px) → first bullet (26px). Five rows of different sizes packed within 150px = wall of text. Each row needs its own `gap(prevFs)` advance — don't fudge by 4-8px to squeeze a bullet in. If you don't have vertical budget for 1.4× line-heights everywhere, **drop a bullet** or **move the editorial slot to a different zone**.

**Anti-pattern this rule prevents:** schedule (46px) → venue (28px) → editorial heading (22px) → first bullet (26px) packed into a 200px vertical band with 30-50px gaps. Each row's gap is under 1.4× the larger adjacent size; schedule, venue, heading, and the first bullet visually merge into one block and the reader can't separate "when" from "what's planned".

**Fix recipe:** rewrite the renderer to use `let y = startY; emit(text, y); y += gap(fontSize);` for every row instead of hard-coded `y` values. If the total vertical budget overflows the canvas, **delete content** (drop a bullet, drop the price line if redundant with the heading, shorten the venue) — never compress line-height. Re-render and re-verify on the rasterised JPG that no two rows touch.

**Photo-edge breathing.** A text row sitting ≤ 20px from a photo's bottom edge collides visually with the photo even if there's no pixel overlap. Schedule / heading / bullet rows must sit ≥ 40px below the photo's actual bottom edge (not the backplate's edge). Same on top — if a heading sits 12px above the photo, the photo eats into the heading's visual zone.

---

## After the audit — what to write to the user

Always respond with the six axes called out explicitly, e.g.:

```
**Axis A — Font size**: ✅ title 100px, tags 22px, footer 22px, all readable at 200px thumbnail.
**Axis B — Collisions**: ✅ no element within 12px of another. Date callout moved off photo edge.
**Axis C — Empty space**: ✅ all 4 quadrants anchored. Left = tag-rail + callout, right = vertical mark + caption.
**Axis D — Spacing rhythm**: ✅ 80px outer margin, 60px between zones, 14px between tag pills.
**Axis E — Salience**: ✅ title 104px is largest type; schedule rendered as one 32px ink-on-gold pill `Sat · 2:00 pm`; sgtoday.sg in 22px gold-on-ink CTA pill, single occurrence.
**Axis F — Line-height**: ✅ all adjacent text rows ≥ 1.4× max-fontSize gap. Schedule cluster (44 → 62 → 88 baselines) breathes; editorial bullets at 37px advance.
```

If any axis is ❌, state what you're changing and re-render. Don't ship a slide that has any ❌ in the user-facing audit summary.

---

## When to expand this checklist

Add a new bullet under the relevant axis when:

- A new layout key is shipped in `apps/scraper/src/social/layouts/` that introduces a new failure mode (e.g. a layout that puts vertical text inside the photo frame — needs a new collision rule).
- The user calls out a problem you didn't catch on first render. Document the heuristic that **would** have caught it.
- A reference image arrives in `docs/social-design-references/` that demonstrates a structural rule we should be enforcing (e.g. "every reference uses 3 colors max" → encode it).

ADD-only by default. Don't remove an existing rule unless you can name the specific render it was guarding against and confirm that render no longer breaks without it.
