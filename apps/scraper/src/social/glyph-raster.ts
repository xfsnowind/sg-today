// Ground-truth text measurement: what librsvg ACTUALLY rasterises.
//
// The renderers build an SVG string and hand it to `sharp(Buffer.from(svg))`,
// which rasterises text through librsvg. So the only honest answer to "how wide
// is this string on the slide" is: render it alone, black on white, and scan the
// raster for the leftmost and rightmost inked column.
//
// This exists because every previous width answer in this module was a
// *estimate* calibrated against one sample, and each one was wrong in a
// direction nobody measured. `visualLen` runs 30% short on Latin caps; the
// `UPPER_EM`/`weightFactor` correction added on 2026-09-19 was fitted to a
// single string ("BOYNEXTDOOR" at 108px) and never checked against a second.
// A measurement instrument turns "looks about right" into a number a test can
// fail on — keep it, and re-run it whenever the type stack changes.
import sharp from "sharp";

const PAD = 40;

/** Escape for an XML text node. */
function xmlText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Escape for a double-quoted XML attribute value. */
function xmlAttr(s: string): string {
  return xmlText(s).replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** Leftmost-to-rightmost inked width of `text`, in px, as librsvg draws it. */
export async function rasterInkWidth(
  text: string,
  fontSize: number,
  family: string,
  weight: number = 400,
  letterSpacing: number = 0,
): Promise<number> {
  // Canvas generous enough that a wide string cannot clip — clipping would
  // silently under-report and read as a passing measurement.
  const W = Math.ceil(fontSize * [...text].length * 1.6) + PAD * 4;
  const H = Math.ceil(fontSize * 2.5) + PAD * 2;
  const baseline = Math.round(H * 0.7);
  const esc = xmlText(text);
  // The family MUST be entity-escaped, not just interpolated. The production
  // stacks in `layouts/types.ts` quote their families with DOUBLE quotes
  // (`"Hiragino Sans GB", "Heiti TC", …`) while test stacks use single quotes
  // (`'PingFang SC', sans-serif`) — either one dropped raw into an attribute
  // terminates it and sharp reports "corrupt header", which reads like an image
  // problem rather than a quoting problem. Entities round-trip both.
  const famAttr = xmlAttr(family);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">` +
    `<rect width="${W}" height="${H}" fill="#ffffff"/>` +
    `<text x="${PAD}" y="${baseline}" font-size="${fontSize}" font-family="${famAttr}"` +
    ` font-weight="${weight}" letter-spacing="${letterSpacing}" fill="#000000">${esc}</text>` +
    `</svg>`;

  const { data, info } = await sharp(Buffer.from(svg)).raw().toBuffer({ resolveWithObject: true });
  const chan = info.channels;
  let minX = info.width;
  let maxX = -1;
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      // Red channel alone is enough: the ink is pure black on pure white.
      if (data[(y * info.width + x) * chan] < 128) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }
  return maxX < 0 ? 0 : maxX - minX + 1;
}

/**
 * Whether librsvg on THIS machine resolves `family` to a real face.
 *
 * librsvg goes through fontconfig, so a family present on macOS (Georgia) is
 * absent in a bare Linux container and silently falls back. A ground-truth
 * comparison against a fallback face measures the fallback, not the shipped
 * type — so the calibration tests gate on this probe rather than asserting a
 * number that only holds on one machine.
 */
export async function familyResolvesInRaster(family: string): Promise<boolean> {
  const probe = "HAMBURGEFONTSIV";
  const [real, nonsense] = await Promise.all([
    rasterInkWidth(probe, 96, family, 700),
    rasterInkWidth(probe, 96, "'NoSuchFamily-ZZZ9'", 700),
  ]);
  return real > 0 && Math.abs(real - nonsense) > 2;
}
