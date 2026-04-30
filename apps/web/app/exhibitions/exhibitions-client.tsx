"use client";

import { useEffect, useMemo, useState } from "react";
import type { Event } from "@sg-today/types";
import { isAllDayEvent } from "@/lib/event-utils";
import { classify, EXHIBITION_TYPE_META, type ExhibitionType } from "@/lib/exhibition-types";
import { TypeSection } from "./type-section";
import { LastChanceRail } from "./last-chance-rail";
import { RecentlyEnded } from "./recently-ended";

const SPARSE_THRESHOLD = 3;

function bucketByType(events: Event[]): Record<ExhibitionType, Event[]> {
  const buckets: Record<ExhibitionType, Event[]> = {
    art_galleries: [],
    performances: [],
    gardens_outdoors: [],
    wildlife_nature: [],
    heritage_culture: [],
    light_immersive: [],
    family_theme_parks: [],
    other_experiences: [],
  };
  for (const e of events) {
    const { type } = classify(e);
    buckets[type].push(e);
  }
  // Fold sparse types into "other_experiences"
  for (const t of Object.keys(buckets) as ExhibitionType[]) {
    if (t === "other_experiences") continue;
    if (buckets[t].length > 0 && buckets[t].length < SPARSE_THRESHOLD) {
      buckets.other_experiences.push(...buckets[t]);
      buckets[t] = [];
    }
  }
  return buckets;
}

const TYPE_ORDER: ExhibitionType[] = (Object.keys(EXHIBITION_TYPE_META) as ExhibitionType[]).sort(
  (a, b) => EXHIBITION_TYPE_META[a].order - EXHIBITION_TYPE_META[b].order,
);

export function ExhibitionsClient({ events }: { events: Event[] }) {
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    setNow(new Date());
    const i = setInterval(() => setTick((t) => t + 1), 600_000);
    return () => clearInterval(i);
  }, []);
  useEffect(() => {
    setNow(new Date());
  }, [tick]);

  const { exhibitions, buckets, totalCount } = useMemo(() => {
    const all = events.filter((e) => isAllDayEvent(e));
    const buckets = bucketByType(all);
    return { exhibitions: all, buckets, totalCount: all.length };
  }, [events]);

  if (totalCount === 0) {
    return (
      <main className="max-w-[1200px] mx-auto px-4 sm:px-10 py-10">
        <h1 className="font-[family-name:var(--font-display)] font-extrabold text-3xl sm:text-4xl">
          Exhibitions &amp; Attractions
        </h1>
        <p className="mt-4 text-[var(--color-text-muted)]">No exhibitions running right now.</p>
      </main>
    );
  }

  return (
    <main className="max-w-[1200px] mx-auto px-4 sm:px-10 py-10">
      <header className="mb-8">
        <h1 className="font-[family-name:var(--font-display)] font-extrabold text-3xl sm:text-4xl tracking-tight">
          Exhibitions &amp; Attractions
        </h1>
        <p className="mt-2 text-base text-[var(--color-text-muted)]">
          All exhibitions, museums, gardens, and attractions running in Singapore.{" "}
          <span className="font-semibold text-[var(--color-text-secondary)]">
            {totalCount} venues
          </span>
        </p>
      </header>

      <LastChanceRail events={exhibitions} now={now} showStatus />

      {TYPE_ORDER.map((type) => (
        <TypeSection key={type} type={type} events={buckets[type]} now={now} showStatus />
      ))}

      <RecentlyEnded events={events} now={now} />
    </main>
  );
}
