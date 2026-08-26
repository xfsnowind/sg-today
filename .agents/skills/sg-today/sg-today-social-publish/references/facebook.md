# Facebook publish flow

Start URL: `https://www.facebook.com/profile.php?id=61589266501043`
Caption source: `apps/scraper/output/social/{DATE}/facebook/{theme}/caption.md`
Image source: `apps/scraper/output/social/{DATE}/instagram/{theme}/` — `reel/00-cover.jpg` + `reel/01.jpg` … `reel/NN.jpg` (the 1080×1920 stills). FB has no FB-specific images; it reuses IG's reel set. **The old top-level `cover.jpg` / `event-*.jpg` (4:5) no longer exists** — IG went reel-first, so paths that reference them will simply not resolve.

## Reality check — FB Pages have NO inline "Save as draft" (verified 2026-05-13)

The modern FB Page composer (the "Create post" dialog that opens from "What's on your mind?") only exposes two paths to commit a post:
- **Publish now** (the blue "Post" button at the bottom of the Post settings screen)
- **Scheduling options → Schedule for later** (set a specific date/time in the future)

There is no "Save as draft" menu item, no "..." overflow with a draft option, and no kebab in the composer. Drafts for Pages now live in **Meta Business Suite** (`business.facebook.com`) as a separate workflow. Our skill does NOT auto-navigate there because the user explicitly stays inside facebook.com for this flow.

**Best state we can deliver:** composer pre-filled (images + caption), audience set to the most-restricted available option, stopped at the Post settings screen. The user manually picks one of:
- Click "Scheduling options" → choose a far-future date (e.g. +30 days) → "Schedule for later" → post sits as a scheduled draft the user can edit
- Click "Post" to publish immediately
- Close the composer (X) to discard

## High-level flow

1. Open the start URL in a new CDP tab. Wait for page load (`/info` ready=complete).
2. Find the composer trigger: `[role=button]` with text `What's on your mind?`. Click it.
3. The "Create post" dialog (`[role=dialog][aria-label="Create post"]`) opens.
4. Inside the dialog, find `input[type=file][multiple]` (there will be one whose `closest('[role=dialog]')` is the create-post dialog — typically the 4th input on the page). Use `/setFiles` to upload all 9 images.
5. Wait ~5s for thumbnail previews. Verify with `document.querySelectorAll('[role=dialog] img').length` increasing.
6. Find the contenteditable editor: `[role=dialog] [contenteditable=true][role=textbox]`. Focus + paste line-by-line (see "Pasting caption" below).
7. Verify newline count: `(el.innerText.match(/\n/g) || []).length` should be approximately `caption.split('\n').length - 1`. If zero and the caption had paragraphs, the paste failed — clear and retry with `insertParagraph` instead of `insertLineBreak`.
8. Open the audience picker (`[aria-label*="Edit privacy"]`) and select the most-restricted option available (see "Audience restriction" below). On Pages this is typically `Public` (the only option for Pages); skip this step if no other choice is offered.
9. Click "Next" (the blue button bottom-right of the composer). The Post settings dialog opens.
10. Stop here. Do NOT click "Post". Print `[~] Facebook composer ready — Post settings open, manually Schedule for later or Post`.

## Element discovery — what to probe for

FB's class names are scrambled. Always discover by aria-label or visible text:

```js
JSON.stringify([...document.querySelectorAll('[aria-label],[role=button]')]
  .filter(el => el.offsetParent && (((el.innerText||'').toLowerCase()).match(/post|photo|video|mind|create|what|next|schedule|audience/) || ((el.getAttribute('aria-label')||'').toLowerCase()).match(/post|photo|video|mind|create|what|next|schedule|audience/)))
  .slice(0, 25)
  .map(el => ({aria: el.getAttribute('aria-label'), text: (el.innerText||'').slice(0,60), role: el.getAttribute('role')})))
```

Useful labels (verified 2026-05-13):
- `What's on your mind?` (no aria-label, button text) — composer trigger
- `[aria-label="Create post"]` — main dialog
- `[aria-label="Photo/video"]` — image upload entry
- `[aria-label="Next"]` — advance to Post settings screen
- `[aria-label="Edit privacy. Sharing with Public."]` — audience picker

## Image upload

```bash
curl -s -X POST "http://localhost:3456/setFiles?target=$T" -d '{
  "selector": "[role=dialog] input[type=file][multiple]",
  "files": [
    "/abs/path/instagram/family/reel/00-cover.jpg",
    "/abs/path/instagram/family/reel/01.jpg",
    "...",
    "/abs/path/instagram/family/reel/09.jpg"
  ]
}'
```

The dialog has 4 file inputs total; only the one matching `[role=dialog] input[type=file][multiple]` is the right one. Wait 5s for thumbnails before pasting text — uploading while typing can lose characters.

## Pasting caption — use smart_paste.py (mandatory gate)

**Verified failure modes 2026-05-13:** a single multiline `execCommand('insertText', false, fullText)` silently strips `\n`. `insertLineBreak`, `insertParagraph`, and `selectAll`+`delete` all sometimes silently no-op too. Re-pasting after a failed clear DOUBLES the editor content.

