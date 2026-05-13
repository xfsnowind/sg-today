# Threads publish flow

Start URL: `https://www.threads.com/@sgtoday.sg`
Caption source: `apps/scraper/output/social/{DATE}/threads/{theme}/caption.md` — parser returns JSON `{"main": "...", "replies": ["A", "B", "C", "D"]}`. Main goes into the first thread; each variant becomes a chained reply via "Add to thread". The full chain is then saved as a draft via Threads' native draft feature (see "Saving as draft" below).
Image source: `apps/scraper/output/social/{DATE}/instagram/{theme}/` — Threads supports up to 10 images per post. We attach all 9 IG slides (`cover.png` + `event-1.png` … `event-8.png`) before pasting the body.

## No native draft

Threads has no "save as draft" feature. Best state: composer with all 9 images attached + body pasted, stopped before Post.

Always end with:

```
[~] Threads composer ready — review & click Post (tab: <tid>)
```

## Why upload images first, then caption

Field-tested order (2026-05-13 v2):
1. **Image attachment changes the editor's height and re-renders the contenteditable** — if you paste text first, the upload triggers a layout reflow that can scramble cursor position and trigger spurious newline normalization on the text you just pasted.
2. **Threads' Lexical editor preserves existing text correctly** when images are added afterward, but the inverse is fragile.
3. **Verifying upload success is unambiguous** when no text exists yet (count of preview thumbnails in the composer). With text already pasted, the same DOM query returns mixed results.

So the canonical order is: open composer → attach images → wait for thumbnails → paste body → verify newlines → stop.

## High-level flow (verified 2026-05-13)

1. Open the start URL in a new CDP tab. Wait for hydration.
2. Find the composer trigger. Probe:
   ```js
   [...document.querySelectorAll('[role=button]')]
     .filter(el => el.offsetParent && (el.innerText||'').match(/new thread|what.s new/i))
     .map(el => ({text: (el.innerText||'').slice(0,30)}))
   ```
   The "New thread" button (in the left sidebar) is the most reliable trigger. Tag it via `setAttribute('data-sgp-new', '1')` and `/clickAt` (real-mouse, not `.click()`).
3. A `[role=dialog]` modal opens. Inside: `[contenteditable=true]` with aria-label "Empty text field. Type to compose a new post." and placeholder "What's new?".
4. **Attach all 9 IG images first.** Threads composer has an image-upload button (look for `svg[aria-label*=Attach]` or `svg[aria-label*=Image]` inside the dialog). When clicked, it surfaces a hidden `input[type=file][multiple]`. Or simpler: query `[role=dialog] input[type=file]` after the dialog opens — it's there even without clicking the icon.
   ```bash
   curl -s -X POST "http://localhost:3456/setFiles?target=$T" -d '{
     "selector": "[role=dialog] input[type=file]",
     "files": [
       "/abs/path/instagram/family/cover.png",
       "/abs/path/instagram/family/event-1.png",
       "...",
       "/abs/path/instagram/family/event-8.png"
     ]
   }'
   ```
   Wait ~5–8s for thumbnails (9 images, network-bound). Verify by counting `[role=dialog] img` (expect 9+ images in the composer thumbnail strip).
5. **Now paste the body line-by-line.** Use the same Python-built JS pattern as IG/FB (see "Pasting body" below).
6. **Verify newline count.** Threads' Lexical editor silently strips newlines on a single multi-line `execCommand('insertText', false, text)` call, just like FB. Line-by-line with `insertLineBreak` works; line-by-line with `insertParagraph` is the fallback.
7. Stop. Do NOT click "Post".

## Element discovery

```js
JSON.stringify([...document.querySelectorAll('[aria-label],[role=button],[role=textbox]')]
  .filter(el => el.offsetParent && ((el.innerText||'').match(/post|thread|attach|image|what/i) || (el.getAttribute('aria-label')||'').match(/post|thread|attach|image/i)))
  .slice(0, 20)
  .map(el => ({aria: el.getAttribute('aria-label'), text: (el.innerText||'').slice(0,40), role: el.getAttribute('role')})))
```

