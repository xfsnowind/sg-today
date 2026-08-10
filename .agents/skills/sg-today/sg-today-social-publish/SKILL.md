---
name: sg-today-social-publish
description: Publish pre-generated SG Today social posts to Facebook, Instagram, Threads, and Xiaohongshu (RedNote) by walking the rendered images + caption through each platform's web composer using CDP browser automation. Always stops at draft / pre-share review — NEVER auto-publishes. Reads from `apps/scraper/output/social/{date}/{platform}/{theme}/`. Use whenever the user wants to "publish today's social posts", "push to FB/IG/Threads/RedNote", "save social drafts", "upload weekend-guide posts to all platforms", "fill the IG composer with this week's events", or any phrasing that means "take the rendered post.json + images + caption.md and put them into the platform's UI for human review". Depends on the `web-access` skill for CDP control and assumes the four accounts are already logged into the user's daily Chrome.
---

# SG Today — Social Publish (Draft Mode)

Automates the "last mile" of social posting: takes the already-generated images and captions for one date + theme and walks them into each platform's composer. **Always stops at a state the user can review** — for platforms with native drafts (RedNote), saves the draft; for platforms without (FB/IG/Threads), leaves the composer pre-filled at the last screen before publish.

## Why this skill exists

We already produce images + captions deterministically (`/sg-today-instagram`, `/sg-today-rednote`, etc.). The remaining manual work — open four browser tabs, upload eight images each, paste the right caption section, click "Save as draft" — is repetitive, error-prone (wrong theme, wrong date, hashtags dropped), and burns ~15 minutes of human attention per post day. This skill collapses that into one command while preserving the human review at the final "Share" step. Drafts and pre-share composers are the safety net: a human always confirms before anything is public.

## When to invoke

Trigger on phrases like:

- "Publish today's posts to FB / IG / Threads / RedNote"
- "Save social drafts for 2026-05-13 family"
- "Push the weekend-guide post to all four platforms"
- "Upload images + caption to socials, but don't share yet"

Do NOT trigger on phrases like "generate the social images" / "write the rednote caption" — those go to `/sg-today-instagram`, `/sg-today-rednote` etc., which are this skill's *upstream*.

## Invocation

```
/sg-today-social-publish [DATE] [THEME]
```

- `DATE` — `YYYY-MM-DD`. Defaults to today's date in SGT.
- `THEME` — one of `week-preview` | `family` | `weekend-essentials` | `next-week` (weekly cadence) or `weekend-guide` (ad-hoc only since the 2026-07-25 trim). Default: `weekend-essentials`.

Example: `/sg-today-social-publish 2026-05-13 family` (the canonical sample directory).

If invoked without args: list available `{date}/{platform}/{theme}/` folders under `apps/scraper/output/social/` (most-recent date first) and ask the user which to publish. Never proceed without explicit date + theme — picking the wrong one would shove last week's events into a draft and the human review step can miss it.

## Inputs

Read from `apps/scraper/output/social/{DATE}/`:

| Platform | Folder | Files used |
|---|---|---|
| Facebook | `facebook/{theme}/` | `caption.md` only. Media reused from `instagram/{theme}/` — the **reel** (`reel-{date}.mp4` / `reel/*.jpg`). |
| Instagram | `instagram/{theme}/` | `caption.md`, and the **1080×1920 reel**: `reel-{date}.mp4` (video; legacy runs before 2026-08-10 used `reel.mp4` — match `reel*.mp4`) + `reel/00-cover.jpg` … `reel/NN.jpg` (the vertical stills). **No top-level `cover.jpg` / `event-*.jpg`** — IG is reel-first now. |
| Threads | `threads/{theme}/` | `caption.md`. **Also attaches** `instagram/{theme}/reel/00-cover.jpg` + `reel/01.jpg` … (vertical stills; Threads supports up to 10 images per post). |
| RedNote | `rednote/{theme}/` | `caption.md`, `cover.jpg`, `event-1.jpg` … `event-8.jpg` — carousel, unchanged. |

