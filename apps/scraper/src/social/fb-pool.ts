/**
 * The candidate pool for one weekend of Facebook group posts: every active
 * event overlapping Friday 00:00 – Monday 00:00 SGT, one compact row each.
 * The week lists (owner, 2026-12-01) get a second pool over Monday 00:00 –
 * next Monday 00:00. `social:fb-pool` queries it and probes availability; the
 * model picks per group from the rows, then the picks are fact-checked on the
 * organiser pages.
 *
 * Rows keep the scraper's times as they are. They are a pointer, not a fact:
 * on the 2026-10-26 week, 7 of the picks had a stored time or price that the
 * organiser page contradicted.
 */
import { currencyPrefix, eventLastDay, isSGTMidnight, paidBesideFree, type Event } from "@sg-today/types";
import { fromISO, fromSGTWallClock, SGT, sgtDate } from "../lib/dates/sgt-time.js";
import { extractVenueFromDescription } from "./event-facts.js";
import { areaOf, type FbArea } from "./fb-groups.js";

export interface Window {
  from: string;
  to: string;
}

export type PoolDay = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
const DAY_NAMES: readonly PoolDay[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export interface PoolRow {
  id: string;
  title: string;
  start_time: string;
  end_time: string | null;
  venue: string;
  area: FbArea | null;
  /** Days of the window the listing overlaps. */
  days: PoolDay[];
  /** Started before the window: an exhibition or a run bound, not a session time. */
  running: boolean;
  category: string[];
  price: string;
  source: string | null;
  /** Without the sgtoday UTM suffix. */
  source_url: string;
  /** NLB audience tiers, filled by the availability probe. */
  audiences?: string[];
  /** When registration closes (UTC ISO), filled by the availability probe. */
  closes_at?: string;
}

export function weekendWindow(friday: string): Window {
  const f = fromSGTWallClock(`${friday}T00:00:00`);
  return { from: f.toUTC().toISO()!, to: f.plus({ days: 3 }).toUTC().toISO()! };
}

/** The week of the weekend starting `friday`: its Monday to the next Monday. */
export function weekWindow(friday: string): Window {
  const m = fromSGTWallClock(`${friday}T00:00:00`).minus({ days: 4 });
  return { from: m.toUTC().toISO()!, to: m.plus({ days: 7 }).toUTC().toISO()! };
}

/** Whether the event starts before the window ends, and is on during one of its days. */
export function overlaps(e: Pick<Event, "start_time" | "end_time" | "source">, w: Window): boolean {
  const start = fromISO(e.start_time);
  if (start >= fromISO(w.to)) return false;
  return start >= fromISO(w.from) || eventLastDay(e) >= sgtDate(w.from);
}

function priceOf(e: Event): string {
  if (e.is_free) return "free";
  const { price_min: lo, price_max: hi } = e;
  const $ = currencyPrefix(e.currency);
  const paidPrice = paidBesideFree(e);
  if (paidPrice !== null) return `free – ${$}${paidPrice}`;
  if (lo != null && hi != null && lo !== hi) return `${$}${lo}–${hi}`;
  if (lo != null) return `${$}${lo}`;
  if (hi != null) return `up to ${$}${hi}`;
  return "?";
}

export function toPoolRow(e: Event, w: Window): PoolRow {
  const start = fromISO(e.start_time);
  const lastDay = eventLastDay(e);
  const from = fromISO(w.from);
  const span = Math.round(fromISO(w.to).diff(from, "days").days);
  const days: PoolDay[] = [];
  for (let i = 0; i < span; i++) {
    const day = from.plus({ days: i }).setZone(SGT);
    if (start < day.plus({ days: 1 }) && lastDay >= sgtDate(day.toISO()!))
      days.push(DAY_NAMES[day.weekday - 1]);
  }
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

/** "Sat 31 11:00–12:00". A listing with no time of day is stored at SGT midnight, and gets its days only. */
function whenOf(r: PoolRow): string {
  const s = fromISO(r.start_time).setZone(SGT);
  const e = r.end_time ? fromISO(r.end_time).setZone(SGT) : null;
  if (r.running) {
    const days = r.days.length === 7 ? "all week" : r.days.join("/");
    return `RUNNING ${days} (until ${e?.toFormat("d LLL") ?? "?"})`;
  }
  const clock = isSGTMidnight(r.start_time) ? "" : " HH:mm";
  const start = s.toFormat(`ccc d${clock}`);
  if (!e) return start;
  if (!e.hasSame(s, "day")) return `${start}–${e.toFormat(`ccc d${clock}`)}`;
  return clock ? `${start}–${e.toFormat("HH:mm")}` : start;
}

export function poolLine(r: PoolRow, n: number): string {
  const area = r.area ? ` {${AREA_TAG[r.area]}}` : "";
  const aud = r.audiences?.length ? ` <${r.audiences.join("; ")}>` : "";
  const closes = r.closes_at
    ? ` (sign-up closes ${fromISO(r.closes_at).setZone(SGT).toFormat("ccc d LLL HH:mm")})`
    : "";
  return `#${n} ${whenOf(r)} [${r.source} · ${r.category.join(",")}] ${r.title} @ ${r.venue || "?"}${area}${aud}${closes} | ${r.price}`;
}
