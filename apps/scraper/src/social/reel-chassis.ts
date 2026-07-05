// Reel chassis library — multiple DISTINCT 1080×1920 slide layouts for
// Instagram/Facebook Reels, so a reel cycles through several structures instead
// of one shared skeleton (the failure mode the sg-today-instagram skill warns
// against). Every variant frames its photo with preserveAspectRatio="meet"
// (zero-crop) so a text-rich source poster is never sliced — variety comes from
// the LAYOUT of title / photo-frame / schedule / body, not from cropping.
//
// A render script builds a `ChassisBody` per event, calls pickChassis(index) to
// choose a variant (adjacent slides never share one), and renders the SVG.
// escapeXml / footer are pure utility helpers (allowed); each variant emits its
// own structural composition (required).

export const REEL_W = 1080;
export const REEL_H = 1920;
const FOOT_H = 112;
const FOOT_Y = REEL_H - FOOT_H;

const SERIF = "Georgia, 'Times New Roman', Times, serif";
const SANS = "'Helvetica Neue', 'Hiragino Sans GB', Helvetica, Arial, sans-serif";

export interface ChassisPalette {
  ink: string;
  paper: string;
  brand: string;
  surface: string;
}

export interface ChassisBody {
  index: number;
  total: number;
  titleA: string;
  titleB: string;
  kicker: string;
  subline: string;
  schedule: string;
  venueLine: string;
  hint: string;
  bullets: string[];
  pull: string;
}

export function escapeXml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const VARIANTS = 4;

/**
 * Pick a chassis variant for a 1-based slide index. Sequential modulo already
 * guarantees adjacent slides differ; the +index keeps the whole reel from
 * always opening on the same layout across themes when total varies.
 */
export function pickChassis(index: number): number {
  return (index - 1) % VARIANTS;
}

function footerBar(pal: ChassisPalette, verb = "Full guide on"): string {
  return `
  <rect x="0" y="${FOOT_Y}" width="${REEL_W}" height="${FOOT_H}" fill="${pal.ink}"/>
  <text x="${REEL_W / 2}" y="${FOOT_Y + 70}" text-anchor="middle" font-family="${SANS}" font-size="32"
        font-weight="700" fill="${pal.paper}">
    ${escapeXml(verb)} <tspan font-size="38" font-weight="900" fill="${pal.brand}">sgtoday.sg</tspan>
  </text>`;
}

function framedPhoto(
  b64: string,
  pal: ChassisPalette,
  x: number,
  y: number,
  w: number,
  h: number,
  id: string,
): string {
  return `
  <rect x="${x - 12}" y="${y - 12}" width="${w + 24}" height="${h + 24}" fill="#ffffff" stroke="${pal.ink}" stroke-width="2"/>
  <clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath>
  <image x="${x}" y="${y}" width="${w}" height="${h}" href="data:image/jpeg;base64,${b64}"
         preserveAspectRatio="xMidYMid meet" clip-path="url(#${id})"/>`;
}

const svgOpen = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${REEL_W} ${REEL_H}" width="${REEL_W}" height="${REEL_H}">`;

// ── Variant 0 — editorial-paper: kicker → title top-left → framed photo centre
// → dark schedule strip → hint + bullets → pull. Warm, left-aligned. ─────────
function v0(b64: string, p: ChassisPalette, b: ChassisBody): string {
  const stripY = 1196;
  const bY = 1420;
  return `${svgOpen}
  <rect width="${REEL_W}" height="${REEL_H}" fill="${p.paper}"/>
  <text x="80" y="130" font-family="${SANS}" font-size="24" font-weight="900" letter-spacing="5" fill="${p.brand}">${escapeXml(b.kicker)}</text>
  <line x1="80" y1="152" x2="320" y2="152" stroke="${p.brand}" stroke-width="4"/>
  <text x="80" y="258" font-family="${SERIF}" font-size="96" font-weight="900" fill="${p.ink}">${escapeXml(b.titleA)}</text>
  <text x="80" y="362" font-family="${SERIF}" font-size="96" font-weight="900" font-style="italic" fill="${p.brand}">${escapeXml(b.titleB)}</text>
  <text x="80" y="418" font-family="${SERIF}" font-size="32" font-style="italic" fill="${p.ink}" opacity="0.85">${escapeXml(b.subline)}</text>
  ${framedPhoto(b64, p, 90, 460, 900, 660, "v0c")}
  <rect x="80" y="${stripY}" width="920" height="96" rx="12" fill="${p.ink}"/>
  <text x="108" y="${stripY + 62}" font-family="${SANS}" font-size="42" font-weight="900" fill="${p.paper}">${escapeXml(b.schedule)}<tspan font-size="30" font-weight="700" opacity="0.9">  ·  ${escapeXml(b.venueLine)}</tspan></text>
  <text x="80" y="${stripY + 158}" font-family="${SANS}" font-size="24" letter-spacing="4" font-weight="900" fill="${p.brand}">${escapeXml(b.hint)}</text>
  ${b.bullets
    .slice(0, 4)
    .map(
      (t, i) =>
        `<text x="80" y="${bY + i * 48}" font-family="${SERIF}" font-size="30" fill="${p.ink}">— ${escapeXml(t)}</text>`,
    )
    .join("\n  ")}
  <text x="80" y="${bY + 4 * 48 + 22}" font-family="${SERIF}" font-size="32" font-style="italic" fill="${p.brand}">"${escapeXml(b.pull)}"</text>
  ${footerBar(p)}
</svg>`;
}

