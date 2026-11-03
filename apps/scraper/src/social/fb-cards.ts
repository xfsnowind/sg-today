/**
 * The 1080×1350 list card attached to each Facebook group post: a kicker, a
 * two-line title and up to eight "when · what · where" rows on a flat colour.
 * The layout is the one week 1 (2026-10-19) shipped; `social:fb-cards`
 * screenshots it and fails on overflow.
 *
 * Cards are a plain list on purpose — a group post's photo is a preview the
 * reader scans, and the facts are in the text below it.
 */
export const CARD = { w: 1080, h: 1350 } as const;
export const MAX_ROWS = 8;

export interface FbCard {
  /** `card-{n}-{slug}.png`, the name the post's `- Image:` line refers to. */
  file: string;
  bg: string;
  fg: string;
  accent: string;
  kicker: string;
  /** HTML: text plus `<br>` and `<em>` (the accent colour) only. */
  title: string;
  /** [when, what, where]. */
  rows: Array<[string, string, string]>;
  /** No sgtoday.sg footer, for a group that bans commercial posts. */
  unbranded?: boolean;
}

const HEX = /^#[0-9a-f]{6}$/i;
const FILE = /^card-\d+-[a-z0-9-]+\.png$/;
const TITLE_TAGS = /<(?!\/?(?:br|em)\s*\/?>)[^>]*>/i;

export function validateCards(cards: FbCard[]): string[] {
  const errs: string[] = [];
  const files = new Set<string>();
  for (const c of cards) {
    if (!FILE.test(c.file)) errs.push(`${c.file}: file must be card-{n}-{slug}.png`);
    if (files.has(c.file)) errs.push(`${c.file}: duplicate file`);
    files.add(c.file);
    for (const k of ["bg", "fg", "accent"] as const)
      if (!HEX.test(c[k])) errs.push(`${c.file}: ${k} colour must be #rrggbb, got ${c[k]}`);
    if (!c.rows?.length || c.rows.length > MAX_ROWS)
      errs.push(`${c.file}: ${c.rows?.length ?? 0} rows, need 1–${MAX_ROWS}`);
    if (TITLE_TAGS.test(c.title)) errs.push(`${c.file}: title allows only <br> and <em>`);
  }
  return errs;
}

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export function cardHtml(c: FbCard, logo: string): string {
  const rows = c.rows
    .map(
      ([when, what, where]) =>
        `<div class="row"><div class="when">${esc(when)}</div><div><div class="what">${esc(what)}</div><div class="where">${esc(where)}</div></div></div>`,
    )
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{width:${CARD.w}px;height:${CARD.h}px;background:${c.bg};color:${c.fg};font-family:"Helvetica Neue",Helvetica,"PingFang SC","Hiragino Sans GB",Arial,sans-serif;padding:70px 76px 56px;display:flex;flex-direction:column}
.kicker{font-size:30px;letter-spacing:4px;font-weight:700;color:${c.accent};margin-bottom:20px}
h1{font-size:84px;line-height:1.02;font-weight:800;letter-spacing:-2px;margin-bottom:36px}
h1 em{font-style:normal;color:${c.accent}}
.rows{flex:1;display:flex;flex-direction:column;justify-content:flex-start}
.row{display:grid;grid-template-columns:230px 1fr;gap:28px;padding:15px 0;border-top:2px solid ${c.fg}22;align-items:baseline}
.when{font-size:30px;font-weight:800;color:${c.accent};letter-spacing:1px;white-space:nowrap}
.what{font-size:35px;font-weight:700;line-height:1.15}
.where{font-size:26px;opacity:.75;margin-top:4px}
.foot{display:flex;align-items:center;gap:20px;margin-top:30px;font-size:30px;font-weight:700}
.foot img{width:64px;height:64px;border-radius:50%}
.foot span{opacity:.8;font-weight:500;font-size:26px}
</style></head><body>
<div class="kicker">${esc(c.kicker)}</div>
<h1>${c.title}</h1>
<div class="rows">${rows}</div>
${c.unbranded ? "" : `<div class="foot"><img src="${logo}">sgtoday.sg<span>· all Singapore events, one page</span></div>`}
</body></html>`;
}
