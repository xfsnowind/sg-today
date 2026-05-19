# Instagram publish flow

Start URL: `https://www.instagram.com/sgtoday.sg/`
Caption source: `apps/scraper/output/social/{DATE}/instagram/{theme}/caption.md` — parser returns ONLY the `## Caption` section (no hashtags). Hashtags are pasted manually into the first comment by the user after publishing — IG's ranking treats first-comment hashtags identically to caption hashtags but keeps the visible post body clean. The `## Hashtags` section is available separately via `--platform instagram-hashtags`.
Image source: `apps/scraper/output/social/{DATE}/instagram/{theme}/` — `cover.png` + `event-1.png` … `event-8.png` (9 files; uploaded in this order so cover is slide 1).

## No native draft — but we can pre-fill location + aspect ratio

Instagram web has no "save as draft" feature for image posts. Best state: composer at Caption step with images uploaded, **Original aspect ratio** selected, caption + hashtags pasted, **location set to Singapore**, stopped before Share. The user clicks "Share" manually.

Always end with:

```
[~] Instagram composer ready — review & click Share (tab: <tid>)
```

## High-level flow (verified 2026-05-13)

1. Open the start URL in a new CDP tab. Wait for the profile to fully render — IG hydrates lazily; sidebar SVGs may take 3–5s to appear.
2. Find `svg[aria-label="New post"]` in the sidebar. The simple `link.click()` does NOT open the popover menu (IG uses hover-state JS). Use the proxy's `/clickAt` endpoint — this dispatches a real mouse event via CDP `Input.dispatchMouseEvent` that IG's handlers respond to.
3. After clicking, the sidebar expands into a popover sub-menu with three SVG icons: `Post`, `Live video`, `Ad`. These render to the **right** of the sidebar (e.g. x=172 instead of x=24).
4. Click `svg[aria-label="Post"]` via `/clickAt`. A `[role=dialog]` modal opens with title "Create new post" and text "Drag photos and videos here / Select From Computer".
5. Inside the modal find `input[type=file][multiple]` (inside `[role=dialog]`). Upload all 9 images via `/setFiles`. Wait ~5s for the Crop screen to render.
6. **Choose Original aspect ratio** (not 1:1 — that would crop the slides):
   - Click the `svg[aria-label="Select Crop"]` button (lower-left of the Crop screen). Wrap the SVG in its parent button: `svg.closest('button,[role=button]')` and `/clickAt` that.
   - The aspect picker shows 4 options: `Original`, `1:1`, `4:5`, `16:9`. Click the one whose `innerText.trim() === 'Original'`.
   - Rationale: our slides are pre-rendered at the platform's native sizes (1080×1350 for IG); "Original" preserves that without re-cropping. Earlier versions of this skill picked "4:5" — that's also workable for our current slides but Original is more robust to future slide-size changes.
7. Click `Next` (top-right blue button). The Edit/filters screen appears.
8. Click `Next` again. The Caption screen appears. Heading: "Create new post". The composer has:
   - `[contenteditable=true][aria-label*=caption]` (note: aria-label is "Write a caption..." with trailing ellipsis)
   - A "0/2,200" character counter
   - "Add location", "Accessibility", "Advanced Settings" buttons
9. **Paste the caption line-by-line** (see "Pasting caption" below).
10. **Add location: Singapore** (see "Setting location" below).
11. Stop. Do NOT click "Share".

## Element discovery — visibility quirk

IG sidebar elements are inside a fixed-position container whose `offsetParent` returns null even when visually visible. Standard `el.offsetParent !== null` filter misses them. Use `getBoundingClientRect()` width > 0 instead:

```js
JSON.stringify([...document.querySelectorAll('svg[aria-label]')]
  .map(s => { const r = s.getBoundingClientRect(); return {a: s.getAttribute('aria-label'), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width)}; })
  .filter(o => o.w > 0)
  .slice(0, 30))
```

## Triggering the New post hover popover

```bash
# Tag the link element so we can target it
curl -s -X POST "http://localhost:3456/eval?target=$T" --data-raw 'document.querySelector("svg[aria-label=\"New post\"]").closest("a").setAttribute("data-sgp-new","1")'

# Real-mouse click via CDP (NOT el.click() — IG ignores synthetic clicks for this)
curl -s -X POST "http://localhost:3456/clickAt?target=$T" --data-raw 'a[data-sgp-new="1"]'

# Wait, then verify the popover items appeared
sleep 1
curl -s -X POST "http://localhost:3456/eval?target=$T" --data-raw 'JSON.stringify([...document.querySelectorAll("svg[aria-label]")].map(s=>{const r=s.getBoundingClientRect();return{a:s.getAttribute("aria-label"),y:Math.round(r.y)}}).filter(o=>o.y>0))'
# Expect to see: Post, Live video, Ad (with x≈172, indicating popover offset)

# Click the "Post" sub-item
curl -s -X POST "http://localhost:3456/eval?target=$T" --data-raw 'document.querySelector("svg[aria-label=Post]").closest("a").setAttribute("data-sgp-post","1")'
curl -s -X POST "http://localhost:3456/clickAt?target=$T" --data-raw 'a[data-sgp-post="1"]'
```