// ── Variant 1 — dark-centred: everything centre-aligned on the dark surface
// colour, framed photo mid, schedule on a brand pill. Moody, symmetric. ──────
function v1(b64: string, p: ChassisPalette, b: ChassisBody): string {
  const cx = REEL_W / 2;
  const pillY = 1170,
    pillH = 88,
    pillW = 720;
  return `${svgOpen}
  <rect width="${REEL_W}" height="${REEL_H}" fill="${p.surface}"/>
  <text x="${cx}" y="150" text-anchor="middle" font-family="${SANS}" font-size="24" font-weight="900" letter-spacing="8" fill="${p.brand}">${escapeXml(b.kicker)}</text>
  <line x1="${cx - 90}" y1="172" x2="${cx + 90}" y2="172" stroke="${p.brand}" stroke-width="4"/>
  <text x="${cx}" y="288" text-anchor="middle" font-family="${SERIF}" font-size="92" font-weight="900" fill="${p.paper}">${escapeXml(b.titleA)}</text>
  <text x="${cx}" y="388" text-anchor="middle" font-family="${SERIF}" font-size="92" font-weight="900" font-style="italic" fill="${p.brand}">${escapeXml(b.titleB)}</text>
  <text x="${cx}" y="446" text-anchor="middle" font-family="${SERIF}" font-size="30" font-style="italic" fill="${p.paper}" opacity="0.82">${escapeXml(b.subline)}</text>
  ${framedPhoto(b64, p, 130, 500, 820, 600, "v1c")}
  <rect x="${cx - pillW / 2}" y="${pillY}" width="${pillW}" height="${pillH}" rx="${pillH / 2}" fill="${p.brand}"/>
  <text x="${cx}" y="${pillY + 58}" text-anchor="middle" font-family="${SANS}" font-size="40" font-weight="900" fill="${p.paper}">${escapeXml(b.schedule)}</text>
  <text x="${cx}" y="${pillY + 150}" text-anchor="middle" font-family="${SANS}" font-size="30" font-weight="700" fill="${p.paper}" opacity="0.9">${escapeXml(b.venueLine)}</text>
  ${b.bullets
    .slice(0, 3)
    .map(
      (t, i) =>
        `<text x="${cx}" y="${pillY + 232 + i * 48}" text-anchor="middle" font-family="${SERIF}" font-size="29" fill="${p.paper}" opacity="0.92">${escapeXml(t)}</text>`,
    )
    .join("\n  ")}
  <text x="${cx}" y="${pillY + 232 + 3 * 48 + 24}" text-anchor="middle" font-family="${SERIF}" font-size="31" font-style="italic" fill="${p.brand}">"${escapeXml(b.pull)}"</text>
  ${footerBar(p, "Save this ·")}
</svg>`;
}

