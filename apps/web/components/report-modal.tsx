"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import type { Event } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import { formatTime } from "@/lib/event-utils";
import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/routing";

const ISSUE_TYPES = [
  { id: "wrong_date", labelKey: "wrongDate", icon: "📅" },
  { id: "wrong_time", labelKey: "wrongTime", icon: "🕐" },
  { id: "wrong_venue", labelKey: "wrongVenue", icon: "📍" },
  { id: "wrong_price", labelKey: "wrongPrice", icon: "💰" },
  { id: "cancelled", labelKey: "cancelled", icon: "🚫" },
  { id: "sold_out", labelKey: "soldOutOption", icon: "🎟️" },
  { id: "other", labelKey: "other", icon: "💬" },
] as const;

type IssueType = (typeof ISSUE_TYPES)[number]["id"];

/**
 * Decide where a Tab keypress should move focus to keep it trapped in the
 * dialog, or null to let native Tab order proceed. On open, focus sits on the
 * panel itself (tabIndex -1), so BOTH the panel and the last control must wrap
 * forward to the first control — the round-3 M2 bug was that the forward branch
 * only handled `last`, so the first Tab after open escaped the dialog.
 */
export function computeTrapTarget({
  active,
  first,
  last,
  panel,
  shiftKey,
  insidePanel = true,
}: {
  active: Element | null;
  first: HTMLElement;
  last: HTMLElement;
  panel: HTMLElement | null;
  shiftKey: boolean;
  insidePanel?: boolean;
}): HTMLElement | null {
  // M6 (round-4): focus escaped the dialog — an async re-render (e.g. the
  // success view removing the chips/textarea the user had focused) can drop
  // focus to <body>, which is neither first/last/panel, so the old code
  // returned null and the NEXT Tab left the dialog entirely, defeating
  // aria-modal. When focus is outside the panel, pull it back to the near edge.
  if (!insidePanel) return shiftKey ? last : first;
  if (shiftKey) return active === first || active === panel ? last : null;
  return active === last || active === panel ? first : null;
}

