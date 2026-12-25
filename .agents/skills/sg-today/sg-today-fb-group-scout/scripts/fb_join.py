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

Prints per group: DIALOG, JOINED, PENDING (the request waits for the admins, so
the group is not joined yet) or NOT JOINED.
"""
import json, random, sys, time, urllib.request

P = "http://localhost:3456"


def req(path, data):
    r = urllib.request.Request(P + path, data=data.encode(), method="POST")
    return urllib.request.urlopen(r, timeout=60).read().decode()


def ev(tab, js):
    return json.loads(req(f"/eval?target={tab}", js)).get("value")


RAF = "(()=>{if(!window.__origRAF){window.__origRAF=window.requestAnimationFrame;window.requestAnimationFrame=cb=>setTimeout(()=>cb(performance.now()),16);window.cancelAnimationFrame=id=>clearTimeout(id);}return 1})()"
STATE = '(()=>JSON.stringify({title:document.title,dialogs:[...document.querySelectorAll("[role=dialog]")].filter(d=>d.getAttribute("aria-label")!=="Notifications").map(d=>(d.innerText||"").slice(0,1200)),btn:[...document.querySelectorAll("[role=button]")].map(x=>(x.getAttribute("aria-label")||x.innerText||"").trim()).filter(t=>/^(join group|joined|cancel request|pending|requested|answer questions)/i.test(t))}))()'


def mark(tab, k):
    return ev(
        tab,
        "(()=>{document.querySelectorAll('[data-sgt]').forEach(x=>x.removeAttribute('data-sgt'));"
        "const bs=[...document.querySelectorAll('[role=button]')].filter(x=>(x.getAttribute('aria-label')||x.innerText||'').trim()==='Join group');"
        f"if(!bs[{k}])return 'none';bs[{k}].setAttribute('data-sgt','j');return 'ok'}})()",
    )


def verdict(s):
    """What the page says: STATE's dialogs, and its labels of the join buttons."""
    if s["dialogs"]:
        return "DIALOG"
    labels = [t.lower() for t in s["btn"]]
    if any(t.startswith("joined") for t in labels):
        return "JOINED"
    # "Cancel request", "Pending", "Requested", "Answer questions".
    if any(not t.startswith("join group") for t in labels):
        return "PENDING"
    return "NOT JOINED"


def join(tab, g):
    req(f"/navigate?target={tab}", f"https://www.facebook.com/groups/{g}/")
    time.sleep(random.uniform(6, 9))
    ev(tab, RAF)
    s = json.loads(ev(tab, STATE))
    if "Join group" not in s["btn"]:
        return "SKIP (not joinable here)", s
    for _ in range(3):
        for k in (0, 1):
            if mark(tab, k) != "ok":
                continue
            req(f"/clickAt?target={tab}", "[data-sgt=j]")
            time.sleep(7)
            s = json.loads(ev(tab, STATE))
            if verdict(s) != "NOT JOINED":
                return verdict(s), s
    return verdict(s), s


def main():
    tab = open(sys.argv[1]).read().strip()
    for g in sys.argv[2:]:
        said, s = join(tab, g)
        print(g, said, json.dumps(s, ensure_ascii=False)[:1500], flush=True)
        if said.startswith("SKIP"):
            continue
        if said == "DIALOG":
            print("STOP: the group asks questions or rules — hand it to the owner")
            break
        time.sleep(random.uniform(20, 40))


if __name__ == "__main__":
    main()
