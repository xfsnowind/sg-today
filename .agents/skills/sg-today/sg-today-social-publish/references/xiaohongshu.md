# Xiaohongshu (RedNote) publish flow

Start URL: `https://creator.xiaohongshu.com/publish/publish?source=official`
(Do NOT use `/new/note-manager` — that's the note inbox, not the upload form.)

> **Last walked end-to-end live on 2026-09-14** with the `2026-09-15 rednote/tech`
> post (7 images, 10 tags): form filled completely — images, title, body, 10 real
> chips, 原创声明 on, location 新加坡, timer armed at `2026-09-15 08:00` — and the
> publish bar deliberately NOT clicked. Every step below is a measurement from
> that run. Several long-standing instructions in the previous version of this
> file were wrong; where the old text is actively harmful it is called out so a
> future reader does not reintroduce it.

## Proxy call shape — POST, not query strings

The `web-access` CDP proxy changed in **v2.5.3**: `GET /new?url=…` and
`GET /navigate?target=…&url=…` now return HTTP 400 with a migration notice
instead of navigating. Verified still true 2026-09-14. Pass the URL as the POST
body:

```bash
curl -s -X POST --data-raw 'https://creator.xiaohongshu.com/publish/publish?source=official' \
     http://localhost:3456/new
curl -s -X POST --data-raw 'https://creator.xiaohongshu.com/new/note-manager' \
     "http://localhost:3456/navigate?target=$T"
```

`target` still travels in the query string (it is an opaque id with no special
characters).

## ⛔ Step zero: unfreeze requestAnimationFrame

A tab made by `/new` is a **background** tab (`document.visibilityState ===
"hidden"`) and Chrome freezes `requestAnimationFrame` there — measured
2026-09-14, a self-rescheduling rAF loop ticked **0 times in 3 seconds**. XHS's
`d-*` widgets reveal and position their popovers inside rAF callbacks, so in a
hidden tab the `d-select` pickers, the `d-switch` toggles and the datepicker
popover **silently do nothing**: the click hits the right element, the proxy
reports `clicked: true`, `elementFromPoint` agrees the element is on top, and no
popover appears.

This is what every "that control wants the other click method" note in the old
version of this file actually was. Proven: with rAF patched, one `/clickAt` on
`.address-card-select` opened the picker first try, after six alternating
`/click` + `/clickAt` attempts had all no-opped.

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
late patch only reaches per-call lookups: applied mid-session it opened the
picker but its option list still would not render. Log
`document.visibilityState` in the run output — `hidden` is expected, and it is
the most useful line in the log when a later step no-ops.

## The dismissed 原创声明 modal eats real mouse clicks for up to a minute

After 声明原创 is confirmed, the modal leaves the screen at once but the node
stays in the DOM — `display:flex`, `opacity:1`, fully hit-testable — and on one
run it was still there past **20s** (gone by ~60s). While it lingers it owns a
large central box, rect `[356, 274, 716, 316]` (x 356–1072, y 274–590 at a
1427px viewport).

The 添加地点 row's centre is (540, 436), **inside that box**, so a `/clickAt`
aimed there lands on the dead modal:

```
elementFromPoint(540, 436) -> IMG. / DIV.block1 / DIV.originalContainer
rowIsHit: false
```

`/click` ignores hit-testing and still works — which is why the folklore
recorded "this one wants `/click`". Before every `/clickAt` that follows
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
fall back to `/click`. Cheapest fix — **do 原创声明 last**, after the location and
the timer, so nothing needs a real mouse afterwards.

## Read the state from the DOM — you almost never need a screenshot

Every gate in this flow has a machine-readable signal. The previous version of
this file leaned on screenshots for the switches and the publish-bar label; that
is no longer necessary and it hid real failures behind "looks about right".

| What you want to know | Read this |
| --- | --- |
| Which composer tab is active | `input[type=file]`'s `accept` — `.jpg,.jpeg,.png,.webp` means 图文 |
| How many images XHS accepted | `document.querySelector('.status').innerText` → `"7/18"` |
| …cross-check | `document.querySelectorAll('.img-list .img-container').length` |
| Body length as **XHS** counts it | `document.querySelector('.editor-length-wrapper').innerText` → `"771 \n/1000"` |
| Real 话题 chips | `editor.querySelectorAll('a[data-topic]')`, name via `JSON.parse(a.dataset.topic).name` |
| A switch's on/off state | its card's `.d-switch-simulator.className` → contains `checked --color-bg-primary` or `unchecked --color-bg-fill` |
| Whether the location stuck | `document.querySelector('.address-card-select .d-select-content').innerText` |
| **Whether the timer is armed** | `document.querySelector('xhs-publish-btn').getAttribute('submit-text')` → `发布` = off, `定时发布` = armed |
| The armed datetime | the only visible `input` whose value matches `/\d{4}-\d{2}-\d{2}/` |
| A campaign got auto-attached | `/取消关联/.test(document.body.innerText)` |

⚠️ **The `n/1000` counter has a space in it** — `"771 \n/1000"`, split across a
`.editor-length-wrapper` div and a `.max-length` span. The old probe
`document.body.innerText.match(/(\d+)\/1000/)` therefore matches **nothing** and
reads as "no counter on the page". Use `.editor-length-wrapper` and a tolerant
regex `/(\d+)\s*\/\s*1000/`.

XHS's count is the one that matters, and it is neither the editor's `innerText`
length nor its `textContent` length. Measured on the 2026-09-14 run: a 702-char
body plus 10 chips read **771** to XHS, 830 by `textContent`, 894 by `innerText`
(the chips carry a hidden `<span class="content-hide">[话题]#</span>` that inflates
both). Budget ~7 chars per chip on top of the body.

## The page does not scroll; the inner container does

`document.body.scrollHeight === window.innerHeight` (807 on the test run), so
`/scroll?target=…` is a no-op on this page. The scroll container is
`.publish-page-content` (1982 / 743 on the test run). Bring a control into view
with `el.scrollIntoView({block:'center'})` inside the same `/eval` that tags it,
then `/clickAt` the tag.

## Caption + image source

Caption: `apps/scraper/output/social/{DATE}/rednote/{theme}/caption.md` — the
parser returns exactly `{"title": …, "body": …}`; **hashtags are left in `body`**
and there is no `tags` array. Split the trailing `#tag #tag …` line off yourself
and feed the names to the 话题 flow below.

Images: `cover.jpg` + `event-1.jpg` … `event-N.jpg` from the same folder, cover
first so it becomes slide 1. `eventTarget` is 17, so a full post uploads **18
files — exactly XHS's cap**, which the composer itself shows as `18` in `.status`.

## Hard limits (re-verified 2026-09-14)

- **Images:** 18. `.status` reads `{accepted}/18` — `"18/18"` on a full post
  (cover + `event-1..17`, accepted whole, 2026-09-14).
- **Title:** ~20 CJK chars, enforced by Vue — the input's `maxLength` is `-1`, so
  there is no HTML-level cap to read. Longer titles truncate silently.
- **Body:** hard limit 1000 (`.editor-length-wrapper`), **working ceiling 900**.
  Between 900 and 1000 the contenteditable empirically drops paragraph breaks
  during paste and renders a wall of text. Clamp upstream in
  `/sg-today-rednote`; trim defensively here.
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
   Wait ~8s, then check `.status` reads `{N}/18`.
4. **Set the title** via the native-setter trick.
5. **Paste the body** (hashtag line stripped) with `smart_paste.py --methods insertParagraph`.
6. **Attach the 话题 chips** — type each tag one character at a time, poll the
   dropdown, `/click` the exact row. See below; this is the step that breaks.
7. **Set the location to 新加坡** — 添加组件 → 添加地点.
8. **Check 关联活动** and click 取消关联 if a campaign attached itself.
9. **Arm 定时发布** — switch, then drive the datetime panel.
10. **Tick 原创声明 LAST** — switch → modal checkbox → 声明原创. Its dismissed
    modal blocks real mouse clicks for up to a minute, so nothing that needs
    `/clickAt` may come after it.
11. **Verify everything from the DOM** (table above), including
    `submit-text === "定时发布"`.
12. **Click the right half of the publish bar** via a proxy div at `cx + 72`.
13. **Confirm in 笔记管理** that the card carries `.note-card__schedule` and the
    expected timestamp.

## Switching to the 图文 tab

The page defaults to 上传视频. There are three `上传图文` spans; one sits
off-screen at roughly `top: -9926px`, so filter by `0 < rect.top < 200`.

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
  "files": ["/abs/.../cover.jpg", "/abs/.../event-1.jpg", "…"]
}'
```

Then wait ~8s and verify:

```js
JSON.stringify({
  status: document.querySelector('.status').innerText,                   // "7/18"
  tiles:  document.querySelectorAll('.img-list .img-container').length,  // 7
  idx:    [...document.querySelectorAll('.img-idx')].map(e => e.textContent.trim()),
})
```

Do **not** count `document.querySelectorAll('img')` — the page carries the phone
preview, the thumbnail strip and the sidebar icons, so the number is meaningless
(35 `<img>` nodes for a 7-image post on the test run).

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

`el.value = title` alone does not trigger Vue's reactive update. Placeholder on
the test run: `填写标题会有更多赞哦`.

## Pasting the body — `smart_paste.py --methods insertParagraph`

Re-verified 2026-09-14: a 702-char / 28-newline body came back
`insertParagraph(perfect)` and produced 29 `<p>` blocks. `insertLineBreak` is
rejected by this editor; do not run the 5-method default chain (a silent
`selectAll+delete` failure between methods accumulates the caption N times).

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

## Tags → 话题 chips — type one character at a time

**This is the step that silently produces a post full of dead gray hashtags, and
the previously documented recipe was the cause.** The editor is **TipTap**
(chips render as `<a class="tiptap-topic" data-topic='{"id":…,"name":…}'>`), and
its suggestion plugin builds the topic query from the *incremental* editor
transaction. Insert `' #新加坡活动'` as one `execCommand('insertText')` call and the
dropdown opens on a query the plugin never updated: it shows `无结果`, and stays
that way. Measured 2026-09-14: 6 consecutive tags each polled for a full 15s and
returned nothing, leaving six plain `#tag` strings in the body — the exact
symptom previously misread as the topic API rate-limiting the account.

