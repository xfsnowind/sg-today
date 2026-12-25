# Xiaohongshu (RedNote) publish flow

Start URL: `https://creator.xiaohongshu.com/publish/publish?source=official`
(Do NOT use `/new/note-manager` — that's the note inbox, not the upload form.)

## Proxy call shape — POST, not query strings

`GET /new?url=…` and `GET /navigate?target=…&url=…` return HTTP 400 with a
migration notice instead of navigating. Pass the URL as the POST body:

```bash
curl -s -X POST --data-raw 'https://creator.xiaohongshu.com/publish/publish?source=official' \
     http://localhost:3456/new
curl -s -X POST --data-raw 'https://creator.xiaohongshu.com/new/note-manager' \
     "http://localhost:3456/navigate?target=$T"
```

`target` still travels in the query string (it is an opaque id with no special
characters).

**Verify the navigation landed; fall back to `location.href`.** On 2026-09-30
`/new` returned a `targetId` but left the tab on `about:blank`, and `/navigate`
answered HTTP 200 with an empty body and did not move it either. Check
`/info?target=$T` and, if the URL is still `about:blank`, navigate from inside
the page — then re-check `/info` before any other step:

```bash
curl -s -X POST "http://localhost:3456/eval?target=$T" \
     --data-raw 'location.href="https://creator.xiaohongshu.com/new/note-manager";"ok"'
```

A navigation is a new document: **re-patch `requestAnimationFrame` after every
one** (step zero below).

## ⛔ Step zero: unfreeze requestAnimationFrame

A tab made by `/new` is a **background** tab (`document.visibilityState ===
"hidden"`) and Chrome freezes `requestAnimationFrame` there — a self-rescheduling
rAF loop ticks **0 times in 3 seconds**. XHS's `d-*` widgets reveal and position
their popovers inside rAF callbacks, so in a hidden tab the `d-select` pickers,
the `d-switch` toggles and the datepicker popover **silently do nothing**: the
click hits the right element, the proxy reports `clicked: true`,
`elementFromPoint` agrees the element is on top, and no popover appears.

Frozen rAF — not the click method — is the cause of nearly every control on this
page that appears to need a different kind of click. With rAF patched, one
`/clickAt` on `.address-card-select` opens the picker first try.

Run this as the first `/eval` after `/new`, before any control:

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

**Patch early.** The page bundle captures `requestAnimationFrame` at load, so a
late patch only reaches per-call lookups — applied mid-session it opens a picker
whose option list still will not render. Log `document.visibilityState` in the
run output: `hidden` is expected, and it is the most useful line in the log when
a later step no-ops.

## Read the state from the DOM — you almost never need a screenshot

Every gate in this flow has a machine-readable signal. Use it; a screenshot
hides real failures behind "looks about right".

| What you want to know | Read this |
| --- | --- |
| Which composer tab is active | `input[type=file]`'s `accept` — `.jpg,.jpeg,.png,.webp` means 图文 |
| How many images XHS accepted | `document.querySelector('.status').innerText` → `"{accepted}/18"` |
| …cross-check | `document.querySelectorAll('.img-list .img-container').length` |
| Body length as **XHS** counts it | `document.querySelector('.editor-length-wrapper').innerText` → `"771 \n/1000"` |
| Real 话题 chips | `editor.querySelectorAll('a[data-topic]')`, name via `JSON.parse(a.dataset.topic).name` |
| A switch's on/off state | its card's `.d-switch-simulator.className` → contains `checked --color-bg-primary` or `unchecked --color-bg-fill` |
| Whether the location stuck | `document.querySelector('.address-card-select .d-select-content').innerText` |
| **Whether the timer is armed** | `document.querySelector('xhs-publish-btn').getAttribute('submit-text')` → `发布` = off, `定时发布` = armed |
| The armed datetime | the only visible `input` whose value matches `/\d{4}-\d{2}-\d{2}/` |
| A campaign got auto-attached | `/取消关联/.test(document.body.innerText)` |

⚠️ **The `n/1000` counter has a space in it** — `"771 \n/1000"`, split across a
`.editor-length-wrapper` div and a `.max-length` span. A probe like
`document.body.innerText.match(/(\d+)\/1000/)` therefore matches **nothing** and
reads as "no counter on the page". Use `.editor-length-wrapper` and a tolerant
regex `/(\d+)\s*\/\s*1000/`.

XHS's count is the one that matters, and it is neither the editor's `innerText`
length nor its `textContent` length: a 702-char body plus 10 chips reads **771**
to XHS, 830 by `textContent`, 894 by `innerText` (the chips carry a hidden
`<span class="content-hide">[话题]#</span>` that inflates both). Budget ~7 chars
per chip on top of the body.

## Which click for which control

`/click` (JS `el.click()`) and `/clickAt` (real CDP mouse) are **not
interchangeable in either direction**, and a wrong choice is silent — the proxy
reports `clicked: true` with the correct element text, and nothing happens.

| Control | Method | Verify with | Note |
| --- | --- | --- | --- |
| 上传图文 tab | **`/click`** | file input's `accept` | on the span's parent DIV |
| 话题 dropdown row (`.tippy-box .item`) | **`/click`** | `a[data-topic]` count | a real mouse is swallowed by TipTap's suggestion plugin |
| 原创声明 switch | **either — try both** | modal appears | |
| 原创声明 modal checkbox | **`/click`** | `input[type=checkbox].checked` | a stuck modal then covers the whole form |
| 声明原创 confirm button | **`/click`** | the card's `.d-switch-simulator` class | |
| 添加地点 row (to open the picker) | **`/clickAt`** | `.d-select-input-filter.show` | JS click is inert on this row |
| 地点候选行 (`.option-item`) | **`/click`** | `.address-card-select .d-select-content` | scope to the visible `.d-dropdown` first |
| 取消关联 (campaign unlink) | **`/click`** | `/取消关联/` gone from body text | `/clickAt` no-ops |
| 定时发布 switch | **either — try both** | the card's `.d-switch-simulator` class | |
| 定时发布 datetime field (to open the panel) | **`/clickAt`** | `.d-datepicker-calendar` exists | directly on `.d-datepicker-wrapper`; no proxy div |
| Calendar day / hour / minute cell | JS `.click()` in eval | the input's displayed value | |
| Publish bar (定时发布 / 暂存离开) | **`/clickAt`** | `submit-text` before, redirect after | via a proxy div at `cx ± 72` |

The rule of thumb — **framework-owned widgets want `/click`, native-ish hit
targets want `/clickAt`** — holds for everything except the popover-opening
controls, and there **the method is not the real variable**: a frozen rAF makes
both no-op, and an unfrozen one makes the documented method work first try. So
when a click does nothing:

1. Confirm rAF is patched (it must be the first eval of the run).
2. Hit-test the target with `elementFromPoint` — a leftover 原创声明 modal
   swallows real mouse events for up to a minute.
3. Only then try the other click method.

**Every click needs its own verification, and the verification must not be a
proxy for the thing you care about.** Four checks look right and are not:

- counting `.option-item` — hidden collapsed dropdowns keep all their nodes with
  a live `offsetParent`, so the count is a stale list, not an open/closed signal;
- measuring `.d-modal-content`'s rect — it lingers after the modal leaves the
  screen;
- hit-testing that modal with `elementFromPoint` to decide whether it is *done* —
  it returns the modal's own `<img>` long after the screenshot shows it gone.
  Gate on the 原创声明 switch's simulator class instead. (The same hit-test IS
  the right tool for the opposite question — *is my click target reachable?*)