> **IG/FB are reel-first (1080×1920).** Instagram and Facebook now publish a **Reel** (`reel-{date}.mp4`), not a 4:5 image carousel. Two consequences for this skill: (1) read media from `instagram/{theme}/reel/` + `reel-{date}.mp4` (legacy runs: `reel.mp4`), not top-level `cover.jpg`/`event-*.jpg`; (2) the IG/FB **web composer cannot upload Reels** (per `docs/marketing/playbooks/social-channel-diagnosis-2026-07.md` — Reel upload needs the Graph API for business accounts). Until a Graph-API Reel-upload path is wired, the CDP web flow can only post the `reel/*.jpg` vertical stills as an image post / carousel or save the date-stamped `reel-{date}.mp4` for manual in-app upload. Flag this to the user rather than silently posting the wrong format.

**Refuse to run** if any of the four `caption.md` files is missing — list the missing paths and exit.

**Warn-and-continue (per platform)** if a cover or event image is missing. That platform's upload uses whatever images do exist.

## Caption parsing

Each platform's `caption.md` has a different structure. Use `scripts/parse_caption.py`:

```bash
python3 .claude/skills/sg-today-social-publish/scripts/parse_caption.py \
    --platform <facebook|instagram|threads|xiaohongshu> \
    --file apps/scraper/output/social/2026-05-13/<platform>/family/caption.md
```

