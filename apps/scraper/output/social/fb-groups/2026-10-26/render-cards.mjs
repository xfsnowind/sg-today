// Render the five FB group cards (1080x1350) with Playwright.
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(process.env.PW_PATH);
import { readFileSync } from "node:fs";

const OUT = process.argv[2];
const logo = "data:image/jpeg;base64," + readFileSync(process.argv[3]).toString("base64");

const cards = JSON.parse(readFileSync(process.argv[4], "utf8"));

const html = (c) => `<!doctype html><html><head><meta charset="utf-8">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{width:1080px;height:1350px;background:${c.bg};color:${c.fg};font-family:"Helvetica Neue",Helvetica,"PingFang SC","Hiragino Sans GB",Arial,sans-serif;padding:70px 76px 56px;display:flex;flex-direction:column}
.kicker{font-size:30px;letter-spacing:4px;font-weight:700;color:${c.accent};margin-bottom:20px}
h1{font-size:84px;line-height:1.02;font-weight:800;letter-spacing:-2px;margin-bottom:36px}
h1 em{font-style:normal;color:${c.accent}}
.rows{flex:1;display:flex;flex-direction:column;justify-content:flex-start;gap:0}
.row{display:grid;grid-template-columns:230px 1fr;gap:28px;padding:15px 0;border-top:2px solid ${c.fg}22;align-items:baseline}
.when{font-size:30px;font-weight:800;color:${c.accent};letter-spacing:1px;white-space:nowrap}
.what{font-size:35px;font-weight:700;line-height:1.15}
.where{font-size:26px;opacity:.75;margin-top:4px}
.foot{display:flex;align-items:center;gap:20px;margin-top:30px;font-size:30px;font-weight:700}
.foot img{width:64px;height:64px;border-radius:50%}
.foot span{opacity:.8;font-weight:500;font-size:26px}
</style></head><body>
<div class="kicker">${c.kicker}</div>
<h1>${c.title}</h1>
<div class="rows">${c.rows.map(([w, t, p]) => `<div class="row"><div class="when">${w}</div><div><div class="what">${t}</div><div class="where">${p}</div></div></div>`).join("")}</div>
<div class="foot"><img src="${logo}">sgtoday.sg<span>· all Singapore events, one page</span></div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
for (const c of cards) {
  await page.setContent(html(c), { waitUntil: "load" });
  const overflow = await page.evaluate(() => document.body.scrollHeight > 1350);
  await page.screenshot({ path: `${OUT}/${c.file}`, type: "png" });
  console.log(c.file, overflow ? "OVERFLOW" : "ok");
}
await browser.close();
