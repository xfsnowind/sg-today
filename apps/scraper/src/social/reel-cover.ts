// Reel cover templates — several DISTINCT 1080×1920 cover layouts so each theme
// gets a different cover style instead of one hardcoded mosaic (the Phase-A
// "all covers are C02" miss the sg-today-instagram skill warns against). Mirrors
// the C-template catalog, adapted to the 9:16 reel frame:
//   mosaic     (C02) — full-bleed 2×N photo grid + centred ink title band
//   duotone    (C03) — single hero tinted full-bleed + big centred title
//   masthead   (C04) — brand top bar + one framed hero + serif title on paper
//   grid-panel (C06) — 2×2 photo grid top + solid colour title panel bottom
//   swiss      (C07) — type-led colour block + a strip of small framed photos
//
// A theme's render meta picks one via `template`; renderCover dispatches.

import { escapeXml, REEL_W, REEL_H, type ChassisPalette } from "./reel-chassis.js";

const FOOT_H = 112;
const FOOT_Y = REEL_H - FOOT_H;
const CX = REEL_W / 2;
const SERIF = "Georgia, 'Times New Roman', Times, serif";
const SANS = "'Helvetica Neue', 'Hiragino Sans GB', Helvetica, Arial, sans-serif";

export type CoverTemplate = "mosaic" | "duotone" | "masthead" | "grid-panel" | "swiss";

export interface CoverMeta {
  titleA: string;
  titleB: string;
  kicker: string;
  dateLine: string;
  tagLine: string;
  footer?: string;
  template?: CoverTemplate;
}

const svgOpen = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${REEL_W} ${REEL_H}" width="${REEL_W}" height="${REEL_H}">`;

function defs(pal: ChassisPalette): string {
  return `<defs>
    <linearGradient id="bandGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${pal.ink}" stop-opacity="0"/>
      <stop offset="18%" stop-color="${pal.ink}" stop-opacity="0.9"/>
      <stop offset="50%" stop-color="${pal.ink}" stop-opacity="0.97"/>
      <stop offset="82%" stop-color="${pal.ink}" stop-opacity="0.9"/>
      <stop offset="100%" stop-color="${pal.ink}" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="heroGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${pal.ink}" stop-opacity="0.35"/>
      <stop offset="55%" stop-color="${pal.ink}" stop-opacity="0.75"/>
      <stop offset="100%" stop-color="${pal.ink}" stop-opacity="0.95"/>
    </linearGradient>
    <filter id="ds" x="-10%" y="-10%" width="120%" height="120%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="6"/><feOffset dy="4"/>
      <feComponentTransfer><feFuncA type="linear" slope="0.9"/></feComponentTransfer>
      <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>`;
}

function footerBar(pal: ChassisPalette, footer: string): string {
  const parts = footer.split("sgtoday.sg");
  return `
  <rect x="0" y="${FOOT_Y}" width="${REEL_W}" height="${FOOT_H}" fill="${pal.ink}"/>
  <text x="${CX}" y="${FOOT_Y + 70}" text-anchor="middle" font-family="${SANS}" font-size="32" font-weight="700" fill="${pal.paper}">${escapeXml(parts[0])}<tspan font-size="38" font-weight="900" fill="${pal.brand}">sgtoday.sg</tspan>${escapeXml(parts[1] ?? "")}</text>`;
}

function tile(b64: string, x: number, y: number, w: number, h: number, id: string): string {
  return `
  <clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath>
  <image x="${x}" y="${y}" width="${w}" height="${h}" href="data:image/jpeg;base64,${b64}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})"/>`;
}

// ── mosaic (C02) — full-bleed grid + centred title band ─────────────────────
function mosaic(imgs: string[], pal: ChassisPalette, m: CoverMeta): string {
  const cols = 2;
  const rows = Math.max(1, Math.ceil(imgs.length / cols));
  const tiles = rows * cols;
  const cw = REEL_W / cols;
  const ch = REEL_H / rows;
  const filled = imgs.slice();
  while (filled.length < tiles) filled.push(imgs[0]);
  const cells = filled
    .map((b, i) => tile(b, (i % cols) * cw, Math.floor(i / cols) * ch, cw, ch, `m${i}`))
    .join("\n  ");
  const B = 560;
  return `${svgOpen}
  ${defs(pal)}
  ${cells}
  <rect x="0" y="${B}" width="${REEL_W}" height="800" fill="url(#bandGrad)"/>
  <text x="${CX}" y="${B + 110}" text-anchor="middle" font-family="${SANS}" font-size="28" font-weight="900" letter-spacing="10" fill="${pal.brand}">${escapeXml(m.kicker)}</text>
  <line x1="${CX - 110}" y1="${B + 134}" x2="${CX + 110}" y2="${B + 134}" stroke="${pal.brand}" stroke-width="4"/>
  <text x="${CX}" y="${B + 300}" text-anchor="middle" font-family="${SERIF}" font-size="150" font-weight="900" paint-order="stroke fill" stroke="${pal.ink}" stroke-width="6" fill="${pal.paper}" filter="url(#ds)">${escapeXml(m.titleA)}</text>
  <text x="${CX}" y="${B + 460}" text-anchor="middle" font-family="${SERIF}" font-size="150" font-weight="900" font-style="italic" paint-order="stroke fill" stroke="${pal.ink}" stroke-width="6" fill="${pal.brand}" filter="url(#ds)">${escapeXml(m.titleB)}</text>
  <text x="${CX}" y="${B + 560}" text-anchor="middle" font-family="${SERIF}" font-size="50" font-weight="700" font-style="italic" paint-order="stroke fill" stroke="${pal.ink}" stroke-width="3" fill="${pal.paper}">${escapeXml(m.dateLine)}</text>
  <text x="${CX}" y="${B + 636}" text-anchor="middle" font-family="${SANS}" font-size="26" font-weight="800" letter-spacing="6" fill="${pal.brand}">${escapeXml(m.tagLine)}</text>
  ${footerBar(pal, m.footer ?? "Save this · sgtoday.sg")}
</svg>`;
}

