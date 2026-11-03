"""Read each group's About page (description, rules, activity), read-only.

usage: python3 fb_about.py <tab-id-file> <ids.txt> <out.jsonl>
ids.txt: one group id or vanity name per line. Appends {id, about}.
"""
import json,sys,time,random,urllib.request
P="http://localhost:3456"
T=open(sys.argv[1]).read().strip()
ids=[l.strip() for l in open(sys.argv[2]) if l.strip()]
out=open(sys.argv[3],"a")
def req(path,data):
    r=urllib.request.Request(P+path,data=data.encode(),method="POST")
    return urllib.request.urlopen(r,timeout=60).read().decode()
JS=r'''(async()=>{for(const b of [...document.querySelectorAll("[role=main] [role=button], [role=main] div[role=button] span")].filter(x=>/^See more$/.test((x.innerText||"").trim()))){b.click();await new Promise(r=>setTimeout(r,400))};const m=document.querySelector("[role=main]")||document.body;const t=m.innerText||"";const i=t.indexOf("About this group");return t.slice(i,i+4000).replace(/\n{2,}/g,"\n")})()'''
for g in ids:
    req(f"/navigate?target={T}",f"https://www.facebook.com/groups/{g}/about")
    time.sleep(random.uniform(6,9))
    v=json.loads(req(f"/eval?target={T}",JS))["value"]
    out.write(json.dumps({"id":g,"about":v},ensure_ascii=False)+"\n"); out.flush()
    print(g,len(v),flush=True)
    time.sleep(random.uniform(3,6))
