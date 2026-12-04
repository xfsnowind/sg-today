import localFont from "next/font/local";

/**
 * Outfit (display) and DM Sans (body), self-hosted.
 *
 * These were `next/font/google`, which fetches CSS and font files from Google at
 * BUILD time. On 2026-12-03 Google answered the CI runner with extension-less
 * `fonts.gstatic.com/l/font?kit=…` URLs; Next 15's loader reads the extension
 * with an unchecked regex (`google/loader.js:122`), so both nightly Deploy runs
 * failed on an unchanged commit and the prerendered site stopped refreshing.
 * Upstream fixed it only in Next 16.4.3 (vercel/next.js#99114). A build that
 * fetches nothing cannot fail that way — tests/self-hosted-fonts.test.ts keeps
 * `next/font/google` out.
 *
 * The output matches what the google loader produced (compared rule by rule
 * against the live site's CSS on 2026-12-04):
 *   - the four .woff2 files are byte-identical to the ones the live site served
 *     from /_next/static/media (Google's css2 response for
 *     `Outfit:wght@400..900` / `DM+Sans:wght@400..700`, latin + latin-ext), so
 *     the preloaded latin files even keep their URLs;
 *   - family names stay "Outfit" / "DM Sans" (plus "… Fallback"), which is also
 *     what globals.css's @theme names;
 *   - one @font-face per weight per subset, with Google's own unicode-range,
 *     so a latin-ext glyph (Dvořák, pinyin tones, Vietnamese — 17 of 22,021
 *     live events) still renders in the brand font;
 *   - only the latin files are preloaded, as before.
 * One deliberate difference: the Arial "… Fallback" overrides are now measured
 * from the font file (fontkit) instead of Google's metadata, so size-adjust
 * moves by under 1% (Outfit 99.82% → 99.17%, DM Sans 104.53% → 105.13%). It
 * only shapes the swap moment before the webfont arrives.
 *
 * Why two calls per family: `declarations` apply to every src entry, and the
 * two subsets need different unicode-ranges. The second call only contributes
 * @font-face rules to the same family; its fallback is off so there is one
 * "Outfit Fallback", computed from the latin file.
 *
 * Font loader options must be literals, so the ranges are written out in full.
 * Licences: fonts/OFL-outfit.txt, fonts/OFL-dm-sans.txt.
 */

export const outfit = localFont({
  src: [
    { path: "./fonts/outfit-latin.woff2", weight: "400", style: "normal" },
    { path: "./fonts/outfit-latin.woff2", weight: "500", style: "normal" },
    { path: "./fonts/outfit-latin.woff2", weight: "600", style: "normal" },
    { path: "./fonts/outfit-latin.woff2", weight: "700", style: "normal" },
    { path: "./fonts/outfit-latin.woff2", weight: "800", style: "normal" },
    { path: "./fonts/outfit-latin.woff2", weight: "900", style: "normal" },
  ],
  variable: "--font-display",
  display: "swap",
  declarations: [
    { prop: "font-family", value: "Outfit" },
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

export const outfitLatinExt = localFont({
  src: [
    { path: "./fonts/outfit-latin-ext.woff2", weight: "400", style: "normal" },
    { path: "./fonts/outfit-latin-ext.woff2", weight: "500", style: "normal" },
    { path: "./fonts/outfit-latin-ext.woff2", weight: "600", style: "normal" },
    { path: "./fonts/outfit-latin-ext.woff2", weight: "700", style: "normal" },
    { path: "./fonts/outfit-latin-ext.woff2", weight: "800", style: "normal" },
    { path: "./fonts/outfit-latin-ext.woff2", weight: "900", style: "normal" },
  ],
  variable: "--font-display-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "Outfit" },
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

export const dmSans = localFont({
  src: [
    { path: "./fonts/dm-sans-latin.woff2", weight: "400", style: "normal" },
    { path: "./fonts/dm-sans-latin.woff2", weight: "500", style: "normal" },
    { path: "./fonts/dm-sans-latin.woff2", weight: "600", style: "normal" },
    { path: "./fonts/dm-sans-latin.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-body",
  display: "swap",
  declarations: [
    { prop: "font-family", value: "DM Sans" },
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

export const dmSansLatinExt = localFont({
  src: [
    { path: "./fonts/dm-sans-latin-ext.woff2", weight: "400", style: "normal" },
    { path: "./fonts/dm-sans-latin-ext.woff2", weight: "500", style: "normal" },
    { path: "./fonts/dm-sans-latin-ext.woff2", weight: "600", style: "normal" },
    { path: "./fonts/dm-sans-latin-ext.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-body-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "DM Sans" },
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

/**
 * Every class the root <html> needs. The latin-ext calls' variables are never
 * read — their class is applied so their @font-face rules are guaranteed to be
 * in the page CSS, not tree-shaken as an unused import.
 */
export const fontVariables = [
  outfit.variable,
  outfitLatinExt.variable,
  dmSans.variable,
  dmSansLatinExt.variable,
].join(" ");
