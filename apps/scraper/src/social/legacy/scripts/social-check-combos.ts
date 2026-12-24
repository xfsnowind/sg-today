// Kept on purpose (SOC-12): it is the pairing gate of the `-fixed` skills
// (/sg-today-rednote-fixed, -instagram-fixed, -weekly-batch-fixed), the fallback
// for direct design that the owner chose to keep on 2026-09-30.
//
// CLI: is each slide's `P|S` pairing one the library can carry for its photo?
// Exits 1 on any verdict but `ok`, so it works as a gate.
//
//   pnpm --filter @sg-today/scraper social:check-combos -- output/social/2026-09-21/instagram/week-preview
//   pnpm --filter @sg-today/scraper social:check-combos -- 2026-09-21        # every post under that date
//
// Runs in Phase B after the picks are written and before the render, and again
// in Phase D as a mechanical gate. What it decides is in
// src/social/combo-check.ts; this file is the IO shell.
import { existsSync, globSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { checkCombos, rawIndexFor, type ComboPick } from "../combo-check.js";
import { POSTER_SOURCES } from "../../cover-signals.js";

const args = process.argv.slice(2).filter((a) => a !== "--");
if (args.length === 0) {
  console.error("usage: social:check-combos -- <post dir | YYYY-MM-DD> [...]");
  process.exit(2);
}

const dirs = args.flatMap((a) =>
  /^\d{4}-\d{2}-\d{2}$/.test(a)
    ? globSync(`output/social/${a}/{rednote,instagram}/*/post.json`).map((p) =>
        p.replace(/\/post\.json$/, ""),
      )
    : [a],
);

let bad = 0;
for (const dir of dirs) {
  const postPath = join(dir, "post.json");
  if (!existsSync(postPath)) {
    console.error(`${dir}: no post.json`);
    bad += 1;
    continue;
  }
  const post = JSON.parse(readFileSync(postPath, "utf8")) as { events: ComboPick[] };
  const persistPath = join(dir, "_persist.json");
  const persistEvents: Array<{ title: string; source?: string }> = existsSync(persistPath)
    ? ((JSON.parse(readFileSync(persistPath, "utf8")).events ?? []) as Array<{
        title: string;
        source?: string;
      }>)
    : [];
  const persistTitles = persistEvents.map((e) => e.title);
  const posters = post.events.map((e) =>
    POSTER_SOURCES.has(persistEvents.find((p) => p.title === e.title)?.source ?? ""),
  );
  const sources = await Promise.all(
    post.events.map(async (e, i) => {
      const raw = join(dir, "raw", `event-${rawIndexFor(e.title, persistTitles, i)}.jpg`);
      if (!existsSync(raw) || statSync(raw).size < 1024) return null;
      const m = await sharp(raw).metadata();
      return m.width && m.height ? { w: m.width, h: m.height } : null;
    }),
  );
  const verdicts = checkCombos(post.events, sources, posters);
  const notOk = verdicts.filter((v) => v.status !== "ok");
  console.log(`${dir}  ${verdicts.length - notOk.length}/${verdicts.length} ok`);
  for (const v of notOk) {
    console.log(
      `  event-${v.index}  ${v.status.toUpperCase().padEnd(15)} ${v.slug}\n           ${v.reason}`,
    );
  }
  bad += notOk.length;
}
process.exit(bad === 0 ? 0 : 1);