Do NOT navigate to `https://www.instagram.com/create/style/` — IG redirects this to `/` (home feed) and does not open the composer.

## Image upload

```bash
curl -s -X POST "http://localhost:3456/setFiles?target=$T" -d '{
  "selector": "[role=dialog] input[type=file][multiple]",
  "files": [
    "/abs/path/instagram/family/cover.png",
    "/abs/path/instagram/family/event-1.png",
    "...",
    "/abs/path/instagram/family/event-8.png"
  ]
}'
```

Order matters: cover.png first → it becomes slide 1 (the carousel cover/profile thumbnail).

## Selecting Original aspect ratio

```js
// Open the crop dropdown
document.querySelector('[role=dialog] svg[aria-label="Select Crop"]').closest('button,[role=button]').setAttribute('data-sgp-crop','1');
// then /clickAt 'button[data-sgp-crop="1"]' or '[data-sgp-crop="1"]'
// After dropdown opens, find the "Original" option
const orig = [...document.querySelectorAll('[role=dialog] [role=button]')]
  .find(el => el.offsetParent && (el.innerText||'').trim() === 'Original');
orig?.click();  // simple .click() works for this dropdown item
```

## Pasting caption — use smart_paste.py (mandatory gate)

Always use `scripts/smart_paste.py` for the IG caption. It tries 4 break methods + verifies newline count + returns a JSON the orchestrator gates on. See SKILL.md "Pasting captions — newlines matter".

