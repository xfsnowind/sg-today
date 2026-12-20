"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import type { Event } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import { getOpenStatus, type OpenStatus } from "@/lib/museum-hours";
import { getTimeDisplay } from "@/lib/exhibition-time";
import { prettySourceName } from "@/lib/source-utils";
import { ExhibitionTimeLine } from "./exhibition-time-line";
import {
  CARD_IMAGE_QUALITY,
  CARD_IMAGE_SIZES,
  CARD_IMAGE_SIZES_RESPONSIVE,
} from "@/lib/image-variants";
// /exhibitions resizes with Cloudflare Images (`r=cf-image`); this card is also
// the home ExhibitionRail's, which follows. See lib/image-loader.ts.
import { cfImageLoader } from "@/lib/image-loader";

const STATUS_TONE: Record<OpenStatus, string> = {
  open: "text-emerald-700",
  closing_soon: "text-amber-700",
  opening_soon: "text-blue-700",
  closed: "text-[var(--color-text-muted)]",
};

export function ExhibitionCard({
  event,
  now,
  showStatus = false,
  variant = "grid",
  priority = false,
  bordered = true,
  placement,
}: {
  event: Event;
  now: Date;
  showStatus?: boolean;
  variant?: "grid" | "rail";
  priority?: boolean;
  bordered?: boolean;
  placement?: string;
}) {
  const t = useTranslations("exhibitionCard");
  const STATUS_LABEL: Record<OpenStatus, string> = {
    open: t("openNow"),
    closing_soon: t("closingSoon"),
    opening_soon: t("openingSoon"),
    closed: t("closed"),
  };
  const status: OpenStatus = showStatus
    ? getOpenStatus(event.title, event.source_url, event.description, now, event.venue?.name)
    : "open";
  const display = getTimeDisplay(event, now);
  const dimmed = showStatus && status === "closed";

  const trackClick = () =>
    trackEvent("exhibition_card_click", {
      event_title: event.title,
      event_source: event.source,
      is_free: event.is_free,
      time_kind: display.kind,
      ...(placement ? { placement } : {}),
    });

  // Audit #89 parity with EventCard: never show the country-wide "Singapore"
  // placeholder. Exhibition sources are mostly the venues themselves, so the
  // source label doubles as the venue name (natgallery → "National Gallery
  // Singapore", gbtb → "Gardens by the Bay", …).
  const venueLine = event.venue?.name || prettySourceName(event.source);

  if (variant === "rail") {
    const widthClass = "w-[200px] sm:w-[220px] shrink-0";
    const borderClass = bordered ? "border border-[var(--color-border)]" : "";
    return (
      <a
        href={event.source_url || event.ticket_url || "#"}
        target="_blank"
        rel="noopener noreferrer"
        onClick={trackClick}
        className={`group relative flex flex-col h-full rounded-xl overflow-hidden bg-white ${borderClass} hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${widthClass} ${dimmed ? "opacity-60 hover:opacity-90" : ""}`}
      >
        <div className="relative aspect-[16/10] overflow-hidden bg-gradient-to-br from-[var(--color-surface)] to-[var(--color-surface-warm)]">
          {event.image_url ? (
            <Image
              src={event.image_url}
              alt={event.title}
              fill
              loader={cfImageLoader}
              sizes={CARD_IMAGE_SIZES}
              quality={CARD_IMAGE_QUALITY}
              priority={priority}
              loading={priority ? "eager" : "lazy"}
              className="object-cover group-hover:scale-[1.03] transition-transform motion-reduce:transition-none duration-500"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-3xl opacity-15">
              🎨
            </div>
          )}
          {event.is_free && (
            <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded-full bg-[var(--color-orange)] text-white text-[9px] font-bold uppercase tracking-wider shadow-sm">
              {t("free")}
            </span>
          )}
        </div>

        <div className="p-2 sm:p-2.5">
          <h3 className="font-semibold leading-snug line-clamp-2 text-[13px] text-[var(--color-text-primary)] group-hover:text-[var(--color-orange)] transition-colors">
            {event.title}
          </h3>
          <p className="text-[10px] text-[var(--color-text-muted)] mt-0.5 truncate">{venueLine}</p>
          <div className="mt-1">
            <ExhibitionTimeLine display={display} />
          </div>
          {showStatus && (
            <p className={`text-[10px] mt-0.5 font-semibold ${STATUS_TONE[status]}`}>
              {STATUS_LABEL[status]}
            </p>
          )}
        </div>
      </a>
    );
  }

  // grid variant — compact horizontal row matching EventCard density
  const gridBgClass = bordered
    ? "bg-white border border-[var(--color-border)] hover:bg-[var(--color-surface-warm)]"
    : "hover:bg-[var(--color-surface)]";
  return (
    <a
      href={event.source_url || event.ticket_url || "#"}
      target="_blank"
      rel="noopener noreferrer"
      onClick={trackClick}
      className={`group flex gap-3 sm:gap-5 p-3 sm:p-4 rounded-xl ${gridBgClass} transition-colors duration-200 ${dimmed ? "opacity-60 hover:opacity-90" : ""}`}
    >
      <div className="relative w-[120px] h-[90px] min-[640px]:w-[220px] min-[640px]:h-[150px] rounded-xl overflow-hidden flex-shrink-0 bg-gradient-to-br from-[var(--color-surface)] to-[var(--color-surface-warm)]">
        {event.image_url ? (
          <Image
            src={event.image_url}
            alt={event.title}
            fill
            loader={cfImageLoader}
            sizes={CARD_IMAGE_SIZES_RESPONSIVE}
            quality={CARD_IMAGE_QUALITY}
            priority={priority}
            loading={priority ? "eager" : "lazy"}
            className="object-cover"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-4xl opacity-15">
            🎨
          </div>
        )}
        {event.is_free && (
          <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-[var(--color-orange)] text-white text-[10px] font-bold uppercase tracking-wider shadow-sm">
            {t("free")}
          </span>
        )}
      </div>

      <div className="flex-1 min-w-0 flex flex-col">
        <h3 className="font-semibold leading-snug line-clamp-2 text-sm sm:text-base text-[var(--color-text-primary)] group-hover:text-[var(--color-orange)] transition-colors">
          {event.title}
        </h3>
        <p className="text-[11px] sm:text-xs text-[var(--color-text-muted)] mt-1 truncate">
          {venueLine}
        </p>
        <div className="mt-1.5">
          <ExhibitionTimeLine display={display} />
        </div>
        {showStatus && (
          <p className={`text-xs mt-1 font-semibold ${STATUS_TONE[status]}`}>
            {STATUS_LABEL[status]}
          </p>
        )}
      </div>
    </a>
  );
}
