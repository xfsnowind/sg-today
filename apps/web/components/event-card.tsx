"use client";

import { memo, useState, useCallback, useRef, useEffect } from "react";
import Image from "next/image";
import type { Event } from "@sg-today/types";
import { CATEGORY_GRADIENTS } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import { formatTime, isNew } from "@/lib/event-utils";
import { buildShareUrl, buildOutboundUrl } from "@/lib/url-utils";
import { buildGoogleCalendarUrl, downloadICS } from "@/lib/calendar-utils";
import { ReportModal } from "./report-modal";

function handleShare(e: React.MouseEvent, event: Event) {
  e.preventDefault();
  e.stopPropagation();
  trackEvent("share_event", {
    event_title: event.title,
    event_source: event.source,
    event_category: event.category[0] ?? "unknown",
    method: typeof navigator !== "undefined" && "share" in navigator ? "native" : "whatsapp",
  });
  const url = buildShareUrl(event.source_url, event.title);
  const text = `${event.title}\n${url}`;
  if (typeof navigator !== "undefined" && navigator.share) {
    // navigator.share rejects when the user dismisses the native share sheet
    // (AbortError). That's a real cancellation signal, separate from a
    // completed share — treat it as a distinct event so funnel math works.
    navigator.share({ title: event.title, text, url }).catch(() => {
      trackEvent("share_cancel", { event_title: event.title, method: "native" });
    });
  } else {
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  }
}

const CATEGORY_ICONS: Record<string, string> = {
  music: "🎵",
  food: "🍜",
  arts: "🎨",
  sports: "⚽",
  family: "👨‍👩‍👧",
  workshops: "🎓",
};

