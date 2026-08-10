// Register the macOS-bundled "fancy" CJK fonts with @napi-rs/canvas's
// GlobalFonts so the FONT_ZH_BRUSH / FONT_ZH_DISPLAY / FONT_ZH_ROUND stacks
// can find them.
//
// Why needed: macOS keeps these under
// /System/Library/AssetsV2/com_apple_MobileAsset_Font7/<hash>/AssetData/<file>.ttc
// — hash-stable per machine + macOS version, so not hard-codable. canvas only
// auto-registers fonts the OS eagerly loaded, so Hannotate / Xingkai / Kaiti /
// Baoli / Yuanti are silently absent at render time without an explicit
// registerFromPath(). We discover each path via fc-list (part of macOS
// fontconfig) instead.
//
// On Linux/CI the .ttc files don't exist, registration is skipped silently,
// and the stacks fall through to Noto CJK.
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GlobalFonts } from "@napi-rs/canvas";

// file basename → the family names that .ttc exposes (a collection carries
// several faces, e.g. "Kaiti.ttc" gives both "Kaiti SC" and "STKaiti").
// Registration writes all faces regardless; the list is documentation of what
// each file contributes to the FONT_ZH_* stacks in `types.ts`.
const FANCY_FONTS: Array<{ file: string; families: string[] }> = [
  { file: "Hannotate.ttc", families: ["Hannotate SC", "Hannotate TC"] },
  { file: "Xingkai.ttc", families: ["Xingkai SC"] },
  { file: "Kaiti.ttc", families: ["Kaiti SC", "STKaiti", "Kaiti TC"] },
  { file: "Baoli.ttc", families: ["Baoli SC", "Baoli TC"] },
  { file: "Yuanti.ttc", families: ["Yuanti SC", "Yuanti TC"] },
  { file: "Hanzipen.ttc", families: ["HanziPen SC", "HanziPen TC"] },
  { file: "BiauKai.ttc", families: ["BiauKaiHK"] },
];

// Bundled fonts in apps/scraper/fonts/. SIL OFL (free for commercial use),
// cross-platform — these work on Linux/CI without fontconfig.
const BUNDLED_FONTS: Array<{ file: string; family: string }> = [
  { file: "smiley-sans.ttf", family: "Smiley Sans" },
  { file: "lxgw-wenkai.ttf", family: "LXGW WenKai" },
];

function findFontPath(file: string): string | null {
  // Stable system path first (Songti.ttc lives here on every macOS).
  const stable = `/System/Library/Fonts/Supplemental/${file}`;
  if (existsSync(stable)) return stable;
  // Otherwise consult fontconfig — the path under AssetsV2 is hash-keyed
  // per machine, so we can't hard-code it.
  try {
    const out = execSync(`fc-list -f '%{file}\\n' 2>/dev/null | grep -F '${file}' | head -1`, {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (out && existsSync(out)) return out;
  } catch {
    // fc-list not installed (most Linux containers without fontconfig).
  }
  return null;
}

let registered = false;

export function ensureFancyFontsRegistered(): void {
  if (registered) return;
  registered = true; // even on failure, only try once per process

  // macOS-bundled .ttc fonts via fc-list discovery.
  for (const entry of FANCY_FONTS) {
    const p = findFontPath(entry.file);
    if (!p) continue;
    try {
      GlobalFonts.registerFromPath(p);
    } catch {
      // Some .ttc collections fail to load on certain canvas versions;
      // skip silently — the layout's stack falls through to a default.
    }
  }

  // Bundled fonts, resolved relative to this module's compiled location so the
  // lookup works whether the app runs from source (tsx) or built (dist/).
  const here = path.dirname(fileURLToPath(import.meta.url));
  const fontsDir = path.resolve(here, "../../../fonts");
  for (const entry of BUNDLED_FONTS) {
    const p = path.join(fontsDir, entry.file);
    if (!existsSync(p)) continue;
    try {
      GlobalFonts.registerFromPath(p, entry.family);
    } catch {
      // ditto.
    }
  }
}
