"""Join public groups as the identity the browser is acting as. Only after the
owner has approved the exact list.

usage: python3 fb_join.py <tab-id-file> <group-id> [<group-id> ...]

A group page carries two "Join group" buttons (the header and a sticky copy),
and in a CDP background tab a click often does not register. So each button is
tried in turn, up to three rounds. It stops at the first dialog — membership
questions or rules to agree to are the owner's to answer, never ours.

The notifications panel is a [role=dialog] that sits in the DOM whenever the
Page has unread notifications; it is not a join dialog (2026-11-30: it made
two groups read as DIALOG before any click had landed).
"""
import json, random, sys, time, urllib.request

P = "http://localhost:3456"
T = open(sys.argv[1]).read().strip()


def req(path, data):
    r = urllib.request.Request(P + path, data=data.encode(), method="POST")
    return urllib.request.urlopen(r, timeout=60).read().decode()


def ev(js):
    return json.loads(req(f"/eval?target={T}", js)).get("value")


RAF = "(()=>{if(!window.__origRAF){window.__origRAF=window.requestAnimationFrame;window.requestAnimationFrame=cb=>setTimeout(()=>cb(performance.now()),16);window.cancelAnimationFrame=id=>clearTimeout(id);}return 1})()"
STATE = '(()=>JSON.stringify({title:document.title,dialogs:[...document.querySelectorAll("[role=dialog]")].filter(d=>d.getAttribute("aria-label")!=="Notifications").map(d=>(d.innerText||"").slice(0,1200)),btn:[...document.querySelectorAll("[role=button]")].map(x=>(x.getAttribute("aria-label")||x.innerText||"").trim()).filter(t=>/^(join group|joined|cancel request|pending|requested|answer questions)/i.test(t))}))()'


def mark(k):
    return ev(
        "(()=>{document.querySelectorAll('[data-sgt]').forEach(x=>x.removeAttribute('data-sgt'));"
        "const bs=[...document.querySelectorAll('[role=button]')].filter(x=>(x.getAttribute('aria-label')||x.innerText||'').trim()==='Join group');"
        f"if(!bs[{k}])return 'none';bs[{k}].setAttribute('data-sgt','j');return 'ok'}})()"
    )


def settled(s):
    return s["dialogs"] or any(not t.lower().startswith("join group") for t in s["btn"])


for g in sys.argv[2:]:
    req(f"/navigate?target={T}", f"https://www.facebook.com/groups/{g}/")
    time.sleep(random.uniform(6, 9))
    ev(RAF)
    s = json.loads(ev(STATE))
    if "Join group" not in s["btn"]:
        print(g, "SKIP (not joinable here)", json.dumps(s, ensure_ascii=False)[:400])
        continue
    for _ in range(3):
        for k in (0, 1):
            if mark(k) != "ok":
                continue
            req(f"/clickAt?target={T}", "[data-sgt=j]")
            time.sleep(7)
            s = json.loads(ev(STATE))
            if settled(s):
                break
        if settled(s):
            break
    verdict = "DIALOG" if s["dialogs"] else ("JOINED" if settled(s) else "NOT JOINED")
    print(g, verdict, json.dumps(s, ensure_ascii=False)[:1500], flush=True)
    if s["dialogs"]:
        print("STOP: the group asks questions or rules — hand it to the owner")
        break
    time.sleep(random.uniform(20, 40))
