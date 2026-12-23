"use client";

import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import Image, { type ImageLoader } from "next/image";
import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/routing";
import type { Event } from "@sg-today/types";
import { CATEGORY_GRADIENTS } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import { cardBadge, categoryChips, venueLine, type CardBadge } from "@/lib/event-card-view";
import { formatDay, formatTime, isSGTMidnight } from "@/lib/event-utils";
import { BADGE_KEY, BADGE_TONE } from "@/lib/concert-badge";
import { formatSchedulePattern, timesAreOnRows } from "@/lib/schedule-pattern";
import { CARD_IMAGE_QUALITY, CARD_IMAGE_SIZES_RESPONSIVE } from "@/lib/image-variants";
import { buildShareUrl, buildOutboundUrl, stripQuery } from "@/lib/url-utils";
import { httpUrlOrNull } from "@/lib/escape-html";
import { useNow } from "@/lib/render-clock";
import { buildGoogleCalendarUrl, downloadICS } from "@/lib/calendar-utils";
import { isSaved as readIsSaved, toggleSaved, subscribeSaved } from "@/lib/saved-events";
import { useFocusTrap } from "@/lib/hooks/use-focus-trap";
import { useScrollLock } from "@/lib/use-scroll-lock";
import { ReportModal } from "./report-modal";

/** The one panel of the card that is open. */
type CardPanel = "calendar" | "overflow" | "report" | null;

/**
 * The click handler of a control on the card. The whole card is a link, so a
 * click on a control must not follow it, nor reach its `onClick` and count as a
 * click on the card.
 */
function cardAction(run: () => void) {
  return (e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    run();
  };
}

function shareEvent(event: Event) {
  trackEvent("share_event", {
    event_title: event.title,
    event_source: event.source,
    event_category: event.category[0] ?? "unknown",
    method: typeof navigator !== "undefined" && "share" in navigator ? "native" : "whatsapp",
  });
  // Round-5 SEC-4/FE-5: gate the scraped source_url to http(s) before it is
  // shared (matches the card href); buildShareUrl falls back to the search URL
  // on null, so a javascript:/data: URL never becomes a shared link.
  const url = buildShareUrl(httpUrlOrNull(event.source_url), event.title);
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

// A release badge looks and reads as on the concert rail. The card's "sold out"
// is its own grey, shared with "ended".
const GREY = "bg-gray-800/70 text-white";
const BADGE_CLASS: Record<CardBadge, string> = {
  ...BADGE_TONE,
  ended: GREY,
  "sold-out": GREY,
  new: "bg-violet-500/90 text-white",
};
const BADGE_LABEL = { ...BADGE_KEY.eventCard, ended: "ended", new: "newBadge" } as const;

// Mobile-only bottom sheet that exposes share / calendar / report — replaces
// the cramped trio of icons that used to crowd the right edge on <640px.
// Audit item #117. Portalled out of the card's link, like ReportModal: a
// dimmed card's filter would pin it to the card and fade it (#290), and a
// middle click would open the event (#291).
const OverflowSheet = ({
  ref,
  t,
  onClose,
  onCalendarGoogle,
  onCalendarICS,
  onReport,
  onShare,
}: {
  ref: React.RefObject<HTMLDivElement | null>;
  t: ReturnType<typeof useTranslations<"eventCard">>;
  onClose: () => void;
  onCalendarGoogle: () => void;
  onCalendarICS: () => void;
  onReport: () => void;
  onShare: () => void;
}) => {
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("eventActionsAriaLabel")}
      className="fixed inset-0 z-50 sm:hidden"
      onClick={cardAction(onClose)}
    >
      <div className="absolute inset-0 bg-black/40" />
      <div
        ref={ref}
        onClick={(e) => e.stopPropagation()}
        className="absolute bottom-0 inset-x-0 bg-white rounded-t-2xl shadow-2xl pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex justify-center pt-2 pb-1">
          <span className="block w-10 h-1 rounded-full bg-gray-300" aria-hidden />
        </div>
        <div className="px-2 py-1">
          <button
            onClick={cardAction(onShare)}
            className="w-full text-left px-4 py-3 text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface)] rounded-lg transition-colors"
          >
            {t("shareEvent")}
          </button>
          <button
            onClick={cardAction(onCalendarGoogle)}
            className="w-full text-left px-4 py-3 text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface)] rounded-lg transition-colors"
          >
            {t("addToGoogleCalendar")}
          </button>
          <button
            onClick={cardAction(onCalendarICS)}
            className="w-full text-left px-4 py-3 text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface)] rounded-lg transition-colors"
          >
            {t("downloadIcs")}
          </button>
          <button
            onClick={cardAction(onReport)}
            className="w-full text-left px-4 py-3 text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface)] rounded-lg transition-colors"
          >
            {t("reportIssue")}
          </button>
        </div>
        <button
          onClick={cardAction(onClose)}
          className="w-full px-4 py-3 text-sm font-medium text-[var(--color-text-muted)] border-t border-[var(--color-border)]"
        >
          {t("cancel")}
        </button>
      </div>
    </div>,
    document.body,
  );
};

