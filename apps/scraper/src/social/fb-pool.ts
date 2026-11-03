/**
 * The candidate pool for one weekend of Facebook group posts: every active
 * event overlapping Friday 00:00 – Monday 00:00 SGT, one compact row each.
 * `social:fb-pool` queries it and probes availability; the model picks per
 * group from the rows, then the picks are fact-checked on the organiser pages.
 *
 * Rows keep the scraper's times as they are. They are a pointer, not a fact:
 * on the 2026-10-26 week, 7 of the picks had a stored time or price that the
 * organiser page contradicted.
 */
import type { Event } from "@sg-today/types";
import { fromISO, fromSGTWallClock, SGT } from "../lib/sgt-time.js";
import { areaOf, type FbArea } from "./fb-groups.js";
import { extractVenueFromDescription } from "./query.js";

export interface Window {
  from: string;
  to: string;
}

export type WeekendDay = "fri" | "sat" | "sun";

export interface PoolRow {
  id: string;
  title: string;
  start_time: string;
  end_time: string | null;
  venue: string;
  area: FbArea | null;
  /** Weekend days the listing overlaps. */
  days: WeekendDay[];
  /** Started before the weekend: an exhibition or a run bound, not a session time. */
  running: boolean;
  category: string[];
  price: string;
  source: string | null;
  /** Without the sgtoday UTM suffix. */
  source_url: string;
  /** NLB audience tiers, filled by the availability probe. */
  audiences?: string[];
}

export function weekendWindow(friday: string): Window {
  const f = fromSGTWallClock(`${friday}T00:00:00`);
  return { from: f.toUTC().toISO()!, to: f.plus({ days: 3 }).toUTC().toISO()! };
}

function priceOf(e: Event): string {
  if (e.is_free) return "free";
  const { price_min: lo, price_max: hi } = e;
  if (lo != null && hi != null && lo !== hi) return `$${lo}–${hi}`;
  if (lo != null) return `$${lo}`;
  return "?";
}

export function toPoolRow(e: Event, w: Window): PoolRow {
  const start = fromISO(e.start_time);
  const end = e.end_time ? fromISO(e.end_time) : start;
  const from = fromISO(w.from);
  const days: WeekendDay[] = [];
  (["fri", "sat", "sun"] as const).forEach((d, i) => {
    const dayStart = from.plus({ days: i });
    if (start < dayStart.plus({ days: 1 }) && end >= dayStart) days.push(d);
  });
  const venue =
    e.venue?.name?.trim() || extractVenueFromDescription(e.source, e.description)?.trim() || "";
  return {
    id: e.id,
    title: e.title,
    start_time: e.start_time,
    end_time: e.end_time,
    venue,
    area: areaOf(`${venue} ${e.venue?.address ?? ""}`),
    days,
    running: start < from,
    category: e.category ?? [],
    price: priceOf(e),
    source: e.source,
    source_url: (e.source_url ?? "").split("?")[0],
  };
}

const AREA_TAG: Record<FbArea, string> = { northeast: "NE", east: "E" };

export function poolLine(r: PoolRow, n: number): string {
  const s = fromISO(r.start_time).setZone(SGT);
  const e = r.end_time ? fromISO(r.end_time).setZone(SGT) : null;
  const when = r.running
    ? `RUNNING ${r.days.join("/")} (until ${e?.toFormat("d LLL") ?? "?"})`
    : `${s.toFormat("ccc d HH:mm")}${e ? `–${e.toFormat(e.hasSame(s, "day") ? "HH:mm" : "ccc d HH:mm")}` : ""}`;
  const area = r.area ? ` {${AREA_TAG[r.area]}}` : "";
  const aud = r.audiences?.length ? ` <${r.audiences.join("; ")}>` : "";
  return `#${n} ${when} [${r.source} · ${r.category.join(",")}] ${r.title} @ ${r.venue || "?"}${area}${aud} | ${r.price}`;
}
