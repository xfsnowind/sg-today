"use client";

import { useEffect, useId, useRef } from "react";

/**
 * In-app confirmation dialog for destructive admin actions, replacing
 * `window.confirm()`.
 *
 * The native dialog is browser chrome: it prefixes the message with
 * "sgtoday.sg says", cannot be styled, blocks the main thread, and reads more
 * like a phishing prompt than part of the app. It also cannot show WHICH row is
 * about to be deleted, which matters on the rule-list pages where every row
 * looks alike apart from its name.
 *
 * Deliberate choices:
 *  - initial focus goes to Cancel, never the destructive button, so a stray
 *    Enter right after opening cannot delete a rule
 *  - Escape and a backdrop click both decline; a click that STARTED inside the
 *    panel does not (a drag ending on the backdrop should not discard it)
 *  - focus is trapped while open and restored to the trigger on close
 */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel = "Cancel",
  variant = "danger",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  /** What the action applies to — e.g. the rule name. */
  body?: string;
  confirmLabel: string;
  cancelLabel?: string;
  variant?: "danger" | "default";
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const restoreRef = useRef<Element | null>(null);
  // Tracks whether the pointer went down inside the panel, so a drag that ends
  // on the backdrop doesn't read as a backdrop click.
  const pressedInsideRef = useRef(false);

  // Remember the trigger and hand focus to Cancel — NOT the destructive button.
  useEffect(() => {
    if (!open) return;
    restoreRef.current = document.activeElement;
    cancelRef.current?.focus();
    const restore = restoreRef.current;
    return () => {
      if (restore instanceof HTMLElement) restore.focus();
    };
  }, [open]);

  // Escape closes; Tab stays inside the panel.
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
        return;
      }
      if (e.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = panel.querySelectorAll<HTMLElement>("button:not([disabled])");
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || active === panel)) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onCancel]);

  // Lock background scroll while open.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open) return null;

  const danger = variant === "danger";

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div
        data-testid="confirm-backdrop"
        className="absolute inset-0 bg-black/40 motion-safe:animate-[picker-fade_120ms_ease-out]"
        onMouseDown={() => {
          pressedInsideRef.current = false;
        }}
        onClick={() => {
          if (!pressedInsideRef.current) onCancel();
        }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onMouseDown={() => {
          pressedInsideRef.current = true;
        }}
        className="relative w-full max-w-[400px] bg-white rounded-2xl shadow-2xl outline-none p-5 motion-safe:animate-[picker-pop_140ms_ease-out]"
      >
        <h2
          id={titleId}
          className="font-[family-name:var(--font-display)] font-bold text-lg leading-snug"
        >
          {title}
        </h2>
        {body && (
          <p className="mt-2 text-sm text-[var(--color-text-muted)] break-words font-mono">
            {body}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="text-sm px-3 py-1.5 rounded-lg border border-[var(--color-border)] bg-white hover:bg-[var(--color-surface)] cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            data-variant={variant}
            onClick={onConfirm}
            className={`text-sm px-3 py-1.5 rounded-lg font-medium text-white cursor-pointer ${
              danger ? "bg-red-600 hover:bg-red-700" : "bg-green-600 hover:bg-green-700"
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