- reading the datetime input's `value` — a display, not the component state. Gate
  on `xhs-publish-btn[submit-text]`. It cannot prove the armed time, but it can
  disprove it: **re-read it right before the commit** and re-drive the panel if
  it differs from the slot (it drifted `17:30` → `17:14` on 2026-09-30 with
  nothing touching it). The proof of the time is 笔记管理.

## The page does not scroll; the inner container does

`document.body.scrollHeight === window.innerHeight`, so `/scroll?target=…` is a
no-op on this page. The scroll container is `.publish-page-content`. Bring a
control into view with `el.scrollIntoView({block:'center'})` inside the same
`/eval` that tags it, then `/clickAt` the tag.

## Caption + image source

Caption: `apps/scraper/output/social/{DATE}/rednote/{theme}/caption.md` — the
parser returns exactly `{"title": …, "body": …}`; **hashtags are left in `body`**
and there is no `tags` array. Split the trailing `#tag #tag …` line off yourself
and feed the names to the 话题 flow below.

Images: `[post.cover, ...post.images]` from the folder's `post.json` — **that
order, not `event-1..N` by file number**. Direct-design posts number their files
by `_persist.json` but order the carousel chronologically, and the slides'
`NN / TOTAL` and the caption's list follow `post.json.images`. Cover first so it
becomes slide 1. `eventTarget` is 17, so a full post uploads **18
files — exactly XHS's cap**, which the composer itself shows as `18` in `.status`.

## Hard limits

- **Images:** 18. `.status` reads `{accepted}/18`.
- **Title:** ~20 CJK chars, enforced by Vue — the input's `maxLength` is `-1`, so
  there is no HTML-level cap to read. Longer titles truncate silently.
- **Body:** hard limit 1000 (`.editor-length-wrapper`), **working ceiling 900**.
  Between 900 and 1000 the contenteditable drops paragraph breaks during paste
  and renders a wall of text. Upstream `caption-lint` caps 正文 at 600–800, so a
  body over 900 means the lint was skipped — stop and send it back; trim here
  only with the user's OK.
- **Scheduling window: today through +14 days, inclusive.** The calendar marks
  every other day `disabled`. A theme folder more than 14 days out cannot be
  armed at all — report and stop rather than picking a nearby day.

## High-level flow

0. **Patch `requestAnimationFrame`** (above). Nothing with a popover works
   without it.
1. **Open the publish URL** in a new CDP tab (POST body). Wait for hydration.
2. **Switch to the 图文 tab** — `/click` on the visible `上传图文` span's **parent
   DIV**. Verify by the file input's `accept`.
3. **Upload the images** to `input[type=file][accept*=jpg]` via `/setFiles`.
   Wait ~8s (~20s on `/publish/update`), then check `.status` reads `{N}/18`.
4. **Set the title** via the native-setter trick.
5. **Paste the body** (hashtag line stripped) with `smart_paste.py --methods insertParagraph`.
   Its gate needs ≥ 80% of the expected newlines **and** `len` ≥ 50% of
   `expectedLen`.
6. **Attach the 话题 chips** — type each tag one character at a time, poll the
   dropdown, `/click` the exact row. See below; this is the step that breaks.
7. **Set the location to 新加坡** — 添加组件 → 添加地点.
8. **Check 关联活动** and click 取消关联 if a campaign attached itself.
9. **Arm 定时发布** — switch, then drive the datetime panel.
10. **Tick 原创声明 LAST** — switch → modal checkbox → 声明原创. Its dismissed
    modal keeps swallowing real mouse clicks over the middle of the form for up
    to a minute, so no control in that region may be clicked after it.
11. **Verify everything from the DOM** (table above), including
    `submit-text === "定时发布"`, and **re-read the datetime input** right
    before committing — re-drive the panel if it drifted from the slot.
12. **Click the right half of the publish bar** via a proxy div at `cx + 72`.
    The dead modal's *box* sits above the bar, but its full-screen
    `.d-modal-mask` does not: on 2026-11-28 (viewport 958px tall) it covered the
    bar for ~56s after 声明原创, and `elementFromPoint` returned
    `DIV.d-modal-mask`. Poll the hit-test until it is `XHS-PUBLISH-BTN` (allow
    ~90s); never click while the mask is on top.
    Hit-test first: `elementFromPoint` at the proxy point must be
    `XHS-PUBLISH-BTN`. Then **stay on the tab**, polling `location.href` for
    `/publish/success` for up to ~25s — navigating away early loses the whole
    filled form.
13. **Confirm in 笔记管理** that the card carries `.note-card__schedule` and the
    expected timestamp.

## Switching to the 图文 tab

The page defaults to 上传视频. There are three `上传图文` spans; one sits far
off-screen above the viewport, so filter by `0 < rect.top < 200`. Target the
span's **immediate `parentElement`** — not the span, and not
`closest('div')`, which jumps to an off-screen ancestor.

```bash
curl -s -X POST "http://localhost:3456/eval?target=$T" --data-raw \
  '(()=>{const sp=[...document.querySelectorAll("span")].filter(e=>(e.textContent||"").trim()==="上传图文"&&e.getBoundingClientRect().top>0&&e.getBoundingClientRect().top<200).pop();if(!sp)return"NOVIS";sp.parentElement.id="sgt-t";return "ok"})()'
curl -s -X POST "http://localhost:3456/click?target=$T" -d '#sgt-t'
```

