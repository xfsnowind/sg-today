/**
 * Retire active Eventbrite rows that do not take place in Singapore.
 *
 * WHY THIS EXISTS. Until 2026-10-02 the scraper kept every `q: "Singapore"`
 * keyword match, and from the CI runner's egress a third of each run was
 * overseas: SimpliAxis SAFe trainings in America/Toronto (rendered as 9pm–2am
 * SGT rows on the weekend page), SFU info sessions, a mahjong club in Illinois.
 * `isSingaporeEvent` now drops them at scrape time, but the rows already in the
 * DB are never seen again by the filter — they would stay live until their
 * end_time passes and the ToS purge deletes them.
 *
 * DRY-RUN BY DEFAULT — writes require `--apply`. Each row is re-checked against
 * the live /v3/events/{id}/ response, so the scope is printed for review rather
 * than hardcoded. A row whose detail fetch fails (403 on private/unlisted
 * events) is skipped and listed, never retired on a guess.
 *
 *   pnpm --filter @sg-today/scraper retire:non-sg-eventbrite
 *   pnpm --filter @sg-today/scraper retire:non-sg-eventbrite -- --apply
 */
import { supabase } from "../src/lib/store/supabase.js";
import { isSingaporeEventDetail } from "../src/lib/handlers/eventbrite.js";

const API_KEY = process.env.EVENTBRITE_API_KEY;
const EVENT_URL = "https://www.eventbriteapi.com/v3/events";
const BATCH = 5;

type Row = { id: string; source_id: string; title: string; start_time: string };

async function main(): Promise<void> {
  if (!API_KEY) throw new Error("EVENTBRITE_API_KEY is required");
  const apply = process.argv.includes("--apply");

  const nowIso = new Date().toISOString();
  const { data: rows, error } = await supabase
    .from("events")
    .select("id, source_id, title, start_time")
    .eq("source", "eventbrite")
    .eq("status", "active")
    .or(`end_time.is.null,end_time.gte.${nowIso}`)
    .limit(1000);
  if (error) throw new Error(`events read failed: ${error.message}`);

  const retire: (Row & { why: string })[] = [];
  const unchecked: (Row & { why: string })[] = [];
  const list = (rows ?? []) as Row[];
  for (let i = 0; i < list.length; i += BATCH) {
    await Promise.all(
      list.slice(i, i + BATCH).map(async (r) => {
        try {
          const res = await fetch(`${EVENT_URL}/${r.source_id}/?expand=venue&token=${API_KEY}`);
          if (!res.ok) {
            unchecked.push({ ...r, why: `HTTP ${res.status}` });
            return;
          }
          const d = await res.json();
          if (!isSingaporeEventDetail(d)) {
            const where = d.venue?.address?.country ?? (d.online_event ? "online" : "no venue");
            retire.push({ ...r, why: `${where}, ${d.start?.timezone}` });
          }
        } catch (err) {
          unchecked.push({ ...r, why: err instanceof Error ? err.message : String(err) });
        }
      }),
    );
  }

  console.log(`Checked ${list.length} active future eventbrite rows.`);
  console.log(`\nNot in Singapore (${retire.length}):`);
  for (const r of retire.sort((a, b) => a.start_time.localeCompare(b.start_time))) {
    console.log(
      `  ${r.source_id}  ${r.start_time.slice(0, 10)}  [${r.why}]  ${r.title.slice(0, 70)}`,
    );
  }
  if (unchecked.length > 0) {
    console.log(`\nSkipped — detail fetch failed, left untouched (${unchecked.length}):`);
    for (const r of unchecked) console.log(`  ${r.source_id}  [${r.why}]  ${r.title.slice(0, 70)}`);
  }

  if (!apply) {
    console.log("\nDry run — nothing written. Re-run with --apply to retire the rows above.");
    return;
  }
  if (retire.length === 0) return;
  const { error: upErr } = await supabase
    .from("events")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("source", "eventbrite")
    .in(
      "id",
      retire.map((r) => r.id),
    );
  if (upErr) throw new Error(`retire failed: ${upErr.message}`);
  console.log(`\nRetired ${retire.length} rows (status = cancelled).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
