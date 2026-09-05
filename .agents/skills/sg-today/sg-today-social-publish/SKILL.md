---
name: sg-today-social-publish
description: Publish pre-generated SG Today social posts to Xiaohongshu (RedNote) by walking the rendered carousel images + caption through the platform's web composer using CDP browser automation, setting the location to 新加坡 and arming XHS's own 定时发布 timer at the theme's slot. The post is SCHEDULED, not saved as a draft — it goes public unattended, so the human review happens BEFORE the run. Reads from `apps/scraper/output/social/{date}/rednote/{theme}/`. Use whenever the user wants to "publish today's social post", "push to RedNote", "schedule the 小红书 post", "upload the weekend-guide post to 小红书", or any phrasing that means "take the rendered post.json + images + caption.md and queue them on the platform". **Instagram is NOT handled here** — IG reels publish automatically through `/sg-today-ig-schedule` and the Cloudflare worker; route any IG request there. **Facebook and Threads are NOT handled here either** — their captions are still generated upstream but are posted by hand. Depends on the `web-access` skill for CDP control and assumes the RedNote account is already logged into the user's daily Chrome.
---

# SG Today — Social Publish (Scheduled)

Automates the "last mile" of social posting: takes the already-generated carousel images and caption for one date + theme, walks them into Xiaohongshu's composer, sets the location to 新加坡, and arms XHS's own **定时发布** timer at the theme's cadence slot.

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
  returned. The composer reports its own image count in the DOM (the runs on
  2026-09-05 read 35→47 `<img>` nodes for a 13-image post, so use the
  thumbnail list, not a raw `img` count).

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

## Orchestration flow

For one invocation:

1. **Resolve args** — DATE + THEME (defaults applied).

2. **Verify inputs** — print `[ok]` / `[missing]` table for `caption.md`, `cover.jpg`, `event-N.jpg`. Refuse if caption.md is missing.

3. **Capture user's existing tabs** via `/targets` — record their `targetId`s as off-limits. Never operate on them; only operate on tabs created by this skill's `/new` calls.

4. **Display the 温馨提示** + verify CDP proxy health.

