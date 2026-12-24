// Kept on purpose (SOC-12): it draws the slides of the `-fixed` skills
// (/sg-today-rednote-fixed, -instagram-fixed, -weekly-batch-fixed), the fallback
// for direct design that the owner chose to keep on 2026-09-30.
//
// CLI: render a post's event slides from its `_slides.json` through the P×S
// library, each written through `writeSlide` so the gate cannot be skipped.
//
//   pnpm --filter @sg-today/scraper social:render-ps -- output/social/2026-09-23/rednote/family
//   pnpm --filter @sg-today/scraper social:render-ps -- <post dir> --only 3,7   # re-render after a re-pick
//   pnpm --filter @sg-today/scraper social:render-ps -- <post dir> --only cover  # the cover alone
//
// The agent decides the plan (which pairing, the copy); this script draws. It
// refuses a pairing the library refuses (`incompatibleCombos`, `comboSuits`)
// before rendering, reports every gate failure with the axis and message, and
// exits 1 if any slide did not land. Advisories are printed for the agent to
// judge — axis C's advisory half is theirs.
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import sharp from "sharp";
import { PS_STACKS, comboSuits, incompatibleCombos, renderPS } from "../ps/index.js";
import { calibrateFamily } from "../../text-metrics.js";
import { writeSlide } from "../../render-harness.js";
import { derivePaletteFromImage } from "../../layouts/auto-color.js";
import { rawIndexFor } from "../combo-check.js";
import { POSTER_SOURCES } from "../../cover-signals.js";
import {
  parsePlan,
  slideDataFor,
  slideFileFor,
  coverDataFor,
  coverFileFor,
} from "../render-plan.js";
import { renderCover } from "../../ps/covers.js";
import { parseRenderArgs } from "../render-ps-args.js";

const parsed = parseRenderArgs(process.argv.slice(2));
if (!parsed.ok) {
  console.error(parsed.error);
  process.exit(2);
}
const { dir, only, coverOnly, wantsCover } = parsed;

const planPath = join(dir, "_slides.json");
if (!existsSync(planPath)) {
  console.error(`${planPath}: not found — write the slide plan first (see the skill's Step 2)`);
  process.exit(2);
}
const plan = parsePlan(readFileSync(planPath, "utf8"));
const persistPath = join(dir, "_persist.json");
const persistEvents: Array<{ title: string; source?: string }> = existsSync(persistPath)
  ? ((JSON.parse(readFileSync(persistPath, "utf8")).events ?? []) as Array<{
      title: string;
      source?: string;
    }>)
  : [];
const persistTitles = persistEvents.map((e) => e.title);
/** A row's poster flag: explicit in the plan, else from the event's source. */
const posterOf = (title: string, explicit: boolean | undefined): boolean =>
  explicit ?? POSTER_SOURCES.has(persistEvents.find((e) => e.title === title)?.source ?? "");

for (const s of PS_STACKS) await calibrateFamily(s.family, { weight: s.weight });
const refused = incompatibleCombos();

let failed = 0;
/** The raw photo of slide `i` (0-based), or null when the event has none. */
async function rawPhoto(i: number): Promise<{ buf: Buffer; w: number; h: number } | null> {
  const raw = join(dir, "raw", `event-${rawIndexFor(plan.slides[i].title, persistTitles, i)}.jpg`);
  if (!existsSync(raw) || statSync(raw).size < 1024) return null;
  const buf = readFileSync(raw);
  const m = await sharp(buf).metadata();
  return m.width && m.height ? { buf, w: m.width, h: m.height } : null;
}
for (const [i, slide] of plan.slides.entries()) {
  const index = i + 1;
  if (coverOnly || (only !== null && !only.has(index))) continue;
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
  const poster = posterOf(slide.title, slide.poster);
  if (!comboSuits(slide.combo, size, { poster })) {
    console.log(
      `✗ ${label}  ${slide.combo}  UNSUITED for ${size === null ? "no photo" : `${size.w}x${size.h}`}${poster ? " (poster)" : ""} — pick another pairing (see comboSuits)`,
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
  const data = slideDataFor(plan, { ...slide, poster }, index, photo, {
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
// The cover: the plan's template and copy, the photos of the slides it names
// (hero first), the palette from the hero. Covers are allowed to crop.
if (plan.cover !== undefined && (only === null || coverOnly || wantsCover)) {
  const order = plan.cover.photoOrder ?? plan.slides.map((_, i) => i + 1);
  const shots = (await Promise.all(order.map((n) => rawPhoto(n - 1)))).filter(
    (x): x is NonNullable<typeof x> => x !== null,
  );
  const photos = shots.map((s) => ({
    href: `data:image/jpeg;base64,${s.buf.toString("base64")}`,
    w: s.w,
    h: s.h,
  }));
  const { palette } =
    shots.length === 0
      ? { palette: { paper: "#f3ece1", text: "#241c10", brand: "#7a5c3a" } }
      : await derivePaletteFromImage(shots[0].buf);
  const data = coverDataFor(plan, plan.cover, photos, {
    paper: palette.paper,
    ink: palette.text,
    brand: palette.brand,
    accent: palette.brand,
  });
  const file = resolve(dir, coverFileFor(plan.platform));
  mkdirSync(dirname(file), { recursive: true });
  try {
    const { advisories } = await writeSlide({
      svg: renderCover(plan.cover.template, data),
      file,
      label: "cover",
    });
    console.log(`✓ cover  ${plan.cover.template}  (${photos.length} photo(s))`);
    for (const a of advisories) console.log(`    advisory [${a.axis}] ${a.message}`);
  } catch (e) {
    console.log(`✗ cover  ${plan.cover.template}  ${(e as Error).message}`);
    failed += 1;
  }
}
console.log(
  failed === 0
    ? `all written`
    : `${failed} NOT written — re-pick or fix the plan, then re-run with --only`,
);
process.exit(failed === 0 ? 0 : 1);
