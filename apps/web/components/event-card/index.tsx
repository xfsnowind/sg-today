"use client";

import { memo } from "react";
import type { ImageLoader } from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { trackEvent } from "@sg-today/analytics";
import {
  currencyPrefix,
  isSGTMidnight,
  paidBesideFree,
  type DateView,
  type Event,
} from "@sg-today/types";
import type { Locale } from "@/i18n/routing";
import { httpUrlOrNull } from "@/lib/escape-html";
import { cardBadge, categoryChips, venueLine } from "@/lib/event-card-view";
import { formatDay, formatTime } from "@/lib/events/display";
import { useNow } from "@/lib/render-clock";
import { formatSchedulePattern, timesAreOnRows } from "@/lib/schedule-pattern";
import { buildOutboundUrl, stripQuery } from "@/lib/url-utils";
import { EventCardActions } from "./event-card-actions";
import { EventCardImage } from "./event-card-image";

function trackCardClick(event: Event, href: string) {
  trackEvent("event_card_click", {
    event_title: event.title,
    event_source: event.source,
    event_category: event.category[0] ?? "arts",
    is_free: event.is_free,
    is_sold_out: !!event.is_sold_out,
    has_image: !!event.image_url,
    price_min: event.price_min ?? null,
    // Audit #145: drop UTM bloat — origin + pathname only. UTMs are
    // already inferable from `event_source`.
    link_url: stripQuery(href),
  });
}

/**
 * One event as a row: picture, time and price, title, venue, categories and
 * actions. The whole card is one link to the event's page.
 *
 * - `lib/event-card-view.ts` decides what the card shows.
 * - `EventCardActions` has the card's state, its buttons and its panels.
 */