// ── Variant 2 — photo-top / title-bottom: framed photo leads at the top, the
// title + schedule + bullets sit beneath it. Inverts variant 0. ─────────────
function v2(b64: string, p: ChassisPalette, b: ChassisBody): string {
  const stripY = 1116;
  const bY = 1300;
  return `${svgOpen}
  <rect width="${REEL_W}" height="${REEL_H}" fill="${p.paper}"/>
  ${framedPhoto(b64, p, 90, 120, 900, 660, "v2c")}
  <text x="80" y="878" font-family="${SANS}" font-size="24" font-weight="900" letter-spacing="5" fill="${p.brand}">${escapeXml(b.kicker)}</text>
  <line x1="80" y1="900" x2="320" y2="900" stroke="${p.brand}" stroke-width="4"/>
  <text x="80" y="998" font-family="${SERIF}" font-size="84" font-weight="900" fill="${p.ink}">${escapeXml(b.titleA)} <tspan font-style="italic" fill="${p.brand}">${escapeXml(b.titleB)}</tspan></text>
  <rect x="80" y="${stripY}" width="920" height="90" rx="12" fill="${p.ink}"/>
  <text x="106" y="${stripY + 58}" font-family="${SANS}" font-size="40" font-weight="900" fill="${p.paper}">${escapeXml(b.schedule)}<tspan font-size="28" font-weight="700" opacity="0.9">  ·  ${escapeXml(b.venueLine)}</tspan></text>
  <text x="80" y="${bY}" font-family="${SANS}" font-size="24" letter-spacing="4" font-weight="900" fill="${p.brand}">${escapeXml(b.hint)}</text>
  ${b.bullets
    .slice(0, 4)
    .map(
      (t, i) =>
        `<text x="80" y="${bY + 44 + i * 46}" font-family="${SERIF}" font-size="29" fill="${p.ink}">— ${escapeXml(t)}</text>`,
    )
    .join("\n  ")}
  <text x="80" y="${bY + 44 + 4 * 46 + 20}" font-family="${SERIF}" font-size="31" font-style="italic" fill="${p.brand}">"${escapeXml(b.pull)}"</text>
  ${footerBar(p)}
</svg>`;
}

// ── Variant 3 — colour-block header: a solid brand block up top carries kicker
// + big title + schedule; framed photo sits on paper below. Bold masthead. ──
function v3(b64: string, p: ChassisPalette, b: ChassisBody): string {
  const blockH = 620;
  return `${svgOpen}
  <rect width="${REEL_W}" height="${REEL_H}" fill="${p.paper}"/>
  <rect x="0" y="0" width="${REEL_W}" height="${blockH}" fill="${p.surface}"/>
  <text x="80" y="120" font-family="${SANS}" font-size="24" font-weight="900" letter-spacing="6" fill="${p.brand}">${escapeXml(b.kicker)}</text>
  <line x1="80" y1="142" x2="320" y2="142" stroke="${p.brand}" stroke-width="4"/>
  <text x="80" y="256" font-family="${SERIF}" font-size="92" font-weight="900" fill="${p.paper}">${escapeXml(b.titleA)}</text>
  <text x="80" y="356" font-family="${SERIF}" font-size="92" font-weight="900" font-style="italic" fill="${p.brand}">${escapeXml(b.titleB)}</text>
  <text x="80" y="420" font-family="${SERIF}" font-size="30" font-style="italic" fill="${p.paper}" opacity="0.85">${escapeXml(b.subline)}</text>
  <text x="80" y="510" font-family="${SANS}" font-size="42" font-weight="900" fill="${p.paper}">${escapeXml(b.schedule)}</text>
  <text x="80" y="560" font-family="${SANS}" font-size="30" font-weight="700" fill="${p.paper}" opacity="0.9">${escapeXml(b.venueLine)}</text>
  ${framedPhoto(b64, p, 90, 700, 900, 620, "v3c")}
  <text x="80" y="1392" font-family="${SANS}" font-size="24" letter-spacing="4" font-weight="900" fill="${p.brand}">${escapeXml(b.hint)}</text>
  ${b.bullets
    .slice(0, 3)
    .map(
      (t, i) =>
        `<text x="80" y="${1436 + i * 46}" font-family="${SERIF}" font-size="29" fill="${p.ink}">— ${escapeXml(t)}</text>`,
    )
    .join("\n  ")}
  <text x="80" y="${1436 + 3 * 46 + 18}" font-family="${SERIF}" font-size="31" font-style="italic" fill="${p.brand}">"${escapeXml(b.pull)}"</text>
  ${footerBar(p)}
</svg>`;
}

const RENDERERS = [v0, v1, v2, v3];

/** Render a 1080×1920 slide SVG for the given chassis variant (0..3). */
export function renderChassis(
  variant: number,
  b64: string,
  pal: ChassisPalette,
  body: ChassisBody,
): string {
  return RENDERERS[((variant % VARIANTS) + VARIANTS) % VARIANTS](b64, pal, body);
}