Insert the tag **one character per `/eval`** and the query fires immediately.
Same run, same tags, same session: 6/6 chips on the first pass, dropdown
populated in 0.5–5.5s, ~3–8s per tag end to end.

The old "Stage 2 — place the Selection cursor inside `span.suggestion`" is
**not needed**. The dropdown appears on its own once the characters arrive
incrementally. Do not reintroduce it.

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

def await_items(timeout=15.0):
    """Poll the VISIBLE tippy-box. '加载中' means keep waiting."""
    waited = 0.0
    while waited < timeout:
        time.sleep(0.5); waited += 0.5
        r = ev("(()=>{const b=[...document.querySelectorAll('.tippy-box')].filter(x=>x.offsetParent).pop();"
               "if(!b)return'NOBOX';"
               "return JSON.stringify({n:b.querySelectorAll('.item').length,t:b.innerText.slice(0,6)})})()")
        try:
            d = json.loads(r)
        except Exception:
            continue
        if d['n'] > 0:
            return d['n'], waited
    return 0, waited

def commit(tag):
    mk = ev("(()=>{const it=[...document.querySelectorAll('.tippy-box .item')];"
            "const ex=it.find(i=>i.innerText.split('\\n')[0].trim()==='#%s');"
            "const p=ex||it[0];if(!p)return'NO_ITEM';"
            "document.querySelectorAll('[data-sgp-topic]').forEach(x=>x.removeAttribute('data-sgp-topic'));"
            "p.setAttribute('data-sgp-topic','1');"
            "return (ex?'EXACT ':'FIRST ')+p.innerText.split('\\n')[0]})()" % tag)
    if mk == 'NO_ITEM':
        return False
    click('[data-sgp-topic="1"]')          # /click — a real mouse is swallowed by tippy
    for _ in range(10):
        time.sleep(0.4)
        if tag in chip_names():
            return True
    return False