5. **Pre-flight the caption** (don't open the browser yet — fail fast on caption parsing):
   - Parse the XHS caption to `/tmp/sgp-{date}/xhs.json` with `{title, body, tags}` where body has hashtags stripped to a separate tags array.
   - **If the body is > 900 chars after stripping hashtags, trim from the end** (drop the last `📌 收藏…` / `更多活动 👉` lines first; never truncate mid-sentence). The 900-char ceiling is below XHS's 1000-char hard limit and leaves room for paragraph break overhead — at ≥ 950 chars the editor empirically drops `\n` during paste and renders the body as a wall of text. The upstream `/sg-today-rednote` generator should also clamp 正文 to 900 to avoid the post-strip trim.

6. **Run the RedNote flow**:
   - Read `references/xiaohongshu.md`.
   - Open a new CDP tab via `/new?url=…`.
   - Walk the platform-specific flow: 图文 tab → upload images (cover first) →
     title → body → 话题 chips → **location 新加坡** → 原创声明 →
     **定时发布 at the theme's slot** → 暂存离开.
   - Leave the tab open.
   - Print one line summary.

7. **Verify the armed state — do not trust the toast.** `保存成功` fires for a
   plain draft too. Open 笔记管理 and confirm the card carries
   `span.note-card__schedule` with the expected `{date} {HH:MM}`. If it is
   missing, the post is a draft and did NOT schedule — say so plainly rather
   than reporting success.

8. **Final summary** — armed slot (SGT), status, tab ID, and source path.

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
2. Screenshot, crop that box, and **look** at where each button sits. At 1656px
   viewport the strip was 680×90 at (446, 812), with 暂存离开 centred near CSS
   (714, 857). At 1364px viewport (2026-09-05, six posts) the host box was
   680×90 at (330, 729), 暂存离开 centred at CSS (598, 774) and 定时发布 at
   **(742, 774)** — i.e. `x + w/2 + 72`, so the two centres sit ~144px apart,
   not the ~109px an earlier measurement recorded. Derive it from the host box
   and confirm on the screenshot; do not carry either number over blind.
   On the `/publish/update` edit page there is only ONE button, centred at
   `x + w/2` — CSS (670, 774) at the same viewport.
3. Append a `position:fixed; pointer-events:none` proxy div at that point, then
   `/clickAt` its selector — `/clickAt` takes a **CSS selector**, not coordinates,
   so the proxy is how you aim a real mouse event at a spot.

**The right-hand button's LABEL CHANGES with the timer.** With 定时发布 off it
reads `发布` and publishes immediately. With the timer armed it reads
`定时发布` — and *that* is the button that commits the schedule. So:

- Timer armed → click the **right** button (`定时发布`). It redirects to
  `/publish/success` and the note appears in 笔记管理 as
  `定时发布 {date} {HH:MM}`.
- `暂存离开` (left) also preserves an armed timer, but it is the draft path;
  prefer the explicit `定时发布`.

Screenshot the strip and read the label before clicking — do not assume which
half you are on.

## Setting the location to 新加坡

Under 添加组件 → 添加地点. Every post gets 新加坡 — it is the whole account's
subject, and XHS surfaces location in local discovery.

**Open with `/clickAt`** — the 添加地点 row is inert to JS `.click()`. Then
verify it opened (`.option-item` count > 0) and retry if not: a silent no-op
here leaves every later step searching an empty list, and the run reports
"location not set" without saying why. When it opens, `document.activeElement`
becomes the search input.

**Type with the native setter, NOT `execCommand`.** `insertText` leaves the
right string in the box and never fires the query, so the list stays on its
nearby-POI defaults (Jln Lempeng, etc.) and the exact-match search finds
nothing. Use `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,
"value").set` then `dispatchEvent(new Event("input", {bubbles:true}))`, all in
ONE eval — focus is lost between calls. (Note this is the exact opposite of the
body editor, which needs `execCommand` and rejects the setter.)

**Pick the exact match, not the first row.** Searching `新加坡` returns mostly
China POIs whose *names* contain the string — 新加坡杭州科技园, 新加坡鱼尾狮
(Changsha), 新加坡国际学校 (Hong Kong). But four separate rows are *named*
exactly `新加坡`, so name alone is not enough — the other three carry Chinese
county subnames (临沧市凤庆县, 玉溪市新平彝族傣族自治县, 红河哈尼族彝族自治州金平…)
and picking one geotags the post to Yunnan. Singapore the country is the row
where **`.option-name` AND `.option-subname` are both `新加坡`**. Then commit it
with `/click`.

**Verify the ROW, not the option list.** The row's own text must change from
`添加地点` to `新加坡` — and exclude `.option-item` descendants when you look for
it, because the collapsed dropdown keeps all 50 option nodes in the DOM with a
live `offsetParent`. Counting them reports "still open" forever and proves
nothing either way.

Picking a location auto-links a 关联活动 campaign on most runs (see below) —
unlink it after, not before.

## Arming 定时发布

Under 更多设置 → 定时发布, a `d-switch` toggle that reveals a datetime field.

**The selector `.custom-switch-switch .d-switch` is NOT unique** — the form has
several `d-switch` controls (原创声明, 允许合拍, 允许正文复制, 定时发布). On
2026-08-31 a click meant for one landed on another, and the run reported a draft
while actually arming a timer. Anchor by the switch's own label text, tag the
element with a unique `id`, then `/clickAt` that id, and re-read the label to
confirm which one flipped.

There are **four** `.custom-switch-card` elements — 原创声明, 允许合拍,
允许正文复制, 定时发布, one each (measured 2026-09-05; an earlier note here
claimed eight in duplicate pairs, which was wrong). Index-based picking is still
a coin flip, so filter cards by their own label text, tag that card's `.d-switch`
with a unique `id`, and `/clickAt` the id **in the same step** — Vue re-renders
drop a `data-*` attribute set in an earlier eval.

**The switch is silent on failure — verify that the datetime field appeared.**
`sched_value(t)` returning null means the switch did not flip; retry the click.
Skipping this check produces a confusing downstream failure: the proxy 400s on a
missing selector and the traceback blames `/clickAt`, not the switch. And note
that 定时发布 is the only *unchecked* card, so once it is on, a later
`.d-switch-simulator.unchecked` lookup (used for 原创声明) has nothing safe to
grab — order matters.

### Setting the datetime: drive the PANEL, never the input's value

**The native-setter trick does NOT work here, and it fails silently in the worst
possible way.** On 2026-09-05 `Object.getOwnPropertyDescriptor(...,"value").set`
+ `input`/`change` updated the visible input to `2026-09-08 08:00`; the
pre-commit check read that same input, passed, and the commit armed the timer for
the component's *internal* state — still the default now+20min. The post
scheduled for **the same afternoon, three days early**, and 笔记管理 was the only
place that showed it. The input's displayed value is a display, not the state.

So click the picker, which is what actually moves the state. Every step is a real
mouse click on the field to open, then a JS `.click()` on the cell:

1. **Open**: the popover opens ONLY on `/clickAt` at the field's centre (via a
   `position:fixed; pointer-events:none` proxy div). A second click **toggles it
   shut**, so check `.d-datepicker-calendar` before clicking, never click blind.
