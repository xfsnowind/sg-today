/**
 * Phase A of the weekly social batch — event selection for all 12 posts.
 *
 *   pnpm --filter @sg-today/scraper social:phase-a
 *   pnpm --filter @sg-today/scraper social:phase-a -- --date 2026-09-27   # a Sunday
 *   pnpm --filter @sg-today/scraper social:phase-a -- --themes tech,live-music
 *   pnpm --filter @sg-today/scraper social:phase-a -- --dry-run
 *
 * Writes, per (platform, theme):
 *   /tmp/{platform}-{theme}.json                      the pre-selected event list
 *   output/social/{publish_date}/.../post.json        placeholder, for cross-post dedup
 *
 * Runs the jobs SERIALLY on purpose: `loadRecentSelectedUrls` reads the
 * placeholder post.json files off disk, so a theme can only dedup against
 * themes whose files already exist. Running these in parallel gives every
 * theme an empty dedup set and they all pick the same marquee event.
 *
 * One post is selected by `selectPost` in `src/social/phase-a-io.ts`, which
 * social:select runs too. The job list and the dates are in `phase-a.ts`.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildJobs,
  clusterOf,
  computePublishDates,
  isSunday,
  resolveBatchAnchor,
  SUNDAY_NEXT_WEEK_CUTOFF,
} from "../src/social/phase-a.js";
import { selectPost, writePhaseAList } from "../src/social/phase-a-io.js";
import { REPOSTS, repostDate } from "../src/social/repost.js";
import { eventFloor, type Platform } from "../src/social/types.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function sgtToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
}

function sgtNowHHMM(): string {
  return new Date().toLocaleTimeString("en-GB", {
    timeZone: "Asia/Singapore",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const force = process.argv.includes("--force");

  const explicitDate = arg("date");
  const today = sgtToday();
  const now = sgtNowHHMM();
  let anchor: string;
  let skipNextWeek: boolean;
  if (explicitDate) {
    if (!isSunday(explicitDate)) {
      console.error(
        `✗ --date ${explicitDate} is not a Sunday. weekly-batch anchors on the Sunday its\n` +
          `  next-week post goes out (then Mon–Fri of the week after); pass a Sunday.`,
      );
      process.exit(1);
    }
    if (explicitDate < today) {
      console.error(`✗ --date ${explicitDate} is in the past (today is ${today} SGT).`);
      process.exit(1);
    }
    anchor = explicitDate;
    skipNextWeek = explicitDate === today && now > SUNDAY_NEXT_WEEK_CUTOFF;
  } else {
    try {
      ({ anchor, skipNextWeek } = resolveBatchAnchor(today, now));
    } catch (err) {
      console.error(`⚠ ${err instanceof Error ? err.message : err}`);
      process.exit(1);
    }
  }
  if (skipNextWeek) {
    console.log(
      `· next-week skipped: it is ${now} SGT on its Sunday (${anchor}), past the ` +
        `${SUNDAY_NEXT_WEEK_CUTOFF} cutoff for a 17:30 slot. The batch starts at Monday.\n`,
    );
  }

  const themesArg = arg("themes");
  const platformArg = arg("platform");
  let jobs;
  try {
    jobs = buildJobs(
      themesArg ? themesArg.split(",").map((t) => t.trim()) : undefined,
      platformArg as never,
    ).filter((j) => !(skipNextWeek && j.theme === "next-week"));
  } catch (err) {
    console.error(`✗ ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }

  // Instagram's dates; RedNote's weekend-essentials is the Saturday
  // (PLATFORM_DAY_OFFSET in src/social/phase-a.ts), so every job looks its
  // date up per platform.
  const publishDates = computePublishDates(anchor);
  const pubOf = (platform: Platform, theme: string) => computePublishDates(anchor, platform)[theme];

  console.log(
    `Phase A — batch ${anchor} (Sun) → ${publishDates["weekend-essentials"]} (Fri; RedNote weekend-essentials ${pubOf("rednote", "weekend-essentials")} Sat 09:00), ${jobs.length} jobs\n`,
  );
  for (const j of jobs) {
    console.log(
      `  ${j.platform.padEnd(9)} ${j.theme.padEnd(19)} pub ${pubOf(j.platform, j.theme)}` +
        `  target ${j.max}  floor ${eventFloor(j.theme, j.platform)}`,
    );
  }
  // Repeat posts are NOT Phase A jobs: they reuse their source post's audited
  // events (`social:repost`, after Phase D) — listed so the plan shows them.
  const themesInRun = new Set(jobs.map((j) => j.theme));
  for (const r of REPOSTS.filter((r) => themesInRun.has(r.theme))) {
    const hhmm = `${String(r.hour).padStart(2, "0")}:${String(r.minute).padStart(2, "0")}`;
    console.log(
      `  repost    ${r.theme.padEnd(19)} pub ${repostDate(publishDates[r.theme], r)} ${hhmm}` +
        `  (${r.platforms.join(" + ")}; social:repost after Phase D, no selection)`,
    );
  }
  if (dryRun) {
    console.log("\n--dry-run: no queries, nothing written.");
    return;
  }
  console.log("");

  const short: string[] = [];
  const underTarget: string[] = [];

  for (const job of jobs) {
    const pub = pubOf(job.platform, job.theme);
    const outDir = `./output/social/${pub}/${job.platform}/${job.theme}`;
    const label = `${job.platform}/${job.theme}`;

    if (!force && existsSync(join(outDir, "caption.md"))) {
      console.log(`=== ${label} (pub ${pub}) — SKIP, already complete ===`);
      continue;
    }

    console.log(`=== ${label} (pub ${pub}, audience=${job.audience}, floor=${job.max}) ===`);

    const post = await selectPost(job, pub);
    const { candidates, picked, dateRange, events, coverSignals: signals, variety } = post;
    console.log(`  ${picked.length}/${job.max} selected from ${candidates} candidates`);
    console.log(`  window: ${dateRange}`);
    picked.forEach((e, i) =>
      console.log(`    ${String(i + 1).padStart(2)}. [${clusterOf(e)}] ${e.title.slice(0, 58)}`),
    );

    // Two different outcomes, and conflating them is why the raised targets
    // needed this split: missing the TARGET is normal on a thin week and the
    // post still ships; dropping under the FLOOR means the post is too short
    // to publish. Never pad either one — the report has to say so.
    const floor = eventFloor(job.theme, job.platform);
    if (picked.length < floor) {
      console.warn(`  ⚠ UNDER FLOOR: ${picked.length} < floor ${floor} (target ${job.max})`);
      short.push(`${label}: ${picked.length}/${floor} (floor)`);
    } else if (picked.length < job.max) {
      console.log(`  · under target: ${picked.length}/${job.max} (floor ${floor} met)`);
      underTarget.push(`${label}: ${picked.length}/${job.max}`);
    }

    const coverTemplate = variety.cover_template;
    console.log(
      `  cover: ${coverTemplate}  (distinct ${signals.nDistinct}, similar ${signals.nSimilar}, hero ${signals.hasMarqueeHero ? "marquee" : "no"}, ` +
        `${signals.lowPhotoAppeal ? "low" : "ok"} photo appeal, ${signals.countHeadline ? "count" : "no count"} headline` +
        `${post.coverRanked[0] !== coverTemplate ? `; ${post.coverRanked[0]} rotated out — used nearby` : ""})`,
    );
    console.log(
      `  variety: pool ${variety.template_pool.join(" ")}` +
        (variety.title_style
          ? `\n           title ${variety.title_style}, body ${variety.body_style}`
          : "") +
        `, hook ${variety.hook_style}`,
    );

    const listPath = writePhaseAList(job, pub, post);
    console.log(`  ✓ ${listPath}`);

    // The placeholder must land before the next theme's queryEvents runs — that
    // is what makes the -5 cross-post dedup penalty fire.
    //
    // But NEVER downgrade a finished post.json back to a placeholder. With
    // --force this clobbered three already-rendered posts in one batch: the
    // renderer's final metadata (cover, images, reel, per-slide fields) is not
    // reconstructible from Phase A, so losing it means rebuilding by hand.
    // A finished post already has its source_urls on disk for the dedup scan,
    // so skipping the write costs nothing.
    mkdirSync(outDir, { recursive: true });
    const postPath = join(outDir, "post.json");
    if (existsSync(postPath)) {
      try {
        const existing = JSON.parse(readFileSync(postPath, "utf8")) as { _placeholder?: boolean };
        if (existing._placeholder !== true) {
          console.log(`  ↷ kept finalised ${postPath} (not overwriting with a placeholder)`);
          continue;
        }
      } catch {
        // Unreadable JSON — fall through and rewrite it.
      }
    }
    writeFileSync(
      postPath,
      JSON.stringify(
        {
          platform: job.platform,
          theme: job.theme,
          generated_at: new Date().toISOString(),
          date_range: dateRange,
          cover_template: coverTemplate,
          // Read back by loadPostRecords: the next job rotates away from this plan.
          variety,
          _placeholder: true,
          _note: "Phase A — the Phase B sub-agent overwrites this with slide metadata",
          events: events.map((e) => ({
            source_url: e.source_url,
            title: e.title,
            image_url: e.image_url,
            time: e.time,
            venue: e.venue,
            venue_zh: e.venue_zh,
            price: e.price,
            price_fact: e.price_fact,
          })),
        },
        null,
        2,
      ),
    );
    console.log(`  ✓ ${outDir}/post.json (placeholder)\n`);
  }

  console.log(`✓ Phase A complete — ${jobs.length} jobs, batch ${anchor} (Sun)`);
  if (short.length > 0) {
    console.log(`\n⚠ ${short.length} post(s) under floor — report these, do NOT pad:`);
    for (const s of short) console.log(`    ${s}`);
  }
  if (underTarget.length > 0) {
    // Not a failure: the floor is met and the post ships. Still surfaced, so a
    // week where the pool quietly dried up is visible rather than inferred.
    console.log(`\n· ${underTarget.length} post(s) short of target (floor met, shipping):`);
    for (const s of underTarget) console.log(`    ${s}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