Useful (verified 2026-05-13):
- `"New thread"` button text (sidebar trigger)
- `"What's new?"` button text (feed-top trigger; also works)
- `"Empty text field. Type to compose a new post."` aria-label on the composer editor
- `"Post"` button at bottom-right of composer (NEVER click)
- `"Add to thread"` button (for thread chains — we don't use it)

## Pasting body / reply variant — use smart_paste.py

Each thread editor (main + each reply) is a Lexical contenteditable with the same newline failure modes as FB/IG. Use `scripts/smart_paste.py` for every paste. The selector is the last `[contenteditable=true]` in the dialog (after each "Add to thread" click, the newly created editor is at the end):

**Use `--methods insertLineBreak`** (Threads Lexical's known-good — verified 2026-05-13 with main + 4 replies all preserving content; the chain happens at the Add-to-thread level so per-editor line breaks are rare anyway).

```python
# Tag the newest editor so smart_paste can target it
tag_js = "[...document.querySelectorAll('[role=dialog] [contenteditable=true]')].pop().setAttribute('data-sgp-active','1')"
post_eval(tag_js)
# Then:
# python3 .claude/skills/sg-today-social-publish/scripts/smart_paste.py \
#     --selector '[role=dialog] [data-sgp-active="1"]' \
#     --methods insertLineBreak \
#     --text-file /tmp/sgp-{date}/th-{n}.txt > /tmp/sgp-{date}/th-{n}.js
# Fallback if primary fails: --methods insertLineBreak,beforeinputParagraph
```

The smart_paste IIFE returns `{method, len, nl, expected}` — verify via a separate `textContent.length` probe (don't trust smart_paste's own probe mid-render). If insufficient, surface `[x] Threads — reply N newline paste failed` and continue with the next reply (don't loop on a failing paste).

**Legacy line-by-line approach (kept for reference only):**

```python
import json
with open('/tmp/sgp-{date}/th.txt') as f: text = f.read().strip()
lines = text.split('\n')
js = (
    "(()=>{const el=document.querySelector('[role=dialog] [contenteditable=true]');"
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
open('/tmp/sgp-{date}/th-paste.js','w').write(js)
```

POST via `curl --data-binary @file.js` to `http://localhost:3456/eval?target=$T`.

**Critical:** after the paste, probe newline count:
```js
(document.querySelector('[role=dialog] [contenteditable=true]').innerText.match(/\n/g)||[]).length
```

Our typical Threads caption has 3 paragraphs (Hook / Picks list / Full list URL) separated by blank lines, so we expect NL ≥ 4. If NL is 0, the paste collapsed paragraphs into one run-on line — clear and retry with `insertParagraph`.

## Body length and char limit

Threads enforces a 500-char limit per post. Our `parse_caption.py` returns the main-thread body which is ≤500 (the upstream generator clamps it). If your parsed body > 500, the editor will silently truncate AT 500 — verify length:

```bash
wc -c < /tmp/sgp-{date}/th.txt   # should be ≤ ~500 (some slack for UTF-8 bytes)
```

If too long, the upstream caption generator's Threads prompt needs tightening; don't paper over it here.

## URL link card

Threads auto-renders a link card for URLs in the body. Our caption ends with `Full list: sgtoday.sg/events/week/family?utm_source=threads&utm_medium=post` which renders as a clickable card showing the SG Today page title + thumbnail (verified 2026-05-13). The UTM parameters are preserved.

## Hashtags

Threads does not transform `#tag` text into clickable links the same way Twitter/IG do — hashtags display as text but aren't full topic links. Our Threads caption.md typically omits hashtags entirely (they look spammy in Threads' conversational tone). If you find hashtags in the parsed body, leave them as-is.

## Known gotchas

- Threads sometimes prompts to "Connect with Instagram" or "Enable cross-posting" on first composer open. Decline these (look for "Not now" / "Skip" / close button) — the post is for Threads only.
- Audience selector (Anyone / Following / Mentioned) — leave at default. Don't change.
- Thread chains: don't use the "Add to thread" feature. Reply-bait variants in caption.md are for the user to post manually as separate threads/replies later.
- The composer's "X" close button at top discards everything. Don't click it.
- If the editor shows residual text from a previous session (Threads sometimes restores from local state), clear before pasting:
  ```js
  const el = document.querySelector('[role=dialog] [contenteditable=true]');
  el.focus();
  document.execCommand('selectAll');
  document.execCommand('delete');
  ```
