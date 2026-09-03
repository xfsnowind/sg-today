"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import type { Event } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import { concertBadge } from "@/lib/concert-badge";
import { dedupConcerts, fillRailQuota } from "@/lib/concert-rail-rank";
import { EventCard } from "./event-card";
import { ConcertEndCard } from "./concert-end-card";

export const CONCERT_RAIL_MAX = 8;

/** The source whose slots the quota reserves — the stadium-scale headliners. */
const HEADLINER_SOURCE = "sportshub";

export function ConcertRail({
  events,
  totalCount,
  mockNow,
}: {
  /** Future concerts from the `concertsOnly` query — already source-filtered. */
  events: Event[];
  /** DB total for the "see all" affordance; the rail itself is capped. */
  totalCount: number;
  mockNow?: Date;
}) {
  const t = useTranslations("concertRail");

  // 🚨 `now` MUST start as null and be set in an effect.
  //
  // `useState<Date>(() => new Date())` is safe in exhibitions-client because
  // `now` there only feeds chip COUNTS. Here it decides list MEMBERSHIP: the
  // server renders with its own clock (which on Cloudflare is the last BUILD
  // time — there is no ISR), so a start_time between the two values puts a card
  // in one tree and not the other, and React discards the whole subtree on
  // hydrate. Null on first render keeps SSR and the first client render
  // byte-identical; the tick then tightens it.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    if (mockNow) return;
    setNow(new Date());
    const i = setInterval(() => setNow(new Date()), 600_000);
    return () => clearInterval(i);
  }, [mockNow]);
  const clock = mockNow ?? now;

  const railEvents = useMemo(() => {
    // Before the clock arrives, trust the query's own `start_time > now` bound
    // rather than filtering on a value we do not have yet.
    const fresh = clock
      ? events.filter((e) => new Date(e.start_time).getTime() > clock.getTime())
      : events;
    const unique = dedupConcerts(fresh);
    return fillRailQuota(
      unique.filter((e) => e.source === HEADLINER_SOURCE),
      unique.filter((e) => e.source !== HEADLINER_SOURCE),
      CONCERT_RAIL_MAX,
    );
  }, [events, clock]);

  if (railEvents.length === 0) return null;

  const remaining = Math.max(0, totalCount - railEvents.length);

  return (
    <section className="mb-6" aria-label={t("ariaLabel")}>
      <header className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <div className="inline-flex items-baseline gap-1.5">
            <span aria-hidden>🎤</span>
            <h2 className="font-[family-name:var(--font-display)] font-bold text-base tracking-tight text-[var(--color-text-primary)]">
              {t("title")}
            </h2>
          </div>
          <p className="text-xs text-[var(--color-text-muted)]">
            {t("upcoming", { count: totalCount })}
          </p>
        </div>
        <Link
          href="/concerts"
          onClick={() =>
            trackEvent("concert_see_all_click", {
              placement: "rail_header",
              remaining: totalCount,
            })
          }
          className="text-xs font-semibold text-[var(--color-orange)] hover:underline"
        >
          {t("seeAll", { count: totalCount })}
        </Link>
      </header>

      <div
        role="list"
        aria-label={t("featuredAriaLabel")}
        className="flex items-stretch gap-2 overflow-x-auto snap-x snap-mandatory scroll-smooth pb-1 [scrollbar-width:thin] [-webkit-overflow-scrolling:touch]"
        style={{ scrollPaddingLeft: "16px" }}
      >
        {railEvents.map((event, i) => (
          // The click handler sits on the WRAPPER, not on EventCard. Adding
          // props to EventCard would be a MODIFY of the component every card
          // on the home page renders through — four-step audit territory — and
          // a bubbled click captures the same interaction. `badge` is the only
          // signal that can answer whether the release-time work is worth
          // anything: it reports WHICH badge the clicked card carried,
          // mirroring exhibition-card's `time_kind`.
          <div
            key={event.id}
            role="listitem"
            className="snap-start flex w-[280px] sm:w-[300px] shrink-0"
            onClick={() =>
              trackEvent("concert_card_click", {
                event_id: event.id,
                source: event.source,
                badge: (clock ? concertBadge(event, clock) : null) ?? "none",
                position: i,
              })
            }
          >
            <EventCard event={event} priority={i < 3} />
          </div>
        ))}
        {remaining > 0 && (
          <div className="snap-start flex">
            <ConcertEndCard remaining={remaining} />
          </div>
        )}
      </div>
    </section>
  );
}