`/click` on the parent `DIV.creator-tab` switches first time, every time.
`/clickAt` lands on the right pixel and does nothing. Verify by re-reading the
file input's `accept`; the tab's active styling lags, and the URL picks up
`&from=tab_switch`.

## Image upload

```bash
curl -s -X POST "http://localhost:3456/setFiles?target=$T" -d '{
  "selector": "input[type=file][accept*=jpg]",
  "files": ["/abs/.../<post.cover>", "/abs/.../<post.images[0]>", "…"]
}'
```

Build `files` as `[post.cover, ...post.images]` — never `event-1..N` by file
number. Resolve each entry against the post folder to a normalized absolute path
(`os.path.realpath(os.path.join(post_dir, f))`): a Saturday repeat's `images` are
`../../../{friday}/rednote/weekend-essentials/event-N.jpg`, while its `cover` is its own.

Then wait ~8s (~20s on `/publish/update` — `/setFiles` returns success
immediately there, so do not re-upload) and verify:

```js
JSON.stringify({
  status: document.querySelector('.status').innerText,                   // "18/18"
  tiles:  document.querySelectorAll('.img-list .img-container').length,  // 18
  idx:    [...document.querySelectorAll('.img-idx')].map(e => e.textContent.trim()),
})
```

Do **not** count `document.querySelectorAll('img')` — the page carries the phone
preview, the thumbnail strip and the sidebar icons, so the number is meaningless
(35 `<img>` nodes for a 7-image post).

## Setting the title (Vue native setter)

```python
js = ("(()=>{const el=[...document.querySelectorAll('input[type=text]')].find(i=>i.placeholder&&i.placeholder.includes('标题'));"
      "if(!el)return'NOTITLE';el.focus();"
      "const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;"
      "s.call(el," + json.dumps(title) + ");"
      "el.dispatchEvent(new Event('input',{bubbles:true}));"
      "el.dispatchEvent(new Event('change',{bubbles:true}));"
      "return 'VALUE:'+el.value})()")
```

`el.value = title` alone does not trigger Vue's reactive update. The placeholder
reads `填写标题会有更多赞哦`.

## Pasting the body — `smart_paste.py --methods insertParagraph`

`insertLineBreak` is rejected by this editor; `insertParagraph` produces one
`<p>` per line. Do not run the 5-method default chain — a silent
`selectAll+delete` failure between methods accumulates the caption N times.

```bash
python3 .claude/skills/sg-today-social-publish/scripts/smart_paste.py \
    --selector '[contenteditable=true]' \
    --methods insertParagraph \
    --text-file /tmp/sgp-{date}/xhs-body.txt > /tmp/sgp-{date}/xhs-paste.js
curl -s -X POST "http://localhost:3456/eval?target=$T" --data-binary @/tmp/sgp-{date}/xhs-paste.js
```

The editor is the only visible contenteditable after the tab switch:

```js
const editor = [...document.querySelectorAll('[contenteditable=true]')].filter(x => x.offsetParent)[0]
```

## ⛔ Which row to click: a REAL topic, ≥ 10万 浏览 — never 新建话题

Owner's rule (2026-11-20): a 话题 the recommender does not surface is a wasted slot,
so a tag ships only as an existing topic with **≥ 10万 浏览**. The rule is code —
`pickTopicRow` in `apps/scraper/src/social/rednote-topics.ts` (tested); the driver
must implement exactly it:

- **The first row is often a placeholder.** The instant the name is typed the list
  opens on `#新加坡演唱会 | 新建话题`; the server's real rows (`#新加坡演唱会 |
  6658.8万浏览`) replace it 1–8s later. A picker that takes "the first row whose
  name equals the tag" clicks the placeholder — that is how a new, empty topic
  gets minted for a name that already has millions of views. Measured on
  2026-11-20: 15 of 38 tags still showed only 新建话题 at ~1s; every one of them
  had a real row by ~8s.
- **Click only a row whose second line is a 浏览 count** (`p[1]` matches
  `/^[\d.]+(万|亿)?浏览/`) **and parses to ≥ 100,000**. Poll up to ~20s for it.
  Never a `新建话题` row, never a different name, never row 0 as a fallback.
- **Under the floor or never appears → the tag fails.** Sweep the typed text and
  report it; do not substitute at publish time. Substitutions are decided upstream:
  caption-lint already rejects a tag that is not in `RN_TOPICS` or is under the
  floor, so a failure here means a count moved — re-measure and update the table.
- **Verify the chip by id**, not only by name: `JSON.parse(a.dataset.topic).id`
  must equal `RN_TOPICS[tag].id`. A same-name chip with another id is a duplicate
  topic.

### Measuring a topic (to add it to `RN_TOPICS`)

In a scratch compose tab (rAF patched, one image uploaded so the editor renders —
never commit it): type `#` + the name one character per eval, **wait ~10s**, read
the visible `.tippy-box .item` rows, `/click` the exact real row, then read the
new chip's `data-topic` → `{id, link, name}`. Record `id` and the row's 浏览
count; clear the editor; close the tab.

## Tags → 话题 chips — type one character at a time

**This is the step that silently produces a post full of dead gray hashtags.**
The editor is **TipTap** (chips render as
`<a class="tiptap-topic" data-topic='{"id":…,"name":…}'>`), and its suggestion
plugin builds the topic query from the *incremental* editor transaction. Insert
`' #新加坡活动'` as one `execCommand('insertText')` call and the dropdown opens on
a query the plugin never updated: it shows `无结果` and stays that way, for every
tag, leaving plain `#tag` strings in the body. The symptom looks exactly like the
topic API rate-limiting the account; it is not.

Insert the tag **one character per `/eval`** and the query fires immediately —
dropdown populated in 0.5–5.5s, ~3–8s per tag end to end.

The dropdown appears on its own once the characters arrive incrementally. Do NOT
place a Selection cursor inside `span.suggestion` first; it is unnecessary.