2. **Day**: locate the cell by offset from this month's `"1"`, not by text —
   the grid shows trailing days of both neighbouring months, so 9/8 and 10/8 both
   read `"8"`. Check the header contains `{year}年` and `{month}月` first and
   abort if not, rather than clicking a cell in the wrong month.
3. **Hour / minute**: two `.d-timepicker-timebar` columns; identify them by item
   count (**24** = hours, **60** = minutes), not by x coordinate. Rows are
   `.d-timepicker-time`.
4. The panel closes after the day click and after the hour click — reopen before
   each step.
5. **The value updates asynchronously.** Reading the input immediately after a
   cell click still shows the old value; wait ~2s. A too-early read here is what
   made the first repair attempt look like it had failed when it had worked.

Then **screenshot the 定时发布 row** and read the toggle colour and the value.
That visual check is the gate: the switch's class list does NOT expose checked
state (it stays `d-switch d-clickable d-switch-default` either way), so DOM
inspection alone cannot tell you whether it is on.

### Fixing a wrongly-armed timer

A committed schedule is editable — the pencil icon on the 笔记管理 card is the
middle of three `.note-card__action-btn` spans (the third has `--del`; do not
confuse them). It opens `/publish/update?id=…` carrying every image, chip and
setting intact, where the picker flow above applies unchanged and the single
button reads 定时发布. Success redirects to `/publish/editSuccess`.

## Which click for which control (read this before debugging a dead click)

`/click` (JS `el.click()`) and `/clickAt` (real CDP mouse) are **not
interchangeable in either direction**, and a wrong choice is silent — the proxy
reports `clicked: true` with the correct element text, and nothing happens. This
cost most of a session on 2026-09-05 before the pattern was mapped. Measured
per control:

| Control | Method | Note |
| --- | --- | --- |
| 上传图文 tab | **`/click`** | on the span's parent DIV |
| 话题 dropdown row (`.tippy-box .item`) | **`/click`** | real mouse is swallowed by the ProseMirror suggestion plugin |
| 原创声明 modal checkbox + 声明原创 button | **`/click`** | a stuck modal then covers the whole form |
| 地点候选行 (`.option-item`) | **`/click`** | |
| 取消关联 (campaign unlink) | **`/click`** | five `/clickAt` passes in a row did nothing |
| 添加地点 row (to open the picker) | **`/clickAt`** | JS click is inert |
| 定时发布 datetime field (to open the panel) | **`/clickAt`** | |
| 定时发布 switch | **`/clickAt`** | |
| Publish bar (定时发布 / 暂存离开) | **`/clickAt`** | via a proxy div; see below |
| Calendar day / hour / minute cell | JS `.click()` in eval | |

The rule of thumb that fits the data: **framework-owned widgets want `/click`,
native-ish hit targets want `/clickAt`** — but the table is measured, so trust it
over the rule. When a click does nothing, try the other method before assuming
the element or the state is wrong.

**Every click needs its own verification, and the verification must not be a
proxy for the thing you care about.** Three checks looked right and were not:
counting `.option-item` (nodes persist after the dropdown collapses), measuring
`.d-modal-content`'s rect (it lingers on-screen through the fade-out — hit-test
with `elementFromPoint` at its centre instead), and reading the datetime input's
`value` (a display, not the component state).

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

## Picking a location silently links the post to a 关联活动 campaign

Every run that set 新加坡 came back with a campaign attached (小红书外人节 in one
case) — visible as a `取消关联` button in the 关联活动 block where an unlinked
campaign shows `关联`. The location picker appears to auto-associate whatever
campaign is currently promoted.

**Check for it before committing, on every run**, and click 取消关联 unless the
campaign is wanted:

```js
/取消关联/.test(document.body.innerText)   // true => a campaign is attached
```

Unlinking does not disturb the armed timer.

## Never bulk-strip `#` from the editor

A regex that removes `#tag` from all text nodes will also strip the `#` inside
the chip anchors, which unwraps every chip — 10 chips became 10 bare words in one
run, and the body had to be repaired by hand. If a cleanup pass is needed, skip
nodes whose `parentElement.closest("a[data-topic]")` is non-null, and re-read the
chip count afterwards to prove nothing was lost.

## The proxy 400s intermittently under load