export const EventCard = memo(function EventCard({
  event,
  dateFilter,
  priority = false,
}: {
  event: Event;
  dateFilter?: string;
  priority?: boolean;
}) {
  const [reportOpen, setReportOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const calendarRef = useRef<HTMLDivElement>(null);
  const openReport = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      trackEvent("open_report", {
        event_title: event.title,
        event_source: event.source,
      });
      setReportOpen(true);
    },
    [event.title, event.source],
  );
  const closeReport = useCallback(() => setReportOpen(false), []);

  const toggleCalendar = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setCalendarOpen((prev) => {
        if (!prev) {
          trackEvent("calendar_open", {
            event_title: event.title,
            event_source: event.source,
          });
        }
        return !prev;
      });
    },
    [event.title, event.source],
  );

  const handleGoogleCalendar = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      trackEvent("calendar_add", {
        event_title: event.title,
        calendar_type: "google",
      });
      window.open(buildGoogleCalendarUrl(event), "_blank", "noopener");
      setCalendarOpen(false);
    },
    [event],
  );

  const handleDownloadICS = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      trackEvent("calendar_add", {
        event_title: event.title,
        calendar_type: "ics",
      });
      downloadICS(event);
      setCalendarOpen(false);
    },
    [event],
  );

  // Close calendar dropdown on outside click
  useEffect(() => {
    if (!calendarOpen) return;
    function handleClickOutside(e: MouseEvent) {
      if (calendarRef.current && !calendarRef.current.contains(e.target as Node)) {
        setCalendarOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [calendarOpen]);

  const sold = event.is_sold_out;
  const rawHref = event.source_url ?? event.ticket_url ?? null;
  const href = rawHref ? buildOutboundUrl(rawHref, event.source) : null;
  const cat = event.category[0] ?? "arts";
  const gradient = CATEGORY_GRADIENTS[cat] ?? ["#f0e8ff", "#e8f0ff"];
  const icon = CATEGORY_ICONS[cat] ?? "📅";
  const timeDisplay = formatTime(
    event.start_time,
    event.end_time,
    event.source,
    dateFilter,
    event.is_recurring,
  );

  let priceText = "";
  if (sold) priceText = "Sold out";
  else if (event.price_min != null && event.price_min > 0) {
    priceText =
      event.price_max && event.price_max !== event.price_min
        ? `$${event.price_min}–$${event.price_max}`
        : `$${event.price_min}`;
  }

  const containerClassName = `group flex gap-3 sm:gap-5 p-3 sm:p-4 rounded-xl transition-colors duration-200 ${
    sold
      ? "opacity-70 grayscale-[30%]"
      : href
        ? "hover:bg-[var(--color-surface)] cursor-pointer"
        : ""
  }`;
  const handleClick = href
    ? () =>
        trackEvent("event_card_click", {
          event_title: event.title,
          event_source: event.source,
          event_category: cat,
          is_free: event.is_free,
          is_sold_out: !!event.is_sold_out,
          has_image: !!event.image_url,
          price_min: event.price_min ?? null,
          link_url: href,
        })
    : undefined;

  const body = (
    <>
      {/* Image — left side */}
      <div className="relative w-[120px] h-[90px] min-[640px]:w-[220px] min-[640px]:h-[150px] rounded-xl overflow-hidden flex-shrink-0">
        {event.image_url && event.image_url.startsWith("http") ? (
          <Image
            src={event.image_url}
            alt={event.title}
            fill
            sizes="220px"
            quality={50}
            priority={priority}
            loading={priority ? "eager" : "lazy"}
            className={`object-cover transition-transform motion-reduce:transition-none duration-300 ${
              sold ? "" : "group-hover:scale-105"
            }`}
          />
        ) : (
          <div
            className="w-full h-full flex items-center justify-center"
            style={{ background: `linear-gradient(135deg, ${gradient[0]}, ${gradient[1]})` }}
          >
            <span className="text-3xl opacity-20">{icon}</span>
          </div>
        )}

        {/* Badge on image — priority: Sold out > New */}
        {sold && (
          <span className="absolute top-1.5 left-1.5 text-[9px] font-semibold px-2 py-0.5 rounded-full bg-gray-800/70 text-white">
            Sold out
          </span>
        )}
        {!sold && isNew(event.created_at) && (
          <span className="absolute top-1.5 left-1.5 text-[9px] font-semibold px-2 py-0.5 rounded-full bg-violet-500/90 text-white">
            New
          </span>
        )}
      </div>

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

        {/* Venue */}
        <p className="text-[13px] text-[var(--color-text-muted)] mt-1.5 truncate">
          📍{" "}
          {event.venue?.name ||
            (event.description?.startsWith("📍")
              ? event.description.split("—")[0].replace("📍", "").trim()
              : "Singapore")}
        </p>

        {/* Category tags + share */}
        <div className="flex items-center justify-between gap-2 mt-1.5 min-w-0">
          {event.category.length > 0 ? (
            <div className="flex gap-1.5 min-w-0 overflow-hidden">
              {event.category
                .filter((c) => c !== "free")
                .slice(0, 3)
                .map((c) => (
                  <span
                    key={c}
                    className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[var(--color-surface)] text-[var(--color-text-secondary)] whitespace-nowrap"
                  >
                    {c}
                  </span>
                ))}
            </div>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={openReport}
              aria-label="Report event issue"
              className="opacity-60 sm:opacity-30 sm:group-hover:opacity-70 hover:!opacity-100 transition-opacity p-2 rounded-full hover:bg-[var(--color-surface)] text-[var(--color-text-muted)]"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
                <line x1="4" y1="22" x2="4" y2="15" />
              </svg>
            </button>
            <div className="relative" ref={calendarRef}>
              <button
                onClick={toggleCalendar}
                aria-label="Add to Calendar"
                className="opacity-60 sm:opacity-30 sm:group-hover:opacity-70 hover:!opacity-100 transition-opacity p-2 rounded-full hover:bg-[var(--color-surface)] text-[var(--color-text-muted)]"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                  <line x1="16" y1="2" x2="16" y2="6" />
                  <line x1="8" y1="2" x2="8" y2="6" />
                  <line x1="3" y1="10" x2="21" y2="10" />
                  <line x1="12" y1="14" x2="12" y2="18" />
                  <line x1="10" y1="16" x2="14" y2="16" />
                </svg>
              </button>
              {calendarOpen && (
                <div className="absolute right-0 bottom-full mb-1 z-50 bg-white rounded-lg shadow-lg border border-gray-100 py-1 min-w-[160px]">
                  <button
                    onClick={handleGoogleCalendar}
                    className="w-full text-left px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 transition-colors"
                  >
                    Add to Google Calendar
                  </button>
                  <button
                    onClick={handleDownloadICS}
                    className="w-full text-left px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 transition-colors"
                  >
                    Download .ics file
                  </button>
                </div>
              )}
            </div>
            <button
              onClick={(e) => handleShare(e, event)}
              aria-label="Share event"
              className="opacity-60 sm:opacity-30 sm:group-hover:opacity-70 hover:!opacity-100 transition-opacity p-2 rounded-full hover:bg-[var(--color-surface)] text-[var(--color-text-muted)]"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="18" cy="5" r="3" />
                <circle cx="6" cy="12" r="3" />
                <circle cx="18" cy="19" r="3" />
                <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
                <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
              </svg>
            </button>
          </div>
        </div>
      </div>
      {reportOpen && <ReportModal event={event} open={reportOpen} onClose={closeReport} />}
    </>
  );

  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={handleClick}
      className={containerClassName}
    >
      {body}
    </a>
  ) : (
    <div className={containerClassName}>{body}</div>
  );
});