```python
import json, time

def type_tag(tag):
    # cursor to the very end of the editor
    ev(f"(()=>{{const e={CE};e.focus();const s=getSelection(),r=document.createRange();"
       "r.selectNodeContents(e);r.collapse(false);s.removeAllRanges();s.addRange(r);return 1}})()")
    # the separator + '#' can go in one call…
    ev(f"(()=>{{const e={CE};e.focus();document.execCommand('insertText',false,' #');return 1}})()")
    time.sleep(0.4)
    # …but every character of the NAME needs its own transaction
    for ch in tag:
        ev(f"(()=>{{const e={CE};e.focus();document.execCommand('insertText',false,{json.dumps(ch)});return 1}})()")
        time.sleep(0.3)

def pick_exact(tag, timeout=20.0):
    """Poll the VISIBLE tippy-box until the EXACT *real* row is in it, and tag it.

    Do not wait for "any rows" and then pick: rows from the previous query
    linger for a moment, and the first row for THIS query is usually the
    `新建话题` placeholder (see "Which row to click" above). Require a 浏览
    count ≥ 10万 — `pickTopicRow` in rednote-topics.ts. And never fall back to
    row 0 — on 2026-09-30 that turned #周末去哪玩 into a real #原神 chip."""
    waited = 0.0
    while waited < timeout:
        time.sleep(0.5); waited += 0.5
        r = ev("(()=>{const b=[...document.querySelectorAll('.tippy-box')].filter(x=>x.offsetParent).pop();"
               "if(!b)return'NO_ITEM';"
               "const views=s=>{const m=/^\\s*([\\d.]+)\\s*(万|亿)?\\s*浏览/.exec(s||'');return m?+m[1]*(m[2]==='亿'?1e8:m[2]==='万'?1e4:1):null};"
               "const ex=[...b.querySelectorAll('.item')].find(i=>{const p=i.innerText.split('\\n');"
               "return p[0].trim()==='#%s'&&(views((p[1]||'').trim())||0)>=100000});"
               "if(!ex)return'NO_ITEM';"
               "document.querySelectorAll('[data-sgp-topic]').forEach(x=>x.removeAttribute('data-sgp-topic'));"
               "ex.setAttribute('data-sgp-topic','1');return 'EXACT'})()" % tag)
        if r == 'EXACT':
            return True
    return False

def commit(tag):
    if not pick_exact(tag):
        return False                       # then sweep the typed ' #tag' text (below)
    click('[data-sgp-topic="1"]')          # /click — a real mouse is swallowed by tippy
    for _ in range(10):
        time.sleep(0.4)
        if tag in chip_names():
            return True
    return False
```

Rules for this step:

- **`/click`, not `/clickAt`.** `/clickAt` lands on the right row (the proxy
  echoes back `#新加坡活动2142.7万浏览`), the row highlights, the dropdown stays
  open, and no chip is created. `/click` converts first time.
- **Match the exact row, and only the exact row.** The list is prefix-ranked,
  so `#新加坡亲子` sits above `#新加坡亲子游`; take
  `item.innerText.split('\n')[0] === '#' + tag`. **No fallback to row 0**: when
  the exact row never appears, sweep the typed text and report the tag as
  failed. Rows read `#新加坡\n71.9亿浏览`.
- **Poll for the exact row, not for "any rows".** The dropdown's own states are
  `加载中` → rows, or `无结果`, and the previous query's rows linger briefly. A
  fixed sleep either wastes 6s per tag or fires early; polling for the exact
  row with a ~20s ceiling handles all three.
- **A dropdown that keeps closing means someone else is in the tab.** Every tag
  failing `NO_ITEM` in a row, while a one-off probe shows the rows fine, was the
  user clicking in the same tab (2026-09-30). Stop and wait for them.
- **Scope to the VISIBLE `.tippy-box`.** A stale hidden box keeps its nodes.
- **XHS appends its own trailing space** after each committed chip, so the next
  tag's leading `' #'` is all the separation needed — don't add another space.
- **Chips never collide with the body text**: verify with
  `[...editor.querySelectorAll('a[data-topic]')].map(a => JSON.parse(a.dataset.topic).name)`.

### Cleaning up leftover plain hashtags — DELETE, don't unwrap

Any tag that failed leaves its typed `#tag` in the body as a bare text node. It
renders as a gray dead hashtag next to the real chips. After the loop, sweep:

```js
(() => {
  const e = EDITOR; e.focus();
  const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
  const bad = []; let n;
  while (n = w.nextNode())
    if (/#/.test(n.nodeValue) && !(n.parentElement && n.parentElement.closest('a[data-topic]')))
      bad.push(n);
  for (const t of bad) {                       // select the node, then delete it
    const s = getSelection(), r = document.createRange();
    r.setStart(t, 0); r.setEnd(t, t.nodeValue.length);
    s.removeAllRanges(); s.addRange(r);
    document.execCommand('delete');
  }
  return JSON.stringify({killed: bad.length, chips: e.querySelectorAll('a[data-topic]').length});
})()
```

Two traps:

- **Unwrapping `span.suggestion` does not remove the text** — it promotes the
  text node to the parent `<p>` and the hashtag survives. Select the node and
  `execCommand('delete')`.
- **Never bulk-strip `#` from all text nodes.** The chip anchors contain `#`
  too, so a blanket regex unwraps every chip into a bare word. The
  `closest('a[data-topic]')` guard above is what keeps them.

Re-read the chip count after the sweep to prove nothing was lost.

**Sweep on `NO_ITEM` too, not just at the end of the loop.** The ` #tag` text is
already in the body by the time the pick fails, so retrying the same tag
produces **both** a plain `#tag` and a real chip — a visibly duplicated hashtag
in the published post.

**Give a chip ~4s to render before calling the pick failed.** Clearing
`span.suggestion` too early aborts a chip that was still being created, which
turns working tags into reported failures.

## Setting the location to 新加坡

Under 添加组件 → 添加地点 (`.address-card-select`). Every SG Today post gets
新加坡 — it is the account's whole subject and XHS surfaces location in local
discovery.

```python
ev("(()=>{const w=document.querySelector('.address-card-select');if(!w)return'NOROW';"
   "w.id='sgt-loc';w.scrollIntoView({block:'center'});return 'OK'})()")
clickAt('#sgt-loc')       # JS .click() is inert on this row
time.sleep(2)
# CONFIRM the address picker is the one that opened:
ev("(()=>String(!!document.querySelector('.address-card-select .d-select-input-filter.show')))()")
```

Preconditions before you blame the selector: rAF must be patched and the row
must be reachable (no leftover modal). Both are covered above.

