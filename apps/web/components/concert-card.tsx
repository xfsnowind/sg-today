"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import type { Event } from "@sg-today/types";
import { prettySourceName } from "@/lib/source-utils";
import { BADGE_KEY, BADGE_TONE, concertBadge } from "@/lib/concert-badge";
import { CARD_IMAGE_QUALITY, CARD_IMAGE_SIZES } from "@/lib/image-variants";

/**
 * Vertical rail card for the concert rail (#60).
 *
 * Why not reuse `EventCard`: it is a HORIZONTAL row — `flex gap-3` with a
 * `flex-shrink-0 w-[220px]` image beside the text — so its natural width is
 * ~536px. Dropping it into the rail's 300px slot made the image refuse to
 * shrink and spill across the neighbouring card, clipping the next title
 * mid-word. A rail needs an image-on-top card.
 *
 * Why not reuse `ExhibitionCard`'s `variant="rail"`: it hardcodes the literal
 * analytics event name `exhibition_card_click` and runs museum-opening-hours
 * logic that means nothing for a concert. Reusing it would report concert
 * clicks under the exhibitions metric, which is also why `Rail` takes its
 * `seeAllEvent` from each rail. Parameterising it would be a MODIFY of a live component needing
 * the four-step audit; this is an ADD with no regression surface.
 *
 * Click tracking stays on the rail's wrapper (see `concert-rail.tsx`) so the
 * `badge` dimension is recorded in exactly one place.
 */

const sgtDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Singapore",
  weekday: "short",
  day: "numeric",
  month: "short",
});

export function ConcertCard({
  event,
  now,
  priority = false,
}: {
  event: Event;
  /** Null until the rail's clock effect runs — see the note in concert-rail.tsx. */
  now: Date | null;
  priority?: boolean;
}) {
  const t = useTranslations("concertCard");

  // No clock yet → no badge. Rendering one from a server-side `now` would put
  // it in the SSR tree and not the first client tree, and React discards the
  // subtree on hydrate.
  const badge = now ? concertBadge(event, now) : null;
  // Tone and key both come from `lib/concert-badge` so this card and
  // `EventCard` cannot show the same signal differently — they already had
  // ("Opens soon" vs "Tickets soon", white vs emerald).

  const venueLine = event.venue?.name || prettySourceName(event.source);

  return (
    <a
      href={event.source_url || event.ticket_url || "#"}
      target="_blank"
      rel="noopener noreferrer"
      className="group relative flex flex-col h-full w-[200px] sm:w-[220px] shrink-0 rounded-xl overflow-hidden bg-white border border-[var(--color-border)] hover:shadow-md hover:-translate-y-0.5 hover:border-[var(--color-orange)] transition-all duration-200 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      <div className="relative aspect-[16/10] overflow-hidden bg-gradient-to-br from-[var(--color-surface)] to-[var(--color-surface-warm)]">
        {event.image_url && event.image_url.startsWith("http") ? (
          <Image
            src={event.image_url}
            alt={event.title}
            fill
            sizes={CARD_IMAGE_SIZES}
            quality={CARD_IMAGE_QUALITY}
            priority={priority}
            loading={priority ? "eager" : "lazy"}
            className="object-cover group-hover:scale-[1.03] transition-transform motion-reduce:transition-none duration-500"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-3xl opacity-15">
            🎤
          </div>
        )}
        {badge && (
          <span
            className={`absolute top-2 left-2 px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider shadow-sm ${BADGE_TONE[badge]}`}
          >
            {t(BADGE_KEY.concertCard[badge])}
          </span>
        )}
      </div>

      <div className="p-2 sm:p-2.5 flex-1 flex flex-col">
        <h3 className="font-semibold leading-snug line-clamp-2 text-[13px] text-[var(--color-text-primary)] group-hover:text-[var(--color-orange)] transition-colors">
          {event.title}
        </h3>
        <p className="text-[10px] text-[var(--color-text-muted)] mt-0.5 truncate">{venueLine}</p>
        <p className="text-[10px] text-[var(--color-text-secondary)] mt-1 font-semibold tabular-nums">
          {sgtDate.format(new Date(event.start_time))}
        </p>
      </div>
    </a>
  );
}