// Bookmark glyph — outlined when un-saved, filled when saved. Audit item #9.
function BookmarkIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
    </svg>
  );
}

export const EventCard = memo(function EventCard({
  event,
  dateFilter,
  priority = false,
  markEnded = false,
  imageLoader,
  singlePerformance = false,
}: {
  event: Event;
  dateFilter?: string;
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
  const [panel, setPanel] = useState<CardPanel>(null);
  // Stable: the open panel's listeners depend on it.
  const closePanel = useCallback(() => setPanel(null), []);
  const calendarRef = useRef<HTMLDivElement>(null);
  const overflowRef = useRef<HTMLDivElement>(null);
  const overflowTriggerRef = useRef<HTMLButtonElement>(null);

  // useSyncExternalStore + saved-events store keeps the bookmark icon
  // reactive to changes from any other card / nav badge in the same tab.
  // The getServerSnapshot returns false to avoid SSR hydration mismatch —
  // localStorage is browser-only.
  const saved = useSyncExternalStore(
    subscribeSaved,
    () => readIsSaved(event.id),
    () => false,
  );

  const save = () => {
    const result = toggleSaved(event.id);
    trackEvent(result.saved ? "event_save" : "event_unsave", {
      event_id: event.id,
      event_title: event.title,
      event_source: event.source,
      event_category: event.category[0] ?? "unknown",
      saved_count: result.ids.length,
    });
  };
  const openReport = () => {
    trackEvent("open_report", { event_title: event.title, event_source: event.source });
    setPanel("report");
  };
  const toggleCalendar = () => {
    if (panel === "calendar") return closePanel();
    trackEvent("calendar_open", { event_title: event.title, event_source: event.source });
    setPanel("calendar");
  };
  const addToGoogleCalendar = () => {
    trackEvent("calendar_add", { event_title: event.title, calendar_type: "google" });
    window.open(buildGoogleCalendarUrl(event), "_blank", "noopener");
    closePanel();
  };
  const addToIcsFile = () => {
    trackEvent("calendar_add", { event_title: event.title, calendar_type: "ics" });
    downloadICS(event);
    closePanel();
  };

  // Close calendar dropdown on outside click
  useEffect(() => {
    if (panel !== "calendar") return;
    function handleClickOutside(e: MouseEvent) {
      if (calendarRef.current && !calendarRef.current.contains(e.target as Node)) {
        closePanel();
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [panel, closePanel]);

  // The sheet of the mobile ••• button is modal: focus goes in when it opens
  // and back to the button when it closes (L3).
  const overflowOpen = panel === "overflow";
  useEffect(() => {
    if (!overflowOpen) return;
    const trigger = overflowTriggerRef.current;
    overflowRef.current?.querySelector("button")?.focus();
    return () => trigger?.focus();
  }, [overflowOpen]);

  useFocusTrap(overflowRef, overflowOpen, closePanel);

  // The sheet covers the screen, so the list behind it must not scroll (#410).
  // The sheet is hidden from Tailwind's `sm` up (`sm:hidden`): a phone turned to
  // landscape closes it, or the page would stay locked with nothing to close.
  // `sm` is 40rem, not 640px: the two differ when the browser font size is not 16px.
  useScrollLock(overflowOpen);
  useEffect(() => {
    if (!overflowOpen || typeof window.matchMedia !== "function") return;
    const wide = window.matchMedia("(min-width: 40rem)");
    wide.addEventListener("change", closePanel);
    return () => wide.removeEventListener("change", closePanel);
  }, [overflowOpen, closePanel]);

  const sold = event.is_sold_out;
  // Every clock-derived label on this card ("ended", "New", the release badge,
  // the "today → no date cue" rule in formatTime) reads the RENDER clock, not
  // the wall clock. A label difference does not change which cards exist, but
  // it is still a text mismatch: on a prerendered page (HTML built at 03:10,
  // hydrated that evening) React 19 threw the whole server tree away over one
  // "Tickets soon" → "Just on sale" (#418 on /events/today, 2026-12-02).
  const now = useNow();
  const badge = cardBadge(event, now, markEnded);
  const dimmed = badge === "ended" || badge === "sold-out";
  const venue = venueLine(event);
  // M7 (round-4): scraped source_url / ticket_url are untrusted — gate the
  // scheme to http(s) BEFORE it becomes an href, so a `javascript:` / `data:`
  // URL can't ride into the link (the server email route already distrusts
  // these via httpUrlOrNull; the card must too). null → renders as a non-link.
  const rawHref = httpUrlOrNull(event.source_url ?? event.ticket_url ?? null);
  const href = rawHref ? buildOutboundUrl(rawHref, event.source) : null;
  const cat = event.category[0] ?? "arts";
  const gradient = CATEGORY_GRADIENTS[cat] ?? ["#f0e8ff", "#e8f0ff"];
  const icon = CATEGORY_ICONS[cat] ?? "📅";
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

  let priceText = "";
  if (sold) priceText = t("soldOut");
  else if (event.price_min != null && event.price_min > 0) {
    priceText =
      event.price_max && event.price_max !== event.price_min
        ? `$${event.price_min}–$${event.price_max}`
        : `$${event.price_min}`;
  }

  const containerClassName = `group flex gap-3 sm:gap-5 p-3 sm:p-4 rounded-xl transition-colors duration-200 ${
    dimmed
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
          // Audit #145: drop UTM bloat — origin + pathname only. UTMs are
          // already inferable from `event_source`.
          link_url: stripQuery(href),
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
            loader={imageLoader}
            sizes={CARD_IMAGE_SIZES_RESPONSIVE}
            quality={CARD_IMAGE_QUALITY}
            priority={priority}
            loading={priority ? "eager" : "lazy"}
            className={`object-cover transition-transform motion-reduce:transition-none duration-300 ${
              dimmed ? "" : "group-hover:scale-105"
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

        {badge && (
          <span
            className={`absolute top-1.5 left-1.5 text-[9px] font-semibold px-2 py-0.5 rounded-full ${BADGE_CLASS[badge]}`}
          >
            {t(BADGE_LABEL[badge])}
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

          {/* Mobile (<640px): collapse share/save/calendar/report into a
              single ••• overflow trigger that opens a bottom-sheet. Audit
              #117. Desktop layout below is unchanged + Save added. */}
          <div className="flex items-center gap-1 shrink-0 sm:hidden">
            <button
              onClick={cardAction(save)}
              aria-label={saved ? t("savedAria") : t("saveAria")}
              aria-pressed={saved}
              className={`opacity-80 hover:!opacity-100 transition-opacity p-2 rounded-full hover:bg-[var(--color-surface)] ${
                saved ? "text-[var(--color-orange)]" : "text-[var(--color-text-muted)]"
              }`}
            >
              <BookmarkIcon filled={saved} />
            </button>
            <button
              ref={overflowTriggerRef}
              onClick={cardAction(() => setPanel("overflow"))}
              aria-label={t("moreActionsAria")}
              aria-haspopup="dialog"
              aria-expanded={overflowOpen}
              className="opacity-80 hover:!opacity-100 transition-opacity p-2 rounded-full hover:bg-[var(--color-surface)] text-[var(--color-text-muted)]"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="currentColor"
              >
                <circle cx="5" cy="12" r="2" />
                <circle cx="12" cy="12" r="2" />
                <circle cx="19" cy="12" r="2" />
              </svg>
            </button>
          </div>

          {/* Desktop (≥640px): individual icon buttons. */}
          <div className="hidden sm:flex items-center gap-1 shrink-0">
            <button
              onClick={cardAction(save)}
              aria-label={saved ? t("savedAria") : t("saveAria")}
              aria-pressed={saved}
              className={`opacity-30 group-hover:opacity-70 hover:!opacity-100 transition-opacity p-2 rounded-full hover:bg-[var(--color-surface)] ${
                saved ? "text-[var(--color-orange)] !opacity-100" : "text-[var(--color-text-muted)]"
              }`}
            >
              <BookmarkIcon filled={saved} />
            </button>
            <button
              onClick={cardAction(openReport)}
              aria-label={t("reportIssue")}
              className="opacity-30 group-hover:opacity-70 hover:!opacity-100 transition-opacity p-2 rounded-full hover:bg-[var(--color-surface)] text-[var(--color-text-muted)]"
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
                onClick={cardAction(toggleCalendar)}
                aria-label="Add to Calendar"
                className="opacity-30 group-hover:opacity-70 hover:!opacity-100 transition-opacity p-2 rounded-full hover:bg-[var(--color-surface)] text-[var(--color-text-muted)]"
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
              {panel === "calendar" && (
                <div className="absolute right-0 bottom-full mb-1 z-50 bg-white rounded-lg shadow-lg border border-gray-100 py-1 min-w-[160px]">
                  <button
                    onClick={cardAction(addToGoogleCalendar)}
                    className="w-full text-left px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 transition-colors"
                  >
                    {t("addToGoogleCalendar")}
                  </button>
                  <button
                    onClick={cardAction(addToIcsFile)}
                    className="w-full text-left px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 transition-colors"
                  >
                    {t("downloadIcs")}
                  </button>
                </div>
              )}
            </div>
            <button
              onClick={cardAction(() => shareEvent(event))}
              aria-label={t("shareEvent")}
              className="opacity-30 group-hover:opacity-70 hover:!opacity-100 transition-opacity p-2 rounded-full hover:bg-[var(--color-surface)] text-[var(--color-text-muted)]"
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
      {panel === "report" && <ReportModal event={event} open onClose={closePanel} />}
      {overflowOpen && (
        <OverflowSheet
          ref={overflowRef}
          t={t}
          onClose={closePanel}
          onCalendarGoogle={addToGoogleCalendar}
          onCalendarICS={addToIcsFile}
          onReport={openReport}
          onShare={() => {
            shareEvent(event);
            closePanel();
          }}
        />
      )}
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