```

Notes that each cost a debugging session:

- **`/click`, not `/clickAt`.** `/clickAt` lands on the right row (the proxy
  echoes back `#新加坡活动2142.7万浏览`), the row highlights, the dropdown stays
  open, and no chip is created. `/click` converts first time.
- **Match the exact row.** The list is prefix-ranked, so `#新加坡亲子` sits above
  `#新加坡亲子游`; take `item.innerText.split('\n')[0] === '#' + tag` and fall back
  to row 0 only when there is no exact hit. Rows read `#新加坡\n71.9亿浏览`.
- **Poll, don't sleep.** The dropdown's own states are `加载中` → rows, or
  `无结果`. A fixed sleep either wastes 6s per tag or fires early; polling for
  `.item > 0` with a ~15s ceiling handles both.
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
  text node to the parent `<p>` and the hashtag survives. Verified on the
  2026-09-14 run: a cleanup that unwrapped left `  #新加坡活动 #AI黑客松 …` in the
  body. Select the node and `execCommand('delete')`.
- **Never bulk-strip `#` from all text nodes.** The chip anchors contain `#`
  too; a blanket regex unwraps every chip (10 chips → 10 bare words in one past
  run). The `closest('a[data-topic]')` guard above is what keeps them.

Re-read the chip count after the sweep to prove nothing was lost.

