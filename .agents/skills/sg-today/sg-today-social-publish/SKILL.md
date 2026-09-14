---
name: sg-today-social-publish
description: Publish pre-generated SG Today social posts to Xiaohongshu (RedNote) by walking the rendered carousel images + caption through the platform's web composer using CDP browser automation, setting the location to 新加坡 and arming XHS's own 定时发布 timer at the theme's slot. The post is SCHEDULED, not saved as a draft — it goes public unattended, so the human review happens BEFORE the run. Reads from `apps/scraper/output/social/{date}/rednote/{theme}/`. Use whenever the user wants to "publish today's social post", "push to RedNote", "schedule the 小红书 post", "upload the weekend-guide post to 小红书", or any phrasing that means "take the rendered post.json + images + caption.md and queue them on the platform". **Instagram is NOT handled here** — IG reels publish automatically through `/sg-today-ig-schedule` and the Cloudflare worker; route any IG request there. **Facebook and Threads are NOT handled here either** — their captions are still generated upstream but are posted by hand. Depends on the `web-access` skill for CDP control and assumes the RedNote account is already logged into the user's daily Chrome.
---

# SG Today — Social Publish (Scheduled)

Automates the "last mile" of social posting: takes the already-generated carousel images and caption for one date + theme, walks them into Xiaohongshu's composer, sets the location to 新加坡, and arms XHS's own **定时发布** timer at the theme's cadence slot.

> **Walked live twice on 2026-09-14**, neither run committing anything.
>
> **Run A** — `2026-09-15 rednote/tech` (7 images, 10 tags): form filled
> completely, timer armed at `2026-09-15 08:00`, publish bar not clicked. It
> overturned the 话题-chip recipe, the location-search diagnosis, the
> datetime-panel choreography and most of the "you have to screenshot this"
> advice.
>
> **Run B** — `2026-09-16 rednote/family` (**18 images**, 10 tags), a
> verification pass that followed this file as written. Everything through the
> chips passed first try; the tail found the real mechanism behind the
> "non-deterministic clicks" folklore (**rAF is frozen in a background tab** —
> see the next section), the leftover 原创声明 modal swallowing real mouse
> events, and two ambiguous selectors in the location step.
>
> Still carried over from Run A only, **not re-verified in Run B** (Run B never
> got the timer armed): the datetime-panel choreography, the 14-day window, the
> `submit-text` flip and the publish-bar coordinates.
>
> Everything below carries the measurement it came from; where an older
> instruction was actively harmful it is named so nobody reintroduces it.

## ⚠️ This publishes without a human present

Changed 2026-08-29 by the owner's decision. The earlier version stopped at a
草稿箱 draft; it now schedules, matching what `/sg-today-ig-schedule` does for
Instagram. **The human gate moves earlier rather than disappearing** — once the
timer is armed the post goes public on its own.

So the confirmation step is the review, not paperwork:

- **Never schedule a carousel you have not looked at.** Reading the caption is
  not looking at the slides. Open the JPGs.
- **Verify the armed state afterwards.** A post that silently stayed a draft
  never ships; one that silently scheduled for the wrong day ships wrong. Check
  笔记管理 for `note-card__schedule` and the expected timestamp before reporting
  success.

## Why this skill exists

We already produce images + captions deterministically (`/sg-today-instagram`, `/sg-today-rednote`, etc.). The remaining manual work — open the browser, upload up to eighteen images, paste the right caption section, attach the 话题 chips, set the location, arm the timer — is repetitive, error-prone (wrong theme, wrong date, hashtags dropped as gray plain text, timer left off), and burns human attention on every post day. This skill collapses that into one command.

Two platforms left this flow:

- **Instagram** (2026-08-26) — its reels now publish unattended via `/sg-today-ig-schedule`, because the web composer cannot upload a Reel at all.
- **Facebook + Threads** (2026-08-28) — removed from the automation. Their `caption.md` files are still generated upstream by `/sg-today-weekly-batch` Phase C, but posting them is a manual copy-paste. FB's modern Page composer has no inline draft, and Threads' Lexical editor needed the fragile multi-editor "Add to thread" chain — neither was worth the automation surface.

Instagram and RedNote now behave the same way: generate → review → schedule → it ships itself.

## When to invoke

Trigger on phrases like:

- "Publish today's post to RedNote / 小红书"
- "Schedule the 09-01 tech post on RedNote"
- "Push the weekend-guide post to 小红书"
- "Queue the weekend-essentials carousel for its Friday slot"

Do NOT trigger on phrases like "generate the social images" / "write the rednote caption" — those go to `/sg-today-rednote`, which is this skill's *upstream*. Requests aimed at Instagram go to `/sg-today-ig-schedule`. Requests aimed at Facebook or Threads have no automation — say so and point the user at the generated `caption.md` to copy by hand.

## Invocation

```
/sg-today-social-publish [DATE] [THEME]
```

- `DATE` — `YYYY-MM-DD`. Defaults to today's date in SGT.
- `THEME` — one of `week-preview` | `family` | `weekend-essentials` | `next-week` (weekly cadence) or `weekend-guide` (ad-hoc only since the 2026-07-25 trim). Default: `weekend-essentials`.

Example: `/sg-today-social-publish 2026-05-13 family` (the canonical sample directory).

If invoked without args: list available `{date}/rednote/{theme}/` folders under `apps/scraper/output/social/` (most-recent date first) and ask the user which to publish. Never proceed without explicit date + theme — picking the wrong one would arm a timer on last week's events and it would ship unattended.

## Inputs

Read from `apps/scraper/output/social/{DATE}/`:

| Platform | Folder | Files used |
|---|---|---|
| RedNote | `rednote/{theme}/` | `caption.md`, `cover.jpg`, `event-1.jpg` … `event-N.jpg` — carousel. **N is up to 17** (`eventTarget` in `src/social/types.ts`, raised from 12 on 2026-09-05), so a full post uploads **18 images**. |

> **Instagram is not published here.** IG reels go out automatically via
> `/sg-today-ig-schedule` → the `sgtoday-ig-publisher` Cloudflare worker → the
> Instagram Graph API. The CDP web composer *cannot upload a Reel at all*
> (documented in `docs/marketing/playbooks/social-channel-diagnosis-2026-07.md`),
> so the old flow could only post the `reel/*.jpg` stills as an image carousel —
> the wrong format for a reel-first account. First live auto-publish: 2026-08-26.
>
> **Facebook and Threads are not published here either.** Their `caption.md`
> files still exist under `facebook/{theme}/` and `threads/{theme}/`, and the
> media they reuse still lives in `instagram/{theme}/` (`reel/00-cover.jpg` …
> `reel/NN.jpg`, plus `reel-{date}.mp4` for FB) — but this skill no longer
> touches either. Post them by hand from those files.

**Refuse to run** if `rednote/{theme}/caption.md` is missing — print the path and exit.

**18 images is Xiaohongshu's hard cap for a 图文 note**, and a full post now sits
exactly on it (`cover.jpg` + `event-1..17.jpg`). Two consequences:

