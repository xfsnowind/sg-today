---
name: sg-today-social-publish
description: Publish pre-generated SG Today social posts to Xiaohongshu (RedNote) by walking the rendered carousel images + caption through the platform's web composer using CDP browser automation, setting the location to 新加坡 and arming XHS's own 定时发布 timer at the theme's slot. The post is SCHEDULED, not saved as a draft — it goes public unattended, so the human review happens BEFORE the run. Reads from `apps/scraper/output/social/{date}/rednote/{theme}/`. Use whenever the user wants to "publish today's social post", "push to RedNote", "schedule the 小红书 post", "upload the weekend-guide post to 小红书", or any phrasing that means "take the rendered post.json + images + caption.md and queue them on the platform". Also use it to replace an already-scheduled RedNote post or edit an already-published one ("replace Friday's 小红书 post", "fix the published note's caption", "swap the slides on the live note"). **Instagram is NOT handled here** — IG reels publish automatically through `/sg-today-ig-schedule` and the Cloudflare worker; route any IG request there. **Facebook is NOT handled here either** — its group posts are written, armed and published through `/sg-today-fb-groups` (Threads was dropped on 2026-10-01). Depends on the `web-access` skill for CDP control and assumes the RedNote account is already logged into the user's daily Chrome.
---

# SG Today — Social Publish (Scheduled)

Automates the "last mile" of social posting: takes the already-generated carousel images and caption for one date + theme, walks them into Xiaohongshu's composer, sets the location to 新加坡, and arms XHS's own **定时发布** timer at the theme's cadence slot.

**The DOM mechanics are not in this file.** Every selector, click method,
popover quirk and verification probe lives in `references/xiaohongshu.md` —
**read it before the browser flow**. This file covers what to publish, in what
order, and what must never happen.

## ⚠️ This publishes without a human present

This skill schedules; it does not stop at a 草稿箱 draft. **The human gate moves
earlier rather than disappearing** — once the timer is armed the post goes public
on its own.

So the confirmation step is the review, not paperwork:

- **Never schedule a carousel you have not looked at.** Reading the caption is
  not looking at the slides. Open the JPGs.
- **Verify the armed state afterwards.** A post that silently stayed a draft
  never ships; one that silently scheduled for the wrong day ships wrong. Check
  笔记管理 for `.note-card__schedule` and the expected timestamp before reporting
  success.

## Why this skill exists

Upstream skills (`/sg-today-rednote`, `/sg-today-instagram`, `/sg-today-weekly-batch`) already produce reviewed, model-designed HTML slides rendered to JPG plus their captions (direct design since 2026-09-30). The remaining manual work — open the browser, upload up to eighteen images, paste the right caption section, attach the 话题 chips, set the location, arm the timer — is repetitive, error-prone (wrong theme, wrong date, hashtags dropped as gray plain text, timer left off), and burns human attention on every post day. This skill collapses that into one command.

RedNote is the only platform it drives:

- **Instagram** — its reels publish unattended via `/sg-today-ig-schedule`; the CDP web composer cannot upload a Reel at all.
- **Facebook** — its own schedule. Since 2026-10-17 it is per-group posts written by `/sg-today-fb-groups` into `fb-groups/{monday}/`; once a week is armed, a launchd job publishes them (`social:fb-publish`). (Threads was dropped on 2026-10-01; older `threads/` folders are history only.)

Instagram and RedNote behave the same way: generate → review → schedule → it ships itself.

## When to invoke

Trigger on phrases like:

- "Publish today's post to RedNote / 小红书"
- "Schedule the 09-01 tech post on RedNote"
- "Push the weekend-guide post to 小红书"
- "Queue the weekend-essentials carousel for its Saturday slot"
- "Replace the scheduled 10-03 小红书 post with the new slides"
- "Edit the published family note — fix the caption / swap slide 4"

Do NOT trigger on phrases like "generate the social images" / "write the rednote caption" — those go to `/sg-today-rednote`, which is this skill's *upstream*. Requests aimed at Instagram go to `/sg-today-ig-schedule`. Requests aimed at Facebook go to `/sg-today-fb-groups`. Threads is no longer generated.

