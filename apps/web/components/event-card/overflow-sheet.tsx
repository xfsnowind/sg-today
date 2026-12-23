import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { useFocusTrap } from "@/lib/hooks/use-focus-trap";
import { useScrollLock } from "@/lib/use-scroll-lock";
import { cardAction } from "./card-action";

/**
 * The phone's bottom sheet with share, calendar and report, which used to crowd
 * the card's right edge below 640px (audit #117). It is open while it is
 * mounted.
 *
 * Portalled out of the card's link, like ReportModal: a dimmed card's filter
 * would pin it to the card and fade it (#290), and a middle click would open
 * the event (#291).
 */
export function OverflowSheet({
  triggerRef,
  onClose,
  onShare,
  onGoogleCalendar,
  onIcsFile,
  onReport,
}: {
  /** The button that opened the sheet. It gets the focus back. */
  triggerRef: RefObject<HTMLButtonElement | null>;
  /** A stable function: a listener depends on it. */
  onClose: () => void;
  onShare: () => void;
  onGoogleCalendar: () => void;
  onIcsFile: () => void;
  onReport: () => void;
}) {
  const t = useTranslations("eventCard");
  const sheetRef = useRef<HTMLDivElement>(null);

  // The sheet is modal: focus goes in when it opens and back to its button when
  // it closes (L3).
  useEffect(() => {
    const trigger = triggerRef.current;
    sheetRef.current?.querySelector("button")?.focus();
    return () => trigger?.focus();
  }, [triggerRef]);
  useFocusTrap(sheetRef, true, onClose);

  // The sheet covers the screen, so the list behind it must not scroll (#410).
  // The sheet is hidden from Tailwind's `sm` up (`sm:hidden`): a phone turned to
  // landscape closes it, or the page would stay locked with nothing to close.
  // `sm` is 40rem, not 640px: the two differ when the browser font size is not 16px.
  useScrollLock(true);
  useEffect(() => {
    const wide = window.matchMedia?.("(min-width: 40rem)"); // jsdom has none
    wide?.addEventListener("change", onClose);
    return () => wide?.removeEventListener("change", onClose);
  }, [onClose]);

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
        ref={sheetRef}
        onClick={(e) => e.stopPropagation()}
        className="absolute bottom-0 inset-x-0 bg-white rounded-t-2xl shadow-2xl pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex justify-center pt-2 pb-1">
          <span className="block w-10 h-1 rounded-full bg-gray-300" aria-hidden />
        </div>
        <div className="px-2 py-1">
          <SheetItem onSelect={onShare}>{t("shareEvent")}</SheetItem>
          <SheetItem onSelect={onGoogleCalendar}>{t("addToGoogleCalendar")}</SheetItem>
          <SheetItem onSelect={onIcsFile}>{t("downloadIcs")}</SheetItem>
          <SheetItem onSelect={onReport}>{t("reportIssue")}</SheetItem>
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
}

function SheetItem({ onSelect, children }: { onSelect: () => void; children: ReactNode }) {
  return (
    <button
      onClick={cardAction(onSelect)}
      className="w-full text-left px-4 py-3 text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface)] rounded-lg transition-colors"
    >
      {children}
    </button>
  );
}
