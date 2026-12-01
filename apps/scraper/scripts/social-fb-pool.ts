// The candidate pool for one weekend of Facebook group posts.
//
//   pnpm social:fb-pool -- --weekend 2026-10-30      # the Friday
//
// Queries every active event overlapping Fri 00:00 – Mon 00:00 SGT, drops
// the ones the source page shows as full / gone / online (availability.ts),
// and writes output/social/fb-groups/{monday}/_pool.json + _pool.txt (one
// line per event, for the model to pick from). The week lists (groups with
// `scope: "week"`, posted Mon/Tue) get _pool-week.json + _pool-week.txt over
// Mon 00:00 – next Mon 00:00: the week is queried and probed once, and the
// weekend pool is cut from it. It also prints each group's post date for the
// week, applying the repost gap from last week's posts.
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
import {
  overlaps,
  poolLine,
  toPoolRow,
  weekendWindow,
  weekWindow,
  type PoolRow,
  type Window,
} from "../src/social/fb-pool.js";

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
const weekend = weekendWindow(friday);
const weekLists = FB_GROUPS.some((g) => g.scope === "week");
const w = weekLists ? weekWindow(friday) : weekend;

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

const live = events.filter((e) => !e.is_sold_out);
const rows = live.map((e) => toPoolRow(e, w));

// Probe in small batches: most probed rows are NLB libcal pages.
const dropped: string[] = [];
const unknown: string[] = [];
const probed = rows.filter((r) => r.source && PROBED_SOURCES.has(r.source) && r.source_url);
const verdicts = new Map<string, Awaited<ReturnType<typeof probeAvailability>>>();
for (let b = 0; b < probed.length; b += 8) {
  const batch = probed.slice(b, b + 8);
  const res = await Promise.allSettled(batch.map((r) => probeAvailability(r)));
  res.forEach((v, k) => {
    if (v.status === "fulfilled") verdicts.set(batch[k].id, v.value);
    else unknown.push(`${batch[k].title} — ${String(v.reason)}`);
  });
}
const gone = new Set<string>();
for (const r of rows) {
  const v = verdicts.get(r.id);
  if (v && (v.state === "full" || v.state === "gone" || v.state === "online")) {
    dropped.push(`${v.state}: ${r.title} (${v.reason})`);
    gone.add(r.id);
  } else if (v?.state === "unknown") unknown.push(`${r.title} — ${v.reason}`);
}

function poolFor(win: Window): PoolRow[] {
  const kept: PoolRow[] = [];
  for (const e of live) {
    if (gone.has(e.id) || !overlaps(e, win)) continue;
    const r = toPoolRow(e, win);
    const aud = verdicts.get(e.id)?.audiences;
    if (aud?.length) r.audiences = aud;
    kept.push(r);
  }
  return kept.sort(
    (a, b) => Number(a.running) - Number(b.running) || a.start_time.localeCompare(b.start_time),
  );
}

function writePool(name: string, pool: PoolRow[]) {
  writeFileSync(join(dir, `${name}.json`), JSON.stringify(pool, null, 1));
  writeFileSync(join(dir, `${name}.txt`), pool.map((r, n) => poolLine(r, n)).join("\n") + "\n");
}

const kept = poolFor(weekend);
const weekPool = weekLists ? poolFor(weekWindow(friday)) : [];
mkdirSync(dir, { recursive: true });
writePool("_pool", kept);
if (weekLists) writePool("_pool-week", weekPool);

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
const counts = (p: PoolRow[]) =>
  `${p.length} kept (${p.filter((r) => r.area === "northeast").length} Northeast, ${p.filter((r) => r.area === "east").length} east, ${p.filter((r) => r.running).length} running)`;
console.log(`  ${events.length} events; weekend _pool.txt: ${counts(kept)}`);
if (weekLists) console.log(`  week Mon–Sun _pool-week.txt: ${counts(weekPool)}`);
for (const d of dropped) console.log(`  − ${d}`);
for (const u of unknown) console.log(`  ⚠ availability unreadable, kept: ${u}`);
console.log("\n  Post dates:");
for (const g of FB_GROUPS) {
  const d = postDate(g, friday, lastPosted.get(g.slug));
  const last = lastPosted.get(g.slug) ? ` (last ${lastPosted.get(g.slug)})` : "";
  console.log(
    `  ${g.n} ${g.name} [${g.scope} list]: ${d ? `${d}, ${postTimeLabel(g.slot)}` : "SKIP this week — repost gap"}${last}` +
      `\n      link: ${groupLink(g, friday) ?? "none (rules ban links)"}`,
  );
}