| Platform | What the parser returns |
|---|---|
| facebook | Body under `## Page post` → after `**Body (Page post):**` (hook stripped, group cross-post ignored). |
| instagram | `## Caption` body + blank line + `## Hashtags` body. One blob. |
| threads | `## Threads post …` → after `**Main thread:**`. Reply-bait variants ignored. |
| xiaohongshu | JSON `{"title": "…", "body": "…"}`. **Body must be ≤ 900 chars** (XHS hard limit is 1000, but we cap at 900 to leave headroom for paragraph breaks + 话题 chips that get appended after paste. Field-tested: at ~950+ chars XHS's editor starts dropping `\n` line breaks during paste, producing a wall of text). Hashtags in body are stripped — they are added separately via the platform's 话题 picker. |

For RedNote specifically: caption.md's `## 正文` section often ends with `#tag #tag …`. Strip that final line from the body before pasting; instead pass the tag names as a separate `tags: ["tag1", "tag2"]` array, and use the 话题 button to attach them as real topic chips (see `references/xiaohongshu.md`). Pasted `#tag` text is NOT auto-linked by Xiaohongshu — it stays as gray plain text.

## Per-platform known-good break methods (verified 2026-05-13 — USE THIS, skip the 4-method chain)

We know which break method each platform's editor accepts. **Always pass the single primary method via `smart_paste.py --methods <name>`** rather than running the default 4-method fallback chain — the chain has a fatal interaction with Lexical editors: if `selectAll+delete` between methods silently fails (which Lexical does ~50% of the time), each subsequent method's `insertText` accumulates content, producing 2× / 3× / 4× duplicated captions.

| Platform | Editor | Primary method | Renders as | Fallback chain (if primary fails) |
|---|---|---|---|---|
| Facebook | Lexical | `beforeinputParagraph` | `<br>` inside one `<p>` | `beforeinputParagraph,insertParagraph,innerHTML` |
| Instagram | Lexical | `beforeinputParagraph` | `<br>` inside one `<p>` | `beforeinputParagraph,insertParagraph,innerHTML` |
| Threads | Lexical | `insertLineBreak` (per editor) | per-editor `<br>` — but main+replies are SEPARATE editors via "Add to thread" so most threads have ≤ 3 line breaks each | `insertLineBreak,beforeinputParagraph` |
| Xiaohongshu | Vue contenteditable | `insertParagraph` | real `<p>` block breaks | `insertParagraph,beforeinputParagraph,innerHTML` |

When the platform's editor / framework version is unknown (e.g. a new platform), pass the fallback chain so smart_paste tries the methods in priority order. When known: pass primary only — it's faster and avoids accumulation if something glitches.

## Pasting captions — newlines matter (use the smart_paste gate)

All four platforms use Lexical / Draft-style contenteditable editors. Each Lexical build responds differently to break commands:
- Sometimes `insertLineBreak` creates `<br>` and `innerText` shows `\n`. Sometimes it silently no-ops.
- Sometimes `insertParagraph` creates a new `<p>` block. Sometimes it silently no-ops.
- A single `execCommand('insertText', false, multilineText)` **always strips `\n`** — never pass a multi-line string in one call.

The bundled `scripts/smart_paste.py` emits a self-checking JS expression that tries 4 break methods in order, stops at the first one that produces ≥ 80% of the expected newline count, and returns a JSON object `{method, len, nl, expected, sample}` so the orchestrator can verify before continuing.

Use it like this for every caption-paste:

```bash
python3 .claude/skills/sg-today-social-publish/scripts/smart_paste.py \
    --selector '[role=dialog] [contenteditable=true][aria-label*=caption]' \
    --text-file /tmp/sgp-{date}/ig.txt \
    > /tmp/sgp-{date}/ig-paste.js

curl -s -X POST "http://localhost:3456/eval?target=$T" \
    --data-binary @/tmp/sgp-{date}/ig-paste.js
```

The four methods tried, in order:
1. `execCommand('insertLineBreak')` — `<br>` style
2. `execCommand('insertParagraph')` — new `<p>` block
3. `dispatchEvent(InputEvent('beforeinput', {inputType:'insertParagraph'}))` — Lexical's internal handler path
4. `dispatchEvent(InputEvent('beforeinput', {inputType:'insertLineBreak'}))` — same path, `<br>` style

Before each method retry the script clears the editor with `selectAll`+`delete`. Each retry only fires if the previous method came back below the 80% newline-count threshold.

The orchestrator MUST treat the script's return value as a **gate**:

- If `nl >= floor(expected*0.8)` → continue to next step.
- If all four methods produced `nl < expected*0.8`, the paste failed. Surface to the user as `[x] {Platform} — newline paste failed (method=X tried, nl=N, expected=M); please paste manually` and continue with the next platform.

Why the 80% threshold rather than exact match: emoji + CJK chars sometimes contribute extra `\n` via internal normalization, and blank lines between paragraphs occasionally collapse — 80% catches "all paragraph breaks present" while tolerating that fuzz.

Always use `smart_paste.py` for caption-sized content; never paste captions ad-hoc. The script's IIFE is synchronous (no `await`) because the CDP proxy throws `CDP 命令超时` on async eval payloads above ~1KB.

`ClipboardEvent('paste', ...)` with a synthetic `DataTransfer` is rejected by these editors because `isTrusted` is `false` on synthetic events — that's why we go through `beforeinput` instead, which Lexical accepts even without `isTrusted`.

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

The four target accounts must already be logged in inside the user's daily Chrome — this skill does NOT log in.

## Orchestration flow

For one invocation:

1. **Resolve args** — DATE + THEME (defaults applied).

2. **Verify inputs** — print `[ok]` / `[missing]` table for all platforms. Refuse if any caption.md is missing.

3. **Capture user's existing tabs** via `/targets` — record their `targetId`s as off-limits. Never operate on them; only operate on tabs created by this skill's `/new` calls.

4. **Display the 温馨提示** + verify CDP proxy health.

5. **Pre-flight all platforms** (don't open browsers yet — fail fast on caption parsing):
   - Parse FB / IG / Threads captions to `/tmp/sgp-{date}/{fb,ig,th}.txt`.
   - Parse XHS caption to `/tmp/sgp-{date}/xhs.json` with `{title, body, tags}` where body has hashtags stripped to a separate tags array.
   - **If XHS body > 900 chars after stripping hashtags, trim from the end** (drop the last `📌 收藏…` / `更多活动 👉` lines first; never truncate mid-sentence). The 900-char ceiling is below XHS's 1000-char hard limit and leaves room for paragraph break overhead — at ≥ 950 chars the editor empirically drops `\n` during paste and renders the body as a wall of text. The upstream `/sg-today-rednote` generator should also clamp 正文 to 900 to avoid the post-strip trim.

6. **For each platform sequentially [Facebook → Instagram → Threads → RedNote]**:
   - Read the per-platform reference (`references/{platform}.md`).
   - Open a new CDP tab via `/new?url=…`.
   - Walk the platform-specific flow.
   - Leave the tab open at the final review state.
   - Print one line summary.

   Failure on one platform must NOT cancel the others. Continue with the next.

7. **Final summary** — print one line per platform with status, tab ID, and source path.

## Per-platform target states

| Platform | Best state we can reach | Why |
|---|---|---|
| Facebook | Composer with images + caption, audience set to most-restricted available, Post settings screen | FB Pages have NO inline "Save as draft" since the modern composer. Workaround: set audience to "Reach restricted" if available, OR leave at Post settings so user can manually Schedule for future. Drafts proper live in Meta Business Suite at `business.facebook.com`, which we may navigate to as a future enhancement. |
| Instagram | Composer at Caption step with images + caption + location, "Share" button visible but NOT clicked | IG has no draft API. We use Original aspect ratio (preserves whatever our generated slides render at), and attach `Singapore` location so the post is geo-tagged. |
| Threads | Composer with image attached + body pasted | Threads has no draft API. Image attached first (Threads supports up to 10 images per post — we attach the IG cover image), then body. |
| RedNote | `[✓] Draft saved` in 草稿箱 | XHS has native drafts via the "暂存离开" button. Hashtags become real 话题 chips via the "话题" button, not pasted as text. We also tick 原创声明 before saving so the draft carries the original-content flag. |

## Per-platform details

Each platform's exact button discovery, click sequence, and known gotchas live in `references/`:

| File | Read when |
|---|---|
| `references/facebook.md` | Before the Facebook flow |
| `references/instagram.md` | Before the Instagram flow |
| `references/threads.md` | Before the Threads flow |
| `references/xiaohongshu.md` | Before the RedNote flow |

## Safety rules — these always hold

- **Never click Share / Publish / 发布 / Post.** Stop at draft, or at the composer with everything pre-filled.
- **Never close a tab that wasn't opened by this skill.** Capture user's tabs at the start via `/targets`.
- **Never auto-confirm a destructive dialog.** If asked "Replace existing draft?" / "Discard changes?", surface to the user and wait.
- **Never log in.** If a platform shows a login screen, stop with `[x] {Platform} — login required` and continue.
- **If a flow fails** (image upload stalls, button selector not found, unexpected modal), stop on that platform and continue with the next. One line of failure context to stdout.

## Pasting via the CDP /eval API

The proxy's `/eval` accepts a single JS expression in the POST body. To paste captions that contain CJK, emoji, newlines, and quotes, build the JS string in Python with `json.dumps()` and POST as a file via `--data-binary`:

```bash
python3 -c "
import json
with open('/tmp/sgp-{date}/ig.txt') as f: text = f.read().strip()
js = (
    '(()=>{const el=document.querySelector(\"[role=dialog] [contenteditable=true][aria-label*=caption]\");'
    'el.focus();'
    'const lines=' + json.dumps(text.split('\\n')) + ';'
    'for(let i=0;i<lines.length;i++){'
    '  if(lines[i])document.execCommand(\"insertText\",false,lines[i]);'
    '  if(i<lines.length-1)document.execCommand(\"insertLineBreak\");'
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

Before running this skill against live accounts, verify caption parsing first (no browser):

```bash
for p in facebook instagram threads xiaohongshu; do
  echo "=== $p ==="
  python3 .claude/skills/sg-today-social-publish/scripts/parse_caption.py \
    --platform $p \
    --file apps/scraper/output/social/2026-05-13/${p/xiaohongshu/rednote}/family/caption.md
  echo
done
```

If the parser output looks wrong, fix the upstream caption generator before running the publish flow.

## Reference: sample input directory

`apps/scraper/output/social/2026-05-13/` is the canonical sample. Structure:

```
2026-05-13/
├── facebook/family/caption.md
├── instagram/family/{caption.md, reel/00-cover.jpg, reel/01..NN.jpg, reel-{date}.mp4, post.json}
├── threads/family/caption.md
└── rednote/family/{caption.md, cover.jpg, event-1..8.jpg, post.json}
```

## Output to the user

Final agent reply should be terse:

1. The 温馨提示 (verbatim)
2. `[ok]/[missing]` file inventory for all four platforms
3. One progress line as each platform starts (e.g. `→ Facebook: opening composer…`)
4. The final summary block listing per-platform status + tab IDs + source path

No verbose mid-flow narration. The user is watching the browser tabs already.

## Field-validated lessons (from 2026-05-13 live runs)

These are written-down so the next run skips the trial-and-error:

1. **FB Page modern composer has NO "Save as draft" option** in the inline UI — only Schedule for later and Publish now. Inline drafts moved to Meta Business Suite. The skill's strategy: leave at Post settings with audience picker open; the user decides whether to Schedule for far future (effectively a draft) or use Meta Business Suite separately.
2. **FB / IG / Threads Lexical editors are hostile to programmatic editing.** `execCommand('insertText', multilineText)` always strips `\n`. `execCommand('insertLineBreak')` and `execCommand('insertParagraph')` are often silent no-ops. `execCommand('selectAll')`+`delete` also occasionally fails to clear content (re-paste then doubles the editor content!). The only reliable approach is `smart_paste.py` which tries 4 methods and verifies newline count. **Always use it; never paste captions ad-hoc.**
3. **IG New post is a hover-popover sub-menu**, not a direct button. `.click()` on the sidebar icon doesn't open it — must use `/clickAt` (CDP `Input.dispatchMouseEvent`), then the popover shows "Post / Live video / Ad" sub-items. Click "Post" via `/clickAt` again. The popover can fail to open on first attempt; clicking another sidebar icon (e.g. "Home") then back to "New post" reliably opens it.
4. **IG hashtags do NOT go in the caption.** The parser returns Caption only; hashtags go in the first comment after publishing (IG ranks first-comment hashtags identically). Surface the hashtag string to the user in the final summary so they can paste it manually.
5. **IG `Add Location` typed value won't trigger autocomplete from synthetic input events.** Set the value via the native setter to pre-fill, but the user must click the field manually to see the dropdown. Document this limit in the summary.
6. **Threads has native draft via Cancel→Save flow.** Add to thread builds the chain editor-by-editor (each new editor is the last `[contenteditable=true]` in the dialog). Click "Cancel" — Threads pops a "Save to drafts?" alert dialog with [Save / Don't save / Cancel] buttons. Click Save → `Draft saved` toast → composer closes.
7. **XHS body — hard limit 1000 chars, working ceiling 900 chars.** Above 1000 the form rejects 暂存离开 (silent no-op). Between 900–1000 the editor empirically drops paragraph breaks during paste, producing a wall of text with zero `\n` (this matches the FB/IG Lexical-single-paragraph failure mode and is observed even when smart_paste reports success). **Always clamp to ≤ 900** before paste — both in the upstream `/sg-today-rednote` generator and in the publish skill's pre-flight trim. Verify draft save by checking `草稿箱(N)` counter increments OR body contains "保存成功".
8. **XHS draft button is "暂存离开".**
9. **XHS hashtags need the 话题 picker** to become real topic chips. Pasted `#tag` plain text is NOT auto-linked. The inline `#tag` flow has THREE stages: (1) type ` #tag` via execCommand (editor wraps it in a `<span class="suggestion">` placeholder); (2) **place the Selection cursor INSIDE the suggestion span at its text-node end** — this is what triggers the tippy-box dropdown to appear (cursor-position-inside-span is the trigger, not the typing itself); (3) click the `.item.is-selected` (default-highlighted first item) inside `.tippy-box` via `/clickAt` — native `el.click()` is silently ignored because tippy.js requires real CDP `Input.dispatchMouseEvent`. Skipping Stage 2 leaves the text as a gray `<span class="suggestion">` placeholder (NOT a real chip), and the XHS recommendation engine ignores it. See `references/xiaohongshu.md` "Path A — inline `#` trigger" for the full 3-stage click loop with Python code.
10. **XHS 原创声明 (original content declaration)** is a custom Vue switch in the publish form. Clicking the switch opens a confirmation **modal** with a checkbox ("我已阅读并同意《原创声明须知》") and a "声明原创" confirm button. Tick the modal's checkbox via `/clickAt` (the visible target is `.d-checkbox.d-checkbox-main-label`; the native `<input type=checkbox>` is hidden), then click the now-enabled "声明原创" button. If you skip the modal, the switch silently reverts when 暂存离开 saves the draft and the original-content flag is lost. See `references/xiaohongshu.md` "Tick 原创声明" for the full step-by-step click sequence.
11. **XHS tab-switch must target the span's immediate parentElement div**, not the span itself and not `closest('div')` (which jumps to an off-screen ancestor at `top: -9934px`). Test with `getBoundingClientRect().top > 0 && < 200` to pick the on-screen tab.
12. **Tabs may close unexpectedly** if the user clicks on them in their daily Chrome (the proxy treats them as user-owned afterward). Always re-verify `/info?target=$T` returns non-empty before each step. If the tab is gone, mark the platform as `[x] tab closed mid-flow` and continue with the next.
