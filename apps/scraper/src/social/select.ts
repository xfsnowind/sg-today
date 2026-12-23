import type { Event } from "@sg-today/types";
import { scoreEvent, type Audience } from "./score.js";
import type { ThemeKey, ValueBias } from "./types.js";

/**
 * Slots reserved for Sports Hub events on the `live-music` theme.
 *
 * 🚨 A QUOTA, NOT A SCORE BONUS, because scoring provably cannot do this job.
 * Measured over 222 future music events: sportshub already has the HIGHEST
 * mean score (7.1 vs sistic's 6.2) and yet held only 3 of the top 15 slots —
 * sistic brings 185 candidates to sportshub's 22 and wins on volume. And the
 * category cap below admits only 2 sportshub events in the first pass, since
 * 21 of its 22 carry `category[0] === "music"`.
 *
 * 🚨 A CEILING, NOT AN EXEMPTION. 22 candidates into a 17-slot rednote post
 * would be nearly the whole thing — including `[POSTPONED] Post Malone` and
 * `Fan Swap Zone at Kallang Wave Mall`, which is a merch meetup rather than a
 * concert. Half the post keeps the priority meaningful without letting one
 * source define it.
 *
 * Never a FLOOR: when the Sports Hub has fewer than this to offer, the unused
 * slots go straight back to the general pool rather than shipping short.
 */
export const SPORTSHUB_QUOTA = 8;

/** The source whose events get the reserved slots. */
const PRIORITY_SOURCE = "sportshub";

export function selectEvents(
  events: Event[],
  maxEvents: number,
  bias: ValueBias = "free",
  audience: Audience = "general",
  dedupUrls: Set<string> | null = null,
  theme: ThemeKey | null = null,
  releaseDate: string | null = null,
): Event[] {
  const active = events.filter((e) => !e.is_sold_out && e.status === "active" && e.image_url);
  const scored = active.map((e) => ({
    event: e,
    score: scoreEvent(e, bias, audience, dedupUrls, theme, releaseDate),
  }));
  scored.sort((a, b) => b.score - a.score);

  const selected: Event[] = [];
  const categoryCounts = new Map<string, number>();

  // Sports Hub reservation — `live-music` only, for the reasons on
  // SPORTSHUB_QUOTA. Runs BEFORE the category cap because that cap is what
  // actually blocked these events: 21 of the 22 share one `category[0]`, so
  // the general pass admits two of them and drops the rest.
  //
  // Scoped to this theme exactly as the keyword and just-on-sale lifts are —
  // Sports Hub priority is a claim about concerts, and leaking it into
  // `family` or `weekend-essentials` would reorder pools where it means
  // nothing.
  const reservedIds = new Set<string>();
  if (theme === "live-music") {
    for (const { event } of scored) {
      if (reservedIds.size >= SPORTSHUB_QUOTA) break;
      if (selected.length >= maxEvents) break;
      if (event.source !== PRIORITY_SOURCE) continue;
      reservedIds.add(event.id);
      selected.push(event);
      // Counted so the general pass below sees the real category totals and
      // does not then add two MORE music events on top of the reservation.
      const cat = event.category[0] ?? "others";
      categoryCounts.set(cat, (categoryCounts.get(cat) ?? 0) + 1);
    }
  }

  for (const { event } of scored) {
    if (selected.length >= maxEvents) break;
    if (reservedIds.has(event.id)) continue;
    // The ceiling applies to EVERY pass, not just the reservation. The general
    // pass admits by category, so 2 more sportshub events slipped in on top of
    // the 8 reserved before this check existed.
    if (
      theme === "live-music" &&
      event.source === PRIORITY_SOURCE &&
      selected.filter((e) => e.source === PRIORITY_SOURCE).length >= SPORTSHUB_QUOTA
    ) {
      continue;
    }
    const cat = event.category[0] ?? "others";
    const count = categoryCounts.get(cat) ?? 0;
    // The reservation already pushed this category's count past the cap, so
    // compare against the cap PLUS what was reserved — otherwise a themed post
    // would reserve 8 music events and then admit zero others.
    const reservedInCat = selected.filter(
      (e) => reservedIds.has(e.id) && (e.category[0] ?? "others") === cat,
    ).length;
    if (count - reservedInCat >= 2) continue;
    categoryCounts.set(cat, count + 1);
    selected.push(event);
  }

  // If category diversity limited us, fill remaining slots ignoring diversity.
  //
  // 🚨 The quota is enforced HERE TOO. This backfill ignores the category cap
  // by design, and without a source check it also ignored the reservation
  // ceiling: a 17-slot post reserved 8 sportshub events and then backfilled
  // the other 9 with sportshub as well, delivering 17 — an exemption by the
  // back door, which is exactly what the ceiling exists to prevent.
  if (selected.length < maxEvents) {
    const selectedIds = new Set(selected.map((e) => e.id));
    let prioritySelected = selected.filter((e) => e.source === PRIORITY_SOURCE).length;
    for (const { event } of scored) {
      if (selected.length >= maxEvents) break;
      if (selectedIds.has(event.id)) continue;
      if (
        theme === "live-music" &&
        event.source === PRIORITY_SOURCE &&
        prioritySelected >= SPORTSHUB_QUOTA
      ) {
        continue;
      }
      if (event.source === PRIORITY_SOURCE) prioritySelected += 1;
      selected.push(event);
    }
  }

  return selected;
}