## Tick 原创声明

The four switches on the form are `.custom-switch-card` elements — **exactly
four, one each**: 原创声明 (内容设置 block), then 允许合拍, 允许正文复制, 定时发布
(更多设置 block). 允许合拍 and 允许正文复制 default to **on**; leave them. Never
pick a switch by index — filter cards by their own label text.

**The state is readable**: each card's `.d-switch-simulator` className carries
`unchecked --color-bg-fill` or `checked --color-bg-primary`. (The *parent*
`.d-switch` does not expose it — that is where the old "you must screenshot the
toggle" advice came from.)

```python
# 1. tag + scroll + click the switch, all in one eval (Vue re-renders drop
#    attributes set in an earlier call)
ev("(()=>{const c=[...document.querySelectorAll('.custom-switch-card')]"
   ".find(x=>(x.innerText||'').startsWith('原创声明'));if(!c)return'NOCARD';"
   "const sw=c.querySelector('.d-switch');sw.id='sgt-orig';"
   "sw.scrollIntoView({block:'center'});"
   "return c.querySelector('.d-switch-simulator').className})()")
clickAt('#sgt-orig')        # /clickAt flipped this one on the test run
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

**Do not gate on the modal disappearing.** It leaves the screen immediately but
stays in the DOM far longer than you would guess — past **20s** on one run, gone
by ~60s — still `display:flex; opacity:1`, and `elementFromPoint` at its centre
keeps returning its own children. The switch class is the honest gate. But the
lingering node is not harmless: while it is there it **swallows every `/clickAt`
aimed inside its box**, which is why this step goes LAST. See "The dismissed
原创声明 modal eats real mouse clicks" at the top of this file.

If you skip the modal, the switch reverts when the form commits and the
original-content flag is silently lost. Leave the secondary
添加内容类型声明 / AI-generated / brand-collab declarations untouched.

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
must be reachable (no leftover modal). Both are at the top of this file.

**Address the input by selector, never via `document.activeElement`.** There are
**two** `.d-select-input-filter input` nodes on this page — one in
`.address-card-select`, one in `.group-card-select` (选择群聊) — and **both report
`offsetParent` truthy even while their pickers are closed** (measured
2026-09-14). So "the visible filter input" is ambiguous and `activeElement`
drifts between evals:

```js
const el = document.querySelector('.address-card-select .d-select-input-filter input');
```

**Type with the native setter.** Verified 2026-09-14 — it fires the query and
results land in ~1.4s:

```js
el.focus();
Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '新加坡');
el.dispatchEvent(new Event('input', {bubbles: true}));
```

**Prove the list is live before you read anything off it.** Issue a deliberately
different query (`Esplanade`) and confirm row 0 changes. On the verification run
a dead list survived four `新加坡` re-queries *and* an `Esplanade` search with row
0 stuck on `新加坡鸡饭 / 北京市海淀区…` — which read convincingly like "the
Singapore country row is not in the results". It was a stale list, not a result
set. Two rules follow: **never conclude anything about the rows from a list you
have not proven live**, and **never fall back to row 0** — on that dead list row
0 was a chicken-rice shop in Beijing.

### The one thing that actually breaks here: scope the option list

There are **five** `.d-dropdown` nodes on this page and only one is visible; the
hidden ones keep all 50 of their `.option-item` children, with a live
`offsetParent`. A document-wide `querySelectorAll('.option-item')` therefore
reads a *stale* list forever — the nearby-POI defaults (`Regent Park`,
`22 Jln Lempeng`, …). That is the whole of the old "the search never fires, the
list stays on its nearby-POI defaults" diagnosis: the search had fired, the
query had returned, and the probe was looking at the wrong dropdown. Read
through the visible one:

```js
const dd = [...document.querySelectorAll('.d-dropdown')]
             .find(d => getComputedStyle(d).display !== 'none');
