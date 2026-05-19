#!/usr/bin/env python3
"""Generate a JS payload that pastes multi-line text into a Lexical/Draft/Vue
contenteditable, with three safeguards verified against the 2026-05-13 runs:

1. **Sync length measurement via `textContent`.** Lexical computes `innerText`
   from rendered layout which can lag behind DOM mutations — after a long
   insertText loop, `innerText.length` was returning 1 even when textContent
   was already 1083. Using `textContent.length` (synchronous, doesn't depend
   on layout) makes the abort-on-clear-failure logic actually work.

2. **DOM-structure newline count.** `(textContent.match(/\\n/g)||[]).length`
   doesn't count `<br>` or `<p>` boundaries. We count `<br>` + (`<p>` - 1)
   directly from the DOM.

3. **5th method — `innerHTML` rewrite + `input` event.** For XHS / Vue-style
   editors that reject ALL four execCommand variants, this last-resort method
   sets `el.innerHTML` to `<p>line</p><p>line</p>…` directly and dispatches
   `input` to refresh the framework's reactive state. Risky on Lexical (will
   be rejected by its mutation observer) but the only thing that produces real
   paragraph breaks on Xiaohongshu's editor.

The IIFE returns JSON `{method, len, nl, expected, expectedLen, sample}`.
"""

import argparse
import json
import sys
from pathlib import Path
from typing import List, Optional


ALL_METHODS = [
    "insertLineBreak",
    "insertParagraph",
    "beforeinputParagraph",
    "beforeinputLineBreak",
    "innerHTML",
]


def build_paste_js(selector: str, text: str, methods_order: Optional[List[str]] = None) -> str:
    lines = text.split("\n")
    expected_nl = max(0, len(lines) - 1)
    expected_len = len(text)
    if methods_order is None:
        methods_order = ALL_METHODS
    else:
        unknown = [m for m in methods_order if m not in ALL_METHODS]
        if unknown:
            raise ValueError(f"unknown method(s): {unknown}; valid: {ALL_METHODS}")
    js = (
        "(()=>{"
        "const sel='" + selector + "';"
        "const initial=document.querySelector(sel);"
        "if(!initial)return JSON.stringify({error:'NOEDITOR',selector:sel});"
        "const lines=" + json.dumps(lines, ensure_ascii=False) + ";"
        "const expected=" + str(expected_nl) + ";"
        "const expectedLen=" + str(expected_len) + ";"
        # Re-query el on EVERY access — FB/IG re-mount dialogs after upload, making
        # stale references silently fail (textContent=0 on detached node).
        "const getEl=()=>document.querySelector(sel);"
        "const focusEnd=()=>{const el=getEl();if(!el)return;el.focus();const s=window.getSelection();const r=document.createRange();r.selectNodeContents(el);r.collapse(false);s.removeAllRanges();s.addRange(r);};"
        "const reflow=()=>{const el=getEl();if(el)el.offsetHeight;};"
        "const measureLen=()=>{reflow();const el=getEl();return el?el.textContent.length:0;};"
        "const measureNl=()=>{reflow();const el=getEl();if(!el)return 0;return el.querySelectorAll('br').length+Math.max(0,el.querySelectorAll('p').length-1);};"
        "const tryClear=()=>{const before=measureLen();if(before===0)return true;const el=getEl();if(!el)return false;el.focus();document.execCommand('selectAll');document.execCommand('delete');return measureLen()<=Math.max(2,Math.floor(before*0.1));};"
        "const pasteInsertText=(breakFn)=>{focusEnd();for(let i=0;i<lines.length;i++){if(lines[i])document.execCommand('insertText',false,lines[i]);if(i<lines.length-1)breakFn();}return{len:measureLen(),nl:measureNl()};};"
        "const pasteInnerHTML=()=>{"
        "const el=getEl();if(!el)return{len:0,nl:0};"
        "const esc=s=>s.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));"
        "el.innerHTML=lines.map(l=>'<p>'+(l?esc(l):'<br>')+'</p>').join('');"
        "el.dispatchEvent(new Event('input',{bubbles:true,cancelable:true}));"
        "el.dispatchEvent(new Event('change',{bubbles:true,cancelable:true}));"
        "return{len:measureLen(),nl:measureNl()};"
        "};"
        "const ALL_METHODS={"
        "insertLineBreak:()=>pasteInsertText(()=>document.execCommand('insertLineBreak')),"
        "insertParagraph:()=>pasteInsertText(()=>document.execCommand('insertParagraph')),"
        "beforeinputParagraph:()=>pasteInsertText(()=>{const el=getEl();if(el)el.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertParagraph',bubbles:true,cancelable:true}))}),"
        "beforeinputLineBreak:()=>pasteInsertText(()=>{const el=getEl();if(el)el.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertLineBreak',bubbles:true,cancelable:true}))}),"
        "innerHTML:()=>pasteInnerHTML()"
        "};"
        "const order=" + json.dumps(methods_order) + ";"
        "const methods=order.map(n=>[n,ALL_METHODS[n]]);"
        "let best=null;"
        "let abortReason=null;"
        "for(let i=0;i<methods.length;i++){"
        "const [name,fn]=methods[i];"
        "if(i>0){if(!tryClear()){abortReason='clear failed before '+name;break;}}"
        "let r;"
        "try{r=fn();}catch(e){r={len:measureLen(),nl:measureNl(),threw:String(e&&e.message||e).slice(0,40)};}"
        "if(!best||r.nl>best.nl||(r.nl===best.nl&&r.len>best.len)){best={name:name+(r.threw?'(threw:'+r.threw+')':''),len:r.len,nl:r.nl};}"
        "if(r.len>=Math.floor(expectedLen*0.5)&&r.nl>=Math.floor(expected*0.8)){"
        "return JSON.stringify({method:name+'(perfect)',len:r.len,nl:r.nl,expected,expectedLen,sample:(getEl()?.textContent||'').slice(0,80)});"
        "}"
        "}"
        "let status='(failed)';"
        "if(best){"
        "if(best.nl>=Math.floor(expected*0.8))status='(perfect-late)';"
        "else if(best.len>=Math.floor(expectedLen*0.5))status='(text-only)';"
        "else status='(insufficient)';"
        "}"
        "if(abortReason)status=status.replace(/\\)$/,', '+abortReason+')');"
        "return JSON.stringify({method:(best?best.name:'none')+status,len:best?best.len:0,nl:best?best.nl:0,expected,expectedLen,abortReason,sample:(getEl()?.textContent||'').slice(0,80)});"
        "})()"
    )
    return js


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--selector", required=True)
    parser.add_argument("--text-file", required=True, type=Path)
    parser.add_argument(
        "--methods",
        default=",".join(ALL_METHODS),
        help=(
            "Comma-separated method order to try. Default: all 5 methods in the "
            "standard fallback sequence. For known-good platforms specify ONE method "
            "to avoid the 4-method accumulation bug — see SKILL.md 'Per-platform "
            "known-good methods' for the per-platform recommended value."
        ),
    )
    args = parser.parse_args()
    if not args.text_file.exists():
        print(f"error: text file not found: {args.text_file}", file=sys.stderr)
        return 2
    methods = [m.strip() for m in args.methods.split(",") if m.strip()]
    text = args.text_file.read_text(encoding="utf-8").rstrip("\n")
    try:
        sys.stdout.write(build_paste_js(args.selector, text, methods))
    except ValueError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