- **Count the files before uploading.** More than 18 means the extras are
  silently dropped or the upload errors — either way the post ships wrong.
  `eventTarget` is 17 precisely so cover + events lands on 18, and
  `types.test.ts` pins that arithmetic; if you find 18 event files, something
  upstream is wrong, so stop rather than trimming one at random.
- **Verify the accepted count after the upload step**, not just that the upload
  returned. XHS keeps its own counter in the DOM and it names the cap:
  `document.querySelector('.status').innerText` → `"7/18"` on a 7-image post,
  `"18/18"` on a full one (both measured 2026-09-14; the full-cap upload of
  cover + `event-1..17` was accepted whole). Cross-check with
  `document.querySelectorAll('.img-list .img-container').length` (18) and
  `.img-idx` (badges `1`…`18`). Do **not** count raw `<img>` nodes — the page
  carries a phone preview, a thumbnail strip and sidebar icons, so a 7-image
  post reads 35 `<img>` and an 18-image post reads 57 (13-image posts read
  35→47 on 2026-09-05).

**Warn-and-continue** if a cover or event image is missing. The upload uses whatever images do exist.

## Caption parsing

Use `scripts/parse_caption.py`:

```bash
python3 .claude/skills/sg-today-social-publish/scripts/parse_caption.py \
    --platform xiaohongshu \
    --file apps/scraper/output/social/2026-05-13/rednote/family/caption.md
```

