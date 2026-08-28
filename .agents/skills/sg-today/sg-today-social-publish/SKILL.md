---
name: sg-today-social-publish
description: Publish pre-generated SG Today social posts to Xiaohongshu (RedNote) by walking the rendered carousel images + caption through the platform's web composer using CDP browser automation. Always stops at the saved draft — NEVER auto-publishes. Reads from `apps/scraper/output/social/{date}/rednote/{theme}/`. Use whenever the user wants to "publish today's social post", "push to RedNote", "save the 小红书 draft", "upload the weekend-guide post to 小红书", or any phrasing that means "take the rendered post.json + images + caption.md and put them into the platform's UI for human review". **Instagram is NOT handled here** — IG reels publish automatically through `/sg-today-ig-schedule` and the Cloudflare worker; route any IG request there. **Facebook and Threads are NOT handled here either** — their captions are still generated upstream but are posted by hand. Depends on the `web-access` skill for CDP control and assumes the RedNote account is already logged into the user's daily Chrome.
---

# SG Today — Social Publish (Draft Mode)

Automates the "last mile" of social posting: takes the already-generated carousel images and caption for one date + theme and walks them into Xiaohongshu's composer, then saves a native draft. **Always stops at a state the user can review** — the draft sits in 草稿箱 until a human publishes it.

## Why this skill exists

We already produce images + captions deterministically (`/sg-today-instagram`, `/sg-today-rednote`, etc.). The remaining manual work — open the browser, upload nine images, paste the right caption section, attach the 话题 chips, click "暂存离开" — is repetitive, error-prone (wrong theme, wrong date, hashtags dropped as gray plain text), and burns human attention on every post day. This skill collapses that into one command while preserving the human review at the final publish step.

Two platforms left this flow:

- **Instagram** (2026-08-26) — its reels now publish unattended via `/sg-today-ig-schedule`, because the web composer cannot upload a Reel at all.
- **Facebook + Threads** (2026-08-28) — removed from the automation. Their `caption.md` files are still generated upstream by `/sg-today-weekly-batch` Phase C, but posting them is a manual copy-paste. FB's modern Page composer has no inline draft, and Threads' Lexical editor needed the fragile multi-editor "Add to thread" chain — neither was worth the automation surface.

The native draft is the safety net: a human always confirms before anything is public.

## When to invoke

Trigger on phrases like:

- "Publish today's post to RedNote / 小红书"
- "Save the social draft for 2026-05-13 family"
- "Push the weekend-guide post to 小红书"
- "Upload images + caption to 小红书, but don't publish yet"

Do NOT trigger on phrases like "generate the social images" / "write the rednote caption" — those go to `/sg-today-rednote`, which is this skill's *upstream*. Requests aimed at Instagram go to `/sg-today-ig-schedule`. Requests aimed at Facebook or Threads have no automation — say so and point the user at the generated `caption.md` to copy by hand.

## Invocation

```
/sg-today-social-publish [DATE] [THEME]
```

- `DATE` — `YYYY-MM-DD`. Defaults to today's date in SGT.
- `THEME` — one of `week-preview` | `family` | `weekend-essentials` | `next-week` (weekly cadence) or `weekend-guide` (ad-hoc only since the 2026-07-25 trim). Default: `weekend-essentials`.

Example: `/sg-today-social-publish 2026-05-13 family` (the canonical sample directory).

If invoked without args: list available `{date}/rednote/{theme}/` folders under `apps/scraper/output/social/` (most-recent date first) and ask the user which to publish. Never proceed without explicit date + theme — picking the wrong one would shove last week's events into a draft and the human review step can miss it.

## Inputs

Read from `apps/scraper/output/social/{DATE}/`:

| Platform | Folder | Files used |
|---|---|---|
| RedNote | `rednote/{theme}/` | `caption.md`, `cover.jpg`, `event-1.jpg` … `event-8.jpg` — carousel. |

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
| xiaohongshu | JSON `{"title": "…", "body": "…"}`. **Body must be ≤ 900 chars** (XHS hard limit is 1000, but we cap at 900 to leave headroom for paragraph breaks + 话题 chips that get appended after paste. Field-tested: at ~950+ chars XHS's editor starts dropping `\n` line breaks during paste, producing a wall of text). Hashtags in body are stripped — they are added separately via the platform's 话题 picker. |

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
   - Walk the platform-specific flow.
   - Leave the tab open at the saved-draft state.
   - Print one line summary.

7. **Final summary** — status, tab ID, and source path.

## Target state

| Platform | Best state we can reach | Why |
|---|---|---|
| RedNote | `[✓] Draft saved` in 草稿箱 | XHS has native drafts via the "暂存离开" button. Hashtags become real 话题 chips via the "话题" button, not pasted as text. We also tick 原创声明 before saving so the draft carries the original-content flag. |

## Platform details

The exact button discovery, click sequence, and known gotchas live in `references/`:

| File | Read when |
|---|---|
| `references/xiaohongshu.md` | Before the RedNote flow |

## Safety rules — these always hold

- **Never click 发布 / Publish.** Stop at the saved draft.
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
2. **XHS body — hard limit 1000 chars, working ceiling 900 chars.** Above 1000 the form rejects 暂存离开 (silent no-op). Between 900–1000 the editor empirically drops paragraph breaks during paste, producing a wall of text with zero `\n` (observed even when smart_paste reports success). **Always clamp to ≤ 900** before paste — both in the upstream `/sg-today-rednote` generator and in the publish skill's pre-flight trim. Verify draft save by checking `草稿箱(N)` counter increments OR body contains "保存成功".
3. **XHS draft button is "暂存离开".**
4. **XHS hashtags need the 话题 picker** to become real topic chips. Pasted `#tag` plain text is NOT auto-linked. The inline `#tag` flow has THREE stages: (1) type ` #tag` via execCommand (editor wraps it in a `<span class="suggestion">` placeholder); (2) **place the Selection cursor INSIDE the suggestion span at its text-node end** — this is what triggers the tippy-box dropdown to appear (cursor-position-inside-span is the trigger, not the typing itself); (3) click the `.item.is-selected` (default-highlighted first item) inside `.tippy-box` via `/clickAt` — native `el.click()` is silently ignored because tippy.js requires real CDP `Input.dispatchMouseEvent`. Skipping Stage 2 leaves the text as a gray `<span class="suggestion">` placeholder (NOT a real chip), and the XHS recommendation engine ignores it. See `references/xiaohongshu.md` "Path A — inline `#` trigger" for the full 3-stage click loop with Python code.
5. **XHS 原创声明 (original content declaration)** is a custom Vue switch in the publish form. Clicking the switch opens a confirmation **modal** with a checkbox ("我已阅读并同意《原创声明须知》") and a "声明原创" confirm button. Tick the modal's checkbox via `/clickAt` (the visible target is `.d-checkbox.d-checkbox-main-label`; the native `<input type=checkbox>` is hidden), then click the now-enabled "声明原创" button. If you skip the modal, the switch silently reverts when 暂存离开 saves the draft and the original-content flag is lost. See `references/xiaohongshu.md` "Tick 原创声明" for the full step-by-step click sequence.
6. **XHS tab-switch must target the span's immediate parentElement div**, not the span itself and not `closest('div')` (which jumps to an off-screen ancestor at `top: -9934px`). Test with `getBoundingClientRect().top > 0 && < 200` to pick the on-screen tab.
7. **Tabs may close unexpectedly** if the user clicks on them in their daily Chrome (the proxy treats them as user-owned afterward). Always re-verify `/info?target=$T` returns non-empty before each step. If the tab is gone, mark the flow as `[x] tab closed mid-flow` and stop.