// ── duotone (C03) — single hero, tinted, big centred title ──────────────────
function duotone(imgs: string[], pal: ChassisPalette, m: CoverMeta): string {
  return `${svgOpen}
  ${defs(pal)}
  ${tile(imgs[0], 0, 0, REEL_W, REEL_H, "d0")}
  <rect x="0" y="0" width="${REEL_W}" height="${REEL_H}" fill="${pal.surface}" opacity="0.7"/>
  <rect x="0" y="0" width="${REEL_W}" height="${REEL_H}" fill="url(#heroGrad)"/>
  <text x="${CX}" y="300" text-anchor="middle" font-family="${SANS}" font-size="28" font-weight="900" letter-spacing="10" fill="${pal.brand}">${escapeXml(m.kicker)}</text>
  <line x1="${CX - 110}" y1="326" x2="${CX + 110}" y2="326" stroke="${pal.brand}" stroke-width="4"/>
  <text x="${CX}" y="900" text-anchor="middle" font-family="${SERIF}" font-size="156" font-weight="900" fill="${pal.paper}" filter="url(#ds)">${escapeXml(m.titleA)}</text>
  <text x="${CX}" y="1066" text-anchor="middle" font-family="${SERIF}" font-size="156" font-weight="900" font-style="italic" fill="${pal.brand}" filter="url(#ds)">${escapeXml(m.titleB)}</text>
  <text x="${CX}" y="1180" text-anchor="middle" font-family="${SERIF}" font-size="50" font-weight="700" font-style="italic" fill="${pal.paper}">${escapeXml(m.dateLine)}</text>
  <text x="${CX}" y="1256" text-anchor="middle" font-family="${SANS}" font-size="26" font-weight="800" letter-spacing="6" fill="${pal.brand}">${escapeXml(m.tagLine)}</text>
  ${footerBar(pal, m.footer ?? "Save this · sgtoday.sg")}
</svg>`;
}

// ── masthead (C04) — brand top bar + one framed hero + serif title on paper ──
function masthead(imgs: string[], pal: ChassisPalette, m: CoverMeta): string {
  const barH = 172;
  return `${svgOpen}
  ${defs(pal)}
  <rect x="0" y="0" width="${REEL_W}" height="${REEL_H}" fill="${pal.paper}"/>
  <rect x="0" y="0" width="${REEL_W}" height="${barH}" fill="${pal.surface}"/>
  <text x="70" y="112" font-family="${SERIF}" font-size="58" font-weight="900" font-style="italic" fill="${pal.paper}">SG Today</text>
  <text x="${REEL_W - 70}" y="108" text-anchor="end" font-family="${SANS}" font-size="24" font-weight="800" letter-spacing="4" fill="${pal.brand}">${escapeXml(m.kicker)}</text>
  <rect x="70" y="${barH + 40}" width="${REEL_W - 140}" height="900" fill="#ffffff" stroke="${pal.ink}" stroke-width="2"/>
  <clipPath id="mh"><rect x="82" y="${barH + 52}" width="${REEL_W - 164}" height="876"/></clipPath>
  <image x="82" y="${barH + 52}" width="${REEL_W - 164}" height="876" href="data:image/jpeg;base64,${imgs[0]}" preserveAspectRatio="xMidYMid slice" clip-path="url(#mh)"/>
  <text x="70" y="1310" font-family="${SERIF}" font-size="120" font-weight="900" fill="${pal.ink}">${escapeXml(m.titleA)}</text>
  <text x="70" y="1430" font-family="${SERIF}" font-size="120" font-weight="900" font-style="italic" fill="${pal.brand}">${escapeXml(m.titleB)}</text>
  <text x="70" y="1512" font-family="${SERIF}" font-size="46" font-weight="700" font-style="italic" fill="${pal.ink}" opacity="0.85">${escapeXml(m.dateLine)}</text>
  <text x="70" y="1572" font-family="${SANS}" font-size="26" font-weight="800" letter-spacing="6" fill="${pal.brand}">${escapeXml(m.tagLine)}</text>
  ${footerBar(pal, m.footer ?? "Save this · sgtoday.sg")}
</svg>`;
}

