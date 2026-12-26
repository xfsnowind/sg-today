import { fetchPhoto } from "./image-enricher.js";

/**
 * Whether the bytes start like a JPEG, PNG, GIF, WebP, AVIF, TIFF or SVG. Decided
 * on the bytes, not the content-type: sharp sniffs the bytes too, and some CDNs
 * send a real image as application/octet-stream or with no content-type at all
 * (#347).
 */
function looksLikeImage(b: Buffer): boolean {
  const ascii = (from: number, to: number) => b.toString("latin1", from, to);
  return (
    (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) ||
    ascii(0, 8) === "\x89PNG\r\n\x1a\n" ||
    ascii(0, 4) === "GIF8" ||
    (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") ||
    ascii(0, 4) === "II*\0" ||
    ascii(0, 4) === "MM\0*" ||
    isAvif(b) ||
    isSvg(ascii(0, 4096))
  );
}

/**
 * An ISO-BMFF `ftyp` box naming `avif`/`avis` as its major brand or as one of its
 * compatible brands: many encoders write major brand `mif1`/`miaf` and list
 * `avif` only among the compatible ones.
 */
function isAvif(b: Buffer): boolean {
  if (b.length < 16 || b.toString("latin1", 4, 8) !== "ftyp") return false;
  const end = Math.min(b.readUInt32BE(0), b.length);
  // Major brand at 8, minor version at 12, compatible brands from 16.
  for (let at = 8; at + 4 <= end; at += at === 8 ? 8 : 4) {
    const brand = b.toString("latin1", at, at + 4);
    if (brand === "avif" || brand === "avis") return true;
  }
  return false;
}

/**
 * An SVG document: after an optional BOM and XML declaration, then whitespace,
 * comments and an SVG doctype, the first element is `<svg`. An HTML page (a soft 404 or a
 * bot challenge) starts with `<!DOCTYPE html>` or `<html>` instead, even when it
 * carries an inline `<svg>` further down.
 */
function isSvg(head: string): boolean {
  // XML allows the declaration only at the very start (after a BOM).
  let rest = head.replace(/^(?:\xef\xbb\xbf)?(?:<\?xml[^>]*\?>)?/, "");
  for (;;) {
    rest = rest.trimStart();
    const prolog = /^(?:<!--[\s\S]*?-->|<!DOCTYPE\s+svg\b[^>]*>)/i.exec(rest);
    if (!prolog) break;
    rest = rest.slice(prolog[0].length);
  }
  return /^<svg[\s>/]/.test(rest);
}

export async function downloadImage(url: string): Promise<Buffer | null> {
  if (!url) return null;
  try {
    const res = await fetchPhoto(url, { userAgent: "SGToday/1.0", timeoutMs: 10_000 });
    const buf = Buffer.from(await res.arrayBuffer());
    if (!looksLikeImage(buf)) {
      // A soft 404, a bot-challenge page, a CMS answering with its home page.
      const type = res.headers.get("content-type") ?? "no content-type";
      console.warn(`  ✗ ${url}: ${res.status} ${type} (${buf.length} bytes) is not an image`);
      return null;
    }
    return buf;
  } catch {
    return null;
  }
}
