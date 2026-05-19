# Xiaohongshu (RedNote) publish flow

Start URL: `https://creator.xiaohongshu.com/publish/publish?source=official`
(Do NOT use `/new/note-manager` — that's the draft inbox, not the upload form.)

Caption source: `apps/scraper/output/social/{DATE}/rednote/{theme}/caption.md` — parser returns JSON `{"title": "…", "body": "…"}`. The body section in caption.md typically ends with a `#tag1 #tag2 …` line. **Strip that line from the body before pasting** and extract the tags into a separate array — they're attached via the 话题 button as real topic chips (see "Tags → 话题 chips" below).

Image source: `apps/scraper/output/social/{DATE}/rednote/{theme}/` — `cover.png` + `event-1.png` … `event-8.png` (9 files; cover first → becomes slide 1).

## Native draft exists — but with rules

XHS has a real "Save as Draft" feature. The button is labeled **"暂存离开"** (Save and Leave), NOT "存草稿" as older docs claimed. After a successful save:
- The 草稿箱 sidebar counter (e.g. `草稿箱(0)` → `草稿箱(1)`) increments
- A success toast `保存成功` flashes
- The page may navigate to `/publish/publish?...&from=tab_switch`
- The draft appears in the 图文笔记 tab of the 草稿箱 panel

Drafts are stored in the **browser's local storage**, not on Xiaohongshu's server. The on-screen warning reads: "草稿存储于当前使用的浏览器本地，在清除浏览器数据时会被删除；图文笔记最多支持保存100篇草稿，超出后将默认删除最后一篇草稿". Surface this to the user in the final summary so they know not to clear browser data before reviewing.

## Hard limits (verified 2026-05-13)

- **Title:** ~20 CJK chars max. Truncated silently if longer.
- **Body:** **hard limit 1000 chars, working ceiling 900 chars.** The form shows a `<n>/1000` counter that turns red when over the hard limit. The 暂存离开 button stays visually enabled but **clicking it is a silent no-op when over the hard limit** — verify the 草稿箱 counter increments to confirm success. The 900-char ceiling matters because **between 900 and 1000 chars XHS's contenteditable empirically drops paragraph breaks during paste**, producing a wall of text with zero `\n` (field-verified 2026-05-13: 912-char stripped body → 1028 chars with tags, 0 newlines in rendered output despite line-by-line insertLineBreak). Cap upstream and via pre-flight trim at 900.

If the parsed body is > 900 chars after stripping the hashtag line, trim from a natural boundary (e.g. drop the trailing `📌 收藏…` / `更多活动 👉` lines) rather than mid-sentence. The upstream `/sg-today-rednote` caption generator should output 正文 ≤ 900 chars by design — that's the cleanest path; the publish-side trim is a defensive fallback.

## High-level flow (verified 2026-05-13)

1. **Open the publish URL** in a new CDP tab. Wait for page load + hydration (3–5s).
2. **Switch to the 图文 tab.** The page defaults to "上传视频" (Upload Video). The "上传图文" tab is at the top. There are multiple DOM elements with text "上传图文" — including off-screen duplicates at e.g. `top: -9934px`. Filter by `getBoundingClientRect().top > 0` to find the visible one. Click via `/clickAt` on the inner `<span>` (more precise than the `<div>` wrapper).
3. **Upload 9 images** to `input[type=file][accept*=jpg]` (the visible multi-file image input that appears after the tab switch).
4. **Wait ~8s** for thumbnail rendering. Expect `document.querySelectorAll('img').length` to jump significantly (typically +9 new thumbs).
5. **Set the title** via the native-setter trick (Vue v-model requires native events, not direct `.value=` assignment).
6. **Paste the body** (without trailing hashtag line) line-by-line.
7. **Attach tags via 话题 button** — for each hashtag from the stripped line, open the 话题 picker, type the tag, select from autocomplete. Each tag becomes a real `#话题名#` chip in the body.
8. **Tick 原创声明** (Original Content Declaration): click the switch → handle the confirmation modal (tick the modal's checkbox via `/clickAt`, then click "声明原创" confirm button). New 2026-05-19 — clicking the switch alone no longer commits the flag; the modal must be accepted.
9. **Verify body length ≤ 900** (working ceiling, not the 1000 hard limit — see "Hard limits"). If over, trim before saving.
10. **Click 暂存离开**. Wait 3s.
11. **Confirm draft saved:** check `草稿箱(N)` counter incremented OR find `保存成功` toast OR find the draft listed in 图文笔记 tab of 草稿箱 panel.

## Element discovery

Vue-based DOM. Use semantic Chinese text matchers. Single-line eval payloads only (multi-line silently returns undefined per web-access site-pattern notes).

```js
JSON.stringify([...document.querySelectorAll('button,input,textarea,[contenteditable=true]')]
  .filter(el => el.offsetParent)
  .slice(0, 20)
  .map(el => ({tag: el.tagName.toLowerCase(), type: el.type, placeholder: el.placeholder, text: (el.innerText||'').slice(0,30), ce: el.contentEditable})))
```

Useful markers (verified):
- `input[type=text]` with `placeholder.includes('标题')` — title field
- `[contenteditable=true]` (first visible) — body editor
- Buttons: `话题`, `用户`, `表情`, `暂存离开` (save draft), `发布` (NEVER click)

## Switching tabs

```bash
# Find the visible (on-screen) "上传图文" element
curl -s -X POST "http://localhost:3456/eval?target=$T" --data-raw '(()=>{const all=[...document.querySelectorAll("span")].filter(el=>el.offsetParent&&(el.innerText||"").trim()==="上传图文");const visible=all.find(el=>{const r=el.getBoundingClientRect();return r.left>0&&r.top>0&&r.top<200});if(!visible)return"NOVIS";visible.setAttribute("data-sgp-tab","1");return"OK"})()'

curl -s -X POST "http://localhost:3456/clickAt?target=$T" --data-raw 'span[data-sgp-tab="1"]'
```

After switching, verify the image-accept file input is present:
```js
[...document.querySelectorAll('input[type=file]')].some(i => i.accept.includes('jpg'))
```

## Image upload

```bash
curl -s -X POST "http://localhost:3456/setFiles?target=$T" -d '{
  "selector": "input[type=file][accept*=jpg]",
  "files": [
    "/abs/path/rednote/family/cover.png",
    "/abs/path/rednote/family/event-1.png",
    "...",
    "/abs/path/rednote/family/event-8.png"
  ]
}'
```

Wait 5–10s for thumbnails. The form auto-reveals title + body fields after upload completes.

## Setting the title (Vue native-setter pattern)

```python
import json
title = data['title']
js = (
    "(()=>{const el=[...document.querySelectorAll('input[type=text]')].find(i=>i.placeholder&&i.placeholder.includes('标题'));"
    "if(!el)return'NOTITLE';"
    "el.focus();"
    "const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;"
    "setter.call(el," + json.dumps(title) + ");"
    "el.dispatchEvent(new Event('input',{bubbles:true}));"
    "el.dispatchEvent(new Event('change',{bubbles:true}));"
    "return 'VALUE:'+el.value"
    "})()"
)
```

Directly setting `el.value = title` doesn't trigger Vue's reactive update — the native setter trick (and dispatching both `input` + `change`) is required.

## Pasting body — use smart_paste.py with `--methods insertParagraph`

After stripping the trailing hashtag line and trimming to ≤ 900 chars, paste via `smart_paste.py` with **`--methods insertParagraph`** — XHS's Vue contenteditable accepts `execCommand('insertParagraph')` and creates real `<p>` block breaks (verified 2026-05-13 run 3: 888-char body → 37 `<p>` blocks + 9 `<br>`, "perfect" match on first method).

**XHS specifically REJECTS `insertLineBreak`** (this is why previous runs produced 0 `\n` walls of text). `insertParagraph` is the only execCommand variant it honors. The 5th `innerHTML` method is a deeper fallback if `insertParagraph` ever stops working.

```bash
# After title is set + body trimmed + hashtag-line stripped:
python3 .claude/skills/sg-today-social-publish/scripts/smart_paste.py \
    --selector '[contenteditable=true]' \
    --methods insertParagraph \
    --text-file /tmp/sgp-{date}/xhs-body.txt \
    > /tmp/sgp-{date}/xhs-paste.js
curl -s -X POST "http://localhost:3456/eval?target=$T" --data-binary @/tmp/sgp-{date}/xhs-paste.js
# smart_paste returns the perfect-match JSON directly here — XHS's textContent is
# more reliable than FB/IG so the mid-render-probe issue doesn't bite. But the
# orchestrator should still verify with a separate probe to be safe:
sleep 2
curl -s -X POST "http://localhost:3456/eval?target=$T" --data-raw \
    '(()=>{const e=[...document.querySelectorAll("[contenteditable=true]")].filter(x=>x.offsetParent)[0];return JSON.stringify({tC:e.textContent.length,p:e.querySelectorAll("p").length,br:e.querySelectorAll("br").length})})()'
# Expect tC close to source body length, p ≈ paragraph count (the body's primary segmentation).
# Fallback if primary fails: --methods insertParagraph,beforeinputParagraph,innerHTML
```

The `[contenteditable=true]` selector grabs XHS's body editor (it's the only visible contenteditable on the publish page after switching to 上传图文 tab). Use `.filter(e=>e.offsetParent)` if there are multiple matches — pick the first visible one.

**Why we don't use the 4-method default chain on XHS:** see SKILL.md "Per-platform known-good break methods" — the chain has a fatal interaction with Lexical's silent-clear-failure that produces N× accumulation. XHS isn't Lexical but the principle holds: once we know the right method, use it directly.

## Tags as 话题 chips — must use the picker

Pasted `#tag` plain text is NOT auto-linked. Real 话题 chips only come from the picker. Two paths work; **the skill uses Path A (在编辑器里输入 `#` 触发 inline autocomplete)** because it's faster than re-opening the picker modal per tag.

### Path A — inline `#` trigger in the body editor (preferred)

**Updated flow 2026-05-19**: the path has THREE stages, not two. Typing `#tag` only produces a `<span class="suggestion">#tag</span>` editor decoration (a temporary placeholder). The real `tippy-box` topic dropdown only appears when the **cursor is placed INSIDE the suggestion span's text node at its end** — XHS uses cursor-position-within-suggestion-span as the trigger. Then click the `.item.is-selected` (first / default-highlighted) inside the `tippy-box` to commit the real `<a data-topic="…">` chip.

Old approach (just `sug[0].click()` after typing) produces an `ENTER_FALLBACK` and leaves the text as plain gray `#tag` — XHS recommendation engine ignores plain-text hashtags.

After body paste, position cursor at the END of the editor, then iterate each tag through 3 stages:

```python
import json, urllib.request, time, os

TID = os.environ['XHS']
tags = ["新加坡周末", "新加坡演唱会", "新加坡攻略", ...]  # from caption.md hashtag line

def post(body):
    req = urllib.request.Request(f'http://localhost:3456/eval?target={TID}',
                                 data=body.encode('utf-8'), method='POST')
    return urllib.request.urlopen(req).read().decode()

def click_at(selector):
    req = urllib.request.Request(f'http://localhost:3456/clickAt?target={TID}',
                                 data=selector.encode('utf-8'), method='POST')
    return urllib.request.urlopen(req).read().decode()

# Position cursor at end of editor (one-time)
post("(()=>{const e=[...document.querySelectorAll('[contenteditable=true]')].filter(x=>x.offsetParent)[0];e.focus();const s=window.getSelection();const r=document.createRange();r.selectNodeContents(e);r.collapse(false);s.removeAllRanges();s.addRange(r);return 'AT_END'})()")

for tag in tags:
    # Stage 1 — Type ' #tag' via execCommand. Editor wraps it in a
    # <span class="suggestion"> decoration but the tippy-box dropdown
    # does NOT yet appear.
    post(
        "(()=>{const e=[...document.querySelectorAll('[contenteditable=true]')].filter(x=>x.offsetParent)[0];"
        "e.focus();"
        "document.execCommand('insertText',false,' #" + tag + "');"
        "return 'TYPED:'+e.innerText.length})()"
    )
    time.sleep(0.5)

    # Stage 2 — Place Selection cursor INSIDE the suggestion span at its
    # text-node end. THIS is what triggers the tippy-box topic dropdown
    # to appear (with XHS server-fetched suggestions like "#新加坡
    # 67.5亿人浏览" / "#新加坡留学" / etc.).
    post(
        "(()=>{const e=[...document.querySelectorAll('[contenteditable=true]')].filter(x=>x.offsetParent)[0];"
        "const sug=document.querySelector('span.suggestion');"
        "if(!sug)return'NO_SUG';"
        "const txt=sug.firstChild;"
        "if(!txt)return'NO_TXT';"
        "e.focus();"
        "const s=window.getSelection();"
        "const r=document.createRange();"
        "r.setStart(txt,txt.length);"  # cursor INSIDE span at end of '#tag'
        "r.collapse(true);"
        "s.removeAllRanges();"
        "s.addRange(r);"
        "return 'CURSOR_IN_SUG'})()"
    )
    time.sleep(1.5)  # debounce + server fetch — under 1s returns no items

    # Stage 3 — Click the first .item.is-selected inside .tippy-box.
    # This is the most-matched topic (typically the tag itself with the
    # post-count tail "67.5亿人浏览"). MUST use /clickAt (CDP real mouse) —
    # native el.click() is silently ignored by tippy.js dropdowns.
    post(
        "(()=>{const item=document.querySelector('.tippy-box .item.is-selected, .tippy-box .item');"
        "if(!item)return'NO_ITEM';"
        "item.setAttribute('data-sgp-topic','1');"
        "return 'TAGGED'})()"
    )
    r = click_at('[data-sgp-topic="1"]')
    print(f"{tag} → {r.strip()}")
    time.sleep(0.6)

# Verification — count real <a data-topic> chips (NOT span.suggestion which is the
# uncommitted decoration). A real chip looks like:
# <a class="...topic" contenteditable="false" data-topic='{"id":"...","name":"新加坡"}'>
#   #新加坡<span class="content-hide">[话题]#</span>
# </a>
probe = post("(()=>{const e=[...document.querySelectorAll('[contenteditable=true]')].filter(x=>x.offsetParent)[0];"
             "return JSON.stringify({chips:e.querySelectorAll('a[data-topic]').length,"
             "stillSuggSpan:e.querySelectorAll('span.suggestion').length,"
             "bodyLen:e.innerText.length})})()")
print(probe)
# Expect: chips == len(tags), stillSuggSpan == 0
```

**Why Stage 2 (cursor-in-suggestion) is mandatory**:
- The `<span class="suggestion">` is an editor-internal decoration ProseMirror adds when it sees `#xxx`. It's purely visual — the data layer is still just text.
- The tippy.js topic-suggestion dropdown is a separate floating panel that XHS attaches to the suggestion span via `tippy.show()` triggered by selectionchange events.
- When `insertText` types `#tag`, the cursor lands AFTER the span by default (in the parent `<p>`'s text node) — outside the span's scope. tippy doesn't fire.
- Setting `Range.setStart(textNode, textNode.length)` where `textNode` is the span's firstChild puts the cursor INSIDE the span at the very end. tippy detects this and shows the dropdown ~700ms later (server fetch).

**Why Stage 3 uses `/clickAt` not `el.click()`**:
- The tippy-box renders via tippy.js (https://atomiks.github.io/tippyjs/) which listens for **real pointer events** (`Input.dispatchMouseEvent` in CDP) and ignores synthetic `.click()`.
- The `data-sgp-topic` attribute attached to `.item.is-selected` survives the `/clickAt` because the tippy-box DOM isn't managed by ProseMirror (which would re-render and strip foreign attributes). Tagging the item BEFORE the click is safe.
- The first item carries class `is-selected` — that's the default-highlighted result (typically `#{exact_tag} {post_count}` if the tag exists, or `#{exact_tag}` as create-new if it doesn't). The selector `.item.is-selected, .item` picks the highlighted one if present, otherwise the first item.

**Tunables verified to matter (2026-05-19)**:
- 0.5s wait after Stage 1 (type) — gives ProseMirror time to create the suggestion span.
- 1.5s wait after Stage 2 (cursor in span) — tippy.js debounce (~200ms) + XHS server fetch (~700ms) + render. Under 1s returns an empty dropdown.
- 0.6s wait after Stage 3 (clickAt) — gives ProseMirror time to swap the suggestion span for the real `<a data-topic>` chip.
- Don't insert a `space` after each tag — that breaks the suggestion span and drops the decoration. Subsequent tag typing starts fresh from the new `#`.

**Cap at 10 tags max.** XHS posts work best with 5–8 relevant topics; 10+ looks spammy and may reduce reach.

### Path B — dedicated `话题` button (fallback)

If Path A's autocomplete fails to surface (XHS sometimes blocks autocomplete for accounts that look automated), the toolbar has a `话题` button below the body editor. Click it; XHS opens a topic-picker modal/popover with a search input. Type the tag, wait, click the result. Same loop, different entry point. Use this only when Path A returns `ENTER_FALLBACK` for >3 consecutive tags (signals autocomplete is broken).

### Why we can't paste `#tag` text as-is

Even if `#tag` text in the body LOOKS visually like a hashtag (red colored on some XHS clients), the underlying DOM is just a `<span data-text=...>` with no `data-topic-id` attribute. XHS's recommendation engine treats real chips (which carry a `data-topic-id` or similar) very differently from plain text — only the chip-version surfaces in topic feeds and search.

So the picker step is **non-optional** for posts that depend on topic distribution. If we skip it, the post still publishes but its 话题 line shows as gray text and doesn't get topic-tagged.

### Where the tags come from

The parsed `xhs.json` body's last line typically holds `#新加坡周末 #新加坡演唱会 …`. The orchestrator MUST:
1. Strip that line from the body before paste (see "Pasting body" above).
2. Split the line into individual `tag` strings (drop leading `#`, trim whitespace).
3. Run the loop above to insert each as a real chip.

The upstream caption generator (`/sg-today-rednote`) should also output a structured `tags: ["xxx", "yyy"]` array in `post.json` so the orchestrator can read tags from there directly without re-parsing the body text — that's a future enhancement (current skill version still parses from the body line for resilience).

## Tick 原创声明 (Original Content Declaration)

**Updated flow 2026-05-19**: clicking the 原创声明 switch now pops a confirmation **modal** with a checkbox + "声明原创" confirm button. The old "click the switch and it's done" path no longer works — you must also accept the modal, or the switch silently reverts and the draft saves without the original-content flag.

### Step 1 — Click the unchecked switch (scroll-into-view first)

The switch is a custom Vue control with class `.d-switch-simulator`. Initial state is `.unchecked`; after a successful round-trip it becomes `.checked --color-bg-primary`. Native `el.click()` works here (no `/clickAt` needed).

```js
// Find + scroll-into-view + click in one shot
(() => {
  const sw = document.querySelector('.d-switch-simulator.unchecked');
  if (!sw) return "NO_UNCHECKED_SWITCH";  // may already be checked OR modal still up
  sw.scrollIntoView({ block: 'center' });
  sw.click();
  return "CLICKED";
})()
```

Wait ~1.5–2s after the click. The modal renders into a new `[role=dialog]` overlay.

### Step 2 — Verify modal opened

Probe for the modal text. Content is:
> 1. 获得原创笔记标记
> 2. 平台保护你的作品，识别并打击搬运
>
> ☐ 我已阅读并同意 《原创声明须知》 ，如滥用声明，平台将驳回并予以相关处置
>
> [ 声明原创 ]  ← initially disabled

```js
(() => {
  const cb = document.querySelector('.d-checkbox.d-checkbox-main-label');
  const btn = [...document.querySelectorAll('button')]
    .find(el => el.offsetParent && (el.innerText||'').trim() === '声明原创');
  return JSON.stringify({
    modalReady: !!cb && !!btn,
    btnDisabled: btn?.classList.contains('disabled')
  });
})()
```

Expect `modalReady: true, btnDisabled: true`. If `modalReady: false`, the modal didn't open — re-fire the switch click after another 1s.

### Step 3 — Tick the checkbox via `/clickAt`

The visible click target is the `.d-checkbox.d-checkbox-main-label` div (NOT the native `<input type=checkbox>` — that's 0×0 hidden). Native `el.click()` is unreliable on this custom Vue checkbox — it sometimes registers as a focus event without toggling the state. Use the proxy's `/clickAt` for a real-mouse synthetic event.

```bash
curl -s -X POST "http://localhost:3456/eval?target=$T" --data-raw \
  "document.querySelector('.d-checkbox.d-checkbox-main-label').setAttribute('data-sgp-cb','1');'OK'"
curl -s -X POST "http://localhost:3456/clickAt?target=$T" --data-raw '[data-sgp-cb="1"]'
```

After the click, the "声明原创" button drops the `disabled` class — verify with:

```js
!document.querySelector('button.d-button-default')?.classList.contains('disabled')
// Expect: true
```

### Step 4 — Click "声明原创" to confirm

```bash
curl -s -X POST "http://localhost:3456/eval?target=$T" --data-raw \
  "(()=>{const b=[...document.querySelectorAll('button')].find(el=>el.offsetParent&&(el.innerText||'').trim()==='声明原创'&&!el.classList.contains('disabled'));if(!b)return'NOBTN';b.setAttribute('data-sgp-orig-confirm','1');return 'OK'})()"
curl -s -X POST "http://localhost:3456/clickAt?target=$T" --data-raw 'button[data-sgp-orig-confirm="1"]'
sleep 2
```

### Step 5 — Verify final state

```js
JSON.stringify({
  switchClass: document.querySelector('.original-wrapper .d-switch-simulator')?.className,
  statusLabel: [...document.querySelectorAll('*')]
    .filter(el => el.offsetParent && (el.innerText||'').trim() === '已声明原创').length
})
// Expect: switchClass contains "checked", statusLabel >= 1
```

The original-content declaration is now committed; 暂存离开 will save the draft with the flag.

### Common gotchas

- **The "声明原创" button stays disabled until the visible checkbox row is clicked.** Don't try to click it earlier — the click will register on the button but the form rejects it (silent no-op).
- **If you click the switch but skip the modal**, the switch silently flips back to unchecked once 暂存离开 saves the draft. There is no warning toast; only checking the draft in 草稿箱 reveals that 原创声明 didn't stick.
- **If you reload the page mid-flow**, the modal closes without applying. The whole sequence (switch → checkbox → confirm) must run in one continuous session.
- Some XHS posts also surface secondary declarations like "AI 生成" (AI-generated content), "品牌合作" (brand collab), "付费推广" (paid promotion). Leave those unticked — they don't apply to SG Today content.

## Verifying body length before save

```js
JSON.stringify({
  counter: document.body.innerText.match(/(\d+)\/1000/)?.[0],
  bodyLen: [...document.querySelectorAll('[contenteditable=true]')].filter(e=>e.offsetParent)[0].innerText.length
})
```

If the editor's `innerText.length` is > 900, trim — the hard limit is 1000 but staying ≤ 900 keeps paragraph breaks intact (XHS drops `\n` between 900–1000 in the rendered post). Programmatically trim from the editor's end:

```js
const el = [...document.querySelectorAll('[contenteditable=true]')].filter(e=>e.offsetParent)[0];
el.focus();
const sel = window.getSelection();
const range = document.createRange();
range.selectNodeContents(el);
range.collapse(false);
sel.removeAllRanges();
sel.addRange(range);
// Delete enough chars to get under 1000
for (let i = 0; i < 30; i++) document.execCommand('delete');
```

Each `document.execCommand('delete')` removes the last char (CJK chars count multi-byte in some renderings — 30 calls cleared ~10 chars in one run, so iterate until under).

## Saving the draft — CDP CANNOT do this; ask the user to click manually

**Critical 2026-05-19 finding:** the 暂存离开 + 发布 buttons used to be plain `<button>` elements but XHS migrated them to a single Vue custom element `<xhs-publish-btn>` with these attributes:

```html
<xhs-publish-btn
  is-publish="true"
  is-save-draft="true"
  submit-text="发布"
  save-text="暂存离开"
  submit-disabled="false"
  save-disabled="false">
</xhs-publish-btn>
```

The custom element has NO shadow DOM (`attachShadow` not called), NO child elements (`childElementCount: 0`), and exposes NO `saveDraft()` / `publish()` JS API on its prototype. The two visible buttons are rendered by Vue via the element's `submit-text` / `save-text` attributes through some non-standard pipeline (possibly Vue 3 render functions writing to a different layer), and **they are NOT reachable via `document.querySelectorAll` / `elementFromPoint` returns only the custom element host**.

Consequences for CDP automation:

- `el.click()` on the custom element triggers nothing — Vue's handler reads `event.target` and dispatches based on the click's clientX/clientY, but synthetic `MouseEvent` events have `isTrusted=false` and are rejected.
- `/clickAt` on `xhs-publish-btn` clicks the **center** of the custom element (x ≈ rect.left + rect.width/2, y ≈ rect.top + 45). The center lies BETWEEN the 暂存离开 and 发布 buttons — ambiguous; Vue rejects the click as not-on-a-button.
- Injecting an overlay `<div>` at the 暂存离开 sub-region as a body child and `/clickAt`-ing it dispatches a CDP mouse event at the right coordinates, but the click still lands on the custom element host, not the inner button. Vue's handler still can't tell which half.
- Dispatching `new MouseEvent('click', { clientX, clientY })` on the host suffers the `isTrusted=false` rejection.

The custom element renders its inner buttons in a way that **only real, hardware-trusted pointer events trigger the save / publish handlers**. No CDP technique we've tested bypasses this.

**Therefore the skill ends here. Tell the user to manually click 暂存离开:**

```
[~] RedNote composer ready — form fully filled (title/body/10 真 chip tags/原创声明 ON).
    XHS migrated 暂存离开 / 发布 to a Vue custom element that CDP cannot programmatically click.
    Open the tab in your browser and click 暂存离开 yourself (one click) to save the draft.
    Tab: <tid>
```

Show the user the tab ID and the path to the source files so they can verify the state if needed. Do NOT try to navigate away or close the tab — XHS may discard unsaved changes if you do.

**Verification after the user clicks** (run by the user OR by re-probing the tab after they say "done"):

```js
JSON.stringify({
  draftCount: document.body.innerText.match(/草稿箱\((\d+)\)/)?.[0],
  successText: document.body.innerText.includes("保存成功") || document.body.innerText.includes("已保存")
})
// Expect: draftCount increased by 1 from the pre-flight baseline, OR successText: true
```

**Why this matters more than it seems:** every other automation step (image upload, title, body, tags, 原创声明) gets the post 95% of the way to a draft. The last 5% — one click — saves it. Documenting "CDP can't do this last step" up-front saves 30+ minutes of failed-retry / debug loops per run.

## Known gotchas

- The `/publish/publish` URL sometimes 302-redirects to `/new/note-manager` (draft inbox) on first visit. Always pass `?source=official` and re-check after load that the upload UI rendered.
- The page caches navigation state — clicking 暂存离开 successfully appends `&from=tab_switch` to the URL but does NOT visually leave the page. The draft IS saved (verify via 草稿箱 counter).
- Multiple `<input type=file>` exist on the page; only the one with `accept*=jpg` (or `image`) is the right one. The video-accept input (`accept*=mp4`) lives in the same page DOM.
- The body editor sometimes inserts a leading `<br>` or zero-width space. After pasting, read back `innerText` and trim leading whitespace if needed.
- 暂存离开 button is `disabled:false` even when content is invalid — don't trust the disabled state; verify post-save via draft count.
- If a 声明 / brand-disclosure / paid-promotion modal pops up unexpectedly, dismiss via close button (`×` / "取消") — none of our checkboxes there should be ticked by the skill.
- The 草稿箱 stores at most 100 drafts; oldest gets evicted. Surface this to the user if their counter is near 100 (rare for this workflow but possible).