## Invocation

```
/sg-today-social-publish [DATE] [THEME]
```

- `DATE` — `YYYY-MM-DD`, the post's publish date (its folder name). No default.
- `THEME` — one of the seven weekly-cadence themes `week-preview` | `tech` |
  `family` | `live-music` | `friday-night` | `weekend-essentials` | `next-week`, or
  `weekend-guide` (ad-hoc only — not in the weekly cadence). No default.

If either is missing: list available `{date}/rednote/{theme}/` folders under `apps/scraper/output/social/` (most-recent date first) and ask the user which to publish. Never proceed without explicit date + theme — picking the wrong one would arm a timer on last week's events and it would ship unattended.

## Inputs

Read from `apps/scraper/output/social/{DATE}/`:

| Platform | Folder | Files used |
|---|---|---|
| RedNote | `rednote/{theme}/` | `caption.md`, `post.json`, and the images **in `post.json` order**: `cover` first, then `images[]` — carousel. **Up to 17 events** (`eventTarget` in `src/social/types.ts`), so a full post uploads **18 images**. |

> **Instagram is not published here.** IG reels go out automatically via
> `/sg-today-ig-schedule` → the `sgtoday-ig-publisher` Cloudflare worker → the
> Instagram Graph API. The CDP web composer cannot upload a Reel at all
> (`docs/marketing/playbooks/social-channel-diagnosis-2026-07.md`), so a browser
> flow could only post the `reel/*.jpg` stills as an image carousel — the wrong
> format for a reel-first account.
>
> **Facebook is not published here either.** Its group posts and cards live in
> `fb-groups/{monday}/` and are published through `/sg-today-fb-groups`. Older
> `facebook/{theme}/caption.md` files (Page posts reusing the reel) are history.

**RedNote weekend-essentials goes out ONCE, on Saturday 09:00** (owner's call,
2026-10-18 — Xiaohongshu's permanent account warning named the 10-17 Saturday repeat
as "仅对素材做少量修改就发布"; the owner kept the Saturday slot and dropped Friday 17:30).
From the batch anchored 2026-10-25 on, Phase A writes it to
`{saturday}/rednote/weekend-essentials/` as an ordinary post (no `repost_of`). **Refuse
a `{friday}/rednote/weekend-essentials/` folder dated after 2026-10-18** and tell the
user. The week of 2026-10-18 was generated the old way: publish
`2026-10-24/rednote/weekend-essentials` (a repeat whose images resolve into
`2026-10-23/`, see below) and do NOT publish `2026-10-23/rednote/weekend-essentials`.

**A Saturday repeat's images live in the Friday folder.** Its `post.json` (with
`repost_of`) lists `images` as `../../../{friday}/rednote/weekend-essentials/event-N.jpg`;
resolve every entry against the post's own folder — `[post.cover, ...post.images]`
joined to the folder already does — and `/setFiles` the resolved absolute paths. If
the Friday folder is not on disk, pull it first (`/sg-today-social-sync`, `--date
{friday}`).

**Refuse to run** if `rednote/{theme}/caption.md` or `post.json` is missing, or
if any file in `[post.cover, ...post.images]` is missing — print the paths and
exit. A gap shifts every `NN / TOTAL` page number against its slide, so there is
no partial upload.

**18 images is Xiaohongshu's hard cap for a 图文 note**, and a full post sits
exactly on it (`cover.jpg` + `event-1..17.jpg`). Two consequences:

- **Upload in `post.json` order, never by file number.** Direct-design posts
  (`/sg-today-rednote`) name files `event-{n}.jpg` by `_persist.json` number but
  order the carousel chronologically — the `NN / TOTAL` on each slide and the
  caption's list follow `post.json.images`. Uploading `event-1..N` in
  numeric order ships a carousel whose page numbers and caption disagree with
  its slides (it would have on 2026-10-01). Build the file list as
  `[post.cover, ...post.images]`.
