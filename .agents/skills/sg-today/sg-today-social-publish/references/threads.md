# Threads publish flow

Start URL: `https://www.threads.com/@sgtoday.sg`
Caption source: `apps/scraper/output/social/{DATE}/threads/{theme}/caption.md` — parser returns JSON `{"main": "...", "replies": ["A body", "B body", …]}`. Main goes into the first thread; **each variant becomes a chained reply via "Add to thread"** (the chain is the whole post on Threads — that's what users see). The full chain is then saved as a draft via Threads' native draft feature.
Image source: `apps/scraper/output/social/{DATE}/instagram/{theme}/` — Threads supports up to 10 images per post. We attach the IG reel stills (`reel/00-cover.jpg` + `reel/01.jpg` … `reel/NN.jpg`) before pasting the body. **The old top-level `cover.jpg` / `event-*.jpg` (4:5) no longer exists** — IG went reel-first.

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

## High-level flow (verified 2026-05-20)

1. Open the start URL in a new CDP tab. Wait for hydration.
2. Find the composer trigger. **Use the "What's new?" feed-top input** — clicking the "New thread" sidebar button is unreliable on the threads.com SPA (the click registers but the composer doesn't open). The feed-top "What's new?" trigger reliably opens the dialog every time.
   ```js
   [...document.querySelectorAll('div')]
     .filter(el => el.offsetParent && el.innerText === "What's new?" && el.getBoundingClientRect().width < 1000)
   ```
   Tag and `/clickAt` it (real-mouse, not `.click()`).
3. A `[role=dialog]` modal opens. Inside: `[contenteditable=true]` with aria-label "Empty text field. Type to compose a new post." and placeholder "What's new?".
4. **Attach all 9 IG images first.** Threads composer has an image-upload button (look for `svg[aria-label*=Attach]` or `svg[aria-label*=Image]` inside the dialog). When clicked, it surfaces a hidden `input[type=file][multiple]`. Or simpler: query `[role=dialog] input[type=file]` after the dialog opens — it's there even without clicking the icon.
   ```bash
   curl -s -X POST "http://localhost:3456/setFiles?target=$T" -d '{
     "selector": "[role=dialog] input[type=file]",
     "files": [
       "/abs/path/instagram/family/reel/00-cover.jpg",
       "/abs/path/instagram/family/reel/01.jpg",
       "...",
       "/abs/path/instagram/family/reel/09.jpg"
     ]
   }'
   ```
   Wait ~5–8s for thumbnails (9 images, network-bound). Verify by counting `[role=dialog] img` (expect 9+ images in the composer thumbnail strip).
5. **Now paste the main body via `smart_paste.py --methods beforeinputParagraph`.** `insertLineBreak` puts text in but produces `br=0` — Threads' current Lexical build wants `beforeinputParagraph` to materialize paragraph breaks (`<br>` count matches `expected`).
6. **Verify newline count + main length.** If `main > 500 chars` Threads disables the "Add to thread" button (`aria-disabled="true"`, `cursor: not-allowed`) so the chain can't be built. The publish skill should detect this BEFORE pasting and trim upstream — but if it slips through, surface `[x] Threads — main thread 583c > 500c, Add to thread disabled` and proceed without chaining variants.
7. **Chain each reply variant via "Add to thread" (NEW 2026-05-20).** For each variant in `replies[]` returned by the parser:
   - Tag and `/clickAt` the `[role=dialog] [role=button]` with text `Add to thread`. A new editor is appended to the dialog as the LAST `[contenteditable=true]`.
   - Tag the new editor (`editors[editors.length-1].setAttribute('data-sgp-active', '<label>')`) and `smart_paste --methods beforeinputParagraph --selector '[role=dialog] [data-sgp-active="<label>"]'`.
   - Wait ~2s between Add-to-thread and the smart_paste — the new editor needs to mount and receive focus.
   - Each variant body is typically 200-300c (well under the per-thread 500c limit), so individual variants rarely trip the limit.
8. Stop. Do NOT click "Post". Final state: one main thread editor + N variant editors, all populated, "Post" button visible.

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

Threads enforces a **500-char limit per post** (each thread in a chain is its own 500-char post). Our `parse_caption.py` returns the main + variants separately; each must be ≤500 individually.

**Critical 2026-05-20 finding:** when the main thread > 500c, Threads silently sets `aria-disabled="true"` on the "Add to thread" button (`cursor: not-allowed`). The chain CANNOT be built until the main is trimmed. The editor itself accepts the over-length paste, but the chain step is blocked.

**Pre-flight gate (orchestrator-side, MUST run BEFORE opening the composer):**

```python
data = parse_caption_threads("apps/scraper/output/social/{date}/threads/{theme}/caption.md")
if len(data["main"]) > 500:
    # Surface to user — don't auto-trim, the upstream generator should produce ≤500c mains.
    print(f"[x] Threads main is {len(data['main'])}c (>500). Trim upstream or skip variants.")
for i, v in enumerate(data["replies"]):
    if len(v) > 500:
        print(f"[x] Threads variant {i} is {len(v)}c (>500). Trim or skip.")
```

If main > 500c, options:
1. (Best) Stop the publish skill, regenerate the caption via `/sg-today-instagram` to clamp main to ≤500c, retry.
2. (Manual fallback) Open the composer manually and edit the main body before clicking Add to thread.
3. (Skip variants) Continue without chaining; main pastes fine but the chain is lost. Caption file then carries reply-bait copy that the user can paste manually as comments.

The upstream `/sg-today-instagram` SKILL Step 3 MUST clamp main to ≤500c. See its Step 3 "Companion captions on other platforms" section.

## URL link card

Threads auto-renders a link card for URLs in the body. Our caption ends with `Full list: sgtoday.sg/events/week/family?utm_source=threads&utm_medium=post` which renders as a clickable card showing the SG Today page title + thumbnail (verified 2026-05-13). The UTM parameters are preserved.

## Hashtags

Threads does not transform `#tag` text into clickable links the same way Twitter/IG do — hashtags display as text but aren't full topic links. Our Threads caption.md typically omits hashtags entirely (they look spammy in Threads' conversational tone). If you find hashtags in the parsed body, leave them as-is.

## Known gotchas

- Threads sometimes prompts to "Connect with Instagram" or "Enable cross-posting" on first composer open. Decline these (look for "Not now" / "Skip" / close button) — the post is for Threads only.
- Audience selector (Anyone / Following / Mentioned) — leave at default. Don't change.
- **Thread chains via "Add to thread" (updated 2026-05-20):** chain reply variants automatically. Old guidance ("don't use Add to thread") is OBSOLETE — Threads UX is now thread-chain-first (the multi-post chain is the canonical post shape) and the skill walks the chain end-to-end. Reply variants in caption.md become chained replies in the same dialog; the whole chain saves as one draft.
- **"Add to thread" disabled state:** if you see `aria-disabled="true"` on the button, the active editor's body exceeds Threads' per-post limit (500c). Trim BEFORE Add — the button only enables once every editor in the chain is ≤500c.
- The composer's "X" close button at top discards everything. Don't click it.
- If the editor shows residual text from a previous session (Threads sometimes restores from local state), clear before pasting:
  ```js
  const el = document.querySelector('[role=dialog] [contenteditable=true]');
  el.focus();
  document.execCommand('selectAll');
  document.execCommand('delete');
  ```