```

The same trap applies to "is the dropdown still open?" — counting `.option-item`
proves nothing either way.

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

## 关联活动 — check, don't assume

The 关联活动 block lists whatever campaigns XHS is promoting, each with a `关联`
button; an attached one shows `取消关联` instead.

**Two runs on 2026-09-14 gave opposite outcomes** — run A: no auto-link; run B:
`小红书外人节` attached. In run B it attached while the location picker had never
successfully opened and the row still read `添加地点`, so the auto-link is **not**
caused by picking a location. It just happens sometimes.

```js
/取消关联/.test(document.body.innerText)   // true => a campaign is attached
```

Earlier runs found a campaign auto-attached after picking the location and this
file claimed it happened "on every run". **It did not reproduce on 2026-09-14** —
both offered campaigns (`Pick你的每周时刻`, `猛兽派对登岛秘籍`) still read `关联`
after 新加坡 was set. So: check on every run, click 取消关联 with **`/click`**
(five `/clickAt` passes did nothing in a past run) if one is attached, and don't
treat its absence as a failed step. Unlinking does not disturb an armed timer.

## Arming 定时发布

The switch is the 4th `.custom-switch-card`, in 更多设置. Filter by label text,
tag and scroll in one eval, click, then confirm via `.d-switch-simulator`.

**If a switch will not flip, it is almost always frozen rAF — not the click
method.** Patch `requestAnimationFrame` first (top of this file); that turned
six failed alternating clicks into a first-try success on the location picker.
Run B also had `/clickAt` no-op on the 原创声明 switch, which run A had flipped
with `/clickAt` — the difference was tab visibility, not the switch. Keep the
try-both loop as a fallback and the simulator class as the gate:

```python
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
20 minutes** (`2026-09-14 18:52` on the test run). It is a `.d-datepicker-wrapper`
/ `.custom-date-picker` containing `input.d-text`.

### Setting the datetime: drive the PANEL, never the input's value