- **Count the files before uploading.** More than 18 means the extras are
  silently dropped or the upload errors — either way the post ships wrong.
  `eventTarget` is 17 precisely so cover + events lands on 18, and
  `types.test.ts` pins that arithmetic; if you find 18 event files, something
  upstream is wrong, so stop rather than trimming one at random.
- **Verify the accepted count after the upload step**, not just that the upload
  returned. XHS keeps its own counter in the DOM and it names the cap:
  `document.querySelector('.status').innerText` → `"{accepted}/18"`. Cross-check
  with `document.querySelectorAll('.img-list .img-container').length` and the
  `.img-idx` badges. Do **not** count raw `<img>` nodes — the page carries a
  phone preview, a thumbnail strip and sidebar icons, so the number is
  meaningless (35 `<img>` for a 7-image post, 57 for an 18-image one).

## Caption parsing

Use `scripts/parse_caption.py`:

```bash
python3 .claude/skills/sg-today-social-publish/scripts/parse_caption.py \
    --platform xiaohongshu \
    --file apps/scraper/output/social/{DATE}/rednote/{theme}/caption.md
```

| Platform | What the parser returns |
|---|---|
| xiaohongshu | JSON `{"title": "…", "body": "…"}`. Upstream `caption-lint` (`src/social/caption-lint.ts`) caps 正文 at **600–800 chars**, so a body over **900** means caption-lint was skipped. XHS's hard limit is 1000; at ~950+ chars the editor drops `\n` during paste and renders a wall of text. |

⚠️ **The parser does NOT strip hashtags and does NOT return a `tags` array** — it
returns exactly `{title, body}` with the trailing `#tag #tag …` line still in
`body`. Do the split yourself before opening the browser: pull the final hashtag
line out of `body` into a `tags: [...]` list (names without `#`). Pasted `#tag`
text is inert — only the 话题 picker creates real chips, and a body that still
ends in plain hashtags ships them as gray dead text next to the real ones.

**Read the length ceiling off XHS's own counter, with the right selector.** The
counter lives in `.editor-length-wrapper` and the number is separated from
`/1000` by whitespace because they sit in different elements (`"771 \n/1000"`).
A probe like `document.body.innerText.match(/(\d+)\/1000/)` therefore matches
**nothing** and reads as "there is no counter on this page". Use
`.editor-length-wrapper` with a tolerant `/(\d+)\s*\/\s*1000/`.

XHS's number is the one that matters and it is neither `innerText.length` nor
`textContent.length`: a 702-char body plus 10 chips reads **771** to XHS, 830 by
`textContent`, 894 by `innerText` — each chip carries a hidden
`<span class="content-hide">[话题]#</span>` that inflates both. Budget **~7 chars
per chip** on top of the body when checking headroom.

The parser also exposes `facebook`, `instagram`, `threads` (historical files), and
`instagram-hashtags` so those captions can be extracted for manual posting. This
skill only calls `xiaohongshu`.

## Pasting the caption — always through the smart_paste gate

Xiaohongshu's editor is a Vue contenteditable, and contenteditables respond
inconsistently to break commands:

- `execCommand('insertText', false, multilineText)` **always strips `\n`** — never pass a multi-line string in one call.
- `execCommand('insertLineBreak')` is rejected by this editor.
- `execCommand('selectAll')` + `delete` occasionally fails to clear content, so a re-paste doubles it.

`scripts/smart_paste.py` emits a self-checking JS expression that tries break
methods in order, stops at the first one producing ≥ 80% of the expected newline
count **and** ≥ 50% of the expected text length, and returns `{method, len, nl, expected, expectedLen, sample}` so the orchestrator can
verify before continuing.

**Pass the single known-good method — never the default 5-method chain.**
`insertParagraph` is what this editor accepts, and it produces real `<p>` block
breaks. The chain is dangerous here: if `selectAll+delete` silently fails between
methods, each subsequent `insertText` accumulates, producing a 2× / 3× / 4×
duplicated caption.