**Use `--methods beforeinputParagraph`** (IG Lexical's known-good — same Lexical build as FB, verified 2026-05-13 run 3 producing 13 `<br>` in one `<p>`). NEVER omit `--methods` on IG — same accumulation bug as FB.

```bash
python3 .claude/skills/sg-today-social-publish/scripts/smart_paste.py \
    --selector '[role=dialog] [contenteditable=true][aria-label*=caption]' \
    --methods beforeinputParagraph \
    --text-file /tmp/sgp-{date}/ig.txt \
    > /tmp/sgp-{date}/ig-paste.js
curl -s -X POST "http://localhost:3456/eval?target=$T" --data-binary @/tmp/sgp-{date}/ig-paste.js
# Verify with a DIRECT probe after 2s wait (smart_paste's own probe is unreliable mid-render):
sleep 2
curl -s -X POST "http://localhost:3456/eval?target=$T" --data-raw \
    'JSON.stringify({tC:document.querySelector("[role=dialog] [contenteditable=true][aria-label*=caption]")?.textContent?.length, br:document.querySelectorAll("[role=dialog] [contenteditable=true][aria-label*=caption] br").length})'
# Expect tC ≈ expectedLen (emoji-count fuzz allowed), br ≈ paragraph-count - 1.
# Fallback if primary fails: --methods beforeinputParagraph,insertParagraph,innerHTML
```

The `[aria-label*=caption]` substring selector handles IG's `aria-label="Write a caption..."` (with trailing ellipsis) without quote-escaping.

**Legacy ad-hoc loop (kept for reference only):**

The IG caption field is a Lexical contenteditable. Single multi-line `insertText` works on IG but is fragile — line-by-line is the safe path that also works on FB/Threads.

```python
import json
with open('/tmp/sgp-{date}/ig.txt') as f: text = f.read().strip()
lines = text.split('\n')
js = (
    "(()=>{const el=document.querySelector('[role=dialog] [contenteditable=true][aria-label*=caption]');"
    "if(!el)return'NOEDITOR';"
    "el.focus();"
    "const lines=" + json.dumps(lines) + ";"
    "for(let i=0;i<lines.length;i++){"
    "  if(lines[i])document.execCommand('insertText',false,lines[i]);"
    "  if(i<lines.length-1)document.execCommand('insertLineBreak');"
    "}"
    "return 'LEN:'+el.innerText.length+',NL:'+(el.innerText.match(/\\n/g)||[]).length"
    "})()"
)
open('/tmp/sgp-{date}/ig-paste.js','w').write(js)
```

Then `curl --data-binary @/tmp/sgp-{date}/ig-paste.js`. Verify: `NL` count must be > 0 if the caption had paragraphs (our IG caption typically has 15+ newlines).

The IG Lexical editor's `insertText` for a single multi-line blob fails with an "Uncaught" JS error — always split first.

The aria-label attribute selector `[aria-label*=caption]` (substring match) avoids double-quote escaping headaches with the literal "Write a caption..." value.

## Setting location: Singapore — must click the autocomplete suggestion

The "Add location" input is on the Caption screen. Probe to find it:

```js
[...document.querySelectorAll('[role=dialog] input[type=text]')]
  .filter(i => i.offsetParent && (i.placeholder||'').match(/location/i))
  .map(i => ({placeholder: i.placeholder, value: i.value}))
```

The field renders inline (no separate "Add location" button to open it — the input is always present on the Caption screen below the caption textarea).

**The flow is mandatory THREE steps**. Setting `value` alone leaves the field looking pre-filled, but IG won't attach the location to the post unless you CLICK the autocomplete suggestion that appears:

```python
import time, urllib.request

TID = os.environ['IG']
def post(body):
    req = urllib.request.Request(f'http://localhost:3456/eval?target={TID}',
                                 data=body.encode('utf-8'), method='POST')
    return urllib.request.urlopen(req).read().decode()

# 1. Set value + dispatch input event (this triggers IG's debounced fetch)
post("""(()=>{const el=[...document.querySelectorAll('[role=dialog] input[type=text]')].find(i=>(i.placeholder||'').match(/location/i));
if(!el)return'NOLOC';el.focus();
const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
s.call(el,'Singapore');
el.dispatchEvent(new Event('input',{bubbles:true,cancelable:true}));
el.dispatchEvent(new KeyboardEvent('keyup',{key:'e',code:'KeyE',bubbles:true,cancelable:true}));
return 'VAL:'+el.value})()""")

# 2. WAIT for the autocomplete to appear (IG fetches from server with debounce).
# Verified 2026-05-13 — autocomplete needs ≥ 1.5s on a normal connection, more on slow links.
time.sleep(2)

# 3. Find the suggestion and click it. IG renders suggestions in a popup that lives
# OUTSIDE the [role=dialog] (typically a sibling of body), so DON'T scope your
# search to [role=dialog]. Look document-wide for elements with text starting "Singapore".
pick_js = """(()=>{
  const candidates=[...document.querySelectorAll('[role=option],[role=button],[role=menuitem],li,div,button')]
    .filter(el=>{
      if(!el.offsetParent)return false;
      const t=(el.innerText||'').trim();
      // Match "Singapore" or "Singapore, Singapore" or "Singapore · ..." — the bare
      // "Singapore" suggestion is typically near the top with shortest text.
      if(!/^Singapore\\b/i.test(t))return false;
      // Skip the input itself + any caption text that happens to contain the word.
      if(el.tagName==='INPUT')return false;
      if(t.length>80)return false;
      return true;
    });
  if(!candidates.length)return JSON.stringify({error:'NO_SUGGESTIONS'});
  // Prefer the shortest match (most specific) — IG usually puts plain "Singapore" first.
  candidates.sort((a,b)=>a.innerText.length-b.innerText.length);
  const target=candidates[0];
  target.click();
  return JSON.stringify({clicked:target.innerText.slice(0,60),tag:target.tagName.toLowerCase()})
})()"""
result = post(pick_js)
print("location pick:", result)

# 4. Verify — after click, the location should appear as a chip/label in the dialog.
# Probe for the input value (might have changed to the canonical name) AND for any
# chip-like element near where the input used to be.
time.sleep(1)
verify = post("""(()=>{const el=[...document.querySelectorAll('[role=dialog] input[type=text]')].find(i=>(i.placeholder||'').match(/location/i));
const chips=[...document.querySelectorAll('[role=dialog] *')].filter(e=>e.offsetParent&&(e.innerText||'').trim()==='Singapore'&&e.childElementCount<3);
return JSON.stringify({inputVal:el?.value,chipCount:chips.length})})()""")
print("location verify:", verify)
```

If `location pick` returns `NO_SUGGESTIONS` after 2s, the synthetic `input` event didn't trigger IG's autocomplete fetch. Increase the wait to 3s, then 4s. If still empty after 4s total, IG's autocomplete is being blocked by anti-bot detection — surface `[~] Instagram location not set; please type "Singapore" manually` and move on.

The reason synthetic events SOMETIMES fail to trigger IG autocomplete: IG's input handler listens for `keyup` events (not just `input`), and our synthetic keyup with `key:'e'` only counts as ONE keypress while real users type multiple keys. Dispatching a sequence of keyups (one per character of "Singapore") would more faithfully mimic real typing — that's an enhancement for future iterations.

**Common gotchas:**
- IG suggestion popup may render at very high z-index but OUTSIDE the dialog DOM tree. Don't scope your suggestion query to `[role=dialog]`.
- Suggestions may include city + country variants like "Singapore", "Singapore, Singapore", "Republic of Singapore". Prefer the **shortest text** match — that's the bare "Singapore" entry which IG ranks highest for the country-level tag.
- A suggestion clicked successfully will replace the input value with the canonical location name (e.g. "Singapore, Singapore") and render a chip-style label near the input. Verify with `inputVal` and `chipCount` probes.

## Known gotchas

- IG sometimes shows a "Welcome to a new way to post" promo before the file picker; dismiss the visible "Continue" / close button before proceeding.
- If "Create" sidebar icon is grayed/missing on the profile, the user is logged out — abort with `[x] Instagram — login required`.
- The Create modal's "X" close button at top-right discards everything. Don't click it.
- Carousel order can't be changed easily after upload via web — re-do if order is wrong.
- After picking aspect, IG re-renders the image previews. Wait ~1s before clicking "Next" so the layout settles.
- The "Add location" feature occasionally shows a permission prompt the first time it's used in a session. If a permission prompt appears, do NOT click — surface to the user.