export const EventCard = memo(function EventCard({
  event,
  dateFilter,
  priority = false,
  markEnded = false,
  imageLoader,
  singlePerformance = false,
}: {
  event: Event;
  dateFilter?: DateView;
  priority?: boolean;
  /**
   * Per-page override of the site-wide image loader (next.config loaderFile,
   * the Photon-default proxy URL). /concerts passes `cfImageLoader` so its
   * cards resize with Cloudflare Images; the home timeline passes nothing.
   * Must be a stable (module-level) function — this component is memoised.
   */
  imageLoader?: ImageLoader;
  /**
   * Render an already-finished event as visibly over — greyed, with an "Ended"
   * badge. OFF by default because browse views never receive one: only a search
   * keeps ended rows in the result set (see getEvents' search carve-out). The
   * caller also owns the decision so it can stay off inside a time section that
   * the "today" view already dims wholesale — two grey layers compound to ~0.42
   * opacity and read as a rendering fault.
   */
  markEnded?: boolean;
  /**
   * The card stands for one performance, not for a series. A recurring Sports
   * Hub row and every SISTIC row at SGT midnight are read as all-day attractions
   * and print no date; on /concerts such a row is a show with no published start
   * time, so the card prints its day (#417, #461).
   */
  singlePerformance?: boolean;
}) {
  const t = useTranslations("eventCard");
  const tSchedule = useTranslations();
  const locale = useLocale() as Locale;
  // Every clock-derived label on this card ("ended", "New", the release badge,
  // the "today → no date cue" rule in formatTime) reads the RENDER clock, not
  // the wall clock. A label difference does not change which cards exist, but
  // it is still a text mismatch: on a prerendered page (HTML built at 03:10,
  // hydrated that evening) React 19 threw the whole server tree away over one
  // "Tickets soon" → "Just on sale" (#418 on /events/today, 2026-12-02).
  const now = useNow();
  const badge = cardBadge(event, now, markEnded);
  const sold = event.is_sold_out;
  const dimmed = badge === "ended" || badge === "sold-out";
  const venue = venueLine(event);
  // M7 (round-4): scraped source_url / ticket_url are untrusted — gate the
  // scheme to http(s) BEFORE it becomes an href, so a `javascript:` / `data:`
  // URL can't ride into the link (the server email route already distrusts
  // these via httpUrlOrNull; the card must too). null → renders as a non-link.
  const rawHref = httpUrlOrNull(event.source_url ?? event.ticket_url ?? null);
  const href = rawHref ? buildOutboundUrl(rawHref, event.source) : null;
  // I4 — prefer the structured schedule_pattern when present. It gives an
  // exact "Every Tue & Thu, 7-9 PM" rendering that survives DeepSeek
  // single-shot backstops. Falls back to the existing inference path
  // (formatTime, which inspects start_time/end_time + source) when the
  // column is null, preserving the long-standing all-day suppression. A pattern
  // without a time falls back too: "Every Sat & Sun" on both cards of a day
  // would not say which is the 7.45pm session.
  const schedulePatternDisplay = timesAreOnRows(event.schedule_pattern)
    ? null
    : formatSchedulePattern(event.schedule_pattern, locale, tSchedule);
  const timeDisplay =
    schedulePatternDisplay ??
    (singlePerformance && isSGTMidnight(event.start_time)
      ? formatDay(event.start_time, locale)
      : formatTime(event, { dateFilter, locale, now }));

  const paidPrice = paidBesideFree(event);
  const $ = currencyPrefix(event.currency);
  let priceText = "";
  if (sold) priceText = t("soldOut");
  else if (paidPrice !== null) priceText = t("freeToPaid", { price: `${$}${paidPrice}` });
  else if (event.price_min != null && event.price_min > 0) {
    priceText =
      event.price_max && event.price_max !== event.price_min
        ? `${$}${event.price_min}–${$}${event.price_max}`
        : `${$}${event.price_min}`;
  }

  const className = `group flex gap-3 sm:gap-5 p-3 sm:p-4 rounded-xl transition-colors duration-200 ${
    dimmed
      ? "opacity-70 grayscale-[30%]"
      : href
        ? "hover:bg-[var(--color-surface)] cursor-pointer"
        : ""
  }`;

  const body = (
    <>
      <EventCardImage
        event={event}
        badge={badge}
        dimmed={dimmed}
        priority={priority}
        imageLoader={imageLoader}
      />

      {/* Info — right side */}
      <div className="flex-1 min-w-0 flex flex-col justify-center">
        {/* Time + Price row */}
        <div className="flex items-center justify-between gap-2 mb-1">
          {timeDisplay ? (
            <span className="font-[family-name:var(--font-display)] text-sm font-semibold text-[var(--color-orange)] tracking-wide border-l-2 border-[var(--color-orange)] pl-2">
              {timeDisplay}
            </span>
          ) : (
            <span />
          )}
          {priceText && (
            <span
              className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                sold ? "bg-gray-100 text-gray-400" : "bg-amber-50 text-amber-700"
              }`}
            >
              {priceText}
            </span>
          )}
        </div>

        {/* Title */}
        <h3
          className={`font-[family-name:var(--font-display)] font-bold text-[17px] leading-snug line-clamp-2 ${
            sold
              ? "text-[var(--color-text-muted)]"
              : "text-[var(--color-text-primary)] group-hover:text-[var(--color-orange)]"
          } transition-colors`}
        >
          {event.title}
        </h3>

        <p className="text-[13px] text-[var(--color-text-muted)] mt-1.5 truncate">
          {venue.kind === "venue" ? "📍 " : "via "}
          {venue.name}
        </p>

        {/* Category tags + actions */}
        <div className="flex items-center justify-between gap-2 mt-1.5 min-w-0">
          {event.category.length > 0 ? (
            <div className="flex gap-1.5 min-w-0 overflow-hidden">
              {categoryChips(event).map((chip) => (
                <span
                  key={chip.id}
                  className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[var(--color-surface)] text-[var(--color-text-secondary)] whitespace-nowrap"
                >
                  {chip.label}
                </span>
              ))}
            </div>
          ) : (
            <span />
          )}

          <EventCardActions event={event} />
        </div>
      </div>
    </>
  );

  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => trackCardClick(event, href)}
      className={className}
    >
      {body}
    </a>
  ) : (
    <div className={className}>{body}</div>
  );
});