**Move focus off the editor first.** After the 话题 loop the TipTap editor still
holds focus (`DIV.tiptap.ProseMirror-focused`), and the first real click anywhere
else is spent blurring it: on 2026-11-20 four `/clickAt`s on `#sgt-loc` in a row
opened nothing. `el.focus()` on `.address-card-select .d-select-input-filter input`,
then `/clickAt` — it opened first time on every post after that. And **gate on a
visible `.d-dropdown`**, not on `.d-select-input-filter.show`: that class stayed
`hide` while the list was open and populated.

**Address the input by selector, never via `document.activeElement`.** There are
**two** `.d-select-input-filter input` nodes on this page — one in
`.address-card-select`, one in `.group-card-select` (选择群聊) — and **both report
`offsetParent` truthy even while their pickers are closed**. So "the visible
filter input" is ambiguous and `activeElement` drifts between evals:

```js
const el = document.querySelector('.address-card-select .d-select-input-filter input');
```

**Type with the native setter.** It fires the query and results land in ~1.4s:

```js
el.focus();
Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '新加坡');
el.dispatchEvent(new Event('input', {bubbles: true}));
```

**Prove the list is live before you read anything off it.** Issue a deliberately
different query (`Esplanade`) and confirm row 0 changes. A dead list survives
repeated `新加坡` re-queries with row 0 stuck on an unrelated POI, which reads
convincingly like "the Singapore country row is not in the results" when it is
only a stale list. Two rules follow: **never conclude anything about the rows
from a list you have not proven live**, and **never fall back to row 0** — on a
dead list row 0 is whatever the previous query left there.

### ⛔ Root cause of the missing 新加坡 row: the search goes out with latitude 0

Found 2026-12-12. Before every search the address picker calls
`navigator.geolocation.getCurrentPosition` (1–3s timeout) and sends the result in
the body of `POST edith.xiaohongshu.com/web_api/sns/v1/local/poi/creator/search`
— `{"latitude":…,"longitude":…,"keyword":"新加坡",…,"type":3}`. In a background
tab (every `/new` tab) Chrome never answers it — not even the timeout callback,
although the permission reads `granted` — so the request carries
`"latitude":0,"longitude":0`, the server ranks 新加坡 among Chinese POIs, and
the country row (`poi_id P15T33HZE0`, name 新加坡, empty subname) is missing.
This is the "geo-shifted search" below, and why the owner's own pick works: their
click brings the tab to the front, where geolocation answers. It is not the
account, the egress or seeding.

Fix — answer it with Singapore, pick, then **restore the native method**:

```js
// before opening the picker
const pos = {coords: {latitude: 1.2903, longitude: 103.852, accuracy: 50}, timestamp: Date.now()};
navigator.geolocation.getCurrentPosition = (ok) => setTimeout(() => ok(pos), 10);
// … open, query, pick the 新加坡 / empty-subname row …
// right after the pick — ALWAYS, success or not
delete navigator.geolocation.getCurrentPosition;
```

- **Query twice** (`新加坡 `, wait ~2.5s, then `新加坡`): the "nearby" list
  (`keyword:""`, `type:1`) can land after the keyword result and overwrite the
  dropdown, so the first read shows National Gallery cafés instead.
- **Restore before the commit.** With the override still in place the 定时发布
  click hit-tests as `XHS-PUBLISH-BTN`, the form stays put and **no publish
  request is sent** (2026-12-12: family and live-music; both went up at once after
  `delete navigator.geolocation.getCurrentPosition`). Gate the commit on
  `/native code/.test(navigator.geolocation.getCurrentPosition.toString())`.
- Do not hook `XMLHttpRequest` / `fetch` to inspect the request on a form you
  mean to publish: XHS already wraps both, so "is it native" cannot tell a hook
  from theirs. Inspect on a scratch tab.

### The one thing that actually breaks here: scope the option list

There are **five** `.d-dropdown` nodes on this page and only one is visible; the
hidden ones keep all 50 of their `.option-item` children, with a live
`offsetParent`. A document-wide `querySelectorAll('.option-item')` therefore
reads a *stale* list forever — the nearby-POI defaults (`Regent Park`,
`22 Jln Lempeng`, …) — and makes a search that fired and returned look like a
search that never fired. Read through the visible dropdown:

```js
const dd = [...document.querySelectorAll('.d-dropdown')]
             .find(d => getComputedStyle(d).display !== 'none');
```

The same trap applies to "is the dropdown still open?" — counting `.option-item`
proves nothing either way.

### When the search answers from the wrong country

Some sessions the POI search is geo-shifted: `Esplanade` returns
`弦海 The Esplanade 香港…` instead of `Esplanade Mall 8 Raffles Ave., Singapore`,
and `新加坡` returns `新加坡鸡饭 北京…` plus the three Yunnan counties but **no
country row**, in all 51 results. It is not the machine's egress (SG on
2026-09-30), and it flipped between one post and the next in one session.

- **The picker toggles on every click.** Read `.address-card-select
  .d-select-input-filter.show` before clicking the row; clicking an open picker
  closes it and the next query types into nothing.
- **Close, reopen, retry a couple of times.** Blur, click the page body, then
  `/clickAt` the row and query again; the SG context came back that way once.
