"use client";

import { useTranslations } from "next-intl";
import type { Event } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import { RailHeader } from "./rail-header";
import { concertBadge } from "@/lib/concert-badge";
import { ConcertCard } from "./concert-card";
import { ConcertEndCard } from "./concert-end-card";

export function ConcertRail({
  events,
  totalCount,
  now,
}: {
  /** The concerts to show, in order (`useConcertRail`). */
  events: Event[];
  /** DB total for the "see all" affordance; the rail itself is capped. */
  totalCount: number;
  /** Null on the first render, as on the server. */
  now: Date | null;
}) {
  const t = useTranslations("concertRail");

  if (events.length === 0) return null;

  const remaining = Math.max(0, totalCount - events.length);

  return (
    <section className="mb-6" aria-label={t("ariaLabel")}>
      <RailHeader
        icon="🎤"
        title={t("title")}
        countLabel={t("upcoming", { count: totalCount })}
        href="/concerts"
        seeAllLabel={t("seeAll", { count: totalCount })}
        onSeeAllClick={() =>
          trackEvent("concert_see_all_click", {
            placement: "rail_header",
            remaining: totalCount,
          })
        }
      />

      <div
        role="list"
        aria-label={t("featuredAriaLabel")}
        className="flex items-stretch gap-2 overflow-x-auto snap-x snap-mandatory scroll-smooth pb-1 [scrollbar-width:thin] [-webkit-overflow-scrolling:touch]"
        style={{ scrollPaddingLeft: "16px" }}
      >
        {events.map((event, i) => (
          // The click handler sits on the WRAPPER, not inside ConcertCard, so
          // the `badge` dimension is computed in exactly one place and a
          // bubbled click captures the same interaction. `badge` is the only
          // signal that can answer whether the release-time work is worth
          // anything: it reports WHICH badge the clicked card carried,
          // mirroring exhibition-card's `time_kind`.
          <div
            key={event.id}
            role="listitem"
            className="snap-start flex"
            onClick={() =>
              trackEvent("concert_card_click", {
                event_id: event.id,
                source: event.source,
                badge: (now ? concertBadge(event, now) : null) ?? "none",
                position: i,
              })
            }
          >
            <ConcertCard event={event} now={now} priority={i < 3} />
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
