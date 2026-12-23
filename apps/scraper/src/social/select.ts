import type { Event } from "@sg-today/types";
import { scoreEvent, type Audience } from "./score.js";
import { policyOf } from "./theme-policy.js";
import type { ThemeKey, ValueBias } from "./types.js";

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

  // The reservation: Sports Hub on `live-music`, for the reasons on
  // SPORTSHUB_QUOTA (live-music.ts). Runs BEFORE the category cap because that
  // cap is what actually blocked these events: 21 of the 22 share one
  // `category[0]`, so the general pass admits two of them and drops the rest.
  const { quota } = policyOf(theme);
  const quotaIsFull = (event: Event) =>
    quota !== undefined &&
    event.source === quota.source &&
    selected.filter((e) => e.source === quota.source).length >= quota.max;
  const reservedIds = new Set<string>();
  if (quota) {
    for (const { event } of scored) {
      if (reservedIds.size >= quota.max) break;
      if (selected.length >= maxEvents) break;
      if (event.source !== quota.source) continue;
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
    if (quotaIsFull(event)) continue;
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
    for (const { event } of scored) {
      if (selected.length >= maxEvents) break;
      if (selectedIds.has(event.id)) continue;
      if (quotaIsFull(event)) continue;
      selected.push(event);
    }
  }

  return selected;
}
