// Kept on purpose (SOC-12): it checks the figures in the `-fixed` skills
// (/sg-today-rednote-fixed, -instagram-fixed, -weekly-batch-fixed), the fallback
// for direct design that the owner chose to keep on 2026-09-30.
//
// Verify that every measurement claim the social skills print is still true.
//
// Why this is committed rather than a throwaway. The skills instruct twelve
// parallel renderer agents, so a stale number in them is not a documentation
// nit — it is twelve agents sizing type against a figure that no longer holds.
// While writing the text-metrics wiring, a fabricated "1233px" for a sub-line
// that actually rasterises 1039px made it into two SKILL.md files, and the
// accompanying claim about which DIRECTION the old estimate erred was backwards
// (0.55 is a lowercase average, so it over-reports lowercase and under-reports
// caps). Both would have shipped as instructions.
//
// Anything printed as a measurement in these files belongs here:
//   .agents/skills/sg-today/legacy/_shared/single-image-templates.md
//       § "Text width, slide writing, and the shared helpers"
//   .agents/skills/sg-today/legacy/_shared/social-post-self-audit.md  Axis A / Axis B / Axis C
//   .agents/skills/sg-today/legacy/sg-today-{rednote,instagram,weekly-batch}-fixed/SKILL.md
//   docs/deployment-and-ops.md  § 3 (same figures, restated for the ops reader)
//
// Run: pnpm social:verify-docs
//
// On a machine where fontconfig cannot resolve the reference stacks (a bare
// Linux container), the raster figures are not comparable and the run reports
// SKIPPED rather than failing — the same gate the unit tests use.
import { measureTextExact, fitFontSizeExact, calibrateFamily } from "../../text-metrics.js";
import { rasterInkWidth, familyResolvesInRaster } from "../../glyph-raster.js";
import { visualLen, schedulePxFor } from "../../render-kit.js";
import { FONT_ZH, FONT_ZH_SERIF } from "../../layouts/types.js";

const GEORGIA = "Georgia, serif";
const HIRAGINO = '"Hiragino Sans GB", sans-serif';

let failures = 0;
function check(pass: boolean, claim: string): void {
  console.log(`${pass ? "  ok  " : "  FAIL"} ${claim}`);
  if (!pass) failures += 1;
}

async function main(): Promise<void> {
  if (!(await familyResolvesInRaster(GEORGIA))) {
    console.log("SKIPPED — fontconfig cannot resolve the reference stacks on this machine.");
    return;
  }

  // The renderers must be able to import exactly what the docs tell them to.
  console.log("API surface the skills instruct renderers to call:");
  check(typeof measureTextExact === "function", "text-metrics.measureTextExact");
  check(typeof fitFontSizeExact === "function", "text-metrics.fitFontSizeExact");
  check(typeof calibrateFamily === "function", "text-metrics.calibrateFamily");
  check(typeof rasterInkWidth === "function", "glyph-raster.rasterInkWidth");
  check(schedulePxFor(92) === Math.max(40, Math.floor(92 * 0.62)), "render-kit.schedulePxFor");

  for (const weight of [400, 700, 800, 900]) await calibrateFamily(GEORGIA, { weight });
  await calibrateFamily(FONT_ZH, { weight: 700 });
  await calibrateFamily(FONT_ZH_SERIF, { weight: 900 });

  console.log("\nFigures printed as measurements:");
  check(
    (await rasterInkWidth("BOYNEXTDOOR", 108, GEORGIA, 800)) === 932,
    "`BOYNEXTDOOR` @108 w800 rasterises 932px",
  );
  check(
    Math.round(visualLen("BOYNEXTDOOR") * 108) === 653,
    "…and the superseded estimate says 653px (−29.9%)",
  );
  check(
    (await rasterInkWidth("Python · for absolute beginners", 76, GEORGIA, 400)) === 1039,
    "`Python · for absolute beginners` @76 rasterises 1039px",
  );
  check(
    (await rasterInkWidth("沉浸式疗愈阅读体验·导读", 88, HIRAGINO, 700)) === 1049,
    "the CJK sub-line @88 rasterises 1049px",
  );

  console.log("\nPer-stack Latin calibration:");
  const georgia = await calibrateFamily(GEORGIA, { weight: 800 });
  const zh = await calibrateFamily(FONT_ZH, { weight: 700 });
  const zhSerif = await calibrateFamily(FONT_ZH_SERIF, { weight: 900 });
  check(georgia.latinScale === 1, "Georgia latinScale = 1.000 (canvas already over-reports)");
  check(
    Math.abs(zh.latinScale - 1.088) < 0.005,
    `FONT_ZH latinScale = 1.088 (got ${zh.latinScale.toFixed(3)})`,
  );
  check(zhSerif.latinScale === 1, "FONT_ZH_SERIF latinScale = 1.000");

  console.log("\nThe headline range, over strings that actually shipped:");
  const CASES: Array<[string, number, string, number]> = [
    ["BOYNEXTDOOR", 108, GEORGIA, 800],
    ["WEEKEND ESSENTIALS 周末必去", 64, GEORGIA, 800],
    ["Muzikal Tari: M3kar M3wangi", 60, GEORGIA, 800],
    ["周四19:00 · 免费", 56, FONT_ZH, 700],
    ["周六10:30 · $25-40", 56, FONT_ZH, 700],
    ["详情请访问　sgtoday.sg", 34, FONT_ZH, 700],
    ["国家图书馆大厦 · 中峇鲁", 40, FONT_ZH, 700],
    ["本周科技活动精选", 92, FONT_ZH_SERIF, 900],
  ];
  let lo = Infinity;
  let hi = -Infinity;
  for (const [text, fontSize, family, weight] of CASES) {
    const truth = await rasterInkWidth(text, fontSize, family, weight);
    const err = ((measureTextExact(text, fontSize, { family, weight }) - truth) / truth) * 100;
    lo = Math.min(lo, err);
    hi = Math.max(hi, err);
  }
  // Direction is the load-bearing half of this claim: an over-estimate wraps a
  // line, an under-estimate clips a glyph.
  check(lo >= 0, `never short (min ${lo.toFixed(1)}%)`);
  check(hi <= 2.75, `upper bound +2.7% (max ${hi.toFixed(1)}%)`);

  console.log("\nThe two hazards the docs warn about:");
  const correct = measureTextExact("WEEKEND ESSENTIALS", 64, { family: GEORGIA, weight: 800 });
  check(Math.abs(correct - 821.5) < 1, `correct width is 821.5px (got ${correct.toFixed(1)})`);
  let threw = false;
  try {
    measureTextExact("WEEKEND ESSENTIALS", 64, { weight: 800 } as never);
  } catch {
    threw = true;
  }
  check(threw, "a missing `family` throws rather than returning 630.8px (−23%)");

  const mixed = "周六10:30 · $25-40";
  const mixedTruth = await rasterInkWidth(mixed, 56, FONT_ZH, 700);
  const oldErr = ((visualLen(mixed) * 56 - mixedTruth) / mixedTruth) * 100;
  check(
    Math.abs(oldErr + 18.5) < 0.6,
    `the old estimate is 18.5% short on "${mixed}" (got ${oldErr.toFixed(1)}%)`,
  );

  console.log(
    failures === 0
      ? "\nAll documented measurement claims verified."
      : `\n${failures} documented claim(s) no longer hold — fix the docs or the code.`,
  );
}

main()
  .then(() => process.exit(failures === 0 ? 0 : 1))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
