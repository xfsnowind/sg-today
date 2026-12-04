import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";

/**
 * The site's fonts are self-hosted, and must stay that way.
 *
 * `next/font/google` downloads the CSS and font files from Google at BUILD
 * time. On 2026-12-03 Google answered the CI runner with extension-less
 * `fonts.gstatic.com/l/font?kit=…` URLs, and Next 15's loader
 * (`google/loader.js:122`) reads the extension with an unchecked regex:
 * `TypeError: Cannot read properties of null (reading '1')`. Both nightly
 * Deploy runs failed on an unchanged commit (47168176393, 47193346159), so the
 * prerendered site stopped refreshing. Fixed upstream only in Next 16.4.3
 * (vercel/next.js#99114); 15.5.29 still has the line. A build that fetches
 * nothing cannot fail that way.
 */
const WEB = path.resolve(__dirname, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|js|jsx|mjs)$/.test(name) ? [full] : [];
  });
}

describe("self-hosted fonts", () => {
  it("nothing imports next/font/google", () => {
    const offenders = ["app", "components", "lib", "i18n"]
      .flatMap((d) => sourceFiles(path.join(WEB, d)))
      .filter((f) => /from\s+["']next\/font\/google["']/.test(readFileSync(f, "utf8")))
      .map((f) => path.relative(WEB, f));

    expect(offenders).toEqual([]);
  });

  it("every font file app/fonts.ts names exists and is a real woff2", () => {
    const fontsModule = path.join(WEB, "app/fonts.ts");
    expect(existsSync(fontsModule)).toBe(true);

    const paths = [...readFileSync(fontsModule, "utf8").matchAll(/path:\s*"([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(paths.length).toBeGreaterThan(0);

    for (const p of paths) {
      const file = path.resolve(WEB, "app", p);
      expect(existsSync(file), p).toBe(true);
      // woff2 magic number — a saved HTML error page would pass an existence check.
      expect(readFileSync(file).subarray(0, 4).toString("latin1"), p).toBe("wOF2");
    }
  });

  it("ships the OFL licence for each bundled family", () => {
    for (const family of ["outfit", "dm-sans"]) {
      const licence = path.join(WEB, "app/fonts", `OFL-${family}.txt`);
      expect(existsSync(licence), licence).toBe(true);
      expect(readFileSync(licence, "utf8")).toMatch(/SIL OPEN FONT LICENSE Version 1\.1/i);
    }
  });
});