export function ReportModal({
  event,
  open,
  onClose,
}: {
  event: Event;
  open: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("report");
  const locale = useLocale() as Locale;
  const [selected, setSelected] = useState<Set<IssueType>>(new Set());
  const [details, setDetails] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "done" | "error">("idle");
  const panelRef = useRef<HTMLDivElement>(null);

  // Reset state when modal opens
  useEffect(() => {
    if (open) {
      setSelected(new Set());
      setDetails("");
      setStatus("idle");
    }
  }, [open]);

  // Wrapped close so abandonment vs successful submission shows up in GA4
  // as a `report_event_close` event with `submitted` true/false.
  const closeWithTracking = useCallback(() => {
    trackEvent("report_event_close", {
      event_title: event.title,
      event_source: event.source,
      submitted: status === "done",
    });
    onClose();
  }, [event.title, event.source, status, onClose]);

  // Close on Escape + trap Tab focus within the dialog (M4). aria-modal="true"
  // promises focus stays inside; without a trap, Tab off the last control lands
  // on the backdrop-covered page behind the modal. Wrap focus at both ends.
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeWithTracking();
        return;
      }
      if (e.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusables = panel.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      const insidePanel = active === panel || (!!active && panel.contains(active));
      const target = computeTrapTarget({
        active,
        first,
        last,
        panel,
        shiftKey: e.shiftKey,
        insidePanel,
      });
      if (target) {
        e.preventDefault();
        target.focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, closeWithTracking]);

  // Lock body scroll
  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  // Focus management (M9): move focus into the dialog on open so the screen
  // reader enters it, and restore focus to the trigger (the flag button) on
  // close so keyboard users aren't dumped at the top of the page.
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    return () => previouslyFocused?.focus?.();
  }, [open]);

  // M6 (round-4): when `status` changes the panel content swaps (idle form →
  // sending → success/error view), which can unmount the focused control and
  // drop focus to <body>. Re-assert focus into the panel whenever the content
  // changes if focus has fallen outside it, so the trap keeps working.
  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus();
  }, [open, status]);

  const toggle = useCallback((id: IssueType) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleSubmit = async () => {
    if (selected.size === 0) return;
    setStatus("sending");
    try {
      const res = await fetch("/api/report-event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event_id: event.id,
          event_title: event.title,
          event_source: event.source,
          event_source_url: event.source_url,
          event_start_time: event.start_time,
          event_end_time: event.end_time,
          event_venue: event.venue?.name ?? null,
          issues: [...selected],
          details: details.trim() || null,
        }),
      });
      if (!res.ok) throw new Error("Failed");
      trackEvent("report_event_submit", {
        event_title: event.title,
        event_source: event.source,
        issue_types: [...selected].join(","),
      });
      setStatus("done");
    } catch {
      trackEvent("report_event_error", {
        event_title: event.title,
        event_source: event.source,
        issue_types: [...selected].join(","),
      });
      setStatus("error");
    }
  };

  if (!open) return null;

  const timeStr = formatTime(
    event.start_time,
    event.end_time,
    event.source,
    undefined,
    event.is_recurring,
    locale,
  );

  // Portalled out of the card's link: a dimmed card's filter would pin this
  // fixed layer to the card and fade it (#290), and a middle click would open
  // the event (#291). React still bubbles its events to the card.
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.target === e.currentTarget) closeWithTracking();
      }}
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
        style={{ animation: "fadeIn 200ms ease-out" }}
      />

      {/* Panel */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-modal-title"
        tabIndex={-1}
        className="relative w-full sm:max-w-[440px] bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden outline-none"
        style={{ animation: "slideUp 250ms cubic-bezier(0.16, 1, 0.3, 1)" }}
      >
        {/* Drag handle (mobile) */}
        <div className="sm:hidden flex justify-center pt-3 pb-1">
          <div className="w-10 h-1 rounded-full bg-gray-200" />
        </div>

        {/* Header */}
        <div className="px-5 pt-4 pb-3 flex items-start justify-between">
          <div>
            <h2
              id="report-modal-title"
              className="font-[family-name:var(--font-display)] font-bold text-lg text-[var(--color-text-primary)]"
            >
              {t("modalTitle")}
            </h2>
            <p className="text-xs text-[var(--color-text-muted)] mt-0.5">{t("modalSubtitle")}</p>
          </div>
          <button
            onClick={closeWithTracking}
            className="p-1.5 rounded-full hover:bg-[var(--color-surface)] transition-colors text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)]"
            aria-label={t("close")}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Event summary */}
        <div className="mx-5 px-3.5 py-2.5 rounded-xl bg-[var(--color-surface)] border border-[var(--color-border)]">
          <p className="font-[family-name:var(--font-display)] font-semibold text-sm text-[var(--color-text-primary)] line-clamp-1">
            {event.title}
          </p>
          <div className="flex items-center gap-3 mt-1 text-xs text-[var(--color-text-secondary)]">
            {timeStr && <span className="text-[var(--color-orange)] font-medium">{timeStr}</span>}
            {event.venue?.name && <span className="truncate">📍 {event.venue.name}</span>}
          </div>
        </div>

        {status === "done" ? (
          /* Success state */
          <div className="px-5 py-10 text-center">
            <div className="w-14 h-14 mx-auto mb-3 rounded-full bg-emerald-50 flex items-center justify-center">
              <svg
                width="28"
                height="28"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#10b981"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </div>
            <p className="font-[family-name:var(--font-display)] font-bold text-[var(--color-text-primary)]">
              {t("successTitle")}
            </p>
            <p className="text-sm text-[var(--color-text-muted)] mt-1">{t("successBody")}</p>
            <button
              onClick={closeWithTracking}
              className="mt-5 px-6 py-2 rounded-full text-sm font-semibold text-[var(--color-orange)] bg-orange-50 hover:bg-orange-100 transition-colors"
            >
              {t("done")}
            </button>
          </div>
        ) : (
          <>
            {/* Issue type chips */}
            <div className="px-5 pt-4 pb-2">
              <p className="text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider mb-2.5">
                {t("whatsWrong")}
              </p>
              <div className="flex flex-wrap gap-2">
                {ISSUE_TYPES.map((issue) => {
                  const active = selected.has(issue.id);
                  return (
                    <button
                      key={issue.id}
                      onClick={() => toggle(issue.id)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium transition-all duration-150 ${
                        active
                          ? "bg-[var(--color-orange)] text-white shadow-sm shadow-orange-200"
                          : "bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-gray-100"
                      }`}
                    >
                      <span className="text-xs">{issue.icon}</span>
                      {t(issue.labelKey)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Details text area */}
            <div className="px-5 pt-2 pb-3">
              <textarea
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder={t("messagePlaceholder")}
                rows={2}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--color-border)] bg-white text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] resize-none focus:outline-none focus:ring-2 focus:ring-[var(--color-orange)]/30 focus:border-[var(--color-orange)]/50 transition-shadow"
              />
            </div>

            {/* Submit */}
            <div className="px-5 pb-5 pt-1">
              {status === "error" && (
                <p className="text-xs text-red-500 mb-2 text-center">{t("errorBody")}</p>
              )}
              {status !== "error" && selected.size === 0 && (
                <p
                  id="report-helper-text"
                  className="text-xs text-[var(--color-text-muted)] mb-2 text-center"
                >
                  {t("helperText")}
                </p>
              )}
              <button
                onClick={handleSubmit}
                disabled={selected.size === 0 || status === "sending"}
                aria-describedby={selected.size === 0 ? "report-helper-text" : undefined}
                className="w-full py-2.5 rounded-xl font-[family-name:var(--font-display)] font-semibold text-sm text-white bg-[var(--color-orange)] hover:bg-[var(--color-orange-light)] disabled:opacity-40 disabled:cursor-not-allowed transition-all duration-150 active:scale-[0.98]"
              >
                {status === "sending" ? (
                  <span className="flex items-center justify-center gap-2">
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    {t("submitting")}
                  </span>
                ) : (
                  t("submit")
                )}
              </button>
            </div>
          </>
        )}

        {/* Safe area padding (iOS) */}
        <div className="h-[env(safe-area-inset-bottom)]" />
      </div>

      <style>{`
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes slideUp {
          from { opacity: 0; transform: translateY(40px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </div>,
    document.body,
  );
}
