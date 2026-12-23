/**
 * One-shot backfill: replace existing eventbrite events' image_url with the
 * pre-signed `image_sizes.large` (w=1024) variant from the media API. This
 * fixes the ~6 MB full-resolution image_urls that the scraper used to write
 * before fetchImageUrl was changed to prefer `large`.
 *
 * Re-run anytime — idempotent: a row already pointing at a w=1024 URL is
 * skipped; failures leave the row unchanged.
 */
import { supabase } from "../lib/store/supabase.js";

const API_KEY = process.env.EVENTBRITE_API_KEY;
if (!API_KEY) {
  console.error("EVENTBRITE_API_KEY required");
  process.exit(1);
}
const MEDIA_URL = "https://www.eventbriteapi.com/v3/media";

function imageIdFromImgEvbucUrl(url: string): string | null {
  // img.evbuc.com URLs encode the original cdn.evbuc.com path; the image id is
  // the first path segment under /images/.
  const m = url.match(/cdn\.evbuc\.com%2Fimages%2F(\d+)/);
  return m ? m[1] : null;
}

async function fetchLargeUrl(imageId: string): Promise<string | null> {
  try {
    const res = await fetch(`${MEDIA_URL}/${imageId}/?token=${API_KEY}`);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      url?: string;
      image_sizes?: { large?: string; medium?: string; small?: string };
    };
    return data.image_sizes?.large ?? data.image_sizes?.medium ?? data.image_sizes?.small ?? null;
  } catch {
    return null;
  }
}

// Cover any event still potentially visible — anything starting from
// midnight SGT today onwards (so events happening "today" aren't excluded
// by the time-of-day cutoff that .gte(now) imposes).
const sgtMidnight = new Date();
sgtMidnight.setUTCHours(-8, 0, 0, 0);
const { data, error } = await supabase
  .from("events")
  .select("id, image_url")
  .eq("source", "eventbrite")
  .not("image_url", "is", null)
  .gte("start_time", sgtMidnight.toISOString());

if (error) {
  console.error(error);
  process.exit(1);
}

console.log(`[backfill] ${data?.length ?? 0} eventbrite events to inspect`);

let skipped = 0;
let updated = 0;
let failed = 0;

for (const row of data ?? []) {
  const cur = row.image_url as string;
  // Already a sized variant — leave it alone.
  if (/[?&]w=(?:320|640|1024)\b/.test(cur)) {
    skipped++;
    continue;
  }
  const imageId = imageIdFromImgEvbucUrl(cur);
  if (!imageId) {
    skipped++;
    continue;
  }
  const next = await fetchLargeUrl(imageId);
  if (!next) {
    failed++;
    continue;
  }
  const { error: updErr } = await supabase
    .from("events")
    .update({ image_url: next })
    .eq("id", row.id);
  if (updErr) {
    console.error(`[backfill] update failed for ${row.id}:`, updErr.message);
    failed++;
    continue;
  }
  updated++;
}

console.log(`[backfill] done: updated=${updated} skipped=${skipped} failed=${failed}`);