The only safe approach is `scripts/smart_paste.py` — it tries 4 break methods, verifies newline count, and returns a JSON that the orchestrator must gate on. See SKILL.md "Pasting captions — newlines matter".

**Use `--methods beforeinputParagraph`** (FB Lexical's known-good break method — verified 2026-05-13 run 3 producing 13 `<br>` inside one `<p>`). NEVER omit `--methods` on FB: the default 4-method chain accumulates 2× / 3× / 4× content because Lexical silently rejects `selectAll+delete` between methods.

```bash
python3 .claude/skills/sg-today-social-publish/scripts/smart_paste.py \
    --selector '[role=dialog] [contenteditable=true][role=textbox]' \
    --methods beforeinputParagraph \
    --text-file /tmp/sgp-{date}/fb.txt \
    > /tmp/sgp-{date}/fb-paste.js

curl -s -X POST "http://localhost:3456/eval?target=$T" --data-binary @/tmp/sgp-{date}/fb-paste.js
# IMPORTANT: smart_paste's own probe mid-render reports tC=0 on FB Lexical.
# Wait 2s, then verify with a DIRECT probe:
sleep 2
curl -s -X POST "http://localhost:3456/eval?target=$T" --data-raw \
    'JSON.stringify({tC:document.querySelector("[role=dialog] [contenteditable=true][role=textbox]")?.textContent?.length, br:document.querySelectorAll("[role=dialog] [contenteditable=true][role=textbox] br").length})'
# Expect tC ≈ expected text length (within ~1% — emoji counting differs), br ≈ paragraph count - 1.
# If both look right → [✓] FB pasted. If tC < 50% of expected → fall back: --methods beforeinputParagraph,insertParagraph,innerHTML
```

The legacy ad-hoc loop below remains for understanding/reference; use smart_paste.py in production.

**Legacy approach (deprecated, kept for reference only):**

```python
# Build JS in Python, POST via curl --data-binary
import json
with open('/tmp/sgp-{date}/fb.txt') as f: text = f.read().strip()
lines = text.split('\n')
js = (
    "(()=>{const el=[...document.querySelectorAll('[role=dialog] [contenteditable=true][role=textbox]')][0];"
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
open('/tmp/sgp-{date}/fb-paste.js','w').write(js)
```

Then post the file:

```bash
curl -s -X POST "http://localhost:3456/eval?target=$T" --data-binary @/tmp/sgp-{date}/fb-paste.js
```

**Always verify** the response NL count is non-zero (if the source had multiple paragraphs). If NL=0 after paste:
- Clear the editor: `document.execCommand('selectAll'); document.execCommand('delete')` then await 200ms
- Re-paste using `insertParagraph` instead of `insertLineBreak` (paragraph creates `<p>` blocks, line-break creates `<br>`)

Never call `execCommand('insertText', false, multilineText)` in one shot — it strips `\n`.

## Audience restriction (best-effort)

On FB Pages, the audience picker typically only offers "Public" (Pages are public-facing by nature). If the picker exposes additional options like "Restricted" or specific audience segments, prefer the narrowest one. Code:

```js
// Open the audience picker
document.querySelector('[role=dialog] [aria-label*="Edit privacy"]')?.click();
// After it opens, probe options:
JSON.stringify([...document.querySelectorAll('[role=dialog] [role=radio], [role=dialog] [role=menuitem]')]
  .filter(el => el.offsetParent)
  .map(el => ({a: el.getAttribute('aria-label'), text: (el.innerText||'').slice(0,40)})))
```

If only "Public" is offered, skip the audience step — there's nothing more restrictive to pick.

## Known gotchas

- The "Create post" dialog actually contains the editor AND the "Create post" duplicate dialog AND a flyout for "Add to your post". When probing, iterate `[...document.querySelectorAll('[role=dialog]')]` and inspect each.
- After clicking "Next", a new "Post settings" dialog overlays. The original "Create post" dialogs stay in the DOM; the editor we pasted into is still the one in dialog index 0. Do NOT try to re-paste once on Post settings — the editor is no longer the source-of-truth for the post.
- The "Schedule for later" date picker requires DOM-level value setting plus dispatching `input` events — Vue/React form state needs the native setter trick:
  ```js
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(dateInput, '2026-06-13');
  dateInput.dispatchEvent(new Event('input', {bubbles: true}));
  ```
- If FB shows "Switch to your Page" prompt before composer opens, accept it (button with text "Switch") to post as Page rather than user.
- If a CAPTCHA / security check appears, stop immediately. Report `[x] Facebook — security check required`.

## Optional: Meta Business Suite alternative

For a true "Save as draft" experience on Pages, the URL is:
```
https://business.facebook.com/latest/composer?asset_id={page_id}
```

That composer (different UI, same Page) has a "Save as draft" button. The skill currently does NOT use this alternative because the user's tabs target facebook.com directly, but it's a documented fallback if a true draft is required.