**The native setter fails here, in the worst possible way.** On 2026-09-05 it
updated the visible input to the target, the pre-commit check read that same
input and passed, and the commit armed the component's *internal* state — still
now+20min. The post went out the same afternoon, three days early, and 笔记管理
was the only place that showed it. The input is a display, not the state.

Real clicks on the panel move the state. Measured 2026-09-14:

1. **Open** with `/clickAt` directly on `.d-datepicker-wrapper` — **no proxy div
   needed** (the old instruction to build one here was unnecessary). A second
   click toggles it shut, so check `.d-datepicker-calendar` before clicking
   rather than clicking blind.
2. **Day.** Check the calendar's header contains `{year}年` and `{month}月` and
   abort if not — the grid shows trailing days of both neighbouring months, so
   9/8 and 10/8 both read `"8"`. Then take the cell by class, not by offset
   arithmetic: **every unselectable cell carries `disabled`**, so
   `.d-datepicker-cell:not(.disabled)` whose text equals the day is unambiguous.
   On the test run the 42-cell grid had exactly 15 enabled cells — the 14th to
   the 28th, i.e. **today through +14 days**. Click with JS `.click()` in an
   `/eval`.
3. **Hour / minute.** Two `.d-timepicker-timebar` columns; identify them by item
   count — **24 = hours, 60 = minutes** — never by x coordinate. Rows are
   `.d-timepicker-time` and their text is `08\n时` / `00\n分`, so match
   `innerText.trim().split('\n')[0]`. The active row carries `active`.
4. **The panel stays open through the day click and the hour click**, and closes
   after the **minute** click. All three cells go in one open session — the old
   "reopen before each step" is wrong and the extra `/clickAt` would toggle the
   panel shut.
5. **The value updates within ~0.5s**, not 2s. Read the input back to confirm the
   displayed value tracks (`2026-09-15 18:52` → `08:52` → `08:00`), but remember
   it is only corroboration — the real proof is `submit-text`.

```js
// day
(() => {
  const c = document.querySelector('.d-datepicker-calendar');
  if (!(c.innerText.includes('2026年') && c.innerText.includes('9月'))) return 'WRONGMONTH';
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
width (rect `[361.5, 717, 680, 90]` at a 1427 px viewport on the test run), and
the two button centres sit **144 px apart, symmetric about the host centre**:

| Button | Centre | Verified |
| --- | --- | --- |
| `暂存离开` (left) | `cx - 72`, `cy` | (630, 762) |
| `发布` / `定时发布` (right) | `cx + 72`, `cy` | (774, 762) |

where `cx = rect.left + rect.width/2`, `cy = rect.top + rect.height/2`. Both
matched the rendered button centres on the screenshot to within 1 px. On the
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

then `/clickAt` `#sgt-commit`. `/clickAt` dispatches at the element's centre —
confirmed independently (a click on a `[710, 637, 308, 44]` field reported
`x: 863.5 = 710 + 154`).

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

Structure, measured 2026-09-14:

- `.note-card__schedule` holds **only the label** `定时发布`. The timestamp is a
  sibling inside the card's time block, so the combined text reads
  `"定时发布\n2026-09-15 08:00"`. Assert on both the marker's presence and the
  expected `{date} {HH:MM}`.
- A **scheduled** card has three `.note-card__action-btn` spans (the last is
  `--del`, the middle is the pencil). An **already-published** card has five. So
  "the pencil is the middle of three" only holds for scheduled cards — never
  index blind; check the count first.
- `保存成功` proves nothing: it fires for a plain draft too.

### Fixing a wrongly-armed timer

The pencil opens `/publish/update?id=…` carrying every image, chip and setting
intact. The datetime flow above applies unchanged; the publish bar there has a
single button, at `cx`, and success redirects to `/publish/editSuccess`.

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
  `web-access`'s `check-deps.mjs`). Wrap calls in a retry, close each post's tab
  once committed, and make the tag loop resumable by reading the chips already
  present.
