import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { trackEvent } from "@sg-today/analytics";
import type { Event } from "@sg-today/types";
import { buildGoogleCalendarUrl, downloadICS } from "@/lib/calendar-utils";
import { httpUrlOrNull } from "@/lib/escape-html";
import { isSaved, subscribeSaved, toggleSaved } from "@/lib/saved-events";
import { buildShareUrl } from "@/lib/url-utils";
import { ReportModal } from "../report-modal";
import { cardAction } from "./card-action";
import { BookmarkIcon, CalendarIcon, FlagIcon, MoreIcon, ShareIcon } from "./icons";
import { OverflowSheet } from "./overflow-sheet";

/** The one panel of the card that is open. */
type CardPanel = "calendar" | "overflow" | "report" | null;

const ROUND_BUTTON =
  "hover:!opacity-100 transition-opacity p-2 rounded-full hover:bg-[var(--color-surface)]";
const PHONE_BUTTON = `opacity-80 ${ROUND_BUTTON}`;
const DESKTOP_BUTTON = `opacity-30 group-hover:opacity-70 ${ROUND_BUTTON}`;
const MUTED = "text-[var(--color-text-muted)]";
const SAVED = "text-[var(--color-orange)]";

/**
 * Save, report, add to calendar and share, and the panels they open. From 640px
 * up each is an icon. Below, Save stays and "•••" opens the others in a sheet
 * (audit #117).
 */
export function EventCardActions({ event }: { event: Event }) {
  const t = useTranslations("eventCard");
  const [panel, setPanel] = useState<CardPanel>(null);
  // Stable: the open panel's listeners depend on it.
  const closePanel = useCallback(() => setPanel(null), []);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  // Follows a save on any other card or in another tab. localStorage is
  // browser-only, so the server's HTML shows every event unsaved.
  const saved = useSyncExternalStore(
    subscribeSaved,
    () => isSaved(event.id),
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
  const downloadIcsFile = () => {
    trackEvent("calendar_add", { event_title: event.title, calendar_type: "ics" });
    downloadICS(event);
    closePanel();
  };

  const saveProps = {
    onClick: cardAction(save),
    "aria-label": saved ? t("savedAria") : t("saveAria"),
    "aria-pressed": saved,
  };

  return (
    <>
      <div className="flex items-center gap-1 shrink-0 sm:hidden">
        <button {...saveProps} className={`${PHONE_BUTTON} ${saved ? SAVED : MUTED}`}>
          <BookmarkIcon filled={saved} />
        </button>
        <button
          ref={moreButtonRef}
          onClick={cardAction(() => setPanel("overflow"))}
          aria-label={t("moreActionsAria")}
          aria-haspopup="dialog"
          aria-expanded={panel === "overflow"}
          className={`${PHONE_BUTTON} ${MUTED}`}
        >
          <MoreIcon />
        </button>
      </div>

      <div className="hidden sm:flex items-center gap-1 shrink-0">
        <button
          {...saveProps}
          className={`${DESKTOP_BUTTON} ${saved ? `${SAVED} !opacity-100` : MUTED}`}
        >
          <BookmarkIcon filled={saved} />
        </button>
        <button
          onClick={cardAction(openReport)}
          aria-label={t("reportIssue")}
          className={`${DESKTOP_BUTTON} ${MUTED}`}
        >
          <FlagIcon />
        </button>
        <CalendarMenu
          open={panel === "calendar"}
          onToggle={toggleCalendar}
          onClose={closePanel}
          onGoogleCalendar={addToGoogleCalendar}
          onIcsFile={downloadIcsFile}
        />
        <button
          onClick={cardAction(() => shareEvent(event))}
          aria-label={t("shareEvent")}
          className={`${DESKTOP_BUTTON} ${MUTED}`}
        >
          <ShareIcon />
        </button>
      </div>

      {panel === "report" && <ReportModal event={event} open onClose={closePanel} />}
      {panel === "overflow" && (
        <OverflowSheet
          triggerRef={moreButtonRef}
          onClose={closePanel}
          onShare={() => {
            shareEvent(event);
            closePanel();
          }}
          onGoogleCalendar={addToGoogleCalendar}
          onIcsFile={downloadIcsFile}
          onReport={openReport}
        />
      )}
    </>
  );
}

/**
 * The desktop calendar button and its menu. A press outside them closes the
 * menu, and so does Escape, which puts focus in the menu back on the button.
 * It opens a list of buttons, so it is a disclosure, not an ARIA menu (#357).
 */
function CalendarMenu({
  open,
  onToggle,
  onClose,
  onGoogleCalendar,
  onIcsFile,
}: {
  open: boolean;
  onToggle: () => void;
  /** A stable function: a listener depends on it. */
  onClose: () => void;
  onGoogleCalendar: () => void;
  onIcsFile: () => void;
}) {
  const t = useTranslations("eventCard");
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    // On the document: Safari does not focus a button on click, so the key can
    // go to the page.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      onClose();
      // Focus that has moved on to another control stays there.
      const at = document.activeElement;
      if (!at || at.contains(ref.current) || ref.current?.contains(at)) buttonRef.current?.focus();
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  const item =
    "w-full text-left px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 transition-colors";
  return (
    <div className="relative" ref={ref}>
      {/* The name is English in both languages: #69 D10 keeps it. */}
      <button
        ref={buttonRef}
        onClick={cardAction(onToggle)}
        aria-label="Add to Calendar"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className={`${DESKTOP_BUTTON} ${MUTED}`}
      >
        <CalendarIcon />
      </button>
      {open && (
        <div
          id={menuId}
          className="absolute right-0 bottom-full mb-1 z-50 bg-white rounded-lg shadow-lg border border-gray-100 py-1 min-w-[160px]"
        >
          <button onClick={cardAction(onGoogleCalendar)} className={item}>
            {t("addToGoogleCalendar")}
          </button>
          <button onClick={cardAction(onIcsFile)} className={item}>
            {t("downloadIcs")}
          </button>
        </div>
      )}
    </div>
  );
}

/** The browser's own share sheet, or WhatsApp in a browser without one. */
function shareEvent(event: Event) {
  trackEvent("share_event", {
    event_title: event.title,
    event_source: event.source,
    event_category: event.category[0] ?? "unknown",
    method: "share" in navigator ? "native" : "whatsapp",
  });
  // Round-5 SEC-4/FE-5: gate the scraped source_url to http(s) before it is
  // shared (matches the card href); buildShareUrl falls back to the search URL
  // on null, so a javascript:/data: URL never becomes a shared link.
  const url = buildShareUrl(httpUrlOrNull(event.source_url), event.title);
  const text = `${event.title}\n${url}`;
  if (navigator.share) {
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
