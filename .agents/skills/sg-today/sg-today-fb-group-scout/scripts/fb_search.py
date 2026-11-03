"""Facebook group search, read-only: one search page per term.

usage: python3 fb_search.py <tab-id-file> <terms.txt> <out.jsonl>
Appends {q, url, name, card} per group found. Never clicks anything.
"""
import json,sys,time,random,urllib.request,urllib.parse
P="http://localhost:3456"
T=open(sys.argv[1]).read().strip()
terms=[l.strip() for l in open(sys.argv[2]) if l.strip()]
out=open(sys.argv[3],"a")
def req(path,data):
    r=urllib.request.Request(P+path,data=data.encode(),method="POST")
    return urllib.request.urlopen(r,timeout=60).read().decode()
JS=r'''(()=>{const m=new Map();document.querySelectorAll('a[href*="/groups/"]').forEach(a=>{const h=a.href.split("?")[0];if(/\/groups\/(search|joins|feed|discover|create)/.test(h))return;const n=(a.innerText||"").trim();if(!n)return;let c=a;for(let i=0;i<6&&c;i++){c=c.parentElement;if(c&&/members/.test(c.innerText||""))break}m.set(h,[n,(c?.innerText||"").replace(/\s+/g," ").slice(0,200)])});return JSON.stringify([...m.entries()])})()'''
for t in terms:
    req(f"/navigate?target={T}","https://www.facebook.com/groups/search/groups/?q="+urllib.parse.quote(t))
    time.sleep(random.uniform(5,8))
    urllib.request.urlopen(f"{P}/scroll?target={T}&y=2500",timeout=30).read()
    time.sleep(random.uniform(2.5,4))
    v=json.loads(json.loads(req(f"/eval?target={T}",JS))["value"])
    for url,(name,card) in v:
        out.write(json.dumps({"q":t,"url":url,"name":name,"card":card},ensure_ascii=False)+"\n")
    out.flush()
    print(t,len(v),flush=True)
    time.sleep(random.uniform(3,6))
