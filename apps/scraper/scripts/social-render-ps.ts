// CLI: render a post's event slides from its `_slides.json` through the P×S
// library, each written through `writeSlide` so the gate cannot be skipped.
//
//   pnpm --filter @sg-today/scraper social:render-ps -- output/social/2026-09-23/rednote/family
//   pnpm --filter @sg-today/scraper social:render-ps -- <post dir> --only 3,7   # re-render after a re-pick
//
// The agent decides the plan (which pairing, the copy); this script draws. It
// refuses a pairing the library refuses (`incompatibleCombos`, `comboSuits`)
// before rendering, reports every gate failure with the axis and message, and
// exits 1 if any slide did not land. Advisories are printed for the agent to
// judge — axis C's advisory half is theirs.
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import sharp from "sharp";
import { PS_STACKS, comboSuits, incompatibleCombos, renderPS } from "../src/social/ps/index.js";
import { calibrateFamily } from "../src/social/text-metrics.js";
import { writeSlide } from "../src/social/render-harness.js";
import { derivePaletteFromImage } from "../src/social/layouts/auto-color.js";
import { rawIndexFor } from "../src/social/combo-check.js";
import { parsePlan, slideDataFor, slideFileFor } from "../src/social/render-plan.js";

const args = process.argv.slice(2).filter((a) => a !== "--");
const onlyAt = args.indexOf("--only");
const only = onlyAt === -1 ? null : new Set(args[onlyAt + 1].split(",").map((x) => Number(x)));
const dir = args.filter((a, i) => a !== "--only" && (onlyAt === -1 || i !== onlyAt + 1))[0];
if (dir === undefined) {
  console.error("usage: social:render-ps -- <post dir> [--only 3,7]");
  process.exit(2);
}

const planPath = join(dir, "_slides.json");
if (!existsSync(planPath)) {
  console.error(`${planPath}: not found — write the slide plan first (see the skill's Step 2)`);
  process.exit(2);
}
const plan = parsePlan(readFileSync(planPath, "utf8"));
const persistPath = join(dir, "_persist.json");
const persistTitles: string[] = existsSync(persistPath)
  ? ((JSON.parse(readFileSync(persistPath, "utf8")).events ?? []) as Array<{ title: string }>).map(
      (e) => e.title,
    )
  : [];

for (const s of PS_STACKS) await calibrateFamily(s.family, { weight: s.weight });
const refused = incompatibleCombos();

let failed = 0;
for (const [i, slide] of plan.slides.entries()) {
  const index = i + 1;
  if (only !== null && !only.has(index)) continue;
  const label = slideFileFor(plan.platform, index).replace(/\.jpg$/, "");
  const raw = join(dir, "raw", `event-${rawIndexFor(slide.title, persistTitles, i)}.jpg`);
  const hasPhoto = existsSync(raw) && statSync(raw).size >= 1024;
  const buf = hasPhoto ? readFileSync(raw) : null;
  const meta = buf === null ? null : await sharp(buf).metadata();
  const size = meta?.width && meta?.height ? { w: meta.width, h: meta.height } : null;

  const why = refused[slide.combo];
  if (why !== undefined) {
    console.log(`✗ ${label}  ${slide.combo}  REFUSED — ${why}`);
    failed += 1;
    continue;
  }
  if (!comboSuits(slide.combo, size)) {
    console.log(
      `✗ ${label}  ${slide.combo}  UNSUITED for ${size === null ? "no photo" : `${size.w}x${size.h}`} — pick another pairing (see comboSuits)`,
    );
    failed += 1;
    continue;
  }

  const { palette } =
    buf === null
      ? { palette: { paper: "#f3ece1", text: "#241c10", brand: "#7a5c3a" } }
      : await derivePaletteFromImage(buf);
  const photo =
    buf === null || size === null
      ? null
      : { href: `data:image/jpeg;base64,${buf.toString("base64")}`, w: size.w, h: size.h };
  const data = slideDataFor(plan, slide, index, photo, {
    paper: palette.paper,
    ink: palette.text,
    brand: palette.brand,
    accent: palette.brand,
  });
  const file = resolve(dir, slideFileFor(plan.platform, index));
  mkdirSync(dirname(file), { recursive: true });
  try {
    const { advisories } = await writeSlide({ svg: renderPS(slide.combo, data), file, label });
    console.log(`✓ ${label}  ${slide.combo}${hasPhoto ? "" : "  (no photo — chrome)"}`);
    for (const a of advisories) console.log(`    advisory [${a.axis}] ${a.message}`);
  } catch (e) {
    console.log(`✗ ${label}  ${slide.combo}  ${(e as Error).message}`);
    failed += 1;
  }
}
console.log(
  failed === 0
    ? `all ${only === null ? plan.slides.length : only.size} slide(s) written`
    : `${failed} slide(s) NOT written — re-pick or fix the plan, then re-run with --only`,
);
process.exit(failed === 0 ? 0 : 1);
