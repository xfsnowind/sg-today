// Render the week's Facebook group cards and gate them.
//
//   pnpm social:fb-cards -- output/social/fb-groups/2026-10-26
//
// Reads {dir}/cards.json (FbCard[], src/social/fb-cards.ts), screenshots each
// card at 1080×1350 to {dir}/{file}, and exits 1 if the spec is invalid, the
// page grows past the canvas, or any row's text is wider than its column.
// Also fails a post whose `- Image:` names a card that cards.json lacks.
import { globSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { CARD, cardHtml, validateCards, type FbCard } from "../src/social/fb-cards.js";
import { parseFbPost } from "../src/social/fb-lint.js";

const dirArg = process.argv.slice(2).find((a) => a !== "--" && !a.startsWith("--"));
if (!dirArg) {
  console.error("usage: social:fb-cards -- <fb-groups week dir>");
  process.exit(2);
}
const dir = resolve(dirArg);
const cards = JSON.parse(readFileSync(join(dir, "cards.json"), "utf8")) as FbCard[];
const errs = validateCards(cards);
const files = new Set(cards.map((c) => c.file));
for (const f of globSync(`${dir}/[0-9]-*.md`)) {
  const img = parseFbPost(readFileSync(f, "utf8")).image;
  if (img && !files.has(img)) errs.push(`${f.split("/").pop()}: image ${img} is not in cards.json`);
}
if (errs.length) {
  for (const e of errs) console.log(`  ✗ ${e}`);
  process.exit(1);
}

const logoPath = resolve(import.meta.dirname, "../../web/public/brand/profile/profile-400.jpg");
const logo = `data:image/jpeg;base64,${readFileSync(logoPath).toString("base64")}`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: CARD.w, height: CARD.h } });
let failed = 0;
for (const c of cards) {
  await page.setContent(cardHtml(c, logo), { waitUntil: "load" });
  const problems = await page.evaluate(`(() => {
    const out = [];
    if (document.body.scrollHeight > ${CARD.h}) out.push("page grows to " + document.body.scrollHeight + "px");
    for (const el of document.querySelectorAll(".what, .where, .when, h1, .kicker"))
      if (el.scrollWidth > el.clientWidth + 1) out.push("text overflows: " + el.textContent.trim());
    return out;
  })()`);
  await page.screenshot({ path: join(dir, c.file), type: "png" });
  const list = problems as string[];
  if (list.length) failed += 1;
  console.log(`  ${list.length ? "✗" : "✓"} ${c.file}${list.map((p) => `\n      ${p}`).join("")}`);
}
await browser.close();
console.log(`\n[fb-cards] ${cards.length} card(s), ${failed} with errors`);
process.exit(failed ? 1 : 0);