With 5+ managed tabs open, `/eval` starts returning HTTP 400 mid-loop and the
CDP connection can drop (`/health` shows `connected: false`; re-run
`web-access`'s `check-deps.mjs` to reconnect). Wrap calls in a retry, close each
post's tab once it is committed, and make the tag loop resumable — read the chips
already present and skip those rather than restarting from zero.

## Retrying a failed 话题 chip leaves plain text behind

If stage 3 returns `NO_ITEM` (the tippy dropdown had not loaded), the ` #tag`
text typed in stage 1 is still sitting in the body as plain text. Retrying the
same tag then produces **both** a plain `#tag` and a real chip — visible in the
rendered post as a duplicated hashtag.

Two rules:

- On `NO_ITEM`, delete the leftover `span.suggestion` before moving on.
- After the whole loop, walk the editor's text nodes and strip any `#tag`
  occurrence whose parent is not inside `a[data-topic]`. Checking
  `span.suggestion` count alone is not enough — once the span is gone the text
  survives as a bare node under the `<p>`.

**Wait 6s after placing the cursor, not 3s.** 3s was itself an increase from
1.5s after the 09-01 run lost 2 of 10 tags — and on 2026-09-05 it lost **all 8
tags of one post**, every one reported `NO_ITEM`, which read exactly like the
topic API rate-limiting the account. It was not: a single manual probe with a 6s
wait returned 50 rows immediately. At 6s all six posts of that batch took every
tag on the first pass. When a whole loop comes back empty, suspect your own
timeout before you suspect the platform.

**Pick the exact topic, and verify per tag.** The dropdown is prefix-ranked, so
`#新加坡亲子` sits above `#新加坡亲子游` — but taking `.item` blindly can attach
the wrong one. Match `(item.innerText.split("\n")[0]) === "#" + tag` and fall
back to the first row only if there is no exact hit. Then poll up to ~4s for a
chip carrying that tag before declaring failure: **clearing `span.suggestion`
too early aborts a chip that was still rendering**, which is how one run turned
8 working tags into 0 while reporting each as a failed pick.

## Safety rules — these always hold

- **Never click 发布 (immediate publish).** The post must go out through the
  定时发布 timer at its slot, never the moment the run finishes. 发布 sits ~109px
  right of 暂存离开 in the same button strip, so aim deliberately — see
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
4. **XHS hashtags need the 话题 picker** to become real topic chips. Pasted `#tag` plain text is NOT auto-linked. The inline `#tag` flow has THREE stages: (1) type ` #tag` via execCommand (editor wraps it in a `<span class="suggestion">` placeholder); (2) **place the Selection cursor INSIDE the suggestion span at its text-node end** — this is what triggers the tippy-box dropdown to appear (cursor-position-inside-span is the trigger, not the typing itself); (3) click the exact-matching `.item` inside `.tippy-box` via **`/click`** (JS `el.click()`) — this is the reverse of what an earlier version of this file claimed. Measured 2026-09-05: `/clickAt` lands on the right row (the proxy echoes back `#新加坡亲子1239.5万浏览`), the row highlights, the dropdown stays open, and NO chip is created; `/click` converts it first time, every time. Skipping Stage 2 leaves the text as a gray `<span class="suggestion">` placeholder (NOT a real chip), and the XHS recommendation engine ignores it. See `references/xiaohongshu.md` "Path A — inline `#` trigger" for the full 3-stage click loop with Python code.
5. **XHS 原创声明 (original content declaration)** is a custom Vue switch in the publish form. Clicking the switch opens a confirmation **modal** with a checkbox ("我已阅读并同意《原创声明须知》") and a "声明原创" confirm button. Tick the modal's checkbox via `/clickAt` (the visible target is `.d-checkbox.d-checkbox-main-label`; the native `<input type=checkbox>` is hidden), then click the now-enabled "声明原创" button. If you skip the modal, the switch silently reverts when 暂存离开 saves the draft and the original-content flag is lost. See `references/xiaohongshu.md` "Tick 原创声明" for the full step-by-step click sequence.
6. **XHS tab-switch must target the span's immediate parentElement div**, not the span itself and not `closest('div')` (which jumps to an off-screen ancestor at `top: -9934px`). Test with `getBoundingClientRect().top > 0 && < 200` to pick the on-screen tab.
7. **Tabs may close unexpectedly** if the user clicks on them in their daily Chrome (the proxy treats them as user-owned afterward). Always re-verify `/info?target=$T` returns non-empty before each step. If the tab is gone, mark the flow as `[x] tab closed mid-flow` and stop.