```bash
python3 .claude/skills/sg-today-social-publish/scripts/smart_paste.py \
    --selector '[contenteditable=true]' \
    --methods insertParagraph \
    --text-file /tmp/sgp-{date}/xhs-body.txt \
    > /tmp/sgp-{date}/xhs-paste.js

curl -s -X POST "http://localhost:3456/eval?target=$T" \
    --data-binary @/tmp/sgp-{date}/xhs-paste.js
```

The five available methods, in default order (`--methods` overrides which run and
in what order): `insertLineBreak` (`<br>`), `insertParagraph` (`<p>`),
`beforeinputParagraph` (the editor's internal handler path),
`beforeinputLineBreak`, `innerHTML` (direct markup injection, last resort). Only
pass the chain `insertParagraph,beforeinputParagraph,innerHTML` if a future
platform's editor is unknown.

Treat the script's return value as a **gate**:

- `nl >= floor(expected*0.8)` and `len >= floor(expectedLen*0.5)` (method
  ends `(perfect)`) → continue.
- Every method below the threshold → the paste failed. Report
  `[x] RedNote — newline paste failed (method=X tried, nl=N, expected=M); please paste manually`
  and stop.

The 80% threshold rather than an exact match: emoji + CJK sometimes contribute
extra `\n` via normalization, and blank lines between paragraphs occasionally
collapse. 80% catches "all paragraph breaks present" while tolerating that fuzz.

**Never paste caption-sized content ad-hoc.** The script's IIFE is synchronous
because the CDP proxy throws `CDP 命令超时` on async eval payloads above ~1KB.
And `ClipboardEvent('paste', …)` with a synthetic `DataTransfer` is rejected
outright — `isTrusted` is `false` on synthetic events, which is why the flow goes
through `beforeinput`, a path these editors accept without it.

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

3. **Find the SG Today Chrome profile — before opening anything** (owner,
   2026-11-28). The owner keeps several Chrome windows open with **different
   profiles**, all in one Chrome process, so the proxy sees every profile's
   tabs. `/new` takes no profile: Chrome opens the tab in the **most recently
   used window**, i.e. whichever profile the owner last clicked. On 2026-11-28
   one `/new` opened 笔记管理 logged in, and the next landed in the work profile
   and redirected to `/login?redirectReason=401` — which reads exactly like an
   expired session.
   - `/targets` returns each tab's `browserContextId`: **one per profile**. The
     SG Today profile is the context holding the owner's own
     `creator.xiaohongshu.com` tab (2026-11-28: the ~70-tab context with
     小红书, Facebook and sgtoday.sg; the other was ~16 work tabs). Record its id.
     No XHS tab in any context → ask the owner which window to use.
   - **After every `/new`, re-read `/targets` and compare the new tab's
     `browserContextId`.** Different → `/close` it at once, ask the owner to
     click any window of the SG Today profile (that makes it the most recent),
     and retry. Never continue in the wrong profile.

The RedNote account must already be logged in inside the user's daily Chrome — this skill does NOT log in.

- **`web-access`'s `check-deps.mjs` can exit 2** asking for a browser
  preference. Ask the user which browser, or re-run it with `--browser chrome` as
  a one-off override (it does not write `config.env`).
- **A redirect to `/login?redirectReason=401`** — first check the tab's
  `browserContextId` (step 3): on 2026-11-28 it was the wrong profile, not an
  expired session. Only in the SG Today profile does it mean the creator
  session expired: ask the user to log in again in their Chrome and wait; never
  log in yourself.

### The proxy takes URLs by POST body, not query string

`GET /new?url=…` and `GET /navigate?target=…&url=…` return **HTTP 400 with a
migration notice** instead of navigating. `target` still travels in the query
string.

```bash
curl -s -X POST --data-raw 'https://creator.xiaohongshu.com/publish/publish?source=official' \
     http://localhost:3456/new
curl -s -X POST --data-raw 'https://creator.xiaohongshu.com/new/note-manager' \
     "http://localhost:3456/navigate?target=$T"
```

## Orchestration flow

For one invocation:

1. **Resolve args** — DATE + THEME (ask when one is missing, see Invocation).

2. **Verify inputs** — print an `[ok]` / `[missing]` table for `caption.md`,
   `post.json` and every file in `[post.cover, ...post.images]`, in that order.
   Refuse if any of them is missing.

3. **Capture user's existing tabs** via `/targets` — record their `targetId`s as off-limits, and the SG Today profile's `browserContextId` (Prerequisites step 3). Never operate on them; only operate on tabs created by this skill's `/new` calls, and only after checking each new tab landed in that context.

4. **Display the 温馨提示** + verify CDP proxy health.

5. **Pre-flight the caption** (don't open the browser yet — fail fast on caption parsing):
   - Parse the XHS caption to `/tmp/sgp-{date}/xhs.json` with `{title, body, tags}` where body has hashtags stripped to a separate tags array.
   - **Run `pnpm --filter @sg-today/scraper social:caption-lint -- {DATE}` and stop on a
     FAIL.** It now also rejects any tag that is not a measured live 话题 ≥ 10万 浏览
     (`RN_TOPICS`, `src/social/rednote-topics.ts`) and names the replacement. In the
     browser, click only the exact REAL row (a 浏览 count ≥ 10万) — never the
     `新建话题` placeholder that shows first; see `references/xiaohongshu.md`,
     "Which row to click".
   - **If the body is > 900 chars after stripping hashtags, stop and send it back.**
     caption-lint caps 正文 at 600–800, so this means it was skipped upstream —
     re-run `/sg-today-rednote`'s lint. Trim here (drop the last `📌 收藏…` /
     `更多活动 👉` lines first; never mid-sentence) only with the user's OK.

6. **Check 笔记管理 for an already-armed slot before filling anything.** XHS does
   not deduplicate, so a second commit for the same theme+date ships two posts.
   Open `https://creator.xiaohongshu.com/new/note-manager` and look for a card
   whose time block already reads `定时发布 {date} {HH:MM}`. If the slot is taken,
   report it and stop — editing the existing card (pencil → `/publish/update`,
   see "Editing a published note") is the repair path, not a fresh compose. **Exception — the user asked to replace
   the scheduled post:** follow "Replacing an already-scheduled note" below
   (delete, verify, then compose), never compose first.

7. **Run the RedNote flow** — mechanics in `references/xiaohongshu.md`:
   - Open a new CDP tab: `curl -X POST --data-raw '<url>' .../new`.
   - **Patch `requestAnimationFrame` as the first `/eval`, before any control.**
     A `/new` tab is a background tab and Chrome freezes rAF there, which makes
     every `d-*` popover silently no-op while reporting a successful click.
   - Then: 图文 tab → upload images (cover first) → title → body → 话题 chips →
     **location 新加坡** → 关联活动 check → **定时发布 at the theme's slot** →
     原创声明 **last** (its dismissed modal blocks real mouse clicks over the
     middle of the form for up to a minute) → publish bar's right half (定时发布).
   - Keep the tab open until step 9's 笔记管理 verification passes, then `/close`
     it (only tabs this skill opened).
   - Print one line summary.

8. **Gate the commit on the DOM, not on a screenshot.** Collect the whole form
   state in one `/eval` before clicking the bar — the full probe table is in
   `references/xiaohongshu.md`. Three of those reads are the actual gates:

   | Gate | Read | Must be |
   |---|---|---|
   | Timer armed | `xhs-publish-btn[submit-text]` | `定时发布` (`发布` means it publishes IMMEDIATELY — stop) |
   | 原创声明 ticked | the card's `.d-switch-simulator` class | contains `checked --color-bg-primary` |
   | Location set | `.address-card-select .d-select-content` innerText | `新加坡` |

   **Re-read the datetime input immediately before the commit** and re-drive the
   panel if it differs from the slot: on 2026-09-30 it read `17:30` after the
   timer step and `17:14` after 原创声明, with nothing touching it in between.

   **After the click, stay on the tab.** Poll `location.href` for
   `/publish/success` for up to ~25s. Do not navigate anywhere until it arrives
   or you have read why not — on 2026-09-30 a commit that did not take was
   followed by a navigation to 笔记管理, and the filled form (17 images, 8 chips,
   location, timer) was lost and had to be redone from scratch. Before clicking,
   hit-test the proxy point: `elementFromPoint` there must be `XHS-PUBLISH-BTN`.

9. **Verify the armed state after committing — do not trust the toast.**
   `保存成功` fires for a plain draft too. Open 笔记管理 and confirm the card
   carries `.note-card__schedule` **and** the expected `{date} {HH:MM}` (the
   marker holds only the label `定时发布`; the timestamp is a sibling). If it is
   missing, the post is a draft and did NOT schedule — say so plainly rather than
   reporting success.

10. **Final summary** — armed slot (SGT), status, tab ID, and source path.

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
| `friday-night` | Fri 08:00 |
| `weekend-essentials` | **Sat 09:00** — from the `{saturday}/` folder (Fri 17:30 until 2026-10-18; Instagram still posts Fri 17:30 + its Sat repeat) |
| `next-week` | Sun 17:30 |

These mirror `workers/ig-publisher/src/slots.ts` (`THEME_SLOTS` + `REPEAT_SLOTS`), except
weekend-essentials: Instagram posts it Friday 17:30 and repeats it Saturday 09:00;
RedNote posts it once, at Instagram's repeat slot. A folder whose `post.json` still has
`_repost_pending` is unfinished: refuse it like a missing `caption.md`. For this theme
the weekday picks the slot — Saturday → 09:00; a Friday folder dated after 2026-10-18
is refused (above); anything else is the wrong folder. The publish date is the directory name, so
`{date}/rednote/tech` schedules for that Tuesday 08:00. **Friday holds one RedNote note** since 2026-10-18 —
`{friday}/rednote/friday-night` at 08:00 (weekend-essentials moved to Saturday). Weeks
before that held two (friday-night 08:00 + weekend-essentials 17:30); take the time
from the theme, never from the weekday. **Sanity check the
weekday against the theme before arming**: the directory name is the source of
truth and a mismatch means the wrong folder was picked.

**XHS will not schedule more than 14 days out.** The datetime calendar marks
every day outside `today … today+14` as `disabled` — a 42-cell month grid has
exactly 15 enabled cells. The weekly cadence never needs more, but if a folder's
date falls outside the window the slot cannot be armed at all — report and stop
rather than picking a nearby day.

## Platform details

Every selector, click method, popover quirk and verification probe:

| File | Read when |
|---|---|
| `references/xiaohongshu.md` | Before the RedNote flow — mandatory, not optional |

## Replacing an already-scheduled note

Only when the user has asked for it, per post, after looking at the new slides.
XHS has no replace; it is delete, then a fresh compose.

1. In 笔记管理, find the card by **both** its title (the old `caption.md` title —
   `git show HEAD:…/caption.md` if the file was already replaced) **and**
   `定时发布 {date} {HH:MM}`. A scheduled card has exactly three
   `.note-card__action-btn`; the delete one carries `--del`. No match or two
   matches — stop and report. Five buttons means the note is already
   **published**: never delete it (it loses its views and saves) — follow
   "Editing a published note" below.
2. `/click` the `--del` span. Read `.d-modal-content` before confirming: it
   reads `删除后将无法恢复，确定要删除《{title, truncated}》这篇笔记吗`. Confirm
   with `/click` on the single visible `确定` only if the truncated title matches.
3. Re-read the scheduled cards: the old one gone, every other one untouched.
4. Compose the new post as normal, into the same slot.

## Editing a published note

Only when the user has asked for it. A published note is edited in place,
never deleted and re-posted — deleting loses its views and saves, and an edit
keeps them. Facts verified on 2026-10-01:

1. **Find the pencil by icon, not by index.** A published card has five
   `.note-card__action-btn`. The edit button is the one whose `svg path` matches
   the **middle** button of a scheduled card (it was index 3 on 2026-10-01, but
   match the icon — never trust the index alone).
2. **It opens `/publish/update?id=…` in the same tab.** That is a navigation:
   re-patch `requestAnimationFrame` before touching anything.
3. **Images cannot be replaced in place.** The tile hover mask offers only the
   删除 `close-btn` and an image editor. Delete tiles with `close-btn` and
   re-upload, but **never drop to 0 images**: keep one old tile, delete the
   rest, upload every new image but the last in order (kept tile + uploads stay
   within 18), delete the kept tile, then append the last new image. Screenshot
   the tile list afterwards to confirm the order matches
   `[post.cover, ...post.images]`.
4. **Uploads here take ~20s before `.status` updates.** `/setFiles` returns
   success immediately; wait and re-read — do not re-upload, or the images
   double.
5. **The page has ONE publish button, at `cx`** (`is-save-draft="false"`).
   Success redirects to `/publish/editSuccess`.
6. **Back in 笔记管理 the card shows 审核中 with the OLD title** until review
   passes. That is expected, not a failed edit; views and saves are kept.

## Never drive a tab the human is using

If you hand a step to the user (see the location fallback in
`references/xiaohongshu.md`), stop all automation on that tab until they say
they are done. On 2026-09-30 the chip loop ran while the user was picking the
location in the same tab: their clicks moved focus, every topic dropdown closed
before it could be read, and seven tags failed. The same loop succeeded 8/8
once they had left. `document.visibilityState === "visible"` or
`document.hasFocus() === true` on a tab you opened means someone is in it.

## Safety rules — these always hold

- **Never click the right button while `submit-text` reads `发布`.** That is
  immediate publish. The post must go out through the 定时发布 timer at its slot,
  never the moment the run finishes. The two halves sit 144px apart in one strip
  (`cx ∓ 72`), so read `xhs-publish-btn[submit-text]` and aim deliberately.
- **Never arm a slot in the past or less than ~3h out.** A timer minutes away
  leaves no room to cancel. Report and stop instead.
- **Never close a tab that wasn't opened by this skill.** Capture the user's tabs
  at the start via `/targets`.
- **Re-verify the tab before each step.** The proxy hands a tab back to the user
  if they click it in their daily Chrome. `/info?target=$T` returning empty means
  the tab is gone — report `[x] tab closed mid-flow` and stop.
- **Never auto-confirm a destructive dialog.** If asked "Replace existing draft?" / "Discard changes?", surface to the user and wait. The one exception is the 删除 confirm in "Replacing an already-scheduled note", and only after the truncated title in the dialog matched.
- **Never log in.** If the platform shows a login screen, stop with `[x] RedNote — login required`.
- **If the flow fails** (image upload stalls, button selector not found, unexpected modal), stop and print one line of failure context to stdout.

## Dry-run before live execution

Before running against the live account, verify caption parsing with no browser
involved:

```bash
python3 .claude/skills/sg-today-social-publish/scripts/parse_caption.py \
  --platform xiaohongshu \
  --file apps/scraper/output/social/{DATE}/rednote/{theme}/caption.md
```

If the parser output looks wrong, fix the upstream caption generator before
running the publish flow.

## Input directory shape

```
{DATE}/
├── facebook/{theme}/caption.md                # history (pre-2026-10-17); FB is fb-groups/ now
├── instagram/{theme}/{caption.md, reel/00-cover.jpg, reel/01..NN.jpg, reel-{DATE}.mp4, post.json}
└── rednote/{theme}/                          # ← this skill
    ├── caption.md, post.json                  # read
    ├── cover.jpg, event-*.jpg                 # uploaded, in [post.cover, ...post.images] order
    └── slides/, base.css, selection.json, _facts.json,
        _render.json, _persist.json, raw/      # direct-design working files — present, never uploaded
```

## Output to the user

Final agent reply should be terse:

1. The 温馨提示 (verbatim)
2. `[ok]`/`[missing]` file inventory for the rednote folder
3. One progress line as the flow starts (e.g. `→ RedNote: opening composer…`)
4. The final summary block listing status + tab ID + source path

No verbose mid-flow narration. The user is watching the browser tab already.