| Platform | What the parser returns |
|---|---|
| xiaohongshu | JSON `{"title": "…", "body": "…"}`. **Body must be ≤ 900 chars** (XHS hard limit is 1000, but we cap at 900 to leave headroom for paragraph breaks + 话题 chips that get appended after paste. Field-tested: at ~950+ chars XHS's editor starts dropping `\n` line breaks during paste, producing a wall of text). |

**Read the ceiling off XHS's own counter, and use the right selector.** The
counter lives in `.editor-length-wrapper` and the number is separated from
`/1000` by whitespace, because they sit in different elements — `"771 \n/1000"`
on one run, `"569\n/1000"` on another. So the long-standing probe
`document.body.innerText.match(/(\d+)\/1000/)` matches **nothing** and reads as
"there is no counter on this page". Use
`document.querySelector('.editor-length-wrapper').innerText` with a tolerant
`/(\d+)\s*\/\s*1000/`.

XHS's number is the one that matters and it is neither `innerText.length` nor
`textContent.length`. Measured 2026-09-14: a 702-char body plus 10 chips read
**771** to XHS, 830 by `textContent`, 894 by `innerText` — each chip carries a
hidden `<span class="content-hide">[话题]#</span>` that inflates both. Budget
**~7 chars per chip** on top of the body when checking headroom.

⚠️ **The parser does NOT strip hashtags and does NOT return a `tags` array** —
verified 2026-09-05, it returns exactly `{title, body}` with the trailing
`#tag #tag …` line still in `body`. Earlier wording here claimed otherwise. Do
the split yourself before opening the browser: pull the final hashtag line out of
`body` into a `tags: [...]` list (names without `#`), because pasted `#tag` text
is inert — only the 话题 picker creates real chips, and a body that still ends in
plain hashtags ships them as gray dead text next to the real ones.

`caption.md`'s `## 正文` section often ends with `#tag #tag …`. Strip that final line from the body before pasting; instead pass the tag names as a separate `tags: ["tag1", "tag2"]` array, and use the 话题 button to attach them as real topic chips (see `references/xiaohongshu.md`). Pasted `#tag` text is NOT auto-linked by Xiaohongshu — it stays as gray plain text.

The parser still exposes `facebook`, `threads`, `instagram`, and `instagram-hashtags` platforms so the user (or a future skill) can extract those captions for manual posting. This skill only calls `xiaohongshu`.

## Known-good break method (verified 2026-05-13 — USE THIS, skip the fallback chain)

We know which break method Xiaohongshu's editor accepts. **Always pass the single primary method via `smart_paste.py --methods insertParagraph`** rather than running the default 5-method fallback chain — the chain has a fatal interaction with these editors: if `selectAll+delete` between methods silently fails, each subsequent method's `insertText` accumulates content, producing 2× / 3× / 4× duplicated captions.

| Platform | Editor | Primary method | Renders as | Fallback chain (if primary fails) |
|---|---|---|---|---|
| Xiaohongshu | Vue contenteditable | `insertParagraph` | real `<p>` block breaks | `insertParagraph,beforeinputParagraph,innerHTML` |

When a platform's editor / framework version is unknown (e.g. a new platform added later), pass the fallback chain so smart_paste tries the methods in priority order. When known: pass primary only — it's faster and avoids accumulation if something glitches.

## Pasting captions — newlines matter (use the smart_paste gate)

These composers use contenteditable editors that respond inconsistently to break commands:
- Sometimes `insertLineBreak` creates `<br>` and `innerText` shows `\n`. Sometimes it silently no-ops.
- Sometimes `insertParagraph` creates a new `<p>` block. Sometimes it silently no-ops.
- A single `execCommand('insertText', false, multilineText)` **always strips `\n`** — never pass a multi-line string in one call.

The bundled `scripts/smart_paste.py` emits a self-checking JS expression that tries 5 break methods in order, stops at the first one that produces ≥ 80% of the expected newline count, and returns a JSON object `{method, len, nl, expected, sample}` so the orchestrator can verify before continuing.

Use it like this for every caption-paste:

```bash
python3 .claude/skills/sg-today-social-publish/scripts/smart_paste.py \
    --selector '[contenteditable=true]' \
    --methods insertParagraph \
    --text-file /tmp/sgp-{date}/xhs-body.txt \
    > /tmp/sgp-{date}/xhs-paste.js

curl -s -X POST "http://localhost:3456/eval?target=$T" \
    --data-binary @/tmp/sgp-{date}/xhs-paste.js
```

The five methods, in default order (`--methods` overrides which ones run and in what order):
1. `insertLineBreak` — `execCommand('insertLineBreak')`, `<br>` style
2. `insertParagraph` — `execCommand('insertParagraph')`, new `<p>` block
3. `beforeinputParagraph` — `dispatchEvent(InputEvent('beforeinput', {inputType:'insertParagraph'}))`, the editor's internal handler path
4. `beforeinputLineBreak` — same path, `<br>` style
5. `innerHTML` — direct `<p>`/`<br>` markup injection, last resort

Before each method retry the script clears the editor with `selectAll`+`delete`. Each retry only fires if the previous method came back below the 80% newline-count threshold.

The orchestrator MUST treat the script's return value as a **gate**:

- If `nl >= floor(expected*0.8)` → continue to next step.
- If every method produced `nl < expected*0.8`, the paste failed. Surface to the user as `[x] RedNote — newline paste failed (method=X tried, nl=N, expected=M); please paste manually` and stop.

Why the 80% threshold rather than exact match: emoji + CJK chars sometimes contribute extra `\n` via internal normalization, and blank lines between paragraphs occasionally collapse — 80% catches "all paragraph breaks present" while tolerating that fuzz.

Always use `smart_paste.py` for caption-sized content; never paste captions ad-hoc. The script's IIFE is synchronous (no `await`) because the CDP proxy throws `CDP 命令超时` on async eval payloads above ~1KB.

`ClipboardEvent('paste', ...)` with a synthetic `DataTransfer` is rejected by these editors because `isTrusted` is `false` on synthetic events — that's why we go through `beforeinput` instead, which they accept even without `isTrusted`.

## ⛔ FIRST EVAL OF EVERY RUN: unfreeze requestAnimationFrame

**A tab created by `/new` is a background tab, and Chrome freezes
`requestAnimationFrame` in background tabs.** Measured 2026-09-14 on a fresh
composer tab: `document.visibilityState === "hidden"` and a self-rescheduling
rAF loop ticked **0 times in 3 seconds**. XHS's `d-*` widgets position and reveal
their popovers inside rAF callbacks, so in a hidden tab they **silently do
nothing** — the click lands on the right element, the proxy reports
`clicked: true`, `elementFromPoint` confirms the element is the hit target, and
no popover ever appears.

This is the mechanism behind every "the click method is non-deterministic / try
both" note in this file. Proven causally: with rAF patched to `setTimeout`, a
single `/clickAt` on `.address-card-select` opened the location picker first try
(1 visible `.d-dropdown`, `.d-select-input-filter.show`, `activeElement` =
`INPUT`) after six consecutive `/click` **and** `/clickAt` attempts had done
nothing.

So the first `/eval` after the tab loads, before touching any control:

```js
(() => {
  if (!window.__origRAF) {
    window.__origRAF = window.requestAnimationFrame;
    window.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 16);
    window.cancelAnimationFrame = id => clearTimeout(id);
  }
  return JSON.stringify({visibility: document.visibilityState, patched: true});
})()
```

Two caveats, both measured:

- **Patch early.** The page's own bundle captures `requestAnimationFrame` at load
  time, so a late patch only reaches call sites that look it up per-call. Patched
  after a long session, the picker opened but its option list would not render.
  Patch immediately after `/new` returns, before the 图文 tab switch.
- **Report `visibilityState` in the run log.** `hidden` is normal and expected;
  it is the single most useful line when a later step no-ops. If a widget still
  refuses after the patch, say "popover would not open in a hidden tab" rather
  than blaming the selector — and fall back to `/click` vs `/clickAt` only after
  that.

## Prerequisites — show this to the user before any browser action

Two things are mandatory before touching the browser, per the `web-access` skill it depends on:

1. **Display this notice verbatim to the user** (do not summarize):

   ```
   温馨提示：部分站点对浏览器自动化操作检测严格，存在账号封禁风险。已内置防护措施但无法完全避免，Agent 继续操作即视为接受。
   ```

2. **Verify CDP proxy is up**:

   ```bash
   curl -s http://localhost:3456/health || \
     echo "CDP proxy not running — invoke the web-access skill first."
   ```

The RedNote account must already be logged in inside the user's daily Chrome — this skill does NOT log in.

### The proxy takes URLs by POST body, not query string

`web-access` v2.5.3 retired `GET /new?url=…` and `GET /navigate?target=…&url=…`;
both now return **HTTP 400 with a migration notice** instead of navigating
(re-verified 2026-09-14). `target` still travels in the query string.

```bash
curl -s -X POST --data-raw 'https://creator.xiaohongshu.com/publish/publish?source=official' \
     http://localhost:3456/new
curl -s -X POST --data-raw 'https://creator.xiaohongshu.com/new/note-manager' \
     "http://localhost:3456/navigate?target=$T"
```

## Orchestration flow

For one invocation:

1. **Resolve args** — DATE + THEME (defaults applied).

2. **Verify inputs** — print `[ok]` / `[missing]` table for `caption.md`, `cover.jpg`, `event-N.jpg`. Refuse if caption.md is missing.

3. **Capture user's existing tabs** via `/targets` — record their `targetId`s as off-limits. Never operate on them; only operate on tabs created by this skill's `/new` calls.

4. **Display the 温馨提示** + verify CDP proxy health.

5. **Pre-flight the caption** (don't open the browser yet — fail fast on caption parsing):
   - Parse the XHS caption to `/tmp/sgp-{date}/xhs.json` with `{title, body, tags}` where body has hashtags stripped to a separate tags array.
   - **If the body is > 900 chars after stripping hashtags, trim from the end** (drop the last `📌 收藏…` / `更多活动 👉` lines first; never truncate mid-sentence). The 900-char ceiling is below XHS's 1000-char hard limit and leaves room for paragraph break overhead — at ≥ 950 chars the editor empirically drops `\n` during paste and renders the body as a wall of text. The upstream `/sg-today-rednote` generator should also clamp 正文 to 900 to avoid the post-strip trim.

6. **Check 笔记管理 for an already-armed slot before filling anything.** XHS does
   not deduplicate, so a second commit for the same theme+date ships two posts.
   Open `https://creator.xiaohongshu.com/new/note-manager` and look for a card
   whose time block already reads `定时发布 {date} {HH:MM}`. On 2026-09-14 the
   entire upcoming week (09-15 … 09-20) was already scheduled — a run that had
   committed would have duplicated it. If the slot is taken, report it and stop;
   editing the existing card (pencil → `/publish/update`) is the repair path, not
   a fresh compose.

7. **Run the RedNote flow**:
   - Read `references/xiaohongshu.md`.
   - Open a new CDP tab: `curl -X POST --data-raw '<url>' .../new`.
   - Patch `requestAnimationFrame` (see above) BEFORE any control.
     Then: 图文 tab → upload images (cover first) → title → body → 话题 chips →
     **location 新加坡** → 关联活动 check → **定时发布 at the theme's slot** →
     原创声明 **last** (its modal blocks real mouse clicks for up to a minute) →
     publish bar's right half (定时发布).
   - Leave the tab open.
   - Print one line summary.

8. **Verify the armed state — do not trust the toast.** `保存成功` fires for a
   plain draft too. Open 笔记管理 and confirm the card carries
   `.note-card__schedule` **and** the expected `{date} {HH:MM}` (the marker holds
   only the label `定时发布`; the timestamp is a sibling — see "Reading 笔记管理
   correctly"). If it is missing, the post is a draft and did NOT schedule — say
   so plainly rather than reporting success.

9. **Final summary** — armed slot (SGT), status, tab ID, and source path.

### Read the form's state from the DOM — a screenshot is almost never the gate

Every checkpoint in this flow has a machine-readable signal. Collect them in one
`/eval` before committing; on the 2026-09-14 run this single probe returned
`{loc:"新加坡", submitText:"定时发布", dt:"2026-09-15 08:00", chips:10, imgs:7,
status:"7/18", len:"771\n/1000", orig:true, campaign:false}`.

| What you want to know | Read this |
| --- | --- |
| Which composer tab is active | `input[type=file]`'s `accept` — `.jpg,.jpeg,.png,.webp` = 图文 |
| Images XHS accepted | `.status` → `"7/18"`; cross-check `.img-list .img-container` |
| Body length as XHS counts it | `.editor-length-wrapper` → `"771 \n/1000"` |
| Real 话题 chips | `editor.querySelectorAll('a[data-topic]')` + `JSON.parse(a.dataset.topic).name` |
| Any switch's on/off state | its card's `.d-switch-simulator` class: `checked --color-bg-primary` / `unchecked --color-bg-fill` |
| Location stuck | `.address-card-select .d-select-content` innerText |
| **Timer armed** | `xhs-publish-btn[submit-text]` → `发布` = off, `定时发布` = armed |
| Armed datetime | the only visible `input` whose value matches `/\d{4}-\d{2}-\d{2}/` |
| Campaign auto-attached | `/取消关联/.test(document.body.innerText)` |

Also note **the page itself does not scroll** — `document.body.scrollHeight ===
window.innerHeight`, and the scroll container is `.publish-page-content`. So
`/scroll?target=…` is a no-op here; bring a control into view with
`el.scrollIntoView({block:'center'})` inside the same `/eval` that tags it.

## Target state

| Platform | End state | Why |
|---|---|---|
| RedNote | `定时发布 {date} {HH:MM}` in 笔记管理 | XHS has its own scheduler in 更多设置 → 定时发布. Arming it means the post ships at the theme's slot without anyone present. Hashtags become real 话题 chips via the inline `#` picker, not pasted text; 原创声明 is ticked; location is set to 新加坡. |

### Slots — same as Instagram's, all Asia/Singapore

| Theme | Slot |
| --- | --- |
| `week-preview` | Mon 08:00 |
| `tech` | Tue 08:00 |
| `family` | Wed 08:00 |
| `live-music` | Thu 08:00 |
| `weekend-essentials` | Fri 17:30 |
| `next-week` | Sun 17:30 |

These mirror `workers/ig-publisher/src/slots.ts` so both platforms surface at the
same moment — the owner's choice (2026-08-29). The publish date is the directory
name, so `2026-09-01/rednote/tech` schedules for Tue 2026-09-01 08:00. **Sanity
check the weekday against the theme before arming**: the directory name is the
source of truth and a mismatch means the wrong folder was picked.

**XHS will not schedule more than 14 days out.** The datetime calendar marks
every day outside `today … today+14` as `disabled` (measured 2026-09-14: a
42-cell September grid had exactly 15 enabled cells, the 14th to the 28th). The
weekly cadence never needs more, but if a folder's date falls outside the window
the slot cannot be armed at all — report and stop rather than picking a nearby
day.

## Platform details

The exact button discovery, click sequence, and known gotchas live in `references/`:

| File | Read when |
|---|---|
| `references/xiaohongshu.md` | Before the RedNote flow |

## Clicking the publish-bar buttons (they are invisible to DOM queries)

Learned the hard way 2026-08-29. `暂存离开` and `发布` render inside a
`<xhs-publish-btn>` custom element that has **no shadowRoot and zero children** —
`document.querySelectorAll` finds nothing, even though the strings are present in
`document.documentElement.innerHTML` as *attributes*:

```html
<xhs-publish-btn is-publish="true" is-save-draft="true"
                 submit-text="发布" save-text="暂存离开" ...>
```

So text-matching selectors all return `[]`. What works:

1. Read the host's box: `document.querySelector("xhs-publish-btn").getBoundingClientRect()`.
2. **The host box is a fixed 680 × 90 and the two button centres sit 144px
   apart, symmetric about its centre** — so derive them arithmetically:

   | Button | Centre |
   | --- | --- |
   | `暂存离开` (left) | `cx - 72`, `cy` |
   | `发布` / `定时发布` (right) | `cx + 72`, `cy` |

   where `cx = rect.left + rect.width/2`, `cy = rect.top + rect.height/2`.
   Measured 2026-09-14 at a 1427px viewport: rect `[361.5, 717, 680, 90]` →
   (630, 762) and (774, 762), both matching the rendered button centres on the
   screenshot to within 1px. (Earlier measurements at 1656px and 1364px
   viewports give the same ±72 offsets; the ~109px figure once recorded here was
   wrong.) On the `/publish/update` edit page there is only ONE button, at `cx`.
3. Append a `position:fixed; pointer-events:none` proxy div at that point, then
   `/clickAt` its selector — `/clickAt` takes a **CSS selector**, not coordinates,
   so the proxy is how you aim a real mouse event at a spot. (`/clickAt`
   dispatches at the element's centre; confirmed independently — a click on a
   `[710, 637, 308, 44]` field reported `x: 863.5 = 710 + 154`.)

**The right-hand button's LABEL CHANGES with the timer, and the host element
tells you which state you are in** — read the attribute, don't screenshot:

```js
document.querySelector('xhs-publish-btn').getAttribute('submit-text')
// "发布"     => timer OFF; the right button publishes IMMEDIATELY
// "定时发布" => timer ON;   the right button commits the schedule
```

This flips the moment 定时发布 is armed (verified 2026-09-14) and is the cheapest
reliable proof that the form is in scheduling mode. So:

- Timer armed (`submit-text === "定时发布"`) → click the **right** button. It
  redirects to `/publish/success` and the note appears in 笔记管理 as
  `定时发布 {date} {HH:MM}`.
- `暂存离开` (left) also preserves an armed timer, but it is the draft path;
  prefer the explicit `定时发布`.
- `submit-text === "发布"` → **stop**. The timer is not armed and that button
  publishes on the spot.

Never aim at the bar before reading `submit-text`. Its `submit-disabled` /
`save-disabled` attributes read `false` even when content is invalid, so they
prove nothing.

## The leftover 原创声明 modal eats real mouse clicks for up to a minute

Measured 2026-09-14. After 声明原创 is confirmed the modal leaves the screen
immediately, but the node stays in the DOM — `display:flex`, `opacity:1`, fully
hit-testable — and it took **longer than 20s** to disappear on one run (gone by
~60s). While it lingers it occupies a large central box: rect
`[356, 274, 716, 316]`, i.e. x 356–1072, y 274–590 at a 1427px viewport.

The 添加地点 row's centre is (540, 436) — **inside that box**. So a `/clickAt`
aimed at it lands on the dead modal:

```
elementFromPoint(540, 436) -> IMG. / DIV.block1 / DIV.originalContainer
rowIsHit: false
```

`/click` (JS `el.click()`) ignores hit-testing and still works, which is why the
folklore recorded "this control wants `/click`".

So, for every `/clickAt` after 原创声明:

```js
(() => {
  const w = document.querySelector(SELECTOR);
  const r = w.getBoundingClientRect();
  const t = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
  return JSON.stringify({reachable: w.contains(t), blockedBy: t && t.tagName});
})()
```

If `reachable` is false, either poll `document.querySelector('.d-modal-content')`
until it is `null` (allow **60s**, not "a few seconds") or use `/click`. Once the
modal is genuinely gone, `elementFromPoint` returns
`DIV.d-select-placeholder` and `/clickAt` opens the picker first try — verified.

Cheapest mitigation: **do 原创声明 last**, after the location and the timer, so
nothing needs a real mouse afterwards.

## Setting the location to 新加坡

Under 添加组件 → 添加地点. Every post gets 新加坡 — it is the whole account's
subject, and XHS surfaces location in local discovery.

**Open with `/clickAt`** on `.address-card-select` — the 添加地点 row is inert to
JS `.click()`. Two preconditions before you blame the selector: rAF must be
patched, and the row must be reachable (no leftover modal) — both above.

**Confirm the ADDRESS picker is the one that opened**, not some other select:

```js
!!document.querySelector('.address-card-select .d-select-input-filter.show')
```

**Type into the address select's own input, addressed by selector — never via
`document.activeElement`.** There are **two** `.d-select-input-filter input`
nodes on this page (measured 2026-09-14): one inside `.address-card-select`, one
inside `.group-card-select` (选择群聊). **Both report `offsetParent` truthy even
while their pickers are closed**, so "the visible filter input" is ambiguous and
`activeElement` drifts between evals:

```js
document.querySelector('.address-card-select .d-select-input-filter input')
```

**Type with the native setter** —
`Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set` then
`dispatchEvent(new Event("input",{bubbles:true}))`, all in ONE eval. Verified
2026-09-14: this *does* fire the query and results land in ~1.4s.

**Prove the query actually re-fired before you trust the list.** Issue a
deliberately different query (`Esplanade`) and confirm row 0 changes. On the
verification run a stale list survived four consecutive re-queries and even an
`Esplanade` search — row 0 stayed `新加坡鸡饭 / 北京市海淀区…`, which read
convincingly like "the Singapore country row does not exist in the results". It
was a dead list, not a real result set. **Never conclude anything about the
option rows from a list you have not proven live**, and never fall back to
row 0 — on that dead list, row 0 was a chicken-rice shop in Beijing.

**The real failure here is reading the wrong dropdown — not the typing method.**
This file used to claim the native setter never fires the query, "so the list
stays on its nearby-POI defaults (Jln Lempeng, etc.)". That diagnosis was wrong.
The page carries **five** `.d-dropdown` nodes, only one visible, and the hidden
ones keep all 50 of their `.option-item` children with a live `offsetParent`. A
document-wide `querySelectorAll('.option-item')` reads a *stale* list forever —
which is exactly what the Jln Lempeng observation was. Scope every option read
to the visible dropdown:

```js
const dd = [...document.querySelectorAll('.d-dropdown')]
             .find(d => getComputedStyle(d).display !== 'none');
```

Do this and the search works with either typing method; skip it and no typing
method will ever look like it worked. The same trap kills "is the dropdown still
open?" — counting `.option-item` proves nothing either way.

**Pick the exact match, not the first row.** Searching `新加坡` returns mostly
China POIs whose *names* contain the string — 新加坡杭州科技园, 新加坡鱼尾狮
(Changsha), 新加坡国际学校 (Hong Kong). But four separate rows are *named*
exactly `新加坡`, so name alone is not enough — the other three carry Chinese
county subnames (临沧市凤庆县, 玉溪市新平彝族傣族自治县, 红河哈尼族彝族自治州金平…)
and picking one geotags the post to Yunnan. Singapore the country is the row
where **`.option-name` AND `.option-subname` are both `新加坡`** (re-confirmed
2026-09-14, still row 0). Poll for it — rows briefly render with *empty*
name/subname while loading — then commit with `/click`.

**Verify the ROW:**

```js
document.querySelector('.address-card-select .d-select-content').innerText.trim()  // "新加坡"
```

Picking a location *sometimes* auto-links a 关联活动 campaign (see below) —
check for it after, and unlink if present.

## Arming 定时发布

Under 更多设置 → 定时发布, a `d-switch` toggle that reveals a datetime field.

**The selector `.custom-switch-switch .d-switch` is NOT unique** — the form has
several `d-switch` controls (原创声明, 允许合拍, 允许正文复制, 定时发布). On
2026-08-31 a click meant for one landed on another, and the run reported a draft
while actually arming a timer. Anchor by the switch's own label text, tag the
element with a unique `id`, then click that id, and re-read the state to confirm
which one flipped.

There are **four** `.custom-switch-card` elements — 原创声明, 允许合拍,
允许正文复制, 定时发布, one each (measured 2026-09-05, re-confirmed 2026-09-14; an
earlier note here claimed eight in duplicate pairs, which was wrong). 允许合拍 and
允许正文复制 arrive **on** by default; leave them. Index-based picking is a coin
flip, so filter cards by their own label text, tag that card's `.d-switch` with a
unique `id`, and click the id **in the same step** — Vue re-renders drop a
`data-*` attribute set in an earlier eval. `scrollIntoView({block:'center'})`
belongs in that same eval too: `/scroll` is a no-op on this page (the body does
not scroll — the container is `.publish-page-content`).

**The state IS readable from the DOM — you do not need a screenshot.** Each
card's `.d-switch-simulator` className carries `unchecked --color-bg-fill` or
`checked --color-bg-primary` (measured 2026-09-14). An older note here said DOM
inspection could not tell you — that was true of the *parent* `.d-switch`, whose
class list never changes, not of the simulator child. Read:

```js
[...document.querySelectorAll('.custom-switch-card')]
  .find(c => (c.innerText || '').indexOf('定时发布') === 0)
  .querySelector('.d-switch-simulator').className
```

**Which click flips it is not stable — try one, verify, then try the other.** On
2026-09-14 `/clickAt` landed dead centre of the 定时发布 switch (`elementFromPoint`
confirmed the switch itself was the top element at that pixel) and the state did
not change; a following `/click` flipped it immediately. The 原创声明 switch, an
identical `.d-switch`, had flipped on `/clickAt` minutes earlier. So loop over
both methods and gate on the simulator class rather than trusting either:

```python
for method in (click, clickAt):
    method('#sgt-sched'); time.sleep(2)
    if 'checked --color-bg-primary' in sched_switch_class():
        break
else:
    fail('定时发布 switch would not flip')
```

Skipping the check produces a confusing downstream failure: the datetime field
never renders, the proxy 400s on a missing selector, and the traceback blames
the click helper instead of the switch. Once on, the field appears pre-filled
with roughly **now + 20 minutes** (`2026-09-14 18:52` on the test run).

### Setting the datetime: drive the PANEL, never the input's value

**The native-setter trick does NOT work here, and it fails silently in the worst
possible way.** On 2026-09-05 `Object.getOwnPropertyDescriptor(...,"value").set`
+ `input`/`change` updated the visible input to `2026-09-08 08:00`; the
pre-commit check read that same input, passed, and the commit armed the timer for
the component's *internal* state — still the default now+20min. The post
scheduled for **the same afternoon, three days early**, and 笔记管理 was the only
place that showed it. The input's displayed value is a display, not the state.

So click the picker, which is what actually moves the state. Choreography
re-measured 2026-09-14 — it is simpler than this file used to say:

1. **Open**: `/clickAt` directly on `.d-datepicker-wrapper` (a.k.a.
   `.custom-date-picker`). **No proxy div is needed** — the old instruction to
   build one here was unnecessary. A second click **toggles it shut**, so check
   `.d-datepicker-calendar` before clicking, never click blind.
2. **Day**: check the header contains `{year}年` and `{month}月` first and abort
   if not — the grid shows trailing days of both neighbouring months, so 9/8 and
   10/8 both read `"8"`. Then take the cell **by class, not by offset
   arithmetic**: every unselectable cell carries `disabled`, so
   `.d-datepicker-cell:not(.disabled)` whose text equals the day is unambiguous.
   The enabled set is exactly `today … today+14` (15 of 42 cells on the test
   run), so a target outside that window yields no cell — treat that as "cannot
   be armed", not as a selector bug.
3. **Hour / minute**: two `.d-timepicker-timebar` columns; identify them by item
   count (**24** = hours, **60** = minutes), not by x coordinate. Rows are
   `.d-timepicker-time` and their text is `08\n时` / `00\n分`, so match
   `innerText.trim().split('\n')[0]`; the active row carries `active`.
4. **The panel stays open through the day click AND the hour click**, and closes
   after the **minute** click. Drive all three cells in one open session — the
   old "reopen before each step" is wrong, and the extra `/clickAt` would toggle
   the panel shut.
5. **The value updates within ~0.5s**, not 2s. On the test run the input tracked
   `2026-09-15 18:52` → `08:52` → `08:00` immediately after each cell click. But
   remember it is only corroboration; the real proof is `submit-text`.

Then gate on two DOM reads — no screenshot:

```js
[...document.querySelectorAll('.custom-switch-card')]
  .find(c => (c.innerText||'').indexOf('定时发布') === 0)
  .querySelector('.d-switch-simulator').className          // "…checked --color-bg-primary"
document.querySelector('xhs-publish-btn').getAttribute('submit-text')  // "定时发布"
```

`submit-text` is the important one: it only reads `定时发布` when the component
itself believes a schedule is set, so it catches exactly the failure mode (input
says one thing, internal state says another) that the native-setter bug produced.

### Fixing a wrongly-armed timer

A committed schedule is editable — the pencil icon on the 笔记管理 card is the
middle of three `.note-card__action-btn` spans (the third has `--del`; do not
confuse them). **That "middle of three" only holds for a scheduled card**: an
already-published card carries **five** action buttons (measured 2026-09-14), so
count them before indexing. It opens `/publish/update?id=…` carrying every image,
chip and setting intact, where the picker flow above applies unchanged and the
single button reads 定时发布. Success redirects to `/publish/editSuccess`.

### Reading 笔记管理 correctly

`.note-card__schedule` holds **only the label** `定时发布`; the timestamp is a
sibling inside the card's time block, so the combined text reads
`"定时发布\n2026-09-15 08:00"`. Assert on both — the marker's presence *and* the
expected `{date} {HH:MM}`:

```js
[...document.querySelectorAll('.note-card')].map(c => ({
  title: (c.querySelector('[class*=title]') || {innerText:''}).innerText.trim(),
  scheduled: !!c.querySelector('.note-card__schedule'),
  when: (c.querySelector('[class*=time],[class*=date]') || {innerText:''}).innerText.trim(),
}))
```

This is also the cheapest way to check **whether the slot is already armed**
before you fill a form at all. On 2026-09-14 the whole upcoming week
(09-15 … 09-20) was already scheduled on the account; a run that had committed
would have produced a duplicate post. Read 笔记管理 first.

## Which click for which control (read this before debugging a dead click)

`/click` (JS `el.click()`) and `/clickAt` (real CDP mouse) are **not
interchangeable in either direction**, and a wrong choice is silent — the proxy
reports `clicked: true` with the correct element text, and nothing happens. This
cost most of a session on 2026-09-05 before the pattern was mapped. Measured
per control:

| Control | Method | Verify with | Note |
| --- | --- | --- | --- |
| 上传图文 tab | **`/click`** | file input's `accept` | on the span's parent DIV |
| 话题 dropdown row (`.tippy-box .item`) | **`/click`** | `a[data-topic]` count | real mouse is swallowed by TipTap's suggestion plugin |
| 原创声明 switch | **`/clickAt`** | modal appears | |
| 原创声明 modal checkbox | **`/click`** | `input[type=checkbox].checked` | a stuck modal then covers the whole form |
| 声明原创 confirm button | **`/click`** | the card's `.d-switch-simulator` class | |
| 添加地点 row (to open the picker) | **`/clickAt`** | `document.activeElement` is the INPUT | JS click is inert |
| 地点候选行 (`.option-item`) | **`/click`** | `.address-card-select .d-select-content` | scope to the visible `.d-dropdown` first |
| 取消关联 (campaign unlink) | **`/click`** | `/取消关联/` gone from body text | five `/clickAt` passes in a row did nothing |
| 定时发布 switch | **either — try both** | the card's `.d-switch-simulator` class | `/clickAt` no-opped and `/click` worked on 2026-09-14; the reverse on 原创声明 |
| 定时发布 datetime field (to open the panel) | **`/clickAt`** | `.d-datepicker-calendar` exists | directly on `.d-datepicker-wrapper`; no proxy div |
| Calendar day / hour / minute cell | JS `.click()` in eval | the input's displayed value | |
| Publish bar (定时发布 / 暂存离开) | **`/clickAt`** | `submit-text` before, redirect after | via a proxy div at `cx ± 72`; see below |

The rule of thumb that fits most of the data — **framework-owned widgets want
`/click`, native-ish hit targets want `/clickAt`** — held for everything except
the popover-opening controls, and for those **the method was never the real
variable**: see "unfreeze requestAnimationFrame" above. A frozen rAF makes both
methods no-op; an unfrozen one makes the documented method work first try. So:

1. Patch rAF as the first eval of the run.
2. If a control still does nothing, hit-test it with `elementFromPoint` — a
   leftover 原创声明 modal swallows real mouse events for up to a minute (below).
3. Only then try the other click method.

The table is measured, not derived; trust it over the rule of thumb.

**Every click needs its own verification, and the verification must not be a
proxy for the thing you care about.** Four checks looked right and were not:

- counting `.option-item` — hidden collapsed dropdowns keep all their nodes with
  a live `offsetParent`, so the count is a stale list, not an open/closed signal;
- measuring `.d-modal-content`'s rect — it lingers after the modal leaves the
  screen;
- **hit-testing that modal with `elementFromPoint` to decide if it is "done"** —
  it returns the modal's own `<img>` long after the screenshot shows the modal
  gone. (An earlier version of this file recommended exactly this.) Gate on the
  原创声明 switch's simulator class instead. But see the next section: that same
  hit-test IS the right tool for the opposite question — *is my click target
  reachable?*;
- reading the datetime input's `value` — a display, not the component state. Gate
  on `xhs-publish-btn[submit-text]`.

## Switching to the 图文 tab: use `/click`, not `/clickAt`

`/clickAt` (real CDP mouse) lands on the right pixel and the tab still does not
switch — reproduced across fresh tabs on 2026-09-03, four attempts each. Plain
`/click` (JS `el.click()`) switches it first time, every time.

Target the span's **parent DIV**, not the span. And verify by re-reading the file
input's `accept` — it flips from the video list to `.jpg,.jpeg,.png,.webp`.
That check is the only reliable signal; the tab's active styling lags.

```bash
curl -s -X POST ".../eval?target=$T" --data-binary \
  '(()=>{const sp=[...document.querySelectorAll("span")].filter(e=>(e.textContent||"").trim()==="上传图文"&&e.getBoundingClientRect().top>0&&e.getBoundingClientRect().top<200).pop();sp.parentElement.id="sgt-t";return "ok"})()'
curl -s -X POST ".../click?target=$T" -d '#sgt-t'
```

## A 关联活动 campaign sometimes attaches itself

Earlier runs that set 新加坡 came back with a campaign attached (小红书外人节 in one
case) — visible as a `取消关联` button in the 关联活动 block where an unlinked
campaign shows `关联`.

**Two runs on 2026-09-14, opposite outcomes.** First run: both offered campaigns
(`Pick你的每周时刻`, `猛兽派对登岛秘籍`) still read `关联` after the location was
set — no auto-link. Second run: `小红书外人节` came back showing `取消关联`.

So the old claim that it happens on *every* run is wrong, and **do not treat the
absence of `取消关联` as a failed step**. Also worth knowing: in the second run it
attached while the location picker had **never successfully opened** and the row
still read `添加地点`. So the auto-link is **not** caused by picking a location —
this section's title and the old "picking a location auto-links…" wording both
overstate the connection. It just happens sometimes. Check every run, unlink if
present, move on either way.

**Check for it before committing, on every run**, and click 取消关联 unless the
campaign is wanted:

```js
/取消关联/.test(document.body.innerText)   // true => a campaign is attached
```

Unlinking does not disturb the armed timer.

## 话题 chips: type each tag ONE CHARACTER AT A TIME

This is the step that silently ships a post full of dead gray hashtags, and the
recipe this file used to give **was the cause**. The body editor is **TipTap**
(chips render as `<a class="tiptap-topic" data-topic='{"id":…,"name":…}'>`) and
its suggestion plugin builds the topic query from the *incremental* editor
transaction. Insert `' #新加坡活动'` as one `execCommand('insertText')` call and the
dropdown opens on a query the plugin never updated: it shows `无结果` and stays
that way. Measured 2026-09-14 — six consecutive tags each polled a full 15s and
returned nothing, leaving six plain `#tag` strings in the body. **That is the
"all 8 tags came back NO_ITEM, it must be rate limiting" symptom.** It was never
the platform.

Insert the tag one character per `/eval` (~0.3s apart) and the query fires at
once. Same run, same tags, same session: **6/6 chips on the first pass**,
dropdown populated in 0.5–5.5s, ~3–8s per tag end to end.

The old three-stage flow collapses to two:

1. `execCommand('insertText', false, ' #')` in one call, then **each character of
   the tag name in its own call**.
2. Poll the visible `.tippy-box` until `.item` count > 0 (`加载中` = still
   loading), exact-match `item.innerText.split('\n')[0] === '#' + tag`, and
   `/click` it.

**The old Stage 2 — placing the Selection cursor inside `span.suggestion` — is
unnecessary.** The dropdown appears on its own once the characters arrive
incrementally. Do not reintroduce it.

Also: **poll, don't sleep.** The dropdown's own states are `加载中` → rows, or
`无结果`. A fixed 6s sleep either wastes time or fires early; a poll with a ~15s
ceiling handles both. And **scope to the visible `.tippy-box`** — a stale hidden
box keeps its nodes.

XHS appends its own trailing space after each committed chip, so the next tag's
leading `' #'` is all the separation needed. Verify with
`[...editor.querySelectorAll('a[data-topic]')].map(a => JSON.parse(a.dataset.topic).name)`.

## Cleaning up leftover hashtags — DELETE the text, don't unwrap the span

Any tag that failed leaves its typed `#tag` in the body as a bare text node,
rendering as a gray dead hashtag beside the real chips.

**Unwrapping `span.suggestion` does not remove it** — it promotes the text node
to the parent `<p>` and the hashtag survives. Verified 2026-09-14: a cleanup
that unwrapped left `  #新加坡活动 #AI黑客松 …` sitting in the body. Select the node
with a Range and `execCommand('delete')`:

```js
(() => {
  const e = EDITOR; e.focus();
  const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
  const bad = []; let n;
  while (n = w.nextNode())
    if (/#/.test(n.nodeValue) && !(n.parentElement && n.parentElement.closest('a[data-topic]')))
      bad.push(n);
  for (const t of bad) {
    const s = getSelection(), r = document.createRange();
    r.setStart(t, 0); r.setEnd(t, t.nodeValue.length);
    s.removeAllRanges(); s.addRange(r);
    document.execCommand('delete');
  }
  return JSON.stringify({killed: bad.length, chips: e.querySelectorAll('a[data-topic]').length});
})()
```

**Never bulk-strip `#` without that `closest("a[data-topic]")` guard.** The chip
anchors contain `#` too; a blanket regex unwraps every chip — 10 chips became 10
bare words in one run, and the body had to be repaired by hand. Re-read the chip
count afterwards to prove nothing was lost.

## The proxy 400s intermittently under load

With 5+ managed tabs open, `/eval` starts returning HTTP 400 mid-loop and the
CDP connection can drop (`/health` shows `connected: false`; re-run
`web-access`'s `check-deps.mjs` to reconnect). Wrap calls in a retry, close each
post's tab once it is committed, and make the tag loop resumable — read the chips
already present and skip those rather than restarting from zero.

## Retrying a failed 话题 chip leaves plain text behind

If the pick returns `NO_ITEM` (the tippy dropdown had not loaded), the ` #tag`
text already typed is still sitting in the body as plain text. Retrying the
same tag then produces **both** a plain `#tag` and a real chip — visible in the
rendered post as a duplicated hashtag. So on `NO_ITEM`, **delete the typed
text** before moving on — not just the `span.suggestion` wrapper — and sweep
again after the whole loop (both recipes in "Cleaning up leftover hashtags").

**A whole loop coming back empty means your typing method is wrong, not that the
platform is rate-limiting you.** The 2026-09-05 run that lost all 8 tags of one
post, and the 2026-09-14 run that lost 6 in a row, were both the whole-string
`insertText` problem above. Raising the wait from 1.5s → 3s → 6s papered over it
at the cost of ~60s per post; typing character by character fixes it outright and
the right wait is then "poll until `.item > 0`, ceiling ~15s".

**Pick the exact topic, and verify per tag.** The dropdown is prefix-ranked, so
`#新加坡亲子` sits above `#新加坡亲子游` — but taking `.item` blindly can attach
the wrong one. Match `(item.innerText.split("\n")[0]) === "#" + tag` and fall
back to the first row only if there is no exact hit (all 10 tags of the
2026-09-14 post matched `EXACT`). Then poll up to ~4s for a chip carrying that
tag before declaring failure: **clearing `span.suggestion` too early aborts a
chip that was still rendering**, which is how one run turned 8 working tags into
0 while reporting each as a failed pick.

## Safety rules — these always hold

- **Never click the right button while `submit-text` reads `发布`.** That is
  immediate publish. The post must go out through the 定时发布 timer at its slot,
  never the moment the run finishes. The two halves sit 144px apart in one strip
  (`cx ∓ 72`), so read `xhs-publish-btn[submit-text]` and aim deliberately — see
  "Clicking the publish-bar buttons".
- **Never arm a slot in the past or less than ~3h out.** A timer minutes away
  leaves no room to cancel. Report and stop instead.
- **Never close a tab that wasn't opened by this skill.** Capture user's tabs at the start via `/targets`.
- **Never auto-confirm a destructive dialog.** If asked "Replace existing draft?" / "Discard changes?", surface to the user and wait.
- **Never log in.** If the platform shows a login screen, stop with `[x] RedNote — login required`.
- **If the flow fails** (image upload stalls, button selector not found, unexpected modal), stop and print one line of failure context to stdout.

## Pasting via the CDP /eval API

The proxy's `/eval` accepts a single JS expression in the POST body. To paste captions that contain CJK, emoji, newlines, and quotes, build the JS string in Python with `json.dumps()` and POST as a file via `--data-binary`:

```bash
python3 -c "
import json
with open('/tmp/sgp-{date}/xhs-body.txt') as f: text = f.read().strip()
js = (
    '(()=>{const el=[...document.querySelectorAll(\"[contenteditable=true]\")].filter(x=>x.offsetParent)[0];'
    'el.focus();'
    'const lines=' + json.dumps(text.split('\\n')) + ';'
    'for(let i=0;i<lines.length;i++){'
    '  if(lines[i])document.execCommand(\"insertText\",false,lines[i]);'
    '  if(i<lines.length-1)document.execCommand(\"insertParagraph\");'
    '}'
    'return \"LEN:\"+el.innerText.length'
    '})()'
)
open('/tmp/sgp-{date}/paste.js','w').write(js)
"
curl -s -X POST "http://localhost:3456/eval?target=$TID" --data-binary @/tmp/sgp-{date}/paste.js
```

Selectors should use single-quoted attribute values or `*=` substring operators (e.g. `[aria-label*=caption]`) to avoid nested-quote escaping headaches.

## Dry-run before live execution

Before running this skill against the live account, verify caption parsing first (no browser):

```bash
python3 .claude/skills/sg-today-social-publish/scripts/parse_caption.py \
  --platform xiaohongshu \
  --file apps/scraper/output/social/2026-05-13/rednote/family/caption.md
```

If the parser output looks wrong, fix the upstream caption generator before running the publish flow.

## Reference: sample input directory

`apps/scraper/output/social/2026-05-13/` is the canonical sample. Structure:

```
2026-05-13/
├── facebook/family/caption.md                 # generated upstream, posted by hand
├── instagram/family/{caption.md, reel/00-cover.jpg, reel/01..NN.jpg, reel-{date}.mp4, post.json}
├── threads/family/caption.md                  # generated upstream, posted by hand
└── rednote/family/{caption.md, cover.jpg, event-1..8.jpg, post.json}   # ← this skill
```

## Output to the user

Final agent reply should be terse:

1. The 温馨提示 (verbatim)
2. `[ok]/[missing]` file inventory for the rednote folder
3. One progress line as the flow starts (e.g. `→ RedNote: opening composer…`)
4. The final summary block listing status + tab ID + source path

No verbose mid-flow narration. The user is watching the browser tab already.

## Field-validated lessons (from 2026-05-13 live runs)

These are written-down so the next run skips the trial-and-error:

1. **These editors are hostile to programmatic editing.** `execCommand('insertText', multilineText)` always strips `\n`. `execCommand('insertLineBreak')` and `execCommand('insertParagraph')` are often silent no-ops. `execCommand('selectAll')`+`delete` also occasionally fails to clear content (re-paste then doubles the editor content!). The only reliable approach is `smart_paste.py` which tries up to 5 methods and verifies newline count. **Always use it; never paste captions ad-hoc.**
2. **XHS body — hard limit 1000 chars, working ceiling 900 chars.** Above 1000 the form rejects 暂存离开 (silent no-op). Between 900–1000 the editor empirically drops paragraph breaks during paste, producing a wall of text with zero `\n` (observed even when smart_paste reports success). **Always clamp to ≤ 900** before paste — both in the upstream `/sg-today-rednote` generator and in the publish skill's pre-flight trim. `保存成功` alone does NOT prove a schedule was armed — it fires for a plain draft too. Confirm via `span.note-card__schedule` in 笔记管理.
3. **"暂存离开" commits the form** — with 定时发布 armed it saves the timer; with the toggle off it only saves a draft. Same button, two outcomes, so the post-run check in 笔记管理 is what tells them apart.
4. **XHS hashtags need the 话题 picker** to become real topic chips. Pasted `#tag` plain text is NOT auto-linked. The inline `#tag` flow has TWO stages (revised 2026-09-14, down from three): (1) type `' #'`, then **each character of the tag name in its own `execCommand('insertText')` call** ~0.3s apart — TipTap's suggestion plugin queries from the incremental transaction, so a whole-string insert opens a dropdown stuck on `无结果`; (2) poll the visible `.tippy-box` until `.item` count > 0, then click the exact-matching row via **`/click`** (JS `el.click()`). Measured 2026-09-05: `/clickAt` lands on the right row (the proxy echoes back `#新加坡亲子1239.5万浏览`), the row highlights, the dropdown stays open, and NO chip is created; `/click` converts it first time, every time. **The old Stage 2 — placing the Selection cursor inside `span.suggestion` — is not needed** once the characters arrive incrementally; the dropdown appears on its own. See `references/xiaohongshu.md` "Tags → 话题 chips" for the loop with Python code.
5. **XHS 原创声明 (original content declaration)** is a custom Vue switch in the publish form. Clicking the switch (`/clickAt`) opens a confirmation **modal** with a checkbox ("我已阅读并同意《原创声明须知》") and a "声明原创" confirm button. Tick the checkbox with **`/click`** on `.d-checkbox.d-checkbox-main-label` (the native `<input type=checkbox>` is 0×0 hidden — but it *is* readable: `.d-modal-content input[type=checkbox].checked` is the honest verification, not a class guess), then `/click` the now-enabled "声明原创" button. Measured 2026-09-14: `/click` worked on both; the `/clickAt` this file used to prescribe for the checkbox is unnecessary. Gate on the card's `.d-switch-simulator` class turning `checked --color-bg-primary` — **not** on the modal disappearing, which lingers in the DOM for seconds after leaving the screen. If you skip the modal, the switch silently reverts when the form commits and the original-content flag is lost. **Do this step LAST** — the dismissed modal stays hit-testable for up to a minute and swallows every `/clickAt` aimed inside its box. See `references/xiaohongshu.md` "Tick 原创声明".
6. **XHS tab-switch must target the span's immediate parentElement div**, not the span itself and not `closest('div')` (which jumps to an off-screen ancestor at `top: -9934px`). Test with `getBoundingClientRect().top > 0 && < 200` to pick the on-screen tab.
7. **Tabs may close unexpectedly** if the user clicks on them in their daily Chrome (the proxy treats them as user-owned afterward). Always re-verify `/info?target=$T` returns non-empty before each step. If the tab is gone, mark the flow as `[x] tab closed mid-flow` and stop.