- **Then hand it to the human.** Ask them to pick 新加坡 in that tab, and do not
  run any automation on the tab until they say they are done (see "Never drive
  a tab the human is using" in SKILL.md). Their pick shows up as
  `.address-card-select .d-select-content` = `新加坡`; carry on from there.
- **Never type into the filter input after a pick.** A diagnostic query run
  after the location was set cleared it back to empty (2026-09-30).

### Pick the exact match, not the first row

Searching `新加坡` returns POIs whose *names* merely contain the string
(新加坡杭州科技园 in Hangzhou, 新加坡鱼尾狮 in Changsha, 新加坡国际学校 in Hong Kong)
**and four rows named exactly `新加坡`** — three of them Yunnan counties
(临沧市凤庆县, 玉溪市新平彝族傣族自治县, 红河哈尼族彝族自治州金平…). Singapore the
country is the row where `.option-name` **and** `.option-subname` are both
`新加坡`:

```python
for _ in range(14):                      # rows briefly render with EMPTY name/subname
    time.sleep(0.7)
    r = ev("(()=>{const dd=[...document.querySelectorAll('.d-dropdown')].find(d=>getComputedStyle(d).display!=='none');"
           "if(!dd)return'NODD';"
           "const p=[...dd.querySelectorAll('.option-item')].find(e=>"
           "(e.querySelector('.option-name')||{innerText:''}).innerText.trim()==='新加坡'&&"
           "(e.querySelector('.option-subname')||{innerText:''}).innerText.trim()==='新加坡');"
           "if(!p)return'WAIT';p.id='sgt-sg';return 'FOUND'})()")
    if r == 'FOUND':
        break
click('#sgt-sg')                          # /click commits the row
```

**Verify the row, not the list:**

```js
document.querySelector('.address-card-select .d-select-content').innerText.trim()  // "新加坡"
```

**Since 2026-10-31 no row matches the rule above.** The search returns TWO rows
named exactly `新加坡` with an EMPTY `.option-subname`, plus the Yunnan
counties. From 2026-10-31 to 2026-11-07 every post was handed to the owner, who
always picked the **first** of them. On 2026-11-07 the owner made that the rule.
With it, live-music (11-12) and weekend-essentials (11-14) were selected
automatically and armed without a hand-off:

- in the visible `.d-dropdown`, `/click` the first `.option-item` whose
  `.option-name` is exactly `新加坡` (the subname match above still wins if it
  ever returns);
- verify `.d-select-content` reads `新加坡`;
- if the first exact-name row is missing, or the pick does not stick after a
  reopen and retry, fall back to the hand-off below. Never take a
  name-contains row (新加坡鸡饭 …).

**2026-11-28: the empty-subname row comes and goes.** On a fresh form `新加坡`
sometimes returned it as row 0 (tech, family) and sometimes only the three Yunnan
counties (name `新加坡`, subname `临沧市凤庆县…` etc.), on every retry (week-preview,
live-music). A driver that fell back to "first row named exactly 新加坡" took
临沧市凤庆县, and `.d-select-content` still read `新加坡`, so the check passed. Rules:

- **Exact name AND an empty (or `新加坡`) subname** — a row with any other
  subname is a Chinese county, never Singapore. `.d-select-content` shows only
  the name, so it cannot catch this; the pick itself must be right.
- **Seeding is not reliable.** Selecting a Singapore POI first (Regent Park,
  `22 Jln Lempeng, Singapore 128803`), reopening and re-querying `新加坡` brought
  the row back once (week-preview) and not the next time (live-music, seeded with
  `8E Jalan Lempeng`). It is not an echo of the selection (with Regent Park
  selected, row 0 still read `新加坡` / empty). When the row is absent after a
  retry or two, hand off to the owner.
- **Open, query and pick in ONE driver run.** The dropdown (and the datetime
  panel) closed between separate proxy calls a few seconds apart.

## 关联活动 — check, don't assume

The 关联活动 block lists whatever campaigns XHS is promoting, each with a `关联`
button; an attached one shows `取消关联` instead.

XHS auto-links a campaign on some runs and not others, and it is **not** caused
by picking a location — it happens with the location row still reading 添加地点.

```js
/取消关联/.test(document.body.innerText)   // true => a campaign is attached
```

So: check on every run, click 取消关联 with **`/click`** (`/clickAt` no-ops on
this button) if one is attached, and don't treat its absence as a failed step.
Unlinking does not disturb an armed timer.

## Arming 定时发布

The switch is the 4th `.custom-switch-card`, in 更多设置. Filter by label text,
tag and scroll in one eval, click, then confirm via `.d-switch-simulator`.

**`.custom-switch-switch .d-switch` is NOT unique** — it matches all four
switches, so a click meant for one lands on another and the run reports a
draft while actually arming a timer (or the reverse). Anchor by label text and
re-read the state to confirm which one flipped.

**If a switch will not flip, it is almost always frozen rAF — not the click
method.** Patch `requestAnimationFrame` first. Which of `/click` and `/clickAt`
works on a given switch is not stable between runs, because it depends on tab
visibility rather than on the switch; keep the try-both loop as a fallback and
the simulator class as the gate:

```python
def sched_switch_class():
    return ev("(()=>{const c=[...document.querySelectorAll('.custom-switch-card')]"
              ".find(x=>(x.innerText||'').indexOf('定时发布')===0);if(!c)return'NOCARD';"
              "return c.querySelector('.d-switch-simulator').className})()")

for method in (click, clickAt):
    method('#sgt-sched')
    time.sleep(2)
    if 'checked --color-bg-primary' in sched_switch_class():
        break
else:
    raise RuntimeError('定时发布 switch would not flip')
```

Skipping the check produces a confusing downstream failure: the datetime field
never renders, the proxy 400s on a missing selector, and the traceback blames
the click helper rather than the switch.

Once on, a datetime field appears next to it, pre-filled with roughly **now +
20 minutes**. It is a `.d-datepicker-wrapper` / `.custom-date-picker` containing
`input.d-text`.

### Setting the datetime: drive the PANEL, never the input's value

**The native setter fails here, in the worst possible way.** The input is a
display, not the state: setting its value updates what you see, a pre-commit
check that reads the same input passes, and the commit arms the component's
*internal* state — still now+20min. The post then goes out at that time, and
笔记管理 is the only place the real time shows.

Real clicks on the panel move the state:

1. **Open** with `/clickAt` directly on `.d-datepicker-wrapper` — no proxy div
   needed. **Blur first** (`document.activeElement.blur()`): right after the
   location pick the click did nothing on 2026-11-28; blur + click opened it. A second click toggles it shut, so check `.d-datepicker-calendar`
   before clicking rather than clicking blind.
2. **Month first, then day.** The calendar opens on the CURRENT month, so a
   slot in the next month needs navigating. The header `.d-datepicker-header`
   reads exactly `{year}年 {month}月` (e.g. `2026年 10月`); compare the whole
   string — `includes('1月')` is also true for 10月, 11月 and 12月. Its
   `.d-clickable` children are, in order, «, ‹, year, month, ›, » — so index
   **4** is next month. JS `.click()` it until the header matches, then pick
   the day. **If the header never matches, stop: do not click the hour or
   minute.** On 2026-09-30 a script that aborted the day on a wrong month still
   clicked 18:00, and the form armed for TODAY 18:00 — minutes from committing.
   The grid also shows trailing days of both neighbouring months, so 9/8 and
   10/8 both read `"8"`. Then take the cell by class, not by offset
   arithmetic: **every unselectable cell carries `disabled`**, so
   `.d-datepicker-cell:not(.disabled)` whose text equals the day is unambiguous.
   The 42-cell grid has exactly 15 enabled cells — **today through +14 days**.
   Click with JS `.click()` in an `/eval`.
3. **Hour / minute.** Two `.d-timepicker-timebar` columns; identify them by item
   count — **24 = hours, 60 = minutes** — never by x coordinate. Rows are
   `.d-timepicker-time` and their text is `08\n时` / `00\n分`, so match
   `innerText.trim().split('\n')[0]`. The active row carries `active`.
4. **The panel stays open through the day click and the hour click**, and closes
   after the **minute** click. All three cells go in one open session — do not
   reopen between steps, because the extra `/clickAt` toggles the panel shut.
5. **The value updates within ~0.5s.** Read the input back to confirm the
   displayed value tracks, but remember it is only corroboration — the real
   proof is `submit-text`.

```js
// day
(() => {
  const c = document.querySelector('.d-datepicker-calendar');
  const h = document.querySelector('.d-datepicker-header').innerText.replace(/\s+/g, ' ').trim();
  if (h !== '2026年 9月') return 'WRONGMONTH:' + h;   // navigate with .d-clickable[4] first
  const p = [...c.querySelectorAll('.d-datepicker-cell')]
              .filter(e => !e.classList.contains('disabled') && e.textContent.trim() === '15')[0];
  if (!p) return 'NOCELL';          // outside the 14-day window, or wrong month
  p.click(); return 'CLICKED';
})()

// hour, then minute — same shape, column picked by item count
(() => {
  const tb = [...document.querySelectorAll('.d-timepicker-timebar')]
               .find(b => b.querySelectorAll('.d-timepicker-time').length === 24);
  const p = [...tb.querySelectorAll('.d-timepicker-time')]
              .find(e => e.innerText.trim().split('\n')[0] === '08');
  if (!p) return 'NOHOUR';
  p.click(); return 'OK';
})()
```

### The armed-state gate

```js
document.querySelector('xhs-publish-btn').getAttribute('submit-text')
// "发布"     => timer OFF; the right button publishes IMMEDIATELY
// "定时发布" => timer ON;   the right button commits the schedule
```

This attribute flips the moment the timer is armed and is the cheapest reliable
proof that the form is in scheduling mode. Read it before you aim at the bar.

## Tick 原创声明 — LAST

**Look for the card right after the upload, before you fill anything.** On
2026-12-25 the 原创声明 card never loaded in one composer tab, although
everything else did; a fresh tab had it. When the card is absent for 15
seconds, close the tab and start again instead of filling the form.

The four switches on the form are `.custom-switch-card` elements — **exactly
four, one each**: 原创声明 (内容设置 block), then 允许合拍, 允许正文复制, 定时发布
(更多设置 block). 允许合拍 and 允许正文复制 default to **on**; leave them. Never
pick a switch by index — filter cards by their own label text.

**The state is readable**: each card's `.d-switch-simulator` className carries
`unchecked --color-bg-fill` or `checked --color-bg-primary`. The *parent*
`.d-switch` does not expose it, so read the simulator rather than reaching for a
screenshot.

```python
# 1. tag + scroll + click the switch, all in one eval (Vue re-renders drop
#    attributes set in an earlier call)
ev("(()=>{const c=[...document.querySelectorAll('.custom-switch-card')]"
   ".find(x=>(x.innerText||'').startsWith('原创声明'));if(!c)return'NOCARD';"
   "const sw=c.querySelector('.d-switch');sw.id='sgt-orig';"
   "sw.scrollIntoView({block:'center'});"
   "return c.querySelector('.d-switch-simulator').className})()")
clickAt('#sgt-orig')        # try /click as well; see the try-both loop above
time.sleep(2)

# 2. the modal: checkbox then 声明原创, BOTH via /click
ev("(()=>{const cb=document.querySelector('.d-checkbox.d-checkbox-main-label');"
   "if(!cb)return'NOCB';cb.id='sgt-cb';return 'OK'})()")
click('#sgt-cb')
# real state, not a class guess:
ev("(()=>{const i=document.querySelector('.d-modal-content input[type=checkbox]');"
   "const b=[...document.querySelectorAll('button')].find(e=>e.offsetParent&&(e.innerText||'').trim()==='声明原创');"
   "return JSON.stringify({checked:i.checked,btnEnabled:!b.classList.contains('disabled')})})()")
# -> {"checked":true,"btnEnabled":true}

ev("(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.offsetParent&&(e.innerText||'').trim()==='声明原创'&&!e.classList.contains('disabled'));"
   "if(!b)return'NOBTN';b.id='sgt-origok';return 'OK'})()")
click('#sgt-origok')

# 3. gate on the SWITCH, not on the modal
ev("(()=>{const c=[...document.querySelectorAll('.custom-switch-card')]"
   ".find(x=>(x.innerText||'').startsWith('原创声明'));"
   "return c.querySelector('.d-switch-simulator').className})()")
# -> contains "checked --color-bg-primary"
```

Modal copy, for recognition: `1. 获得原创笔记标记 / 2. 平台保护你的作品，识别并打击搬运 /
我已阅读并同意《原创声明须知》… / 声明原创`. The confirm button is `disabled`
until the checkbox row is clicked.

If you skip the modal, the switch reverts when the form commits and the
original-content flag is silently lost. Leave the secondary
添加内容类型声明 / AI-generated / brand-collab declarations untouched.

### Why this step goes last: the dismissed modal eats real mouse clicks

**Do not gate on the modal disappearing.** It leaves the screen immediately but
stays in the DOM far longer than you would guess — past **20s**, gone by ~60s —
still `display:flex; opacity:1`, fully hit-testable, and `elementFromPoint` at
its centre keeps returning its own children. The switch class is the honest
gate.

The lingering node is not harmless: it owns a large central box (roughly x
356–1072, y 274–590 at a 1427px viewport) and **swallows every `/clickAt` aimed
inside it**. The 添加地点 row's centre falls in that box, so a click aimed there
lands on the dead modal:

```
elementFromPoint(540, 436) -> IMG. / DIV.block1 / DIV.originalContainer
rowIsHit: false
```

`/click` ignores hit-testing and still works, which is why a control in this
region can look like it "wants `/click`". Before any `/clickAt` that follows
原创声明, check reachability:

```js
(() => {
  const w = document.querySelector(SEL);
  const r = w.getBoundingClientRect();
  const t = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
  return JSON.stringify({reachable: w.contains(t), blockedBy: t && t.tagName});
})()
```

If `reachable` is false: poll `.d-modal-content` until `null` (allow **60s**) or
fall back to `/click`. Doing 原创声明 after the location and the timer avoids the
problem entirely — the publish bar is below the box and unaffected.

## Clicking the publish bar

`暂存离开` and `发布` / `定时发布` render inside a `<xhs-publish-btn>` custom
element with **no shadowRoot, zero children, and empty `innerHTML`** — the
strings exist only as its *attributes*:

```html
<xhs-publish-btn is-publish="true" is-save-draft="true"
                 submit-text="定时发布" save-text="暂存离开"
                 submit-disabled="false" save-disabled="false">
```

`elementFromPoint` returns the host at every point inside it, so no selector can
reach the halves. The host box is a fixed **680 × 90** regardless of viewport
width, and the two button centres sit **144 px apart, symmetric about the host
centre**:

| Button | Centre |
| --- | --- |
| `暂存离开` (left) | `cx - 72`, `cy` |
| `发布` / `定时发布` (right) | `cx + 72`, `cy` |

where `cx = rect.left + rect.width/2`, `cy = rect.top + rect.height/2`. On the
`/publish/update` edit page there is only ONE button, at `cx`.

Derive the numbers from the live host box anyway, and aim with a proxy div —
`/clickAt` takes a CSS selector, so a positioned element is how you point a real
mouse at a coordinate:

```js
(() => {
  const h = document.querySelector('xhs-publish-btn');
  const r = h.getBoundingClientRect();
  const d = document.createElement('div');
  d.id = 'sgt-commit';
  d.style.cssText = 'position:fixed;pointer-events:none;width:8px;height:8px;left:'
    + (r.left + r.width/2 + 72 - 4) + 'px;top:' + (r.top + r.height/2 - 4) + 'px';
  document.body.appendChild(d);
  return JSON.stringify({at: [r.left + r.width/2 + 72, r.top + r.height/2]});
})()
```

then `/clickAt` `#sgt-commit`. `/clickAt` dispatches at the element's centre.

**The right-hand label changes with the timer.** With the timer armed it reads
`定时发布` and commits the schedule, redirecting to `/publish/success`. With the
timer off it reads `发布` and publishes immediately — never click it in that
state. `暂存离开` also preserves an armed timer, but it is the draft path; prefer
the explicit `定时发布`.

## Verifying in 笔记管理

Navigate to `https://creator.xiaohongshu.com/new/note-manager` (POST body) and
match the card by its timestamp:

```js
[...document.querySelectorAll('.note-card')].map(c => ({
  title: (c.querySelector('[class*=title]') || {innerText: ''}).innerText.trim(),
  scheduled: !!c.querySelector('.note-card__schedule'),
  when: (c.querySelector('[class*=time],[class*=date]') || {innerText: ''}).innerText.trim(),
}))
```

Card structure:

- `.note-card__schedule` holds **only the label** `定时发布`. The timestamp is a
  sibling inside the card's time block, so the combined text reads
  `"定时发布\n2026-09-15 08:00"`. Assert on both the marker's presence and the
  expected `{date} {HH:MM}`.
- A **scheduled** card has three `.note-card__action-btn` spans (the last is
  `--del`, the middle is the pencil). An **already-published** card has five;
  its pencil is the one whose `svg path` matches a scheduled card's middle
  button (index 3 on 2026-10-01 — match by icon, never by index alone). Check
  the count first. Never delete a published note — edit it (SKILL.md "Editing a
  published note").
- `保存成功` proves nothing: it fires for a plain draft too.

### Fixing a wrongly-armed timer

The pencil opens `/publish/update?id=…` carrying every image, chip and setting
intact. The datetime flow above applies unchanged; the publish bar there has a
single button, at `cx` (`is-save-draft="false"`, `submit-text="定时发布"` for a
scheduled note), and success redirects to `/publish/editSuccess`.

**Commit there with blur + `/clickXY`.** On 2026-11-20 `/clickAt` on a proxy div at
`cx` hit-tested as `XHS-PUBLISH-BTN` and did nothing, twice (the second after a
blur). `document.activeElement.blur()` then `/clickXY?x={cx}&y={cy}` saved first
time, on both notes edited that night.

### Swapping 话题 on a scheduled note (keeps the timer)

Pencil → `/publish/update` → re-patch rAF. Remove a chip by selecting the node and
deleting it — `range.setStartBefore(a); range.setEndAfter(a); execCommand('delete')`
on the `a[data-topic]` whose `JSON.parse(dataset.topic).name` matches. Add the new
tag with the normal one-character loop and the real-row rule above. Before saving,
re-read the chip set (names AND ids) and the datetime input (must still be the
slot). After `editSuccess`, open the pencil again and re-read both — a scheduled
note edited this way stays `定时发布 {date} {HH:MM}` in 笔记管理. Images there cannot be replaced in place — see SKILL.md
"Editing a published note" for the delete/re-upload order.

## Drafts, if you ever need one

XHS's draft button is `暂存离开` (not `存草稿`). Drafts live in the **browser's
local storage**, not on XHS's servers — the on-screen warning reads
"草稿存储于当前使用的浏览器本地，在清除浏览器数据时会被删除；图文笔记最多支持保存100篇草稿，超出后将默认删除最后一篇草稿".
The `草稿箱(N)` sidebar counter increments on a successful save. This skill
schedules rather than drafts, so this is background only.

## Known gotchas

- The `/publish/publish` URL sometimes 302s to `/new/note-manager` on first
  visit. Always pass `?source=official` and re-check that the upload UI rendered.
- Multiple `input[type=file]` exist; only the `accept*=jpg` one takes images. The
  video input lives in the same DOM.
- The body editor sometimes inserts a leading `<br>` / zero-width space. Read
  `innerText` back and trim if needed.
- The publish bar's `save-disabled` / `submit-disabled` attributes read `false`
  even when the content is invalid — don't trust them; verify after committing.
- Controls on the form this skill deliberately does **not** touch: 智能标题,
  加入合集, 添加内容类型声明, 选择群聊, 引用笔记, 添加投票, 标记地点或标记朋友,
  添加路线 (disabled), 选择文件, and the 公开可见 visibility select (leave it
  public). 允许合拍 and 允许正文复制 arrive on by default.
- With 5+ managed tabs open, `/eval` starts returning HTTP 400 mid-loop and the
  CDP connection can drop (`/health` shows `connected:false`; re-run
  `web-access`'s `check-deps.mjs`). Wrap calls in a retry, `/close` each post's tab
  (only tabs this skill opened) once its 笔记管理 check passes, and make the tag loop resumable by reading the chips already
  present.
