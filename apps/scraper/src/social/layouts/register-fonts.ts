// Side-effect module: register the macOS-bundled "fancy" CJK fonts with
// @napi-rs/canvas's GlobalFonts so the FONT_ZH_BRUSH / FONT_ZH_DISPLAY /
// FONT_ZH_ROUND stacks can actually find them.
//
// Why this is needed: macOS keeps these fonts under
// /System/Library/AssetsV2/com_apple_MobileAsset_Font7/<hash>/AssetData/<file>.ttc
// — paths that are hash-stable per machine + macOS version but not portable.
// canvas only auto-registers fonts the OS has eagerly loaded, so Hannotate
// / Xingkai / Kaiti / Baoli / Yuanti are all silently absent at render
// time without an explicit registerFromPath() call.
//
// Strategy: shell out to fc-list (always installed on macOS as part of
// fontconfig) once at module load to discover each .ttc file's actual
// path, then registerFromPath() — works across machines, no hard-coded
// hashes, no bundled font assets in the repo.
//
// Linux/CI fallback: fc-list still runs; .ttc files won't exist; the
// register call is skipped silently. The font stacks fall through to
// Noto CJK as before.
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GlobalFonts } from "@napi-rs/canvas";

// Each entry: file basename → list of family names to try when querying
// canvas afterwards (a .ttc carries multiple weight/style faces with
// distinct family names, e.g. "Kaiti.ttc" exposes both "Kaiti SC" and
// "STKaiti"). Registration writes all faces; we don't need to spell them
// out, but listing them clarifies what each .ttc gives the FONT_ZH_*
// stacks defined in `types.ts`.
const FANCY_FONTS: Array<{ file: string; families: string[] }> = [
  { file: "Hannotate.ttc", families: ["Hannotate SC", "Hannotate TC"] },
  { file: "Xingkai.ttc", families: ["Xingkai SC"] },
  { file: "Kaiti.ttc", families: ["Kaiti SC", "STKaiti", "Kaiti TC"] },
  { file: "Baoli.ttc", families: ["Baoli SC", "Baoli TC"] },
  { file: "Yuanti.ttc", families: ["Yuanti SC", "Yuanti TC"] },
  { file: "Hanzipen.ttc", families: ["HanziPen SC", "HanziPen TC"] },
  { file: "BiauKai.ttc", families: ["BiauKaiHK"] },
];

// Bundled fonts shipped in apps/scraper/fonts/. SIL OFL licensed (free for
// commercial use). Cross-platform — works on Linux/CI without fontconfig.
//
// Smiley Sans (得意黑) — atelier-anchor, very popular trendy display sans
//   on Xiaohongshu. Italic-feel, distinctive horizontal compression.
// LXGW WenKai (霞鹜文楷) — modern computer-kaiti by lxgw, far more refined
//   than macOS Kaiti for body / quote treatments.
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

  // 1) macOS-bundled .ttc fonts via fc-list discovery.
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

  // 2) Bundled fonts shipped in apps/scraper/fonts/. Resolved relative to
  // this module's compiled location so the lookup works whether the app
  // is run from source (tsx) or built (dist/).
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