// ── grid-panel (C06) — 2×2 photo grid top, solid colour title panel bottom ──
function gridPanel(imgs: string[], pal: ChassisPalette, m: CoverMeta): string {
  const gridH = 1060;
  const cw = REEL_W / 2;
  const ch = gridH / 2;
  const four = [0, 1, 2, 3].map((i) => imgs[i] ?? imgs[0]);
  const cells = four
    .map((b, i) => tile(b, (i % 2) * cw, Math.floor(i / 2) * ch, cw, ch, `g${i}`))
    .join("\n  ");
  return `${svgOpen}
  ${defs(pal)}
  <rect x="0" y="0" width="${REEL_W}" height="${REEL_H}" fill="${pal.surface}"/>
  ${cells}
  <text x="70" y="${gridH + 150}" font-family="${SANS}" font-size="28" font-weight="900" letter-spacing="8" fill="${pal.brand}">${escapeXml(m.kicker)}</text>
  <line x1="70" y1="${gridH + 172}" x2="330" y2="${gridH + 172}" stroke="${pal.brand}" stroke-width="4"/>
  <text x="70" y="${gridH + 300}" font-family="${SERIF}" font-size="128" font-weight="900" fill="${pal.paper}">${escapeXml(m.titleA)}</text>
  <text x="70" y="${gridH + 428}" font-family="${SERIF}" font-size="128" font-weight="900" font-style="italic" fill="${pal.brand}">${escapeXml(m.titleB)}</text>
  <text x="70" y="${gridH + 512}" font-family="${SERIF}" font-size="46" font-weight="700" font-style="italic" fill="${pal.paper}" opacity="0.9">${escapeXml(m.dateLine)}</text>
  <text x="70" y="${gridH + 572}" font-family="${SANS}" font-size="26" font-weight="800" letter-spacing="6" fill="${pal.brand}">${escapeXml(m.tagLine)}</text>
  ${footerBar(pal, m.footer ?? "Save this · sgtoday.sg")}
</svg>`;
}

// ── swiss (C07) — type-led colour block + a strip of small framed photos ────
function swiss(imgs: string[], pal: ChassisPalette, m: CoverMeta): string {
  const three = [0, 1, 2].map((i) => imgs[i] ?? imgs[0]);
  const stripY = 1180;
  const sw = 300;
  const gap = 30;
  const startX = (REEL_W - (sw * 3 + gap * 2)) / 2;
  const strip = three
    .map((b, i) => {
      const x = startX + i * (sw + gap);
      return (
        `<rect x="${x - 8}" y="${stripY - 8}" width="${sw + 16}" height="${sw + 16}" fill="${pal.paper}"/>` +
        tile(b, x, stripY, sw, sw, `s${i}`)
      );
    })
    .join("\n  ");
  return `${svgOpen}
  ${defs(pal)}
  <rect x="0" y="0" width="${REEL_W}" height="${REEL_H}" fill="${pal.surface}"/>
  <rect x="0" y="0" width="18" height="${REEL_H}" fill="${pal.brand}"/>
  <text x="80" y="260" font-family="${SANS}" font-size="30" font-weight="900" letter-spacing="10" fill="${pal.brand}">${escapeXml(m.kicker)}</text>
  <line x1="80" y1="286" x2="360" y2="286" stroke="${pal.brand}" stroke-width="5"/>
  <text x="80" y="470" font-family="${SERIF}" font-size="176" font-weight="900" fill="${pal.paper}">${escapeXml(m.titleA)}</text>
  <text x="80" y="660" font-family="${SERIF}" font-size="176" font-weight="900" font-style="italic" fill="${pal.brand}">${escapeXml(m.titleB)}</text>
  <text x="80" y="770" font-family="${SERIF}" font-size="52" font-weight="700" font-style="italic" fill="${pal.paper}" opacity="0.9">${escapeXml(m.dateLine)}</text>
  <text x="80" y="850" font-family="${SANS}" font-size="28" font-weight="800" letter-spacing="6" fill="${pal.brand}">${escapeXml(m.tagLine)}</text>
  ${strip}
  ${footerBar(pal, m.footer ?? "Save this · sgtoday.sg")}
</svg>`;
}

const RENDERERS: Record<
  CoverTemplate,
  (imgs: string[], pal: ChassisPalette, m: CoverMeta) => string
> = {
  mosaic,
  duotone,
  masthead,
  "grid-panel": gridPanel,
  swiss,
};

/** Render a 1080×1920 cover SVG for the chosen template (default mosaic). */
export function renderCover(
  template: CoverTemplate | undefined,
  imgsB64: string[],
  pal: ChassisPalette,
  meta: CoverMeta,
): string {
  const fn = RENDERERS[template ?? "mosaic"] ?? mosaic;
  return fn(imgsB64, pal, meta);
}
