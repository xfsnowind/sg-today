// The candidate pool for one weekend of Facebook group posts.
//
//   pnpm social:fb-pool -- --weekend 2026-10-30      # the Friday
//
// Queries every active event overlapping Fri 00:00 – Mon 00:00 SGT, drops
// the ones the source page shows as full / gone / online (availability.ts),
// and writes output/social/fb-groups/{monday}/_pool.json + _pool.txt (one
// line per event, for the model to pick from). It also prints each group's
// post date for the week, applying the repost gap from last week's posts.
// Nothing here is a verified fact — the picks are fact-checked afterwards.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Event } from "@sg-today/types";
import { supabase } from "../src/lib/supabase.js";
import { PROBED_SOURCES } from "../src/social/availability.js";
import { probeAvailability } from "../src/social/availability-io.js";
import { FB_GROUPS, groupLink, postDate, weekDir, weekTag } from "../src/social/fb-groups.js";
import { parseFbPost, postFiles, postedOn } from "../src/social/fb-lint.js";
import { postTimeLabel } from "../src/social/fb-schedule.js";
import { poolLine, toPoolRow, weekendWindow, type PoolRow } from "../src/social/fb-pool.js";

const args = process.argv.slice(2).filter((a) => a !== "--");
const i = args.indexOf("--weekend");
const friday = i === -1 ? undefined : args[i + 1];
if (!friday || !/^\d{4}-\d{2}-\d{2}$/.test(friday)) {
  console.error("usage: social:fb-pool -- --weekend <Friday YYYY-MM-DD>");
  process.exit(2);
}
const tag = weekTag(friday); // throws on a non-Friday
const root = resolve(import.meta.dirname, "..", "output/social/fb-groups");
const dir = join(root, weekDir(friday));
const w = weekendWindow(friday);

const events: Event[] = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await supabase
    .from("events")
    .select("*, venue:venues(*)")
    .eq("status", "active")
    .lt("start_time", w.to)
    .or(`start_time.gte.${w.from},end_time.gte.${w.from}`)
    .order("start_time")
    .range(from, from + 999);
  if (error) throw error;
  events.push(...(data as Event[]));
  if (data.length < 1000) break;
}
if (events.length === 0) throw new Error(`no active events overlap ${w.from} – ${w.to}`);

const rows = events.filter((e) => !e.is_sold_out).map((e) => toPoolRow(e, w));

// Probe in small batches: most probed rows are NLB libcal pages.
const kept: PoolRow[] = [];
const dropped: string[] = [];
const unknown: string[] = [];
const probed = rows.filter((r) => r.source && PROBED_SOURCES.has(r.source) && r.source_url);
const verdicts = new Map<PoolRow, Awaited<ReturnType<typeof probeAvailability>>>();
for (let b = 0; b < probed.length; b += 8) {
  const batch = probed.slice(b, b + 8);
  const res = await Promise.allSettled(batch.map((r) => probeAvailability(r)));
  res.forEach((v, k) => {
    if (v.status === "fulfilled") verdicts.set(batch[k], v.value);
    else unknown.push(`${batch[k].title} — ${String(v.reason)}`);
  });
}
for (const r of rows) {
  const v = verdicts.get(r);
  if (v && (v.state === "full" || v.state === "gone" || v.state === "online")) {
    dropped.push(`${v.state}: ${r.title} (${v.reason})`);
    continue;
  }
  if (v?.state === "unknown") unknown.push(`${r.title} — ${v.reason}`);
  if (v?.audiences?.length) r.audiences = v.audiences;
  kept.push(r);
}

kept.sort(
  (a, b) => Number(a.running) - Number(b.running) || a.start_time.localeCompare(b.start_time),
);
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "_pool.json"), JSON.stringify(kept, null, 1));
writeFileSync(join(dir, "_pool.txt"), kept.map((r, n) => poolLine(r, n)).join("\n") + "\n");

// Last week's posts set the repost gap.
const prevDir = join(
  root,
  weekDir(new Date(Date.parse(`${friday}T00:00:00Z`) - 7 * 864e5).toISOString().slice(0, 10)),
);
const lastPosted = new Map<string, string>();
if (existsSync(prevDir))
  for (const f of postFiles(prevDir)) {
    const md = readFileSync(f, "utf8");
    const p = parseFbPost(md);
    const d = postedOn(md, prevDir.split("/").pop()!);
    if (p.group && d) lastPosted.set(p.group.slug, d);
  }

console.log(`[fb-pool] weekend ${friday} (${tag}) → ${dir}`);
console.log(
  `  ${events.length} events, ${kept.length} kept (${kept.filter((r) => r.area === "northeast").length} Northeast, ${kept.filter((r) => r.area === "east").length} east, ${kept.filter((r) => r.running).length} running)`,
);
for (const d of dropped) console.log(`  − ${d}`);
for (const u of unknown) console.log(`  ⚠ availability unreadable, kept: ${u}`);
console.log("\n  Post dates:");
for (const g of FB_GROUPS) {
  const d = postDate(g, friday, lastPosted.get(g.slug));
  const last = lastPosted.get(g.slug) ? ` (last ${lastPosted.get(g.slug)})` : "";
  console.log(
    `  ${g.n} ${g.name}: ${d ? `${d}, ${postTimeLabel(g.slot)}` : `SKIP this week — ${g.pending ? `pending: ${g.pending}` : "repost gap"}`}${last}` +
      `\n      link: ${groupLink(g, friday) ?? "none (rules ban links)"}`,
  );
}
